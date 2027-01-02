import type { Color, PieceSymbol, Square } from "chess.js";
import type { PieceRef } from "./tactics.js";

// The vocabulary for "why was this a mistake?". Kept apart from the detectors
// so the text, the habits and the detectors can all import it without cycles.

/** Every cause the coach can prove. The same code serves both roles: `fork`
 *  with role "allowed" is a fork the move let happen, with role "missed" a
 *  fork the better move would have made. */
export const REASON_CODES = [
  // Mate and material: proved by playing the engine line out.
  "mate", "back_rank", "promotion", "hanging_piece", "removes_defender", "ignored_threat", "bad_capture",
  "opens_line", "missed_recapture", "fork", "pin", "pinned_defender", "skewer", "discovered_attack",
  "defender_taken", "overloaded_defender", "trapped_piece", "material", "pawn",
  // King.
  "king_exposed", "king_dragged_out", "escape_square", "lost_castling", "king_in_center",
  // Pawns.
  "passed_pawn", "isolated_pawn", "doubled_pawns", "backward_pawn",
  // Pieces.
  "passive_piece", "blocked_piece", "driven_back", "outpost", "bishop_pair", "open_file", "seventh_rank", "bad_trade", "missed_trade", "missed_threat", "allows_threat",
  // Opening and endgame.
  "undeveloped", "lost_tempo", "center", "king_activity", "opposition", "rook_behind_pawn",
] as const;
export type ReasonCode = (typeof REASON_CODES)[number];

export interface Reason {
  code: ReasonCode;
  /** What the played move let happen, or what the better move would have done. */
  role: "allowed" | "missed";
  /** The pieces it is about, most important first (what is lost, forked, pinned…). */
  pieces: PieceRef[];
  squares: Square[];
  /** SAN moves that prove it: from the position AFTER the move (allowed), or
   *  from the position BEFORE it, starting with the better move (missed). */
  line: string[];
  /** Pawns; 0 for a reason that is not about material. */
  gain: number;
  proof: "line" | "what_if" | "static";
  /** The most of the loss this cause can carry, 0 to 1, as far as the engine
   *  was asked; absent when it was not. */
  share?: number;
  /** For `material` and `pawn`: how the winning line starts, and the capture it
   *  is about. "Wins a knight a few moves later" alone teaches nothing. */
  how?: {
    by: PieceRef; to: Square; takes?: PieceRef; check?: boolean;
    /** What the winning side attacks once that move is made. */
    hit?: { by: PieceRef; target: PieceRef };
    /** The capture that wins it, when it is not the first move. */
    falls?: { by: PieceRef; target: PieceRef; next?: true };
  };
  /** By how much the two lines differ, when both a loss and a missed gain are told. */
  gap?: number;
  /** True, but it explains less than half of what the move cost. */
  part?: true;
  /** The guard has to leave because of a check, not to take back. */
  forced?: true;
  /** Who made the mistake: texts need to know which side "you" is. */
  mover: Color;
  /** The piece that does it (the forking knight, the pinning bishop), when there is one. */
  by?: PieceRef;
  /** Where in `line` it happens (0 = its first move). Later moves are told as "a few moves later". */
  at?: number;
  /** For trades: one side is clearly ahead, which is why trading matters. */
  uneven?: boolean;
  /** Net captures of the line, biggest first: what the winning side ends up with. */
  won?: PieceSymbol[];
  /** What the winning side gave back for it. */
  paid?: PieceSymbol[];
  /** That is how the whole line ends, and not yet where the reason leaves off. */
  far?: true;
  /** The opponent could already do this before the move: it was a threat, and the move did not meet it. */
  standing?: boolean;
  /** Full moves until mate, for `mate` and `back_rank`. */
  mateIn?: number;
}

/** The player-facing groups a season plan can work on. */
export const HABIT_KINDS = [
  "left_attacked", "missed_opponent_threat", "missed_capture", "missed_attack", "missed_fork", "missed_mate", "allowed_mate", "allowed_tactic",
  "loose_piece", "bad_trade", "pawn_care", "endgame", "back_rank", "king_safety", "development", "piece_activity",
] as const;
export type HabitKind = (typeof HABIT_KINDS)[number];

export interface ReasonInput {
  /** Position before the move. */
  fen: string;
  /** The move played, SAN. */
  san: string;
  bestSan: string | null;
  /** Engine line from `fen`, SAN, starting with `bestSan`. */
  bestPv?: string[];
  /** Engine line after the played move, SAN, starting with the opponent's reply. */
  replyPv?: string[];
  /** Centipawns for the side that moved, before the move (best play) and after it. Mate = ±10000. */
  cpBefore?: number | null;
  cpAfter?: number | null;
  /** The least the move cost, in centipawns, by its classification: that comes
   *  from a deeper search than the scores here. */
  atLeast?: number;
  /** The opponent's move just before, so taking back is not told as a gain. */
  previous?: { fen: string; san: string } | null;
}
