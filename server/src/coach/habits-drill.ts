import { db } from "../db.js";
import { SCORING_VERSION, cpToWinPct, normalizeEval } from "../chess/classifier.js";
import { createAnalysisEngine, engineResources } from "../chess/engine.js";
import { isDue, isPuzzleMove, toPuzzle, type OwnPuzzle, type PuzzleGame, type QueueState } from "../chess/gamePuzzles.js";
import type { EngineMultiEval } from "../chess/stockfish.js";
import { nextPuzzleWhere, type TacticsPuzzle } from "../chess/tactics.js";
import type { AnalyzedMove, Color } from "../types.js";
import { HISTORY_GAMES, newestGames, readGames, type Season } from "./habits.js";
import type { HabitKind } from "./reasons.js";

// The daily drill for the habit a player is working on: positions from their
// own games where it happened, those due again first, topped up with puzzles
// from the Lichess set on the same idea. One position of theirs is left out:
// the card on the Plan page tells what went wrong there.

/** Positions a day. Few, so that it gets done, and there are more tomorrow. */
export const DRILL_SIZE = 5;
/** An answer is clear when every other move is at least this much worse
 *  (points of win chance): nearly a mistake by itself. */
export const CLEAR_GAP = 8;
const CHECK_DEPTH = 14;
/** Looking for a clear position may keep the player waiting this long. */
const CHECK_BUDGET_MS = 2500;
/** While the player thinks, the next ones are looked at. */
const PREPARE_BUDGET_MS = 15_000;
/** Clear positions kept ready. */
const READY = 2;

/** Lichess themes that train the same eye. The habits about taking and
 *  attacking go by the first move of the solution instead (see trains()).
 *  Habits in neither have no honest counterpart in the set; they are topped up
 *  with mixed puzzles. */
const THEMES: Partial<Record<HabitKind, string[]>> = {
  left_attacked: ["defensiveMove"],
  missed_opponent_threat: ["defensiveMove"],
  missed_fork: ["fork", "pin", "skewer", "discoveredAttack", "doubleCheck"],
  missed_mate: ["mateIn1", "mateIn2", "mateIn3"],
  allowed_mate: ["defensiveMove"],
  allowed_tactic: ["defensiveMove"],
  loose_piece: ["hangingPiece", "trappedPiece"],
  back_rank: ["mateIn1", "mateIn2", "mateIn3"],
  pawn_care: ["endgame"],
  king_safety: ["defensiveMove"],
  endgame: ["endgame"],
};

/** Only kings and pawns left. */
const pawnEnding = (p: TacticsPuzzle): boolean => !/[nbrq]/i.test(p.fen.split(" ")[0]!);
/** The last move gives mate along the losing king's own back rank. */
function backRank(p: TacticsPuzzle): boolean {
  const last = p.moves.at(-1)!;
  const [board, turn] = p.fen.split(" ");
  // The side that moves first in the puzzle is the one that gets mated.
  const rank = turn === "w" ? "1" : "8";
  const home = board!.split("/")[turn === "w" ? 7 : 0]!;
  return last[3] === rank && home.includes(turn === "w" ? "K" : "k");
}

/** Whether the solution starts with a capture. En passant counts as none. */
function startsWithCapture(p: TacticsPuzzle): boolean {
  const [before, solution] = p.moves;
  const to = solution!.slice(2, 4);
  // The puzzle's position comes after the opponent's move, the first of the list.
  if (to === before!.slice(2, 4)) return true;
  if (to === before!.slice(0, 2)) return false;
  const row = p.fen.split(" ")[0]!.split("/")[8 - Number(to[1])]!.replace(/\d/g, (n) => ".".repeat(Number(n)));
  return row[to.charCodeAt(0) - 97] !== ".";
}

