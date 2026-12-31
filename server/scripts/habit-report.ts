// Do players really repeat their main mistake less often after the coach has
// chosen it? Reads a Patzer database and prints the answer, or how far off an
// answer still is.
//
// Run with:  npx tsx server/scripts/habit-report.ts path/to/patzer.db
//            npx tsx server/scripts/habit-report.ts --rule      (no database)
//
// The database is only read. Players appear as numbers, never by name.
//
// The trap is that a habit chosen because its count was high falls by itself
// afterwards, with no coaching at all. Three things keep that out:
//   - the player's other habits over the same games: whatever moves those
//     (easier opponents, a better month) is not the coach's doing;
//   - "by itself": the same choice made in games from before any coaching,
//     then followed over the next 30;
//   - a split half: choose on every second game, count on the ones between.
//     The halves are from the same weeks, so all of the drop between them is
//     luck running out.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import Database from 'better-sqlite3';
import {
  BASELINE_GAMES, CLUMPING, MIN_GAMES, MIN_TIMES, SEASON_GAMES, USUAL, calmRate, compare, per10Games, pickHabit, rankHabits, summarise, tallyOf,
  usualRate, usualShare,
  type Count, type GameHabits, type Summary, type Verdict,
} from '../src/coach/habits-rule.js';
import type { HabitKind } from '../src/coach/reasons-types.js';
import type { AnalyzedMove, Color } from '../src/types.js';

const KINDS = Object.keys(USUAL) as HabitKind[];

/** How often something happened against how often it was to be expected. */
export interface Change { seen: number; expected: number }
const nothing = (): Change => ({ seen: 0, expected: 0 });
export const ratioOf = (c: Change): number => (c.expected > 0 ? c.seen / c.expected : NaN);
/** Rough 90% range of the ratio: expected counts are taken as exact. */
export function rangeOf(c: Change): [number, number] {
  const s = 1.645 * Math.sqrt(CLUMPING / Math.max(c.seen, 1));
  return [ratioOf(c) * Math.exp(-s), ratioOf(c) * Math.exp(s)];
}

const minus = (a: Count, b: Count): Count => ({ times: a.times - b.times, moves: a.moves });
const rate = (c: Count): number => c.times / Math.max(c.moves, 1);

export interface Followed {
  habit: HabitKind;
  before: Count;
  after: Count;
  /** After against the plain count before, and against the calmed one. */
  plain: Change;
  calm: Change;
  /** All the player's other mistakes over the same games. */
  others: Change;
  verdict: Verdict;
}

/** What became of `habit` between two sets of games. */
export function follow(habit: HabitKind, b: Summary, a: Summary): Followed {
  const before = tallyOf(b, habit);
  const after = tallyOf(a, habit);
  const restB = minus(b.all, before);
  const restA = minus(a.all, after);
  return {
    habit, before, after,
    plain: { seen: after.times, expected: rate(before) * after.moves },
    calm: { seen: after.times, expected: calmRate(habit, before, b.all) * after.moves },
    others: { seen: restA.times, expected: rate(restB) * restA.moves },
    verdict: compare(habit, before, b.all, after).verdict,
  };
}

export interface Pool { players: number; plain: Change; calm: Change; others: Change; verdicts: Record<Verdict, number> }

export function pool(all: readonly Followed[]): Pool {
  const out: Pool = { players: all.length, plain: nothing(), calm: nothing(), others: nothing(), verdicts: { fixed: 0, open: 0 } };
  for (const f of all) {
    for (const k of ['plain', 'calm', 'others'] as const) {
      out[k].seen += f[k].seen;
      out[k].expected += f[k].expected;
    }
    out.verdicts[f.verdict]++;
  }
  return out;
}

export interface Drift {
  /** The choice made on older games, followed over the next ones. */
  next: Pool;
  /** Chosen on every second game, counted on the ones between. */
  split: Pool;
  /** Habits that were not chosen but had enough examples to be. */
  notChosen: Change;
  /** How often the chosen habit is again the first, or one of the first two,
   *  in the next games. `guess` is the best anybody could do by telling every
   *  player the same thing. */
  again: { same: number; top2: number; of: number; guess: { habit: HabitKind | null; same: number; top2: number } };
  /** The chosen habit in the next games against what is normal for a player
   *  with as many mistakes: 100% would mean it says nothing about them. */
  aboveNormal: Change;
  /** How many players were given which habit. */
  spread: Partial<Record<HabitKind, number>>;
}

/** What happens with nobody coaching. `players` are each player's games,
 *  oldest first, from before their first season. */
