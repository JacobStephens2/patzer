import type { MistakeKind } from "./habits-kinds.js";
import type { HabitKind } from "./reasons-types.js";

// The arithmetic behind a player's season: which habit to work on, and
// whether it went away. Pure functions, no database, so that the test, the
// season report (server/scripts/habit-report.ts) and the app use one rule.
//
// Two things make this harder than counting:
//   - Longer games give more chances to go wrong. So everything is counted per
//     move where the player still had something to lose, not per game.
//   - A habit picked because its count was high falls by itself afterwards,
//     with no training at all (regression to the mean). So a player's own rate
//     is first pulled towards what players who make as many mistakes usually
//     do, and it is that calmer number the next 30 games have to beat.

/** Games a season runs for after the habit was chosen. */
export const SEASON_GAMES = 30;
/** At most this many games before the choice make up "how it was before". */
export const BASELINE_GAMES = 40;
/** Fewer analysed games than this say too little about anybody. */
export const MIN_GAMES = 15;
/** A habit needs at least this many examples, in this many different games. */
export const MIN_TIMES = 6;
export const MIN_IN_GAMES = 5;
/** Own moves with something to lose in an ordinary game. */
export const MOVES_PER_GAME = 30;

export interface Count {
  times: number;
  /** Own moves on which a mistake was possible at all. */
  moves: number;
}

export interface HabitTally extends Count {
  /** Different games it happened in. */
  games: number;
  /** Win chance it cost, in points, added up. */
  cost: number;
}

/** What is normal at a level: how many mistakes players make per move, and
 *  what part of them is of each kind. `rating` (the middle one, on Lichess) is
 *  only there to give people an idea. */
export interface Level { rating: number; mistakes: number; share: Record<HabitKind, number> }

/** How many points of win chance one costs (`cost`), and how much players of a
 *  level differ (`weight`: the player's own count has to reach this many
 *  before it counts for more than the average; high means that players hardly
 *  differ). */
export interface Usual { cost: number; weight: number }

// Counted in 1,250 games of 67 players (3,748 mistakes; 10 to 20 games each)
// from Lichess's public games of one day, 1 November 2026 (database.lichess.org,
// CC0), engine lines at depth 12. The players are in four groups of 16 or 17
// by how many mistakes they make. None of them is among those the rule was
// tested on. Each share is mixed with 100 mistakes of the average of all
// groups. The strategic habits at the end never came up as the first reason:
// 0.002 stands for "rare".
// Made by server/scripts/habit-levels.ts.
export const LEVELS: readonly Level[] = [
  {
    rating: 1370, mistakes: 0.157,
    share: {
      left_attacked: 0.078, missed_opponent_threat: 0.074, missed_capture: 0.119, missed_attack: 0.066, missed_fork: 0.057,
      missed_mate: 0.007, allowed_mate: 0.031, allowed_tactic: 0.106, loose_piece: 0.063, bad_trade: 0.027,
      pawn_care: 0.026, endgame: 0.009, back_rank: 0.003, king_safety: 0.002, development: 0.002,
      piece_activity: 0.002,
    },
  },
  {
    rating: 1690, mistakes: 0.118,
    share: {
      left_attacked: 0.067, missed_opponent_threat: 0.083, missed_capture: 0.096, missed_attack: 0.068, missed_fork: 0.046,
      missed_mate: 0.012, allowed_mate: 0.016, allowed_tactic: 0.077, loose_piece: 0.068, bad_trade: 0.023,
      pawn_care: 0.03, endgame: 0.012, back_rank: 0.002, king_safety: 0.002, development: 0.002,
      piece_activity: 0.002,
    },
  },
  {
    rating: 1930, mistakes: 0.095,
    share: {
      left_attacked: 0.057, missed_opponent_threat: 0.092, missed_capture: 0.08, missed_attack: 0.068, missed_fork: 0.052,
      missed_mate: 0.008, allowed_mate: 0.024, allowed_tactic: 0.085, loose_piece: 0.05, bad_trade: 0.019,
      pawn_care: 0.025, endgame: 0.004, back_rank: 0.003, king_safety: 0.002, development: 0.002,
      piece_activity: 0.002,
    },
  },
  {
    rating: 2110, mistakes: 0.061,
    share: {
      left_attacked: 0.04, missed_opponent_threat: 0.071, missed_capture: 0.088, missed_attack: 0.101, missed_fork: 0.042,
      missed_mate: 0.006, allowed_mate: 0.019, allowed_tactic: 0.075, loose_piece: 0.063, bad_trade: 0.019,
      pawn_care: 0.021, endgame: 0.013, back_rank: 0.002, king_safety: 0.002, development: 0.002,
      piece_activity: 0.002,
    },
  },
];
export const USUAL: Record<HabitKind, Usual> = {
  left_attacked: { cost: 25, weight: 7 },
  missed_opponent_threat: { cost: 23, weight: 25 },
  missed_capture: { cost: 25, weight: 6 },
  missed_attack: { cost: 21, weight: 37 },
  missed_fork: { cost: 25, weight: 18 },
  missed_mate: { cost: 45, weight: 12 },
  allowed_mate: { cost: 43, weight: 11 },
  allowed_tactic: { cost: 26, weight: 34 },
  loose_piece: { cost: 27, weight: 8 },
  bad_trade: { cost: 26, weight: 21 },
  pawn_care: { cost: 18, weight: 16 },
  endgame: { cost: 27, weight: 8 },
  back_rank: { cost: 15, weight: 8 },
  king_safety: { cost: 15, weight: 8 },
  development: { cost: 15, weight: 8 },
  piece_activity: { cost: 15, weight: 8 },
};

