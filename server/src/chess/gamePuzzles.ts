// Train → "From your games": the puzzles in your own analyzed games, how long
// their solution is, and when a puzzle you got wrong comes back.
//
// A puzzle is the position before one of your blunders, misses or mistakes.
// The solution starts with the engine's best move there. When the engine's
// line goes on with forcing moves (a check, a capture, a promotion, a mate),
// the puzzle goes on too — the opponent's reply is played for you, and you
// find your next move — up to MAX_OWN_MOVES of yours. A quiet follow-up ends
// it: quiet moves are where the engine's line stops being the only good one.
//
// The review queue is as simple as the opening trainer's: a puzzle you don't
// solve at the first try comes back the next day; solved at the first try on
// a later day, it's done. Trying again the same day is practice and changes
// nothing.
//
// Positions of the habit a player is working on (coach/habits.ts) go one step
// further: one clean solve is a good day, not a cured habit, so they come back
// after DRILL_GAPS days, each gap longer than the last, before they are done.

import { Chess } from 'chess.js';
import type { AnalyzedMove } from '../types.js';

/** At most this many of your own moves in one puzzle. */
export const MAX_OWN_MOVES = 3;

/** Is this move of the user's a puzzle? Their blunders, misses and mistakes
 *  with a different best move to find. */
export function isPuzzleMove(m: AnalyzedMove, userColor: 'white' | 'black'): boolean {
  const side = m.ply % 2 === 1 ? 'white' : 'black';
  if (side !== userColor) return false;
  if (m.classification !== 'blunder' && m.classification !== 'miss' && m.classification !== 'mistake') return false;
  return !!m.best_move_uci && !!m.best_move_san && m.best_move_uci !== m.uci;
}

const isForcing = (san: string) => /[x+#=]/.test(san);

function playUci(chess: Chess, uci: string) {
  try {
    return chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci.slice(4, 5) || undefined });
  } catch {
    return null;
  }
}

function playSan(chess: Chess, san: string) {
  try {
    return chess.move(san);
  } catch {
    return null;
  }
}

/** The solution line in UCI and SAN: your move first, then the opponent's
 *  reply and your next move in turn — it always ends with yours. `pvSan` is
 *  the engine's line from the analysis (SAN, starting with the best move). */
export function puzzleLine(fen: string, bestUci: string, pvSan: string[]): { uci: string[]; san: string[] } {
  const chess = new Chess(fen);
  const first = playUci(chess, bestUci);
  if (!first) return { uci: [], san: [] };
  const uci = [bestUci];
  const san = [first.san];
  // The analysis line has to start with the same move, or it belongs to
  // something else.
  if (pvSan[0] !== first.san) return { uci, san };

  let own = 1;
  for (let i = 1; own < MAX_OWN_MOVES && !chess.isGameOver(); i += 2) {
    const replySan = pvSan[i];
    const nextSan = pvSan[i + 1];
    if (!replySan || !nextSan || !isForcing(nextSan)) break;
    const reply = playSan(chess, replySan);
    if (!reply) break;
    const next = playSan(chess, nextSan);
    if (!next) break;
    uci.push(reply.lan, next.lan);
    san.push(reply.san, next.san);
    own++;
  }
  return { uci, san };
}

/** The game a puzzle comes from. */
export interface PuzzleGame {
  game_id: number;
  end_time: string | null;
  white: string;
  black: string;
}

/** What the Train page needs to show one of your moves as a puzzle; null when
 *  the engine's move can't be played there. */
export function toPuzzle(g: PuzzleGame, m: AnalyzedMove, review: boolean) {
  const line = puzzleLine(m.fen_before, m.best_move_uci!, m.best_pv ?? []);
  if (line.uci.length === 0) return null;
  return {
    game_id: g.game_id,
    ply: m.ply,
    fen: m.fen_before,
    side_to_move: m.ply % 2 === 1 ? 'white' : 'black',
    played_san: m.san,
    played_uci: m.uci,
    best_san: m.best_move_san,
    best_uci: m.best_move_uci,
    best_pv: m.best_pv,
    // The whole solution: yours, theirs, yours … (UCI and SAN).
    line: line.uci,
    line_san: line.san,
    classification: m.classification,
    centipawn_loss: m.centipawn_loss,
    eval_before_cp: m.eval_before_cp,
    // For the coach's "why the engine's move beats yours" (as in Game Review).
    eval_after_cp: m.eval_after_cp,
    end_time: g.end_time,
    white: g.white,
    black: g.black,
    // A puzzle you have tried before, back for review.
    review,
  };
}
export type OwnPuzzle = NonNullable<ReturnType<typeof toPuzzle>>;

/** The board after the first `n` moves of a line. */
export function positionAfter(fen: string, line: string[], n: number): string | null {
  const chess = new Chess(fen);
  for (const uci of line.slice(0, n)) if (!playUci(chess, uci)) return null;
  return chess.fen();
}

/** The calendar day `n` days after `day` (YYYY-MM-DD). */
export function daysAfter(day: string, n: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
}

/** The calendar day after `day` (YYYY-MM-DD). */
export const nextDay = (day: string): string => daysAfter(day, 1);

/** Days until a habit position comes back after the first, second … clean
 *  solve in a row. After the last gap it is done. */
export const DRILL_GAPS = [3, 7] as const;

export interface QueueState {
  /** The last try that counted was right. */
  solved: 0 | 1;
  /** When it comes back; null together with `solved` means done for good. */
  due_on: string | null;
  last_day: string | null;
  /** Clean solves in a row (habit positions only). */
  streak?: number;
}

const isDone = (s: QueueState): boolean => s.solved === 1 && s.due_on === null;

/** What one first try does to a puzzle's place in the queue. `before` is null
 *  for a puzzle never tried. `counts` is false for a second go the same day
 *  (or at a puzzle that's done, or solved and not due yet) — that's practice,
 *  nothing changes. `spaced` is for positions of the player's habit: they come
 *  back after DRILL_GAPS. */
export function afterTry(before: QueueState | null, solved: boolean, today: string, spaced = false): QueueState & { counts: boolean } {
  if (before && (isDone(before) || before.last_day === today || (before.solved === 1 && !isDue(before, today)))) return { ...before, counts: false };
  if (spaced) {
    const streak = solved ? (before?.solved === 1 ? before.streak ?? 0 : 0) + 1 : 0;
    const gap = solved ? DRILL_GAPS[streak - 1] : 1;
    return { solved: solved ? 1 : 0, due_on: gap === undefined ? null : daysAfter(today, gap), last_day: today, streak, counts: true };
  }
  return solved
    ? { solved: 1, due_on: null, last_day: today, counts: true }
    : { solved: 0, due_on: nextDay(today), last_day: today, counts: true };
}

/** Is a puzzle that was tried before up for review today? */
export function isDue(state: QueueState, today: string): boolean {
  if (isDone(state)) return false;
  if (state.last_day !== null && state.last_day >= today) return false;
  return state.due_on === null || state.due_on <= today;
}
