import { findReasonsWith, type Evaluate } from "./reasons-engine.js";
import { reasonsFromLines } from "./reasons-lines.js";
import type { HabitKind, Reason, ReasonInput } from "./reasons-types.js";

export type { HabitKind, Reason, ReasonCode, ReasonInput } from "./reasons-types.js";
export { HABIT_KINDS, REASON_CODES } from "./reasons-types.js";

/** Raise this whenever lineReasons or habitOf would count a saved game
 *  differently: the player's habits are cached per analysed game. */
export const REASONS_VERSION = 6;

/** Reasons from engine lines that are already stored, best first; never starts an engine. */
export function lineReasons(input: ReasonInput): Reason[] {
  const sure = reasonsFromLines(input);
  return sure.length ? sure : reasonsFromLines(input, true);
}

/** Like lineReasons, but for quiet mistakes it also changes the board and asks
 *  the engine again (at most six short searches). Without an engine it says
 *  only what the lines and the board prove. */
export async function findReasons(input: ReasonInput, evaluate: Evaluate): Promise<Reason[]> {
  try {
    return await findReasonsWith(input, evaluate);
  } catch {
    return lineReasons(input);
  }
}

const HABIT: Record<Reason["code"], HabitKind | { allowed: HabitKind; missed: HabitKind }> = {
  mate: { allowed: "allowed_mate", missed: "missed_mate" }, back_rank: "back_rank", promotion: "endgame",
  hanging_piece: { allowed: "loose_piece", missed: "missed_capture" },
  removes_defender: { allowed: "loose_piece", missed: "missed_capture" },
  ignored_threat: "left_attacked",
  bad_capture: "bad_trade",
  fork: { allowed: "allowed_tactic", missed: "missed_fork" },
  pin: { allowed: "allowed_tactic", missed: "missed_fork" },
  skewer: { allowed: "allowed_tactic", missed: "missed_fork" },
  discovered_attack: { allowed: "allowed_tactic", missed: "missed_fork" },
  trapped_piece: { allowed: "allowed_tactic", missed: "missed_fork" },
  opens_line: { allowed: "loose_piece", missed: "missed_capture" }, missed_recapture: "missed_capture",
  pinned_defender: { allowed: "allowed_tactic", missed: "missed_fork" },
  defender_taken: { allowed: "allowed_tactic", missed: "missed_fork" }, overloaded_defender: { allowed: "allowed_tactic", missed: "missed_fork" },
  material: { allowed: "allowed_tactic", missed: "missed_capture" },
  pawn: { allowed: "pawn_care", missed: "missed_capture" },
  king_exposed: "king_safety", king_dragged_out: "king_safety", escape_square: "back_rank", lost_castling: "king_safety", king_in_center: "king_safety",
  passed_pawn: "endgame", isolated_pawn: "pawn_care", doubled_pawns: "pawn_care", backward_pawn: "pawn_care",
  passive_piece: "piece_activity", blocked_piece: "piece_activity", driven_back: "piece_activity", open_file: "piece_activity", missed_threat: "missed_capture", allows_threat: "allowed_tactic",
  outpost: "piece_activity", seventh_rank: "piece_activity", missed_trade: "bad_trade",
  bishop_pair: "bad_trade", bad_trade: "bad_trade",
  undeveloped: "development", lost_tempo: "development", center: "development",
  king_activity: "endgame", opposition: "endgame", rook_behind_pawn: "endgame",
};

/** The habit a reason belongs to. */
export function habitOf(reason: Reason): HabitKind {
  // Something the opponent was already threatening is a different habit from a
  // new hole: the player did not ask what the last move was for.
  if (reason.standing && reason.role === "allowed") return reason.code === "mate" ? "allowed_mate" : "missed_opponent_threat";
  const h = HABIT[reason.code];
  const kind = typeof h === "string" ? h : h[reason.role];
  // "You could have taken it" is only true when the better move takes. A quiet
  // move or a check that wins something is another thing to look for.
  return kind === "missed_capture" && !reason.line[0]?.includes("x") ? "missed_attack" : kind;
}

export { plainReasons } from "./reasons-engine.js";
export { TELLING, meritsOfBoth, type Merit } from "./reasons-merit.js";
export { balanceOf, harvest } from "./reasons-balance.js";
export { alsoText, answerText, balanceText, betterText, countOf, takenBody, takenText, fallText, soonText, moveWithMerit, moveWithMerits, reasonText, stormText, runnerTip, type ReasonView } from "./reasons-text.js";