/** What part of all mistakes is usually of this kind, for a player who makes
 *  `mistakes` per move. The level is read from the mistakes and not from a
 *  rating: ratings from different sites don't compare, and games against the
 *  bots have none. Between two levels the table is read in proportion. */
export function usualShare(kind: HabitKind, mistakes: number, levels: readonly Level[] = LEVELS): number {
  const above = levels.findIndex((l) => l.mistakes <= mistakes);
  if (above === 0) return levels[0]!.share[kind];
  if (above < 0) return levels.at(-1)!.share[kind];
  const weak = levels[above - 1]!;
  const strong = levels[above]!;
  const part = (mistakes - strong.mistakes) / (weak.mistakes - strong.mistakes);
  return strong.share[kind] + part * (weak.share[kind] - strong.share[kind]);
}

/** How often per move this usually happens to a player who makes `all`
 *  mistakes. */
export function usualRate(kind: HabitKind, all: Count): number {
  const mistakes = Math.max(all.times, 1) / Math.max(all.moves, 1);
  return mistakes * usualShare(kind, mistakes);
}

/** Logarithm of the gamma function (Stirling's series, shifted up to 8). */
function logGamma(x: number): number {
  let shift = 0;
  for (; x < 8; x++) shift -= Math.log(x);
  return shift + (x - 0.5) * Math.log(x) - x + 0.5 * Math.log(2 * Math.PI) + 1 / (12 * x);
}

/** How likely `times` is when `expected` is usual and players differ as
 *  `weight` says, as a logarithm (negative binomial, without the part that is
 *  the same for every weight). */
const likely = (times: number, expected: number, weight: number): number =>
  logGamma(times + weight) - logGamma(weight) + weight * Math.log(weight / (weight + expected)) + times * Math.log(expected / (weight + expected));

/** One player in twenty may be nothing like the others in one habit. A guess:
 *  among 25 players there was one who gave a bishop for a pawn on f7 in most
 *  of the games. */
const ODD_ONE_OUT = 0.05;

/** How much the average counts for this player. A few do one thing far more
 *  often than anybody else, and the average must not talk that away: the less
 *  the count fits the others, the less they weigh. */
function weightOf(kind: HabitKind, own: Count, all: Count): number {
  const { weight } = USUAL[kind];
  const expected = usualRate(kind, all) * Math.max(own.moves, 1);
  const odds = (ODD_ONE_OUT / (1 - ODD_ONE_OUT)) * Math.exp(likely(own.times, expected, 1) - likely(own.times, expected, weight));
  const odd = odds === Infinity ? 1 : odds / (1 + odds);
  return weight * (1 - odd) + odd;
}

/** The habit's rate per move, pulled towards what is usual for a player who
 *  makes `all` mistakes. */
export function calmRate(kind: HabitKind, own: Count, all: Count): number {
  const weight = weightOf(kind, own, all);
  return (own.times + weight) / (own.moves + weight / usualRate(kind, all));
}

// ---- Counting ----

/** One of the player's own mistakes. */
export interface HabitMistake {
  ply: number;
  /** Null when the engine lines don't show a concrete reason. */
  habit: HabitKind | null;
  /** Win chance it cost, in points. */
  cost: number;
  /** The better line wins something by force: a puzzle with a clear answer
   *  even when there is no engine to check it with. */
  proven: boolean;
  /** The position before the move: the same trap in the same opening is one
   *  thing to practise, however often it was fallen into. */
  position: string;
}

export interface GameHabits {
  gameId: number;
  moves: number;
  great: number;
  kinds: MistakeKind[];
  mistakes: HabitMistake[];
}

export type Tallies = Partial<Record<HabitKind, HabitTally>>;

export interface Summary {
  /** Games counted. */
  games: number;
  /** Every mistake, with or without a habit. */
  all: Count;
  tallies: Tallies;
}

