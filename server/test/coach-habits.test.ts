import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Chess } from 'chess.js';
import {
  BASELINE_GAMES, LEVELS, MIN_GAMES, SEASON_GAMES, calmRate, compare, normalCdf, pickHabit, rankHabits, summarise, sureLower, usualRate, usualShare,
  type Count, type GameHabits, type HabitTally,
} from '../src/coach/habits-rule.js';
import { habitLine, habitName, habitTip, habitWhat } from '../src/coach/habits-text.js';
import { HABIT_KINDS, type HabitKind } from '../src/coach/reasons-types.js';
import { DRILL_GAPS, afterTry, isDue } from '../src/chess/gamePuzzles.js';
import { LANGUAGES, type AnalyzedMove } from '../src/types.js';
import { countPlayers, fitLevels, type PlayerCount } from '../scripts/habit-levels.js';
import { checkRule, drift, gamesForHalving } from '../scripts/habit-report.js';

const dir = mkdtempSync(join(tmpdir(), 'patzer-habits-'));
process.env.DB_PATH = join(dir, 'habits.db');

const tally = (times: number, moves: number, cost = 25): HabitTally => ({ times, moves, games: Math.min(times, 20), cost: times * cost });

describe('choosing a habit', () => {
  const all: Count = { times: 90, moves: 900 };

  it('says nothing about a player with few games', () => {
    expect(pickHabit({ missed_capture: tally(30, 400) }, { times: 40, moves: 400 }, MIN_GAMES - 1)).toBeNull();
  });

  it('never names a habit from a handful of examples, however costly', () => {
    expect(pickHabit({ back_rank: tally(2, 900, 90) }, all, 30)).toBeNull();
  });

  it('wants them spread over several games: one terrible game is not a habit', () => {
    expect(pickHabit({ loose_piece: { times: 9, moves: 900, games: 2, cost: 300 } }, all, 30)).toBeNull();
  });

  it('takes the one that costs the most, not the one that happens the most', () => {
    const tallies = { allowed_mate: tally(14, 900, 45), pawn_care: tally(18, 900, 12) };
    expect(pickHabit(tallies, all, 30)).toBe('allowed_mate');
    expect(pickHabit(tallies, all, 30, ['allowed_mate'])).toBe('pawn_care');
  });

  it('prefers what is unusual for the level over what everybody loses to', () => {
    const many: Count = { times: 360, moves: 3600 };
    // As much as players with that many mistakes normally lose to it …
    const common = Math.round(usualRate('missed_capture', many) * many.moves);
    // … against nearly as many of a kind that others hardly have.
    const tallies = { missed_capture: tally(common, 3600), bad_trade: tally(common - 2, 3600) };
    expect(rankHabits(tallies, many)).toEqual(['bad_trade', 'missed_capture']);
    // Common and expensive still wins when it is much more than normal.
    expect(rankHabits({ ...tallies, missed_capture: tally(3 * common, 3600) }, many)[0]).toBe('missed_capture');
  });

  it('reads what is normal between two levels in proportion, and stops at the ends', () => {
    const level = (mistakes: number, x: number) => ({ rating: 0, mistakes, share: { ...LEVELS[0]!.share, bad_trade: x } });
    const levels = [level(0.2, 0.4), level(0.1, 0.2)];
    const at = (mistakes: number) => usualShare('bad_trade', mistakes, levels);
    expect(at(0.3)).toBe(0.4);
    expect(at(0.2)).toBeCloseTo(0.4, 9);
    expect(at(0.15)).toBeCloseTo(0.3, 9);
    expect(at(0.1)).toBeCloseTo(0.2, 9);
    expect(at(0.01)).toBe(0.2);
  });

  it('the level table is in order and never says impossible', () => {
    for (const [i, l] of LEVELS.entries()) {
      if (i > 0) expect(l.mistakes).toBeLessThan(LEVELS[i - 1]!.mistakes);
      const sum = HABIT_KINDS.reduce((s, k) => s + l.share[k], 0);
      // The rest are mistakes without a concrete reason.
      expect(sum).toBeGreaterThan(0.5);
      expect(sum).toBeLessThan(0.9);
      for (const k of HABIT_KINDS) expect(l.share[k], k).toBeGreaterThan(0);
    }
  });

  it('pulls a rate towards what is usual, less so with more games', () => {
    const usual = usualRate('loose_piece', { times: 10, moves: 100 });
    const few = calmRate('loose_piece', { times: 6, moves: 100 }, { times: 10, moves: 100 });
    const many = calmRate('loose_piece', { times: 120, moves: 2000 }, { times: 200, moves: 2000 });
    expect(few).toBeGreaterThan(usual);
    expect(few).toBeLessThan(many);
    expect(many).toBeLessThan(0.06);
  });
});

