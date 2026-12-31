import { db } from "../db.js";
import { SCORING_VERSION, cpToWinPct, winDropForPly } from "../chess/classifier.js";
import type { AnalyzedMove, Color } from "../types.js";
import { mistakeKind, type MistakeKind } from "./habits-kinds.js";
import {
  BASELINE_GAMES, MIN_GAMES, SEASON_GAMES, calmRate, compare, pickHabit, summarise, tallyOf,
  type Comparison, type GameHabits, type HabitMistake, type HabitTally, type Summary, type Verdict,
} from "./habits-rule.js";
import { HABIT_KINDS, REASONS_VERSION, habitOf, lineReasons, type HabitKind, type Reason, type ReasonInput } from "./reasons.js";

// A player's habits over a season.
//
// Every analysed game is read once: for each of the player's own mistakes,
// why it was one (coach/reasons.ts, from the engine lines the analysis saved)
// and what it cost. That goes into `habit_games`, and everything else works
// on those small rows: which habit costs the most (habits-rule.ts), how the
// next 30 games compare, the drills (habits-drill.ts) and the coach's memory
// (memory.ts). So all of them always speak about the same habit.

/** Raise when readGame() changes what it stores. */
const READ_VERSION = 2;
/** Games looked at for drill positions, newest first. */
export const HISTORY_GAMES = 200;

const BAD = ["mistake", "blunder", "miss"];
/** Below this win chance a move can't lose the 10 points that make a mistake. */
const SOMETHING_TO_LOSE = 10;

const colorOf = (ply: number): Color => (ply % 2 === 1 ? "white" : "black");

/** What lineReasons needs to know about move `i` of a saved analysis. */
export function reasonInput(moves: AnalyzedMove[], i: number): ReasonInput {
  const m = moves[i]!;
  const next = moves[i + 1];
  const before = moves[i - 1];
  const sign = colorOf(m.ply) === "white" ? 1 : -1;
  return {
    fen: m.fen_before,
    san: m.san,
    bestSan: m.best_move_san,
    bestPv: m.best_pv ?? [],
    // The line after the move is the best line of the next position.
    replyPv: next && next.fen_before === m.fen_after ? next.best_pv ?? [] : [],
    cpBefore: m.eval_before_cp === null ? null : sign * m.eval_before_cp,
    cpAfter: m.eval_after_cp === null ? null : sign * m.eval_after_cp,
    previous: before ? { fen: before.fen_before, san: before.san } : null,
  };
}

/** Why move `i` was a mistake, best reason first. A position the detectors
 *  can't read must not take the whole page down. */
export function reasonsAt(moves: AnalyzedMove[], i: number): Reason[] {
  try {
    return lineReasons(reasonInput(moves, i));
  } catch {
    return [];
  }
}

const provenBy = (r: Reason): boolean => r.role === "missed" && r.proof === "line" && r.gain >= 2;

function greatAndKinds(moves: AnalyzedMove[], color: Color): Pick<GameHabits, "great" | "kinds"> {
  let great = 0;
  const kinds = new Set<MistakeKind>();
  for (const m of moves) {
    if (colorOf(m.ply) !== color) continue;
    if (m.classification === "great" || m.classification === "brilliant") great++;
    const kind = mistakeKind(m);
    if (kind) kinds.add(kind);
  }
  return { great, kinds: [...kinds] };
}

/** Everything the habits need from one analysed game. */
export function readGame(gameId: number, moves: AnalyzedMove[], color: Color): GameHabits {
  const out: GameHabits = { gameId, moves: 0, mistakes: [], ...greatAndKinds(moves, color) };
  moves.forEach((m, i) => {
    if (colorOf(m.ply) !== color) return;
    const sign = color === "white" ? 1 : -1;
    const before = sign * (m.eval_before_cp ?? 0);
    const after = sign * (m.eval_after_cp ?? 0);
    const winBefore = cpToWinPct(before);
    const choice = m.classification !== "book" && m.classification !== "forced";
    if (choice && winBefore >= SOMETHING_TO_LOSE) out.moves++;
    if (!BAD.includes(m.classification)) return;
    const cost = winDropForPly(before, after, winBefore, cpToWinPct(after));
    // A slower win that is still a win ("miss") costs nothing to speak of.
    if (cost < SOMETHING_TO_LOSE) return;
    const reasons = reasonsAt(moves, i);
    out.mistakes.push({
      ply: m.ply,
      habit: reasons[0] ? habitOf(reasons[0]) : null,
      cost: Math.round(cost * 10) / 10,
      proven: reasons.some(provenBy),
      // Without the move counters, which differ between two equal positions.
      position: m.fen_before.split(" ").slice(0, 4).join(" "),
    });
  });
  return out;
}