export function summarise(games: readonly GameHabits[]): Summary {
  const out: Summary = { games: games.length, all: { times: 0, moves: 0 }, tallies: {} };
  for (const g of games) {
    out.all.moves += g.moves;
    out.all.times += g.mistakes.length;
    const seen = new Set<HabitKind>();
    for (const m of g.mistakes) {
      if (!m.habit) continue;
      const t = (out.tallies[m.habit] ??= { times: 0, moves: 0, games: 0, cost: 0 });
      t.times++;
      t.cost += m.cost;
      if (!seen.has(m.habit)) t.games++;
      seen.add(m.habit);
    }
  }
  for (const t of Object.values(out.tallies)) t.moves = out.all.moves;
  return out;
}

/** 0 would choose by what a habit costs, 1 only by how unusual that is. */
const LEVEL_PART = 0.5;

export const tallyOf = (s: Summary, kind: HabitKind): HabitTally => s.tallies[kind] ?? { times: 0, moves: s.all.moves, games: 0, cost: 0 };

/** How much a habit is worth working on: what it costs the player per move,
 *  less half of what it normally costs at their level. What everybody loses to
 *  is not chosen for that reason alone, but a habit that is both common and
 *  expensive can still win. */
export function worthOf(kind: HabitKind, t: HabitTally, all: Count): number {
  const { cost, weight } = USUAL[kind];
  const each = (t.cost + weight * cost) / (t.times + weight);
  return calmRate(kind, t, all) * each - LEVEL_PART * usualRate(kind, all) * cost;
}

/** All habits that turned up, the one most worth working on first. */
export function rankHabits(tallies: Tallies, all: Count): HabitKind[] {
  return (Object.entries(tallies) as [HabitKind, HabitTally][])
    .map(([kind, t]) => ({ kind, worth: worthOf(kind, t, all) }))
    .sort((a, b) => b.worth - a.worth)
    .map((h) => h.kind);
}

/** The habit most worth working on, or null when none has enough examples to
 *  be more than chance. `skip` are habits not to pick now. */
export function pickHabit(tallies: Tallies, all: Count, games: number, skip: readonly HabitKind[] = []): HabitKind | null {
  if (games < MIN_GAMES) return null;
  return rankHabits(tallies, all).find((k) => {
    const t = tallies[k]!;
    return !skip.includes(k) && t.times >= MIN_TIMES && t.games >= MIN_IN_GAMES;
  }) ?? null;
}

/** "fixed": at most half as often, and hardly by luck. "open": anything else.
 *  Thirty games are too few to say more, so the player gets the counts. */
export type Verdict = "fixed" | "open";

/** How sure we want to be before calling a drop real (one-sided). With this,
 *  fewer than 5 in 100 made-up players who did not change are told "fixed",
 *  whatever their level (habit-report.ts --rule). */
export const SURE = 0.97;
/** Mistakes come in clumps (one bad game has several), which makes counts
 *  jump more than independent events would. */
export const CLUMPING = 1.15;

/** Standard normal distribution function (Abramowitz & Stegun 26.2.17). */
export function normalCdf(z: number): number {
  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const tail = Math.exp((-z * z) / 2) * 0.3989422804 *
    t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return z >= 0 ? 1 - tail : tail;
}

export interface Comparison {
  /** Rate since the choice as a part of the (calmed) rate before it. */
  ratio: number;
  /** How sure it is that the habit really became rarer, 0 to 1. */
  sure: number;
  verdict: Verdict;
}

/** How sure it is that the second of two rates is the lower one, from the
 *  counts behind them (Paulson's approximation of the F distribution, with
 *  each rate as a gamma variable). Good down to a single event, where the
 *  logarithm of a count is far from normal. */
export function sureLower(before: number, after: number, ratio: number): number {
  const a = 1 / (9 * (before / CLUMPING));
  const b = 1 / (9 * (after / CLUMPING));
  const f = Math.cbrt(ratio);
  return normalCdf((1 - a - (1 - b) * f) / Math.sqrt(a + b * f * f));
}

/** Compare the games after the choice with the ones before it. */
export function compare(kind: HabitKind, before: Count, allBefore: Count, after: Count): Comparison {
  const was = calmRate(kind, before, allBefore);
  // Half an event keeps "never again" finite.
  const is = (after.times + 0.5) / Math.max(after.moves, 1);
  const sure = sureLower(before.times + weightOf(kind, before, allBefore), after.times + 0.5, is / was);
  // The plain ratio for the label: the half event is only there for the maths.
  const plain = after.times / Math.max(after.moves, 1) / was;
  const verdict: Verdict = sure >= SURE && plain <= 0.5 ? "fixed" : "open";
  return { ratio: plain, sure, verdict };
}

/** Times in 10 games of `movesPerGame` moves, for people. The card uses the
 *  length of the player's own earlier games: "before" is then exactly what was
 *  counted, and longer games since then don't look like getting worse. */
export const per10Games = (c: Count, movesPerGame = MOVES_PER_GAME): number => (c.moves > 0 ? (c.times / c.moves) * movesPerGame * 10 : 0);