describe('fixed, better or still there', () => {
  const before: Count = { times: 40, moves: 1120 };
  const all: Count = { times: Math.round(40 / usualShare('missed_capture', 0.3)), moves: 1120 };
  const after = (times: number) => compare('missed_capture', before, all, { times, moves: 840 });

  it('tells a clear drop from a wobble', () => {
    expect(after(30).verdict).toBe('open');
    expect(after(25).verdict).toBe('open');
    expect(after(9).verdict).toBe('fixed');
    expect(after(0).verdict).toBe('fixed');
    expect(after(45).verdict).toBe('open');
  });

  it('makes no claim about a smaller drop, however sure it is', () => {
    const many: Count = { times: 400, moves: 11_200 };
    const c = compare('missed_capture', many, { times: all.times * 10, moves: 11_200 }, { times: 200, moves: 8400 });
    expect(c.sure).toBeGreaterThan(0.99);
    expect(c.verdict).toBe('open');
  });

  it('does not count longer games as getting worse', () => {
    expect(compare('missed_capture', before, all, { times: 60, moves: 1680 }).ratio).toBeCloseTo(after(30).ratio, 6);
  });

  it('knows how sure a drop is, also from a handful of events', () => {
    // Checked against 200,000 drawn pairs of gamma variables each.
    expect(sureLower(60, 1.5, 0.34)).toBeCloseTo(0.957, 2);
    expect(sureLower(30, 6.5, 0.6)).toBeCloseTo(0.894, 2);
    expect(sureLower(40, 12.5, 0.7)).toBeCloseTo(0.867, 2);
    expect(sureLower(40, 40, 1)).toBeCloseTo(0.5, 6);
  });

  it('knows the normal distribution', () => {
    expect(normalCdf(0)).toBeCloseTo(0.5, 6);
    expect(normalCdf(1.2816)).toBeCloseTo(0.9, 4);
    expect(normalCdf(-1.2816)).toBeCloseTo(0.1, 4);
  });

  // The honest rule: fewer than 5 in 100 players who did not change are told
  // "fixed", at any level. The price: of those whose habit all but went away,
  // many only see the counts.
  it('hardly ever says fixed when nothing changed', () => {
    for (const mistakesPerMove of [0.06, 0.1, 0.15]) {
      expect(checkRule(1, { players: 3000, mistakesPerMove }).fixed, `${mistakesPerMove}`).toBeLessThan(0.05);
    }
    const none = checkRule(1, { players: 600 });
    expect(none.shown).toBeGreaterThan(0.93);
    expect(none.shown).toBeLessThan(1.07);
    expect(checkRule(0.25, { players: 600 }).fixed).toBeGreaterThan(0.5);
  }, 60_000);

  it('a rarer habit needs more games', () => {
    expect(gamesForHalving(12)!).toBeLessThan(gamesForHalving(5)!);
  });
});

describe('the season report', () => {
  const game = (gameId: number, habits: HabitKind[]): GameHabits =>
    ({ gameId, moves: 28, great: 0, kinds: [], mistakes: habits.map((habit, i) => ({ ply: i + 1, habit, cost: 25, proven: false, position: '' })) });

  it('measures the drop of the chosen habit next to the other mistakes', () => {
    const before = Array.from({ length: 40 }, (_, i) => game(i, ['missed_capture', 'loose_piece']));
    // Half as many of the main one, as many of the other.
    const after = Array.from({ length: 30 }, (_, i) => game(100 + i, i % 2 ? ['missed_capture', 'loose_piece'] : ['loose_piece']));
    const d = drift([[...before, ...after]]);
    const chosen = pickHabit(summarise(before).tallies, summarise(before).all, 40)!;
    expect(d.next.players).toBe(1);
    const ratio = d.next.plain.seen / d.next.plain.expected;
    expect(ratio).toBeCloseTo(chosen === 'missed_capture' ? 0.5 : 1, 6);
    expect(d.again.of).toBe(1);
    expect(d.spread).toEqual({ [chosen]: 1 });
    // With one player the best guess for everybody is always right.
    expect(d.again.guess.same).toBe(1);
  });

  it('has nothing to say without enough games', () => {
    expect(drift([[game(1, ['fork' as HabitKind])]]).next.players).toBe(0);
  });
});

