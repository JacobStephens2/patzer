import { moveMotifs } from "./tactics.js";
import type { AnalyzedMove } from "../types.js";

// The coach's older, coarser mistake kinds. They live apart from memory.ts so
// that the habit cache (habits.ts) can store them without the two files
// importing each other.

export type MistakeKind = "allowed_mate" | "hung_piece" | "missed_mate" | "missed_win" | "missed_tactic";

/** Why a user's mistake was a mistake, from the position — or null when
 *  nothing concrete stands out (a slow positional slip). */
export function mistakeKind(m: Pick<AnalyzedMove, "fen_before" | "san" | "best_move_san" | "classification">): MistakeKind | null {
  if (!["inaccuracy", "mistake", "blunder", "miss"].includes(m.classification)) return null;
  const played = moveMotifs(m.fen_before, m.san);
  if (played?.allowsMate) return "allowed_mate";
  if (played && played.hangs.length > 0 && m.classification !== "inaccuracy") return "hung_piece";
  const best = m.best_move_san ? moveMotifs(m.fen_before, m.best_move_san) : null;
  if (best?.mate) return "missed_mate";
  if (m.classification === "miss") return "missed_win";
  if (best && (best.fork.length > 0 || best.threatensMate)) return "missed_tactic";
  return null;
}