export function drift(players: readonly (readonly GameHabits[])[], beforeGames = BASELINE_GAMES, afterGames = SEASON_GAMES): Drift {
  const next: Followed[] = [];
  const split: Followed[] = [];
  const notChosen = nothing();
  const again: Drift['again'] = { same: 0, top2: 0, of: 0, guess: { habit: null, same: 0, top2: 0 } };
  const aboveNormal = nothing();
  const spread: Drift['spread'] = {};
  const orders: HabitKind[][] = [];
  for (const games of players) {
    const before = games.slice(-(beforeGames + afterGames), -afterGames);
    const after = games.slice(-afterGames);
    if (before.length >= MIN_GAMES && after.length === afterGames) {
      const b = summarise(before);
      const a = summarise(after);
      const habit = pickHabit(b.tallies, b.all, b.games);
      if (habit) {
        next.push(follow(habit, b, a));
        const order = rankHabits(a.tallies, a.all);
        orders.push(order);
        spread[habit] = (spread[habit] ?? 0) + 1;
        aboveNormal.seen += tallyOf(a, habit).times;
        aboveNormal.expected += usualRate(habit, a.all) * a.all.moves;
        again.of++;
        if (order[0] === habit) again.same++;
        if (order.slice(0, 2).includes(habit)) again.top2++;
        for (const k of KINDS) {
          const t = b.tallies[k];
          if (k === habit || !t || t.times < MIN_TIMES) continue;
          notChosen.seen += tallyOf(a, k).times;
          notChosen.expected += rate(t) * a.all.moves;
        }
      }
    }
    const recent = games.slice(-2 * BASELINE_GAMES);
    const one = summarise(recent.filter((_, i) => i % 2 === 0));
    const habit = pickHabit(one.tallies, one.all, one.games);
    if (habit) split.push(follow(habit, one, summarise(recent.filter((_, i) => i % 2 === 1))));
  }
  for (const habit of KINDS) {
    const same = orders.filter((o) => o[0] === habit).length;
    if (same > again.guess.same) again.guess = { habit, same, top2: orders.filter((o) => o.slice(0, 2).includes(habit)).length };
  }
  return { next: pool(next), split: pool(split), notChosen, again, aboveNormal, spread };
}

// ---- How often is the verdict right? ----

/** A small seeded random generator, so that a run can be repeated. */
export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function normal(rnd: () => number): number {
  return Math.sqrt(-2 * Math.log(1 - rnd())) * Math.cos(2 * Math.PI * rnd());
}
/** Gamma with mean 1 (Marsaglia and Tsang). */
function gamma(shape: number, rnd: () => number): number {
  if (shape < 1) return (gamma(shape + 1, rnd) * (shape + 1) * rnd() ** (1 / shape)) / shape;
  const d = shape - 1 / 3;
  const c = 1 / Math.sqrt(9 * d);
  for (;;) {
    const x = normal(rnd);
    const v = (1 + c * x) ** 3;
    if (v > 0 && Math.log(1 - rnd()) < 0.5 * x * x + d - d * v + d * Math.log(v)) return (d * v) / shape;
  }
}
function poisson(mean: number, rnd: () => number): number {
  const stop = Math.exp(-mean);
  let n = 0;
  for (let p = rnd(); p > stop; p *= rnd()) n++;
  return n;
}

export interface RuleCheck { change: number; players: number; fixed: number; open: number; shown: number }

/** Made-up players who differ as much as real ones do, taken through the
 *  whole thing: 40 games, a choice, `after` more games in which the true rate
 *  of the chosen habit is `change` times what it was. */
export function checkRule(change: number, opts: { players?: number; after?: number; mistakesPerMove?: number; seed?: number } = {}): RuleCheck {
  const { players = 4000, after = SEASON_GAMES, mistakesPerMove = 0.1, seed = 1 } = opts;
  const rnd = seeded(seed);
  const movesPerGame = 28;
  const out: RuleCheck = { change, players: 0, fixed: 0, open: 0, shown: 0 };
  while (out.players < players) {
    // Players of one level still differ in how much they blunder …
    const all = mistakesPerMove * gamma(8, rnd);
    // … and in what they blunder.
    const rates = KINDS.map((k) => all * usualShare(k, all) * gamma(USUAL[k].weight, rnd));
    const known = KINDS.reduce((s, k) => s + usualShare(k, all), 0);
    const play = (n: number, chosen: HabitKind | null): GameHabits[] => Array.from({ length: n }, (_, gameId) => {
      const mistakes: GameHabits['mistakes'] = [];
      const add = (habit: HabitKind | null, r: number) => {
        // A bad day is bad for everything: this is what makes them clump.
        const mean = r * movesPerGame;
        const m = mean * (mean > 0 ? gamma(mean / (CLUMPING - 1), rnd) : 0);
        for (let i = poisson(m, rnd); i > 0; i--) mistakes.push({ ply: 1, habit, cost: habit ? USUAL[habit].cost : 15, proven: false, position: '' });
      };
      KINDS.forEach((k, i) => add(k, rates[i]! * (k === chosen ? change : 1)));
      add(null, all * Math.max(0, 1 - known));
      return { gameId, moves: movesPerGame, great: 0, kinds: [], mistakes };
    });
    const b = summarise(play(BASELINE_GAMES, null));
    const habit = pickHabit(b.tallies, b.all, b.games);
    if (!habit) continue;
    const a = summarise(play(after, habit));
    const { verdict, ratio } = compare(habit, tallyOf(b, habit), b.all, tallyOf(a, habit));
    out.players++;
    out[verdict]++;
    out.shown += ratio;
  }
  for (const k of ['fixed', 'open', 'shown'] as const) out[k] /= out.players;
  return out;
}