// ---- The cache ----

interface CacheRow { game_id: number; user_color: Color | null; at: string; fresh: 0 | 1; moves: number | null; great: number | null; kinds: string | null; mistakes: string | null }
/** A game in the player's history, read or still to be read. */
export interface HistoryGame { id: number; color: Color; at: string; habits: GameHabits | null }

const RULES = `${READ_VERSION}.${REASONS_VERSION}`;
const MADE_FROM = `(a.scoring_version || '|' || a.depth || '|' || a.created_at || '|${RULES}')`;
// Imports store "2026-09-21T10:00:00Z", our own games "2026-09-21 10:00:00":
// datetime() makes them comparable.
const AT = `COALESCE(datetime(g.end_time), datetime(g.created_at), '')`;
const HISTORY = `
  SELECT g.id AS game_id, g.user_color, ${AT} AS at, h.made_from IS ${MADE_FROM} AS fresh, h.moves, h.great, h.kinds, h.mistakes
  FROM analyses a JOIN games g ON g.id = a.game_id LEFT JOIN habit_games h ON h.game_id = g.id
  WHERE g.id = @id AND g.user_id = @user AND a.scoring_version >= ${SCORING_VERSION}`;
/** A game played on from a position tests that position, not the player's
 *  habits: it would count the same mistake again and again. */
const WHOLE = " AND g.start_fen IS NULL";

function toHistory(r: CacheRow): HistoryGame {
  return {
    id: r.game_id, color: r.user_color ?? "white", at: r.at,
    habits: r.fresh === 1
      ? { gameId: r.game_id, moves: r.moves!, great: r.great!, kinds: JSON.parse(r.kinds!) as MistakeKind[], mistakes: unpack(r.mistakes!) }
      : null,
  };
}

type Packed = [ply: number, habit: string | null, cost: number, proven: 0 | 1, position: string];
const pack = (m: HabitMistake[]): string => JSON.stringify(m.map((x): Packed => [x.ply, x.habit, x.cost, x.proven ? 1 : 0, x.position]));
const isHabit = (s: string | null): s is HabitKind => (HABIT_KINDS as readonly string[]).includes(s ?? "");
const unpack = (s: string): HabitMistake[] =>
  (JSON.parse(s) as Packed[]).map(([ply, habit, cost, proven, position]) => ({ ply, habit: isHabit(habit) ? habit : null, cost, proven: proven === 1, position }));

/** The first `limit` of these games that count, in the order given. One look
 *  per game: the version and date of an analysis are stored behind its moves,
 *  so asking about a whole history at once reads every analysis from disk. */
function pickGames(userId: number, ids: Iterable<number>, limit = Infinity): HistoryGame[] {
  const one = db.prepare(HISTORY);
  const out: HistoryGame[] = [];
  for (const id of ids) {
    if (out.length >= limit) break;
    const row = one.get({ user: userId, id }) as CacheRow | undefined;
    if (row) out.push(toHistory(row));
  }
  return out;
}

const analysedIds = (where: string, order: "ASC" | "DESC", params: Record<string, string | number>): number[] =>
  db.prepare(`SELECT g.id FROM games g WHERE g.user_id = @user${where} AND EXISTS (SELECT 1 FROM analyses a WHERE a.game_id = g.id)
    ORDER BY ${AT} ${order}, g.id ${order}`).pluck().all(params) as number[];

/** The player's newest analysed games. `whole` leaves out games played on
 *  from a position. */
export function newestGames(userId: number, limit: number, whole = true): HistoryGame[] {
  return pickGames(userId, analysedIds(whole ? WHOLE : "", "DESC", { user: userId }), limit);
}

const gamesAfter = (userId: number, time: string, id: number): HistoryGame[] =>
  pickGames(userId, analysedIds(`${WHOLE} AND (${AT} > @time OR (${AT} = @time AND g.id > @id))`, "ASC", { user: userId, time, id }), SEASON_GAMES);

const gamesById = (userId: number, ids: number[]): HistoryGame[] => pickGames(userId, ids);

