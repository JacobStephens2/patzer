import { PIECE, opposite, rankFor } from "./reasons-board.js";
import type { Reason, ReasonCode, ReasonInput } from "./reasons-types.js";

// The self-check: how much of the loss does a reason account for? A sentence
// can be true of the board and still not be why the game got worse, and a
// player who reads about a passive rook after losing a queen learns nothing.

/** At most this many centipawns can hang on a quiet reason, however true it
 *  is. Rough on purpose: the point is that a bad square is not worth a piece. */
const QUIET: Partial<Record<ReasonCode, number>> = {
  king_exposed: 250, king_dragged_out: 250, king_in_center: 200, lost_castling: 150, escape_square: 60,
  // A threat that can be met costs a move, not the piece it hits.
  missed_threat: 150, allows_threat: 150,
  opposition: 1000, king_activity: 150, rook_behind_pawn: 100, seventh_rank: 150,
  driven_back: 90, blocked_piece: 100, undeveloped: 120, lost_tempo: 120, center: 70, outpost: 70, open_file: 50,
  passive_piece: 50, isolated_pawn: 50, doubled_pawns: 50, backward_pawn: 50, bishop_pair: 60, bad_trade: 150, missed_trade: 150,
};

/** Past six pawns a score says "won", and hardly how much. */
const FLAT = 600;
const even = (cp: number): number => (Math.abs(cp) <= FLAT ? cp : Math.sign(cp) * (FLAT + Math.min(900, Math.abs(cp) - FLAT) * 0.4));

/** A free pawn is worth more with every step it has made. */
const PASSER = [0, 0, 0, 40, 100, 200, 400, 800];

function mostOf(r: Reason): number {
  if (r.code !== "passed_pawn") return QUIET[r.code] ?? 100;
  return PASSER[r.squares[0] ? rankFor(r.squares[0], r.role === "allowed" ? opposite(r.mover) : r.mover) : 3] ?? 40;
}

type Scores = Pick<ReasonInput, "cpBefore" | "cpAfter" | "atLeast">;

/** What the move cost, with the flat end of the scale evened out. Null when the
 *  scores are not known. */
export function lossOf({ cpBefore, cpAfter, atLeast }: Scores): number | null {
  if (cpBefore === null || cpBefore === undefined || cpAfter === null || cpAfter === undefined) return null;
  return Math.max(1, atLeast ?? 0, even(cpBefore) - even(cpAfter));
}

/** The part of the loss the reason accounts for, 0 to 1; null when that is not known. */
export function shareOf(r: Reason, scores: Scores): number | null {
  const loss = lossOf(scores);
  if (loss === null) return null;
  if (r.gain >= PIECE.k) return 1;
  if (r.gain > 0 && r.proof === "line") {
    const gain = r.gap ?? r.gain;
    // Scores put a piece a little above the three pawns it is counted as here,
    // and a pawn well below one once the game is decided.
    const pawn = Math.max(Math.abs(scores.cpBefore!), Math.abs(scores.cpAfter!)) >= FLAT ? 60 : gain >= 2 ? 140 : 100;
    return Math.min(1, (gain * pawn) / loss);
  }
  return Math.min(1, mostOf(r) / loss, r.share ?? 1);
}

/** Below this a loss is small enough for a quiet reason to stand alone. */
export const SMALL = 100;

/** Whether the reason may lead the explanation. */
export function carries(r: Reason, scores: Scores): boolean {
  const share = shareOf(r, scores);
  return share === null || lossOf(scores)! < SMALL || share >= 0.5;
}