/** Games after the choice until a halving is noticed 4 times out of 5. */
export function gamesForHalving(times10: number): number | null {
  const perGame = times10 / 10;
  for (let n = 5; n <= 400; n += 5) {
    const spread = Math.sqrt(CLUMPING * (1 / (perGame * BASELINE_GAMES) + 1 / (perGame * n * 0.5)));
    // 1.28: 90% sure that it became rarer ("fixed" asks for more); 0.84: four
    // times out of five.
    if (Math.log(2) / spread >= 1.28 + 0.84) return n;
  }
  return null;
}

/** Players followed over 30 games until a halving on average would be plain
 *  to see against no change at all (90% sure, four times out of five). */
export function playersForHalving(times10: number): number {
  const events = (times10 / 10) * SEASON_GAMES;
  return Math.max(1, Math.ceil((((1.28 + 0.84) / Math.log(2)) ** 2 * CLUMPING * (1 / (events * 0.5) + 1 / (events * (BASELINE_GAMES / SEASON_GAMES))))));
}

// ---- Printing ----

const pct = (x: number): string => (Number.isFinite(x) ? `${Math.round(x * 100)}%` : 'n/a');
const line = (label: string, c: Change): string => {
  const [lo, hi] = rangeOf(c);
  return `  ${label.padEnd(46)} ${pct(ratioOf(c)).padStart(5)}  (${pct(lo)} to ${pct(hi)}; ${c.seen} seen, ${c.expected.toFixed(1)} expected)`;
};

function printPool(title: string, p: Pool): void {
  console.log(`\n${title}: ${p.players} ${p.players === 1 ? 'choice' : 'choices'}`);
  if (p.players === 0) return;
  console.log(line('chosen habit, of the plain count before', p.plain));
  console.log(line('chosen habit, of the calmed count before', p.calm));
  console.log(line('all other mistakes of the same players', p.others));
  console.log(`  verdicts: fixed ${p.verdicts.fixed}, only counts shown ${p.verdicts.open}`);
}