function readAndStore(userId: number, game: HistoryGame): void {
  const row = db.prepare(`SELECT a.moves_json, ${MADE_FROM} AS made_from FROM analyses a WHERE a.game_id = ?`)
    .get(game.id) as { moves_json: string; made_from: string } | undefined;
  if (!row) return;
  // Checked for the better move of the analysis before this one.
  db.prepare("DELETE FROM habit_drills WHERE game_id = ?").run(game.id);
  let moves: AnalyzedMove[] = [];
  try {
    moves = JSON.parse(row.moves_json) as AnalyzedMove[];
  } catch { /* an unreadable analysis counts as a game without moves */ }
  const h = readGame(game.id, moves, game.color);
  db.prepare(`
    INSERT INTO habit_games (game_id, user_id, made_from, moves, great, kinds, mistakes) VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(game_id) DO UPDATE SET made_from = excluded.made_from, moves = excluded.moves, great = excluded.great,
      kinds = excluded.kinds, mistakes = excluded.mistakes
  `).run(game.id, userId, row.made_from, h.moves, h.great, JSON.stringify(h.kinds), pack(h.mistakes));
  game.habits = h;
}

/** Read the games that have not been read yet, for at most `budgetMs`; the
 *  rest is read in the background. Returns how many are left. */
export function readGames(userId: number, games: HistoryGame[], budgetMs = Infinity): number {
  const start = Date.now();
  const todo = games.filter((g) => !g.habits);
  let done = 0;
  // Always at least one, so that every request gets somewhere.
  while (done < todo.length && (done === 0 || Date.now() - start < budgetMs)) readAndStore(userId, todo[done++]!);
  const left = todo.slice(done);
  if (left.length > 0) readInBackground(userId, left);
  return left.length;
}

/** Only what needs no look for reasons, for a game not read yet: quick enough
 *  for thirty of them while somebody waits. */
export function glance(game: HistoryGame): Pick<GameHabits, "great" | "kinds"> {
  const row = db.prepare("SELECT moves_json FROM analyses WHERE game_id = ?").get(game.id) as { moves_json: string } | undefined;
  let moves: AnalyzedMove[] = [];
  try {
    moves = JSON.parse(row?.moves_json ?? "[]") as AnalyzedMove[];
  } catch { /* as in readAndStore */ }
  return greatAndKinds(moves, game.color);
}

const reading = new Set<number>();

/** One game per turn of the event loop: a first visit with a long history
 *  must not hold up somebody else's clock. */
function readInBackground(userId: number, games: HistoryGame[]): void {
  if (reading.has(userId)) return;
  reading.add(userId);
  const queue = [...games];
  const step = () => {
    const next = queue.shift();
    if (!next || !db.open) { reading.delete(userId); return; }
    try {
      // A request that came in since may have read it already.
      if (pickGames(userId, [next.id])[0]?.habits === null) readAndStore(userId, next);
    } catch (e) {
      console.error("[habits] could not read game", next.id, (e as Error).message);
    }
    setTimeout(step, 5).unref();
  };
  setTimeout(step, 5).unref();
}

// ---- The season ----

interface SeasonRow {
  id: number; habit: string; status: "active" | Verdict | "dropped"; after_time: string; after_id: number;
  baseline: string; example_game_id: number | null; example_ply: number | null; result: string | null;
}

/** How a finished season ended, as stored. */
export interface SeasonResult { before: HabitTally; after: HabitTally; beforeGames: number; afterGames: number; ratio: number; sure: number }

export interface Season {
  id: number;
  habit: HabitKind;
  before: Summary;
  after: Summary;
  /** Rate per move the next games are measured against. */
  calm: number;
  comparison: Comparison;
  example: { gameId: number; ply: number } | null;
}

export interface HabitState {
  /** 'collecting': too few analysed games. 'none': enough games, but no habit
   *  with enough examples. */
  status: "collecting" | "none" | "active";
  /** Analysed games, up to what a choice needs. */
  games: number;
  /** Games still being read: the state is not final yet. */
  pending: number;
  season: Season | null;
  /** The season before this one. */
  last: { habit: HabitKind; verdict: Verdict; result: SeasonResult } | null;
}

const lastFinished = (userId: number, n: number): SeasonRow[] =>
  db.prepare(`SELECT * FROM habit_seasons WHERE user_id = ? AND status IN ('fixed','open') ORDER BY id DESC LIMIT ?`).all(userId, n) as SeasonRow[];

/** Habits not to choose now: one that just went away, and one that already had
 *  two seasons in a row. A change helps more by then. */
function skipNow(userId: number): HabitKind[] {
  const [a, b] = lastFinished(userId, 2);
  if (!a || !isHabit(a.habit)) return [];
  if (a.status === "fixed") return [a.habit];
  return b?.status === "open" && b.habit === a.habit ? [a.habit] : [];
}

/** The mistake the card shows: the most costly one before the choice. The
 *  drill leaves it out, because the card says what went wrong there. */