/** Does this puzzle train the habit? */
export function trains(kind: HabitKind, p: TacticsPuzzle): boolean {
  if (kind === "missed_capture" || kind === "bad_trade") {
    // Which capture is a good one? A sacrifice would teach the opposite.
    return !p.themes.includes("mate") && !p.themes.includes("sacrifice") && startsWithCapture(p);
  }
  if (kind === "missed_attack") return !p.themes.includes("mate") && !startsWithCapture(p);
  const themes = THEMES[kind];
  if (!themes?.some((t) => p.themes.includes(t))) return false;
  if (kind === "pawn_care") return pawnEnding(p);
  return kind !== "back_rank" || backRank(p);
}

// ---- Is the answer clear? ----

/** Looks at positions one by one and stops at the first clear one, or when
 *  the time is up: the answer can be shorter than the question. `background`:
 *  nobody waits for it, so it must not slow down somebody's live game. */
export type DrillEngine = (fens: string[], budgetMs: number, background: boolean) => Promise<(EngineMultiEval | null)[]>;

const engineCheck: DrillEngine = async (fens, budgetMs, background) => {
  const out: (EngineMultiEval | null)[] = [];
  const engine = createAnalysisEngine();
  // chess-api.com answers with one line, which can't say whether another move
  // is as good: the player would wait for it at every step, for nothing.
  if (engine.kind === "chessapi") return out;
  const until = Date.now() + budgetMs;
  try {
    await engine.start();
    const { threads, hashMb } = engineResources({ background, defaultHashMb: 64 });
    await engine.setOption("Threads", String(threads));
    await engine.setOption("Hash", String(hashMb));
    for (const fen of fens) {
      if (Date.now() > until) break;
      const e = await engine.evaluateMulti(fen, CHECK_DEPTH, 2);
      out.push(e);
      // The caller stops at the first clear one, so there is no point going on.
      if (clearAnswer(e, fen)) break;
    }
  } catch { /* no engine: the caller falls back to the saved lines */ } finally {
    await engine.quit().catch(() => {});
  }
  return out;
};

let check: DrillEngine = engineCheck;
/** Tests bring their own engine; null puts the real one back. */
export function setDrillEngine(fn: DrillEngine | null): void { check = fn ?? engineCheck; }

/** The one good move, in UCI, or null when another is nearly as good. */
export function clearAnswer(e: EngineMultiEval, fen: string): string | null {
  const [first, second] = e.candidates;
  if (!first?.pv[0]) return null;
  // One line for a position that has more: a hosted engine that ignores
  // MultiPV. That says nothing about the other moves.
  if (!second) return null;
  const turn = fen.split(" ")[1] === "b" ? "b" : "w";
  const win = (cp: number | null, mate: number | null) => {
    const white = normalizeEval(cp, mate, turn);
    return cpToWinPct(turn === "w" ? white : -white);
  };
  return win(first.cp, first.mate) - win(second.cp, second.mate) >= CLEAR_GAP ? first.pv[0].toLowerCase() : null;
}

// ---- The player's own positions ----

interface Spot { gameId: number; ply: number; proven: boolean; position: string }
type Try = QueueState & { game_id: number; ply: number };
interface GameRow extends PuzzleGame { user_color: Color | null; moves_json: string }

const checking = new Set<number>();

function load(userId: number, spot: Spot): { game: GameRow; move: AnalyzedMove } | null {
  const game = db.prepare(`
    SELECT g.id AS game_id, g.user_color, g.end_time, g.white, g.black, a.moves_json
    FROM analyses a JOIN games g ON g.id = a.game_id WHERE g.id = ? AND g.user_id = ? AND a.scoring_version >= ?
  `).get(spot.gameId, userId, SCORING_VERSION) as GameRow | undefined;
  if (!game) return null;
  const move = (JSON.parse(game.moves_json) as AnalyzedMove[]).find((m) => m.ply === spot.ply);
  return move && isPuzzleMove(move, game.user_color ?? "white") ? { game, move } : null;
}

/** Every position of the habit in the games read so far, newest first. One
 *  that came up in several games is there once: as the one already practised,
 *  else the newest. */
