// The habit card and drill: shapes from server/src/routes/habits.ts.

import { api } from '../api';
import type { GamePuzzle } from './gamePuzzle';
import { localDay } from './openingTrainer';
import type { TacticsPuzzle } from './tactics';

export interface HabitWords { kind: string; name: string; what: string; tip: string }
export interface HabitCount { times: number; in_games: number; games: number; per_10: number }

export interface HabitExample {
  game_id: number;
  ply: number;
  fen: string;
  side: 'white' | 'black';
  played_san: string;
  played_uci: string;
  opponent: string | null;
  end_time: string | null;
  text: string | null;
}

export interface HabitData {
  status: 'collecting' | 'none' | 'active';
  pending: number;
  games: number;
  needed: number;
  habit: HabitWords | null;
  progress: { games: number; of: number; before: HabitCount; after: HabitCount; goal_per_10: number } | null;
  example: HabitExample | null;
  drill: { done: number; size: number } | null;
  /** The habit before this one. "open": the counts, and no claim about them. */
  last: {
    name: string; verdict: 'fixed' | 'open'; before_per_10: number; after_per_10: number;
    before: { times: number; games: number }; after: { times: number; games: number };
  } | null;
}

export interface DrillData {
  habit: HabitWords | null;
  done: number;
  size: number;
  own: GamePuzzle | null;
  extra: TacticsPuzzle | null;
  on_theme: boolean;
}

export const HABIT_KEY = ['habit'];
/** The card's data. Texts come from the server in the profile's language. */
export const habitQuery = (language: string) => ({
  queryKey: [...HABIT_KEY, language],
  queryFn: () => api.get<HabitData>(`/api/habits?today=${localDay()}`),
});

/** Fewer games than this since the choice say nothing yet. */
export const EARLY_GAMES = 5;

/** Bar widths in percent and where the goal mark goes, on one scale. */
export function habitBars(p: NonNullable<HabitData['progress']>): { before: number; after: number; goal: number; early: boolean } {
  const early = p.games < EARLY_GAMES;
  const top = Math.max(p.before.per_10, early ? 0 : p.after.per_10, p.goal_per_10, 0.1);
  const pct = (n: number) => Math.round(Math.min(1, n / top) * 1000) / 10;
  return { before: pct(p.before.per_10), after: early ? 0 : pct(p.after.per_10), goal: pct(p.goal_per_10), early };
}
