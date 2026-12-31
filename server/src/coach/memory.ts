import { db } from "../db.js";
import { fenToEpd } from "../chess/openings.js";
import type { GamePhase, PhaseSplit } from "../types.js";
import { glance, habitState, newestGames, readGames } from "./habits.js";
import type { MistakeKind } from "./habits-kinds.js";
import type { HabitKind } from "./reasons-types.js";

// The coach's memory of a player: what keeps going wrong, what goes right,
// and where. Built from the same analysed games the Insights page reads, so
// the coach and Insights never disagree about someone's weaknesses.
//
// Mistakes are bucketed by *why* they were mistakes, using the same
// deterministic tactics the coach uses on the current move — so the coach
// can say "this is the 4th game in a row you've left a piece hanging" about
// exactly the kind of mistake on the board right now.

export { mistakeKind, type MistakeKind } from "./habits-kinds.js";

export interface PlayerMemory {
  gamesReviewed: number;
  /** Games (of gamesReviewed) with at least one mistake of each kind. */
  mistakeGames: Record<MistakeKind, number>;
  /** User accuracy per phase, averaged over the games that reached it. */
  phaseAccuracy: Partial<Record<GamePhase, number>>;
  /** Great or brilliant moves the player found. */
  greatFinds: number;
  /** The habit the player is working on, the one on the Plan page's card, and
   *  how often it really happened in the games reviewed here. Null while there
   *  is none: then nothing should be called a habit. */
  habit: { kind: HabitKind; games: number; times: number; total: number } | null;
}

export const MEMORY_GAMES = 30;
// Short, because the counts are shown next to the Plan page's: one game
// explained move by move asks for this many times in a row.
const CACHE_MS = 60_000;
/** Longest wait for games nobody has read yet. */
const READ_BUDGET_MS = 400;
const cache = new Map<number, { at: number; memory: PlayerMemory }>();

export function playerMemory(userId: number): PlayerMemory {
  const hit = cache.get(userId);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.memory;

  // Each game is read once and kept (habits.ts), so this is 30 short rows and
  // not 30 full analyses. The first time, somebody is waiting for an answer
  // about one move: what is not read in time gets a quick look instead.
  const newest = newestGames(userId, MEMORY_GAMES, false);
  const unread = readGames(userId, newest, READ_BUDGET_MS);
  const phase: Record<GamePhase, { sum: number; n: number }> = {
    opening: { sum: 0, n: 0 }, middlegame: { sum: 0, n: 0 }, endgame: { sum: 0, n: 0 },
  };
  const mistakeGames: Record<MistakeKind, number> = { allowed_mate: 0, hung_piece: 0, missed_mate: 0, missed_win: 0, missed_tactic: 0 };
  let greatFinds = 0;
  const splitOf = db.prepare("SELECT phase_split_json AS json FROM analyses WHERE game_id = ?");
  for (const g of newest) {
    const row = splitOf.get(g.id) as { json: string | null } | undefined;
    const split = row?.json ? (JSON.parse(row.json) as PhaseSplit) : null;
    for (const p of ["opening", "middlegame", "endgame"] as const) {
      const s = split?.[p];
      if (!s) continue;
      phase[p].sum += g.color === "white" ? s.accuracy_white : s.accuracy_black;
      phase[p].n++;
    }
    const { great, kinds } = g.habits ?? glance(g);
    greatFinds += great;
    for (const k of kinds) mistakeGames[k]++;
  }

  const phaseAccuracy: Partial<Record<GamePhase, number>> = {};
  for (const p of ["opening", "middlegame", "endgame"] as const) {
    if (phase[p].n > 0) phaseAccuracy[p] = Math.round(phase[p].sum / phase[p].n);
  }

  // Half the counts would be wrong counts, so no habit until all are read.
  const kind = unread === 0 ? habitState(userId, READ_BUDGET_MS).season?.habit ?? null : null;
  let habit: PlayerMemory["habit"] = null;
  if (kind) {
    const times = newest.map((g) => g.habits?.mistakes.filter((m) => m.habit === kind).length ?? 0);
    habit = { kind, games: times.filter((n) => n > 0).length, times: times.reduce((a, b) => a + b, 0), total: newest.length };
  }
  const memory = { gamesReviewed: newest.length, mistakeGames, phaseAccuracy, greatFinds, habit };
  if (unread === 0) cache.set(userId, { at: Date.now(), memory });
  return memory;
}

/** Forget a player's memory — after a new analysis, and in tests. */
export function forgetPlayerMemory(userId?: number): void {
  if (userId === undefined) cache.clear();
  else cache.delete(userId);
}

/** The phase a player plays worst, when it is clearly worse than their best. */
export function weakestPhase(memory: PlayerMemory): { weak: GamePhase; weakAcc: number; best: GamePhase; bestAcc: number } | null {
  const entries = Object.entries(memory.phaseAccuracy) as [GamePhase, number][];
  if (entries.length < 2) return null;
  entries.sort((a, b) => a[1] - b[1]);
  const [weak, weakAcc] = entries[0]!;
  const [best, bestAcc] = entries[entries.length - 1]!;
  return bestAcc - weakAcc >= 8 ? { weak, weakAcc, best, bestAcc } : null;
}

/** Whether the player got this exact position wrong in the opening trainer. */
export function missedInTrainer(userId: number, fenBefore: string): { expected_san: string; misses: number } | null {
  const row = db.prepare(
    "SELECT expected_san, misses FROM opening_misses WHERE user_id = ? AND position = ? ORDER BY misses DESC LIMIT 1",
  ).get(userId, fenToEpd(fenBefore)) as { expected_san: string; misses: number } | undefined;
  return row ?? null;
}