function spotsOf(userId: number, season: Season): Spot[] {
  const games = newestGames(userId, HISTORY_GAMES);
  // Older games are read a few at a time, so tomorrow's drill has more to
  // choose from without anybody waiting for it today.
  readGames(userId, games, 100);
  const all = games.flatMap((g) => (g.habits?.mistakes ?? [])
    .filter((m) => m.habit === season.habit)
    .map((m) => ({ gameId: g.id, ply: m.ply, proven: m.proven, position: m.position })));
  const tries = triesOf(userId);
  const byPosition = new Map<string, Spot>();
  for (const s of all) {
    const other = byPosition.get(s.position);
    if (!other || (!tries.has(`${other.gameId}:${other.ply}`) && tries.has(`${s.gameId}:${s.ply}`))) byPosition.set(s.position, s);
  }
  // The card shows the answer to this one.
  const ex = season.example && all.find((s) => s.gameId === season.example!.gameId && s.ply === season.example!.ply);
  if (ex) byPosition.delete(ex.position);
  return [...byPosition.values()];
}

const known = (spot: Spot, best: string): boolean | null => {
  const row = db.prepare("SELECT clear FROM habit_drills WHERE game_id = ? AND ply = ? AND best_uci = ?").get(spot.gameId, spot.ply, best) as { clear: number } | undefined;
  return row ? row.clear === 1 : null;
};

const CANDIDATES = 8;

interface Open { spot: Spot; puzzle: OwnPuzzle }

/** Positions never tried: those known to be clear, and the first few nobody
 *  has checked. Newest first. */
function untried(userId: number, spots: Spot[], tries: Map<string, Try>): { ready: Open[]; unchecked: Open[] } {
  // Left out before their games are loaded: after a few weeks most positions
  // are in here, and a full analysis each takes long enough to feel.
  const unclear = new Set(db.prepare(`SELECT d.game_id || ':' || d.ply FROM habit_drills d JOIN games g ON g.id = d.game_id WHERE g.user_id = ? AND d.clear = 0`)
    .pluck().all(userId) as string[]);
  const ready: Open[] = [];
  const unchecked: Open[] = [];
  for (const spot of spots) {
    if (ready.length >= READY || unchecked.length >= CANDIDATES) break;
    const key = `${spot.gameId}:${spot.ply}`;
    if (tries.has(key) || unclear.has(key)) continue;
    const found = load(userId, spot);
    const puzzle = found && toPuzzle(found.game, found.move, false);
    if (!puzzle) continue;
    const clear = known(spot, puzzle.best_uci!.toLowerCase());
    if (clear !== false) (clear ? ready : unchecked).push({ spot, puzzle });
  }
  return { ready, unchecked };
}

const triesOf = (userId: number): Map<string, Try> =>
  new Map((db.prepare("SELECT game_id, ply, solved, due_on, last_day, streak FROM puzzle_attempts WHERE user_id = ?").all(userId) as Try[])
    .map((t) => [`${t.game_id}:${t.ply}`, t]));

/** Let the engine look at some and keep what it says. How many it got to. */
async function look(open: Open[], budgetMs: number, background: boolean): Promise<{ clear: Open | null; checked: number }> {
  const results = await check(open.map((o) => o.puzzle.fen), budgetMs, background);
  const save = db.prepare(`INSERT INTO habit_drills (game_id, ply, best_uci, clear) VALUES (?, ?, ?, ?)
    ON CONFLICT(game_id, ply) DO UPDATE SET best_uci = excluded.best_uci, clear = excluded.clear`);
  let checked = 0;
  for (const [i, e] of results.entries()) {
    const o = open[i]!;
    // A single line can't tell whether other moves are as good.
    if (!e || e.candidates.length < 2) continue;
    const best = o.puzzle.best_uci!.toLowerCase();
    const clear = clearAnswer(e, o.puzzle.fen) === best;
    save.run(o.spot.gameId, o.spot.ply, best, clear ? 1 : 0);
    checked++;
    if (clear) return { clear: o, checked };
  }
  return { clear: null, checked };
}

