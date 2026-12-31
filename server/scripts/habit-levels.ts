// What is a normal mistake at each level? Makes the LEVELS and USUAL tables of
// server/src/coach/habits-rule.ts. Run it again when the reasons behind a
// mistake change (REASONS_VERSION in coach/reasons.ts), and paste the result.
//
// Run with:  npx tsx server/scripts/habit-levels.ts games.jsonl
//
// One line per game of one player. No names are needed, any number will do:
//   {"p": 7, "elo": 1540, "opp": 28, "events": [{"fen": …, "san": …, "pv": [SAN …], "rp": [SAN …],
//     "b": 35, "a": -210, "pf": …, "ps": …}]}
// `opp` is the number of own moves with something to lose; each event is an
// own mistake with the engine line before it (`pv`) and after it (`rp`), the
// scores for the player before and after it in centipawns, and the position
// (`pf`) and move (`ps`) before it, or null. The table in use comes from
// public Lichess games (CC0), see the comment above LEVELS.

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { cpToWinPct } from '../src/chess/classifier.js';
import type { Level, Usual } from '../src/coach/habits-rule.js';
import { habitOf, lineReasons } from '../src/coach/reasons.js';
import { HABIT_KINDS, type HabitKind } from '../src/coach/reasons-types.js';

/** All games of one player, counted. */
export interface PlayerCount {
  rating: number;
  /** Own moves with something to lose. */
  moves: number;
  /** All mistakes, also those without a habit. */
  mistakes: number;
  times: Partial<Record<HabitKind, number>>;
  cost: Partial<Record<HabitKind, number>>;
}

interface Event { fen: string; san: string; pv: string[]; rp: string[]; b: number; a: number; pf: string | null; ps: string | null }
interface GameLine { p: number; elo: number; opp: number; events: Event[] }

/** A smaller loss is not counted as a mistake (coach/habits.ts). */
const MISTAKE = 10;
/** Players with fewer games say too little. */
const MIN_GAMES = 10;
const GROUPS = 4;
/** A group has few of the rare kinds: each share is mixed with this many
 *  mistakes of the average of all groups, and is never zero. */
const PULL = 100;
const RARE = 0.002;
/** Fewer examples than this say nothing about what one costs, or about how
 *  much players differ. */
const MIN_FOR_COST = 10;
const MIN_FOR_WEIGHT = 30;
const DEFAULT: Usual = { cost: 15, weight: 8 };
const WEIGHTS = [2, 3, 4, 6, 8, 11, 16, 22, 32, 45, 64];

const middle = (xs: number[]): number => [...xs].sort((a, b) => a - b)[xs.length >> 1]!;
const sum = (ps: readonly PlayerCount[], f: (p: PlayerCount) => number): number => ps.reduce((s, p) => s + f(p), 0);
const round = (x: number): number => Math.round(x * 1000) / 1000;

export function countPlayers(lines: readonly string[]): PlayerCount[] {
  const by = new Map<number, GameLine[]>();
  for (const l of lines) {
    if (!l) continue;
    const g = JSON.parse(l) as GameLine;
    by.set(g.p, [...(by.get(g.p) ?? []), g]);
  }
  return [...by.values()].filter((games) => games.length >= MIN_GAMES).map((games) => {
    const out: PlayerCount = { rating: middle(games.map((g) => g.elo)), moves: 0, mistakes: 0, times: {}, cost: {} };
    for (const g of games) {
      out.moves += g.opp;
      for (const e of g.events) {
        const cost = cpToWinPct(e.b) - cpToWinPct(e.a);
        if (cost < MISTAKE) continue;
        out.mistakes++;
        const [reason] = lineReasons({
          fen: e.fen, san: e.san, bestSan: e.pv[0] ?? null, bestPv: e.pv, replyPv: e.rp, cpBefore: e.b, cpAfter: e.a,
          previous: e.pf && e.ps ? { fen: e.pf, san: e.ps } : null,
        });
        if (!reason) continue;
        const k = habitOf(reason);
        out.times[k] = (out.times[k] ?? 0) + 1;
        out.cost[k] = (out.cost[k] ?? 0) + cost;
      }
    }
    return out;
  }).filter((p) => p.mistakes > 0);
}