describe('the level table script', () => {
  const player = (rate: number, missed: number, rating: number): PlayerCount =>
    ({ rating, moves: 1000, mistakes: rate, times: { missed_capture: missed }, cost: { missed_capture: 30 * missed } });

  it('groups players by their mistakes and finds the shares', () => {
    const { levels, usual } = fitLevels([60, 150, 80, 110, 60, 150, 80, 110].map((n) => player(n, n / 5, 3000 - 10 * n)));
    expect(levels.map((l) => l.mistakes)).toEqual([0.15, 0.11, 0.08, 0.06]);
    expect(levels.map((l) => l.rating)).toEqual([1500, 1900, 2200, 2400]);
    for (const l of levels) expect(l.share.missed_capture).toBeCloseTo(0.2, 9);
    expect(usual.missed_capture.cost).toBe(30);
    // Never seen is rare, not impossible.
    expect(levels[0]!.share.development).toBeGreaterThan(0);
  });

  it('gives the average less weight when players differ more', () => {
    const alike = Array.from({ length: 16 }, () => player(100, 20, 1500));
    const unlike = Array.from({ length: 16 }, (_, i) => player(100, i % 4 === 0 ? 60 : 7, 1500));
    expect(fitLevels(unlike).usual.missed_capture.weight).toBeLessThan(fitLevels(alike).usual.missed_capture.weight);
  });

  it('reads games, leaves out players with few and losses that are no mistakes', () => {
    const e = { fen: FORK(1), san: 'Ke2', pv: ['Nc7+', 'Kd7', 'Nxa8'], rp: [], b: 450, a: -150, pf: null, ps: null };
    const game = (p: number, events: object[]) => JSON.stringify({ p, elo: 1500, opp: 28, events });
    const lines = [...Array.from({ length: 10 }, () => game(1, [e, { ...e, a: 440 }])), game(2, [e]), ''];
    expect(countPlayers(lines)).toMatchObject([{ rating: 1500, moves: 280, mistakes: 10, times: { missed_fork: 10 } }]);
  });
});