function pickExample(games: GameHabits[], kind: HabitKind): { gameId: number; ply: number } | null {
  let best: { gameId: number; ply: number; cost: number } | null = null;
  for (const g of games) {
    for (const m of g.mistakes) {
      if (m.habit === kind && (!best || m.cost > best.cost)) best = { gameId: g.gameId, ply: m.ply, cost: m.cost };
    }
  }
  return best && { gameId: best.gameId, ply: best.ply };
}

const read = (games: HistoryGame[]): GameHabits[] => games.flatMap((g) => (g.habits ? [g.habits] : []));

function choose(userId: number, newest: HistoryGame[]): boolean {
  const games = read(newest);
  const s = summarise(games);
  const habit = pickHabit(s.tallies, s.all, s.games, skipNow(userId));
  if (!habit) return false;
  const example = pickExample(games, habit);
  db.prepare(`
    INSERT INTO habit_seasons (user_id, habit, after_time, after_id, baseline, example_game_id, example_ply) VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(userId, habit, newest[0]!.at, newest[0]!.id, JSON.stringify(newest.map((g) => g.id)), example?.gameId ?? null, example?.ply ?? null);
  return true;
}

const activeRow = (userId: number): SeasonRow | undefined =>
  db.prepare(`SELECT * FROM habit_seasons WHERE user_id = ? AND status = 'active'`).get(userId) as SeasonRow | undefined;

/** Where the player stands. Moves the season on when it is time: chooses a
 *  habit once there are enough games, closes the season after SEASON_GAMES
 *  more, and chooses the next one. */
export function habitState(userId: number, budgetMs = 400): HabitState {
  // Twice is enough: a season that ends is followed by a fresh one.
  for (let round = 0; round < 2; round++) {
    const row = activeRow(userId);
    if (!row) break;
    const beforeGames = gamesById(userId, JSON.parse(row.baseline) as number[]);
    const afterGames = gamesAfter(userId, row.after_time, row.after_id);
    // Deleted games, or a new scoring version that has not reached the old
    // games yet, can leave too little to compare with.
    if (beforeGames.length < MIN_GAMES || !isHabit(row.habit)) {
      db.prepare(`UPDATE habit_seasons SET status = 'dropped', finished_at = datetime('now') WHERE id = ?`).run(row.id);
      continue;
    }
    const pending = readGames(userId, [...beforeGames, ...afterGames], budgetMs);
    const before = summarise(read(beforeGames));
    const after = summarise(read(afterGames));
    const was = tallyOf(before, row.habit);
    const is = tallyOf(after, row.habit);
    const comparison = compare(row.habit, was, before.all, is);
    if (pending === 0 && after.games >= SEASON_GAMES) {
      const result: SeasonResult = { before: was, after: is, beforeGames: before.games, afterGames: after.games, ratio: comparison.ratio, sure: comparison.sure };
      db.prepare(`UPDATE habit_seasons SET status = ?, result = ?, finished_at = datetime('now') WHERE id = ?`).run(comparison.verdict, JSON.stringify(result), row.id);
      break;
    }
    const example = row.example_game_id !== null && row.example_ply !== null ? { gameId: row.example_game_id, ply: row.example_ply } : null;
    return {
      status: "active", games: before.games, pending, last: lastOf(userId),
      season: { id: row.id, habit: row.habit, before, after, calm: calmRate(row.habit, was, before.all), comparison, example },
    };
  }

  const newest = newestGames(userId, BASELINE_GAMES);
  const pending = readGames(userId, newest, budgetMs);
  if (pending === 0 && choose(userId, newest)) return habitState(userId, budgetMs);
  return { status: newest.length < MIN_GAMES ? "collecting" : "none", games: newest.length, pending, season: null, last: lastOf(userId) };
}

function lastOf(userId: number): HabitState["last"] {
  const row = lastFinished(userId, 1)[0];
  if (!row?.result || !isHabit(row.habit)) return null;
  return { habit: row.habit, verdict: row.status as Verdict, result: JSON.parse(row.result) as SeasonResult };
}

/** The habit being worked on, without moving anything on: for callers that
 *  only need its name. */
export function currentHabit(userId: number): HabitKind | null {
  const habit = activeRow(userId)?.habit ?? null;
  return isHabit(habit) ? habit : null;
}

/** Is this move one of the mistakes of the habit being worked on? */
export function isHabitSpot(userId: number, gameId: number, ply: number): boolean {
  const habit = currentHabit(userId);
  if (!habit) return false;
  // Read again when it was stored by an older version of the rules.
  const games = gamesById(userId, [gameId]);
  readGames(userId, games);
  return !!games[0]?.habits?.mistakes.some((m) => m.ply === ply && m.habit === habit);
}