/** Find positions with a clear answer until `enough` are ready or the time is
 *  up. One run per player at a time. */
async function search(userId: number, spots: Spot[], enough: number, budgetMs: number, background: boolean): Promise<void> {
  if (checking.has(userId)) return;
  checking.add(userId);
  const until = Date.now() + budgetMs;
  try {
    while (db.open) {
      const left = until - Date.now();
      const { ready, unchecked } = untried(userId, spots, triesOf(userId));
      if (ready.length >= enough || unchecked.length === 0 || left <= 0) return;
      // Nothing looked at: no engine, or one that shows a single line.
      if ((await look(unchecked, left, background)).checked === 0) return;
    }
  } finally {
    checking.delete(userId);
  }
}

/** The next position of the player's own: one that is due, else a new one
 *  with a clear answer. */
async function nextOwn(userId: number, season: Season, today: string): Promise<OwnPuzzle | null> {
  const spots = spotsOf(userId, season);
  const tries = triesOf(userId);
  const tryOf = (s: Spot) => tries.get(`${s.gameId}:${s.ply}`);

  const due = spots.filter((s) => { const t = tryOf(s); return !!t && isDue(t, today); })
    .sort((a, b) => (tryOf(a)!.due_on ?? "").localeCompare(tryOf(b)!.due_on ?? ""));
  for (const s of due) {
    const found = load(userId, s);
    const puzzle = found && toPuzzle(found.game, found.move, true);
    // Served before its check was done, and it turned out to have more than
    // one good answer: not a drill.
    if (puzzle && known(s, puzzle.best_uci!.toLowerCase()) !== false) return puzzle;
  }

  if (untried(userId, spots, tries).ready.length === 0) await search(userId, spots, 1, CHECK_BUDGET_MS, false);
  const { ready, unchecked } = untried(userId, spots, tries);
  // On a slow box the check may not be done in time. An own position still
  // beats a stranger's: a different move that is as good is accepted when it
  // is played (/api/train/check). What wins by force comes first.
  return (ready[0] ?? unchecked.find((o) => o.spot.proven) ?? unchecked[0])?.puzzle ?? null;
}

/** Look at the next positions while the player is busy with this one. */
export function prepareDrill(userId: number, season: Season): void {
  search(userId, spotsOf(userId, season), READY, PREPARE_BUDGET_MS, true)
    .catch((e) => console.error("[habits] could not check drill positions", (e as Error).message));
}

/** Positions of today's drill already tried. */
export function doneToday(userId: number, season: Season, today: string): number {
  const own = db.prepare("SELECT game_id, ply FROM puzzle_attempts WHERE user_id = ? AND last_day = ?").all(userId, today) as { game_id: number; ply: number }[];
  let n = 0;
  if (own.length > 0) {
    const spots = new Set(newestGames(userId, HISTORY_GAMES).flatMap((g) => (g.habits?.mistakes ?? []).filter((m) => m.habit === season.habit).map((m) => `${g.id}:${m.ply}`)));
    n = own.filter((o) => spots.has(`${o.game_id}:${o.ply}`)).length;
  }
  const extra = db.prepare("SELECT COUNT(*) AS n FROM tactics_attempts WHERE user_id = ? AND drill_on = ?").get(userId, today) as { n: number };
  return n + extra.n;
}

export interface DrillStep {
  /** A position from the player's own games … */
  own: OwnPuzzle | null;
  /** … or, when none is left for today, one from the puzzle set. */
  extra: TacticsPuzzle | null;
  /** Whether `extra` is on the habit's idea or just a mixed one. */
  onTheme: boolean;
}

export async function nextDrill(userId: number, season: Season, today: string): Promise<DrillStep> {
  const own = await nextOwn(userId, season, today);
  prepareDrill(userId, season);
  if (own) return { own, extra: null, onTheme: true };
  const themed = nextPuzzleWhere(userId, (p) => trains(season.habit, p));
  return { own: null, extra: themed ?? nextPuzzleWhere(userId, () => true), onTheme: themed !== null };
}