describe('the words', () => {
  it('every habit has a name, an explanation and a tip in every language, for kids too', () => {
    for (const lang of LANGUAGES) {
      const names = new Set<string>();
      for (const kind of HABIT_KINDS) {
        names.add(habitName(kind, lang));
        for (const text of [habitName(kind, lang), habitWhat(kind, lang), habitTip(kind, lang, 'beginner'), habitTip(kind, lang, 'kid')]) {
          expect(text.length, `${lang} ${kind}`).toBeGreaterThan(5);
          expect(text, `${lang} ${kind}`).not.toMatch(/\{|undefined/);
        }
      }
      expect(names.size, lang).toBe(HABIT_KINDS.length);
    }
  });

  it('the coach says the true counts, in every language', () => {
    for (const lang of LANGUAGES) {
      const line = habitLine({ kind: 'loose_piece', games: 11, total: 34 }, lang);
      expect(line, lang).toContain('11');
      expect(line, lang).toContain('34');
    }
  });
});

describe('growing intervals', () => {
  it('a habit position comes back after each gap, then is done', () => {
    let s = afterTry(null, true, '2026-09-01', true);
    expect(s).toMatchObject({ solved: 1, due_on: '2026-09-04', streak: 1, counts: true });
    expect(isDue(s, '2026-09-03')).toBe(false);
    // Practising it early changes nothing.
    expect(afterTry(s, false, '2026-09-02', true).counts).toBe(false);
    s = afterTry(s, true, '2026-09-04', true);
    expect(s).toMatchObject({ due_on: '2026-09-11', streak: 2 });
    s = afterTry(s, true, '2026-09-11', true);
    expect(s).toMatchObject({ solved: 1, due_on: null, streak: DRILL_GAPS.length + 1 });
    expect(isDue(s, '2027-01-01')).toBe(false);
  });

  it('missing it starts over, tomorrow', () => {
    const s = afterTry(afterTry(null, true, '2026-09-01', true), false, '2026-09-04', true);
    expect(s).toMatchObject({ solved: 0, due_on: '2026-09-05', streak: 0 });
    expect(afterTry(s, true, '2026-09-05', true)).toMatchObject({ due_on: '2026-09-08', streak: 1 });
  });
});

// ---- With a database ----

/** White to move wins a rook with a fork on the king: Nc7+. Moving `a` pawns
 *  about makes different positions of the same mistake. */
const FORK = (n: number) => `r3k3/8/8/3N4/8/8/${['P7', '1P6', 'P1P5', '1P1P4', 'PP6', '2P5'][n % 6]}/${n % 12 < 6 ? '4K3' : '3K4'} w - - 0 ${20 + (n % 30)}`;

function forkMissed(n: number): AnalyzedMove[] {
  const fen = FORK(n);
  const after = (from: string, san: string) => { const c = new Chess(from); c.move(san); return c.fen(); };
  const king = new Chess(fen).moves().find((m) => /^K/.test(m))!;
  const c = new Chess(fen);
  const m = c.move(king);
  const next = c.fen();
  return [
    {
      ply: 1, san: king, uci: m.from + m.to, fen_before: fen, fen_after: next,
      eval_before_cp: 450, eval_after_cp: -150, mate_before: null, mate_after: null,
      best_move_uci: 'd5c7', best_move_san: 'Nc7+', best_pv: ['Nc7+', 'Kd7', 'Nxa8'],
      centipawn_loss: 600, classification: 'blunder',
    } as AnalyzedMove,
    {
      ply: 2, san: 'O-O-O', uci: 'e8d8', fen_before: next, fen_after: after(next, 'Kd7'),
      eval_before_cp: -150, eval_after_cp: -150, mate_before: null, mate_after: null,
      best_move_uci: 'e8d7', best_move_san: 'Kd7', best_pv: ['Kd7'],
      centipawn_loss: 0, classification: 'best',
    } as AnalyzedMove,
  ];
}

/** `n` quiet own moves, so that a game has things to lose. */
function quiet(n: number): AnalyzedMove[] {
  return Array.from({ length: n }, (_, i) => ({
    ply: 3 + 2 * i, san: 'Ke2', uci: 'e1e2', fen_before: FORK(0), fen_after: FORK(0),
    eval_before_cp: 0, eval_after_cp: 0, mate_before: null, mate_after: null,
    best_move_uci: 'e1e2', best_move_san: 'Ke2', best_pv: [], centipawn_loss: 0, classification: 'best',
  }) as AnalyzedMove);
}

describe('a season in the database', () => {
  type Router = { request: (path: string, init?: RequestInit) => Response | Promise<Response> };
  let db: typeof import('../src/db.js')['db'];
  let habits: typeof import('../src/coach/habits.js');
  let drill: typeof import('../src/coach/habits-drill.js');
  let memory: typeof import('../src/coach/memory.js');
  let router: Router;
  let train: Router;
  let tactics: Router;
  let cookie: string;
  let scoring: number;
  let nextId = 1;
  const USER = 1;
  let KIND: HabitKind;

  function addGame(day: number, missed: boolean, opts: { user?: number; startFen?: string } = {}): number {
    const id = nextId++;
    const end = new Date(Date.UTC(2026, 0, 1 + day, 10)).toISOString().replace(/\.000/, '');
    db.prepare(`INSERT INTO games (id, user_id, source, pgn, white, black, result, end_time, user_color, start_fen) VALUES (?, ?, 'played', '', 'me', 'Bot', 'loss', ?, 'white', ?)`)
      .run(id, opts.user ?? USER, end, opts.startFen ?? null);
    db.prepare('INSERT INTO analyses (game_id, depth, moves_json, scoring_version) VALUES (?, 14, ?, ?)')
      .run(id, JSON.stringify(missed ? [...forkMissed(id), ...quiet(27)] : quiet(28)), scoring);
    return id;
  }

  async function call<T>(r: Router, path: string, body?: unknown): Promise<T> {
    const res = await r.request(path, body === undefined
      ? { headers: { Cookie: cookie } }
      : { method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    expect(res.status).toBe(200);
    return res.json() as Promise<T>;
  }

  beforeAll(async () => {
    ({ db } = await import('../src/db.js'));
    scoring = (await import('../src/chess/classifier.js')).SCORING_VERSION;
    habits = await import('../src/coach/habits.js');
    drill = await import('../src/coach/habits-drill.js');
    memory = await import('../src/coach/memory.js');
    router = (await import('../src/routes/habits.js')).default;
    train = (await import('../src/routes/train.js')).default;
    tactics = (await import('../src/routes/tactics.js')).default;
    const { createSession, SESSION_COOKIE_NAME } = await import('../src/auth/sessions.js');
    for (const id of [1, 2]) {
      db.prepare(`INSERT INTO users (id, username, password_hash, role) VALUES (?, ?, 'x', 'user')`).run(id, `u${id}`);
      db.prepare(`INSERT INTO profiles (user_id, display_name) VALUES (?, 'Me')`).run(id);
    }
    cookie = `${SESSION_COOKIE_NAME}=${encodeURIComponent(createSession(USER))}`;
    KIND = habits.readGame(0, forkMissed(1), 'white').mistakes[0]!.habit!;
    // Nobody waits for a real engine here: the fork is the one good move.
    drill.setDrillEngine(async (fens) => fens.map(() => ({
      candidates: [{ cp: 450, mate: null, pv: ['d5c7'] }, { cp: 0, mate: null, pv: ['d5b4'] }],
    }) as never));
  });

  beforeEach(() => {
    for (const t of ['habit_seasons', 'habit_drills', 'habit_games', 'puzzle_attempts', 'tactics_attempts', 'analyses', 'games']) db.prepare(`DELETE FROM ${t}`).run();
    memory.forgetPlayerMemory(USER);
  });

  afterAll(() => {
    drill.setDrillEngine(null);
    try { db.close(); } catch { /* ignore */ }
    rmSync(dir, { recursive: true, force: true });
  });

  it('reads a game: the mistake, what it cost, and how many moves could go wrong', () => {
    const g = habits.readGame(7, [...forkMissed(1), ...quiet(27)], 'white');
    expect(g.moves).toBe(28);
    expect(g.mistakes).toHaveLength(1);
    expect(g.mistakes[0]).toMatchObject({ ply: 1, proven: true });
    expect(HABIT_KINDS).toContain(g.mistakes[0]!.habit);
    expect(g.mistakes[0]!.cost).toBeGreaterThan(20);
    // The other side's mistakes are not yours.
    expect(habits.readGame(7, forkMissed(1), 'black').mistakes).toHaveLength(0);
  });

  it('an analysis that makes no sense does not break the page', () => {
    const bad = { ...forkMissed(1)[0]!, fen_before: 'nonsense', best_pv: ['Zz9'] };
    expect(habits.readGame(1, [bad], 'white').mistakes[0]).toMatchObject({ habit: null });
  });

  it('collects first, then chooses, and keeps the choice while games come in', () => {
    for (let d = 0; d < MIN_GAMES - 1; d++) addGame(d, true);
    expect(habits.habitState(USER, Infinity)).toMatchObject({ status: 'collecting', games: MIN_GAMES - 1, season: null });
    const last = addGame(20, true);
    const s = habits.habitState(USER, Infinity);
    expect(s).toMatchObject({ status: 'active', pending: 0 });
    expect(s.season).toMatchObject({ habit: KIND, before: { games: MIN_GAMES }, after: { games: 0 } });
    // An older game that is analysed later is not one of the "next 30".
    addGame(1, true);
    addGame(21, false);
    const later = habits.habitState(USER, Infinity);
    expect(later.season!.id).toBe(s.season!.id);
    expect(later.season!.before.games).toBe(MIN_GAMES);
    expect(later.season!.after.games).toBe(1);
    expect(last).toBeGreaterThan(0);
  });

  it('names no habit when none keeps coming back', () => {
    for (let d = 0; d < 20; d++) addGame(d, d < 3);
    expect(habits.habitState(USER, Infinity)).toMatchObject({ status: 'none', season: null });
  });

  it('counts moves in games played on from a position for nothing', () => {
    for (let d = 0; d < 30; d++) addGame(d, true, { startFen: FORK(1) });
    expect(habits.habitState(USER, Infinity)).toMatchObject({ status: 'collecting', games: 0 });
  });

  it('after 30 games says fixed, and does not pick the same habit again', () => {
    for (let d = 0; d < BASELINE_GAMES; d++) addGame(d, true);
    habits.habitState(USER, Infinity);
    for (let d = 0; d < SEASON_GAMES; d++) addGame(50 + d, d === 3);
    const s = habits.habitState(USER, Infinity);
    expect(s.last).toMatchObject({ habit: KIND, verdict: 'fixed', result: { afterGames: SEASON_GAMES } });
    expect(s.season).toBeNull();
  });

  it('no change: only the counts, and the same habit gets another season, but not a third', () => {
    for (let d = 0; d < BASELINE_GAMES; d++) addGame(d, true);
    habits.habitState(USER, Infinity);
    for (let d = 0; d < SEASON_GAMES; d++) addGame(50 + d, true);
    const second = habits.habitState(USER, Infinity);
    expect(second.last).toMatchObject({ verdict: 'open', result: { before: { times: BASELINE_GAMES }, after: { times: SEASON_GAMES } } });
    expect(second.season).toMatchObject({ habit: KIND, after: { games: 0 } });
    for (let d = 0; d < SEASON_GAMES; d++) addGame(100 + d, true);
    expect(habits.habitState(USER, Infinity).season).toBeNull();
  });

  it('starts over when the games it was measured on are gone', () => {
    for (let d = 0; d < 20; d++) addGame(d, true);
    habits.habitState(USER, Infinity);
    db.prepare('DELETE FROM games WHERE id IN (SELECT id FROM games ORDER BY id LIMIT 10)').run();
    expect(habits.habitState(USER, Infinity)).toMatchObject({ status: 'collecting', season: null });
    expect((db.prepare('SELECT status FROM habit_seasons').get() as { status: string }).status).toBe('dropped');
  });

  it('reads each game once, and again when its analysis changed', () => {
    const id = addGame(1, true);
    const [g] = habits.newestGames(USER, 10);
    expect(g!.habits).toBeNull();
    habits.readGames(USER, [g!]);
    expect(habits.newestGames(USER, 10)[0]!.habits!.mistakes).toHaveLength(1);
    db.prepare('UPDATE analyses SET moves_json = ?, depth = 18 WHERE game_id = ?').run(JSON.stringify(quiet(5)), id);
    const again = habits.newestGames(USER, 10);
    expect(again[0]!.habits).toBeNull();
    habits.readGames(USER, again);
    expect(habits.newestGames(USER, 10)[0]!.habits!.mistakes).toHaveLength(0);
  });

  it('counts again what an older version of the rules stored', () => {
    const ids = Array.from({ length: 20 }, (_, d) => addGame(d, true));
    const season = habits.habitState(USER, Infinity).season!;
    // As an update with another REASONS_VERSION finds it: other habits stored.
    db.prepare(`UPDATE habit_games SET made_from = made_from || '.old', mistakes = '[[1,"pawn_care",99,0,"x"]]'`).run();
    expect(habits.newestGames(USER, 50).every((g) => g.habits === null)).toBe(true);
    expect(habits.isHabitSpot(USER, ids[0]!, 1)).toBe(true);
    const again = habits.habitState(USER, Infinity).season!;
    expect(again.id).toBe(season.id);
    expect(again.before).toEqual(season.before);
    expect(db.prepare(`SELECT COUNT(*) AS n FROM habit_games WHERE made_from LIKE '%.old'`).get()).toEqual({ n: 0 });
  });

  it('leaves out analyses from an older scoring version', () => {
    addGame(1, true);
    db.prepare('UPDATE analyses SET scoring_version = ?').run(scoring - 1);
    expect(habits.newestGames(USER, 10)).toHaveLength(0);
  });

  it('keeps players apart', () => {
    for (let d = 0; d < 20; d++) addGame(d, true, { user: 2 });
    expect(habits.habitState(USER, Infinity)).toMatchObject({ status: 'collecting', games: 0 });
    expect(habits.habitState(2, Infinity).season).toMatchObject({ habit: KIND });
  });

  interface Card { status: string; habit: { kind: string; name: string } | null; progress: { games: number; before: { times: number; games: number; per_10: number }; after: { times: number } } | null; example: { game_id: number; ply: number; played_san: string; text: string | null } | null; drill: { done: number; size: number } | null }
  interface Step { done: number; own: { game_id: number; ply: number } | null; extra: { id: string } | null; on_theme: boolean }

  it('the card, the coach\'s memory and the season speak about one habit with the same counts', async () => {
    for (let d = 0; d < 20; d++) addGame(d, d % 4 !== 0);
    const card = await call<Card>(router, '/');
    expect(card).toMatchObject({ status: 'active', habit: { kind: KIND, name: habitName(KIND, 'en') } });
    expect(card.progress!.before).toMatchObject({ times: 15, games: 20 });
    expect(card.example!.text!.length).toBeGreaterThan(10);
    const m = memory.playerMemory(USER);
    expect(m.habit).toMatchObject({ kind: KIND, times: 15, games: 15, total: 20 });
  });

  /** Pretend days went by: the server takes a day from the browser only when
   *  it is close to its own. */
  function daysLater(n: number) {
    db.prepare(`UPDATE puzzle_attempts SET last_day = date(last_day, '-${n} days'), due_on = date(due_on, '-${n} days')`).run();
    db.prepare(`UPDATE tactics_attempts SET drill_on = date(drill_on, '-${n} days')`).run();
  }

  it('the coach does not wait for a long history: quick counts now, the habit once all is read', () => {
    for (let d = 0; d < 20; d++) addGame(d, true);
    const quick = habits.glance(habits.newestGames(USER, 1)[0]!);
    expect(quick).toEqual({ great: 0, kinds: habits.readGame(0, forkMissed(20), 'white').kinds });
    habits.readGames(USER, habits.newestGames(USER, 30));
    expect(memory.playerMemory(USER)).toMatchObject({ gamesReviewed: 20, habit: { kind: KIND, games: 20, total: 20 } });
  });

  it('drills the player\'s own positions first, never the one the card explains, then the puzzle set', async () => {
    for (let d = 0; d < 20; d++) addGame(d, d < 8);
    const today = new Date().toISOString().slice(0, 10);
    const next = () => call<Step>(router, `/drill?today=${today}`);
    const attempt = (own: { game_id: number; ply: number }, solved: boolean) => call(train, '/attempt', { game_id: own.game_id, ply: own.ply, solved, today });
    const name = (own: { game_id: number; ply: number }) => `${own.game_id}:${own.ply}`;
    const card = await call<Card>(router, '/');
    const seen: string[] = [];
    for (let i = 0; i < 7; i++) {
      const step = await next();
      expect(step.done).toBe(i);
      expect(seen).not.toContain(name(step.own!));
      expect(name(step.own!)).not.toBe(name(card.example!));
      seen.push(name(step.own!));
      // One is missed, the others solved.
      await attempt(step.own!, i !== 0);
    }
    const extra = await next();
    expect(extra.own).toBeNull();
    await call(tactics, '/attempt', { id: extra.extra!.id, solved: true, drill: today });
    expect((await next()).done).toBe(8);
    expect(await call<Card>(router, '/')).toMatchObject({ drill: { done: 5, size: 5 } });

    // Tomorrow only the missed one is back; the solved ones after three days.
    daysLater(1);
    const tomorrow = await next();
    expect(tomorrow.done).toBe(0);
    expect(name(tomorrow.own!)).toBe(seen[0]);
    await attempt(tomorrow.own!, true);
    expect((await next()).own).toBeNull();
    daysLater(1);
    expect((await next()).own).toBeNull();
    daysLater(1);
    const back = await next();
    expect(seen.slice(1)).toContain(name(back.own!));
    expect(back.own).toMatchObject({ review: true });
  });

  it('the same trap in several games is one position to practise', async () => {
    // Two positions, by turns (see FORK), in ten games.
    const today = new Date().toISOString().slice(0, 10);
    for (let d = 0; d < 20; d++) {
      nextId = 1200 + 12 * d + (d % 2);
      addGame(d, d < 10);
    }
    expect(habits.habitState(USER, Infinity).season).toMatchObject({ before: { games: 20 } });
    const own: number[] = [];
    for (let step = await call<Step>(router, `/drill?today=${today}`); step.own && own.length < 5; step = await call<Step>(router, `/drill?today=${today}`)) {
      own.push(step.own.game_id);
      await call(train, '/attempt', { game_id: step.own.game_id, ply: step.own.ply, solved: true, today });
    }
    // Two different positions, and the card explains one of them.
    expect(own).toHaveLength(1);
  });

  it('leaves out a position where a second move is as good', async () => {
    drill.setDrillEngine(async (fens) => fens.map(() => ({
      candidates: [{ cp: 450, mate: null, pv: ['d5c7'] }, { cp: 440, mate: null, pv: ['d5b4'] }],
    }) as never));
    try {
      for (let d = 0; d < 20; d++) addGame(d, d < 8);
      const step = await call<Step>(router, '/drill');
      expect(step.own).toBeNull();
      expect(step.extra).not.toBeNull();
    } finally {
      drill.setDrillEngine(async (fens) => fens.map(() => ({
        candidates: [{ cp: 450, mate: null, pv: ['d5c7'] }, { cp: 0, mate: null, pv: ['d5b4'] }],
      }) as never));
    }
  });

  it('a slow engine never puts a stranger\'s puzzle before the player\'s own', async () => {
    // Too slow to say anything in time.
    drill.setDrillEngine(async () => []);
    for (let d = 0; d < 20; d++) addGame(d, d < 8);
    // As the lines of most mistakes: nothing says that the answer is clear.
    habits.habitState(USER, Infinity);
    const today = new Date().toISOString().slice(0, 10);
    for (let i = 0; i < 7; i++) {
      const step = await call<Step>(router, `/drill?today=${today}`);
      expect(step.own, `step ${i}`).not.toBeNull();
      await call(train, '/attempt', { game_id: step.own!.game_id, ply: step.own!.ply, solved: true, today });
    }
    expect((await call<Step>(router, `/drill?today=${today}`)).own).toBeNull();
  });

  it('looks at the next positions while the player is busy', async () => {
    const asked: number[] = [];
    drill.setDrillEngine(async (fens) => {
      asked.push(fens.length);
      return [{ candidates: [{ cp: 450, mate: null, pv: ['d5c7'] }, { cp: 0, mate: null, pv: ['d5b4'] }] } as never];
    });
    for (let d = 0; d < 20; d++) addGame(d, d < 8);
    await call<Step>(router, '/drill');
    await vi.waitFor(() => expect(db.prepare('SELECT COUNT(*) AS n FROM habit_drills WHERE clear = 1').get()).toEqual({ n: 2 }));
    // Both are ready: the next request needs no engine.
    const before = asked.length;
    expect((await call<Step>(router, '/drill')).own).not.toBeNull();
    expect(asked.length).toBe(before);
  });

  it('looks ahead with the engine share of work nobody waits for', async () => {
    const asked: boolean[] = [];
    drill.setDrillEngine(async (fens, _budget, background) => {
      asked.push(background);
      return fens.slice(0, 1).map(() => ({ candidates: [{ cp: 450, mate: null, pv: ['d5c7'] }, { cp: 0, mate: null, pv: ['d5b4'] }] }) as never);
    });
    for (let d = 0; d < 20; d++) addGame(d, d < 8);
    await call<Step>(router, '/drill');
    await vi.waitFor(() => expect(asked.length).toBeGreaterThan(1));
    expect(asked[0]).toBe(false);
    expect(asked.slice(1)).not.toContain(false);
  });

  it('does not ask a hosted engine, which shows one line and can not tell', async () => {
    const fetched = vi.fn(async () => { throw new Error('offline'); });
    vi.stubGlobal('fetch', fetched);
    vi.stubEnv('ENGINE_BACKEND', 'chessapi');
    drill.setDrillEngine(null);
    try {
      for (let d = 0; d < 20; d++) addGame(d, d < 8);
      expect((await call<Step>(router, '/drill')).own).not.toBeNull();
      expect(fetched).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });

  it('loads no game again for a position that is known to be unclear', async () => {
    const twoGood = { candidates: [{ cp: 450, mate: null, pv: ['d5c7'] }, { cp: 440, mate: null, pv: ['d5b4'] }] } as never;
    let asked = 0;
    drill.setDrillEngine(async (fens) => { asked += fens.length; return fens.map(() => twoGood); });
    const ids = Array.from({ length: 20 }, (_, d) => addGame(d, d < 8));
    expect((await call<Step>(router, '/drill')).own).toBeNull();
    const checked = asked;
    expect(checked).toBe(7);
    const parse = vi.spyOn(JSON, 'parse');
    expect((await call<Step>(router, '/drill')).own).toBeNull();
    const analyses = parse.mock.calls.filter(([text]) => text.includes('fen_before')).length;
    parse.mockRestore();
    expect(analyses).toBe(0);
    expect(asked).toBe(checked);
    // A new analysis may see a clear answer there: asked again.
    db.prepare('UPDATE analyses SET depth = 18 WHERE game_id IN (?, ?)').run(ids[0]!, ids[1]!);
    await call<Step>(router, '/drill');
    expect(asked).toBeGreaterThan(checked);
  });

  it('looks only at the analyses it needs, however long the history is', () => {
    for (let d = 0; d < 60; d++) addGame(d, false);
    const all = db.prepare('SELECT id FROM games ORDER BY end_time DESC').pluck().all() as number[];
    const prepare = vi.spyOn(db, 'prepare');
    const newest = habits.newestGames(USER, 5);
    const sql = prepare.mock.calls.map(([text]) => String(text));
    prepare.mockRestore();
    expect(newest.map((g) => g.id)).toEqual(all.slice(0, 5));
    // The version is stored behind the moves: a query that asks for it has to
    // name its game, or it reads every analysis from disk.
    for (const q of sql.filter((x) => x.includes('scoring_version'))) expect(q).toMatch(/g\.id = @id/);
  });

  it('does not read a game in the background that a request has read since', async () => {
    for (let d = 0; d < 20; d++) addGame(d, true);
    // The first request reads one game and leaves the others to the background.
    habits.readGames(USER, habits.newestGames(USER, 50), 0);
    habits.readGames(USER, habits.newestGames(USER, 50));
    db.prepare("UPDATE habit_games SET great = 99").run();
    await new Promise((r) => setTimeout(r, 600));
    expect(db.prepare('SELECT COUNT(*) AS n FROM habit_games WHERE great = 99').get()).toEqual({ n: 20 });
  });

  it('makes do with the saved lines when there is no engine', async () => {
    drill.setDrillEngine(async () => []);
    for (let d = 0; d < 20; d++) addGame(d, d < 8);
    // The saved line wins a rook by force, so it is clear without a check.
    expect((await call<Step>(router, '/drill')).own).not.toBeNull();
  });
});

describe('puzzles on the same idea', () => {
  it('picks themes that fit, and a real back-rank mate for the back rank', async () => {
    const { trains } = await import('../src/coach/habits-drill.js');
    const p = (over: object) => ({ id: 'x', fen: 'r5k1/5ppp/8/8/8/8/8/R5K1 b - - 0 1', moves: ['a8b8', 'a1a8'], rating: 1000, themes: ['mateIn1'], ...over }) as never;
    expect(trains('missed_fork', p({ themes: ['fork'] }))).toBe(true);
    expect(trains('missed_fork', p({ themes: ['endgame'] }))).toBe(false);
    expect(trains('missed_mate', p({}))).toBe(true);
    // Taking: the solution starts with a capture, on the square the opponent
    // moved to or of something that stood there before.
    const won = { themes: ['crushing'], fen: '3r2k1/8/8/7p/8/8/8/3R2K1 b - - 0 1' };
    expect(trains('missed_capture', p({ ...won, moves: ['h5h4', 'd1d8'] }))).toBe(true);
    expect(trains('missed_capture', p({ ...won, moves: ['d8d7', 'd1d7'] }))).toBe(true);
    expect(trains('missed_capture', p({ ...won, moves: ['d8a8', 'd1d8'] }))).toBe(false);
    expect(trains('missed_attack', p({ ...won, moves: ['h5h4', 'd1a1'] }))).toBe(true);
    expect(trains('missed_attack', p({ ...won, moves: ['h5h4', 'd1d8'] }))).toBe(false);
    expect(trains('back_rank', p({}))).toBe(true);
    expect(trains('back_rank', p({ moves: ['a8b8', 'a1a7'] }))).toBe(false);
    // Nothing in the set trains this one honestly.
    expect(trains('development', p({}))).toBe(false);
  });
});