export function printDrift(d: Drift): void {
  printPool('By itself, over the next 30 games (no coaching)', d.next);
  if (d.next.players > 0) {
    console.log(line('habits with enough examples, not chosen', d.notChosen));
    console.log(line('chosen habit, of what is normal at that level', d.aboveNormal));
    const { same, top2, of, guess } = d.again;
    console.log(`  the same habit would be chosen again: ${same} of ${of}; it is one of the first two: ${top2} of ${of}`);
    console.log(`  telling everybody "${guess.habit}" instead: ${guess.same} of ${of}; one of the first two: ${guess.top2} of ${of}`);
    console.log(`  chosen: ${Object.entries(d.spread).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ${n}`).join(', ')}`);
  }
  printPool('By itself, split half (all of the drop is luck)', d.split);
}

export function printRule(mistakesPerMove?: number): void {
  console.log('\nHow often the verdict is right (made-up players, whole path, 40 games then 30):');
  for (const change of [1, 0.75, 0.5, 0.25]) {
    const r = checkRule(change, { mistakesPerMove });
    console.log(`  true rate ${pct(change).padStart(4)} of before: fixed ${pct(r.fixed).padStart(4)}, only counts shown ${pct(r.open).padStart(4)}; the card shows ${pct(r.shown)} on average`);
  }
  console.log('\nGames after the choice to notice a halving, 4 times out of 5:');
  for (const n of [3, 5, 8, 12]) {
    const games = gamesForHalving(n);
    console.log(`  a habit of ${String(n).padStart(2)} in 10 games: ${games ?? "over 400"} games for one player; pooled, ${playersForHalving(n)} or more players over 30 games each`);
  }
}

interface SeasonRow { id: number; user_id: number; habit: string; status: string; after_time: string; after_id: number; baseline: string }

async function main(path: string): Promise<void> {
  // The app's modules open their own database: give them an empty one, and
  // open the real one so that nothing can be written to it.
  const dir = mkdtempSync(join(tmpdir(), 'patzer-habit-report-'));
  process.env.DB_PATH = join(dir, 'empty.db');
  const { readGame } = await import('../src/coach/habits.js');
  const { SCORING_VERSION } = await import('../src/chess/classifier.js');
  const own = await import('../src/db.js');
  const db = new Database(path, { readonly: true, fileMustExist: true });
  try {
    const AT = `COALESCE(datetime(g.end_time), datetime(g.created_at), '')`;
    const read = db.prepare(`
      SELECT g.id, g.user_color, ${AT} AS at, a.moves_json FROM analyses a JOIN games g ON g.id = a.game_id
      WHERE g.user_id = ? AND g.start_fen IS NULL AND a.scoring_version >= ? ORDER BY at, g.id`);
    const seasons = db.prepare(`SELECT 1 FROM sqlite_master WHERE name = 'habit_seasons'`).get()
      ? db.prepare(`SELECT id, user_id, habit, status, after_time, after_id, baseline FROM habit_seasons WHERE status != 'dropped' ORDER BY id`).all() as SeasonRow[] : [];

    const coached: Followed[] = [];
    const uncoached: GameHabits[][] = [];
    const users = db.prepare('SELECT id FROM users ORDER BY id').all() as { id: number }[];
    for (const { id: user } of users) {
      const rows = read.all(user, SCORING_VERSION) as { id: number; user_color: Color | null; at: string; moves_json: string }[];
      if (rows.length === 0) continue;
      const games = rows.map((r) => ({ id: r.id, at: r.at, habits: readGame(r.id, JSON.parse(r.moves_json) as AnalyzedMove[], r.user_color ?? 'white') }));
      const mine = seasons.filter((s) => s.user_id === user);
      const isAfter = (g: { at: string; id: number }, s: SeasonRow) => g.at > s.after_time || (g.at === s.after_time && g.id > s.after_id);
      const first = mine[0];
      uncoached.push(games.filter((g) => !first || !isAfter(g, first)).map((g) => g.habits));
      console.log(`\nPlayer ${user}: ${games.length} analysed games`);
      if (!first) console.log('  no habit chosen yet');
      for (const s of mine) {
        const baseline = new Set(JSON.parse(s.baseline) as number[]);
        const before = summarise(games.filter((g) => baseline.has(g.id)).map((g) => g.habits));
        const after = summarise(games.filter((g) => isAfter(g, s)).slice(0, SEASON_GAMES).map((g) => g.habits));
        const habit = s.habit as HabitKind;
        if (!KINDS.includes(habit) || before.games < MIN_GAMES) continue;
        const f = follow(habit, before, after);
        console.log(`  ${habit} (${s.status}): ${per10Games(f.before).toFixed(1)} in 10 games before (${before.games} games), ${after.games > 0 ? per10Games(f.after).toFixed(1) : 'nothing yet'} after (${after.games} of ${SEASON_GAMES} games)`);
        if (after.games === 0) continue;
        console.log(line('chosen habit, of the calmed count before', f.calm));
        console.log(line('all other mistakes', f.others));
        if (after.games >= SEASON_GAMES) coached.push(f);
      }
    }
    printPool('After a habit was chosen, full seasons only', pool(coached));
    const d = drift(uncoached);
    printDrift(d);
    const c = pool(coached);
    if (c.players > 0) {
      console.log('\nThe answer is the chosen habit against the calmed count, after a season, next to the same line "by itself"');
      console.log(`and next to the other mistakes: ${pct(ratioOf(c.calm))} with the coach, ${pct(ratioOf(d.next.calm))} by itself, ${pct(ratioOf(c.others))} for the others. The target is 50%.`);
    } else {
      console.log('\nNo player has finished a season yet, so there is no answer about the coach.');
    }
    printRule();
  } finally {
    db.close();
    own.db.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

if (import.meta.url === pathToFileURL(resolve(process.argv[1] ?? '')).href) {
  const arg = process.argv[2];
  if (!arg) {
    console.error('Usage: npx tsx server/scripts/habit-report.ts path/to/patzer.db | --rule');
    process.exit(1);
  }
  if (arg === '--rule') printRule();
  else await main(resolve(arg));
}