function logGamma(x: number): number {
  let shift = 0;
  for (; x < 8; x++) shift -= Math.log(x);
  return shift + (x - 0.5) * Math.log(x) - x + 0.5 * Math.log(2 * Math.PI) + 1 / (12 * x);
}

/** How much players of a group differ, as a weight (see Usual). With this few
 *  games that is uncertain, so the spread, 1/weight, is averaged over how
 *  likely each weight is instead of taking the best one. */
function weightOf(seen: { times: number; expected: number }[]): number {
  const fit = WEIGHTS.map((w) => seen.reduce((s, { times: x, expected: e }) =>
    s + logGamma(x + w) - logGamma(w) + w * Math.log(w / (w + e)) + x * Math.log(e / (w + e)), 0));
  const best = Math.max(...fit);
  const likely = fit.map((f) => Math.exp(f - best));
  return Math.round(likely.reduce((s, x) => s + x, 0) / likely.reduce((s, x, i) => s + x / WEIGHTS[i]!, 0));
}

export function fitLevels(all: readonly PlayerCount[]): { levels: Level[]; usual: Record<HabitKind, Usual> } {
  const players = [...all].sort((a, b) => b.mistakes / b.moves - a.mistakes / a.moves);
  const at = (i: number) => Math.round((i * players.length) / GROUPS);
  const groups = Array.from({ length: GROUPS }, (_, i) => players.slice(at(i), at(i + 1)));
  const total = sum(players, (p) => p.mistakes);
  const levels = groups.map((g): Level => {
    const mistakes = sum(g, (p) => p.mistakes);
    const share = {} as Record<HabitKind, number>;
    for (const k of HABIT_KINDS) {
      const average = sum(players, (p) => p.times[k] ?? 0) / total;
      share[k] = Math.max(RARE, round((sum(g, (p) => p.times[k] ?? 0) + PULL * average) / (mistakes + PULL)));
    }
    return { rating: Math.round(middle(g.map((p) => p.rating)) / 10) * 10, mistakes: round(mistakes / sum(g, (p) => p.moves)), share };
  });
  const usual = {} as Record<HabitKind, Usual>;
  for (const k of HABIT_KINDS) {
    const times = sum(players, (p) => p.times[k] ?? 0);
    const seen = groups.flatMap((g, i) => g.map((p) => ({ times: p.times[k] ?? 0, expected: p.mistakes * levels[i]!.share[k] })));
    usual[k] = {
      cost: times >= MIN_FOR_COST ? Math.round(sum(players, (p) => p.cost[k] ?? 0) / times) : DEFAULT.cost,
      weight: times >= MIN_FOR_WEIGHT ? weightOf(seen) : DEFAULT.weight,
    };
  }
  return { levels, usual };
}

/** The two constants as they stand in habits-rule.ts. */
export function asCode({ levels, usual }: ReturnType<typeof fitLevels>): string {
  const rows = (xs: string[]) => Array.from({ length: Math.ceil(xs.length / 5) }, (_, i) => `      ${xs.slice(5 * i, 5 * i + 5).join(', ')},`).join('\n');
  return `export const LEVELS: readonly Level[] = [
${levels.map((l) => `  {
    rating: ${l.rating}, mistakes: ${l.mistakes},
    share: {
${rows(HABIT_KINDS.map((k) => `${k}: ${l.share[k]}`))}
    },
  },`).join('\n')}
];
export const USUAL: Record<HabitKind, Usual> = {
${HABIT_KINDS.map((k) => `  ${k}: { cost: ${usual[k].cost}, weight: ${usual[k].weight} },`).join('\n')}
};`;
}

if (import.meta.url === pathToFileURL(resolve(process.argv[1] ?? '')).href) {
  const file = process.argv[2];
  if (!file) {
    console.error('Usage: npx tsx server/scripts/habit-levels.ts games.jsonl');
    process.exit(1);
  }
  const players = countPlayers(readFileSync(resolve(file), 'utf8').split('\n'));
  if (players.length < GROUPS) {
    console.error(`Only ${players.length} players with ${MIN_GAMES} games or more: too few.`);
    process.exit(1);
  }
  console.log(`// ${players.length} players, ${sum(players, (p) => p.mistakes)} mistakes`);
  console.log(asCode(fitLevels(players)));
}
