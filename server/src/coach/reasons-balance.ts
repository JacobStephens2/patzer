import type { Color, PieceSymbol, Square } from "chess.js";
import { PIECE, atRest, believable, playLine, type Ply } from "./reasons-board.js";
import { leadOf } from "./reasons-lines.js";
import { netCaptures } from "./story.js";
import type { PieceRef } from "./tactics.js";

// What the two lines of a mistake really differ by. "Attacks the pawn on b7"
// is half a reason when the line goes on to win that pawn: whenever material
// tells two moves apart, the text says who wins what, and by which capture.

export interface Fall {
  by: PieceRef;
  victim: PieceRef;
  /** Its place in the line: 0 is the move being compared itself. */
  at: number;
  /** Where the captures on that square come to an end. */
  end: number;
}

export interface Balance extends Fall {
  /** The side that comes out ahead, and in which of the two lines it shows. */
  winner: Color;
  role: "allowed" | "missed";
  /** A pawn that only gets there on the way: the player does not see it yet. */
  arrives: boolean;
  /** How many pawns' worth the lines are apart. */
  gap: number;
  /** What the winner has gained at the end, less what was given for it. Only
   *  when nothing hangs any more and the score knows about it. */
  won?: PieceSymbol[];
  paid?: PieceSymbol[];
  /** More material falls after this tactic. Only describe its immediate result. */
  interim?: boolean;
}

/** How far ahead of the start `side` is after each ply. */
const gains = (plies: Ply[], start: number, side: Color): number[] => plies.map((p) => (p.lead - start) * (side === "w" ? 1 : -1));

/** A capture that the stored line breaks off at may still be taken back. */
const counts = (plies: Ply[], j: number): boolean => plies[j]!.settled && !(j === plies.length - 1 && !!plies[j]!.captured);

/** Trades and captures on one square after which `side` stays at least a pawn
 *  better off, each told by
 *  the piece that was won there and not only swapped. */
function falls(plies: Ply[], start: number, side: Color, until: number): Fall[] {
  const net = gains(plies, start, side);
  const out: Fall[] = [];
  for (let i = 0; i < plies.length && i <= until; i++) {
    if (!plies[i]!.captured) continue;
    let end = i;
    while (plies[end + 1]?.captured && plies[end + 1]!.capturedOn === plies[i]!.capturedOn) end++;
    const before = i ? net[i - 1]! : 0;
    const later = net.filter((_, j) => j >= end && counts(plies, j));
    if (net[end]! - before >= 1 && later.length >= 2 && Math.min(...later) - before >= 1) {
      const worth = net[end]! - before;
      const [at, p] = plies.slice(i, end + 1).map((q, k) => [i + k, q] as const).filter(([, q]) => q.color === side)
        .sort(([, x], [, y]) => { const [m, n] = [PIECE[x.captured!], PIECE[y.captured!]]; return Number(n >= worth) - Number(m >= worth) || (m >= worth ? m - n : n - m); })[0]!;
      out.push({ by: { type: p.piece, square: p.from }, victim: { type: p.captured!, square: p.capturedOn! }, at, end });
    }
    i = end;
  }
  return out;
}

const same = (a: Fall, b: Fall): boolean => a.victim.square === b.victim.square && a.victim.type === b.victim.type;

/** What the line certainly ends with for `side`, once nothing hangs. */
function tally(plies: Ply[], start: number, side: Color, from: number, cp: number | null): Pick<Balance, "won" | "paid" | "interim"> {
  const net = gains(plies, start, side);
  const k = plies.findIndex((p, i) => i >= from && i <= from + 8 && atRest(p) && counts(plies, i) && net.every((n, j) => j <= i || !counts(plies, j) || n >= net[i]!));
  if (k < 0 || !believable(cp, start * (side === "w" ? 1 : -1), net[k]!)) return {};
  if (net.at(-1)! < net[k]! || (plies.at(-1)?.captured && !plies.at(-1)?.settled)) return {};
  const taken = (c: Color) => plies.slice(0, k + 1).filter((p) => p.color === c && p.captured).map((p) => p.captured!);
  const [won, paid] = netCaptures(taken(side), taken(side === "w" ? "b" : "w"));
  if (plies.slice(0, k + 1).some((p) => p.promotion) || !won.length || won.length + paid.length > 4) return {};
  return { won, paid, interim: net.at(-1) !== net[k] };
}

export interface BalanceInput {
  fen: string;
  played: string[];
  best: string[];
  /** Scores of the better and of the played move, for the side to move. */
  cpBefore: number | null;
  cpAfter: number | null;
}

/** The material that tells the two lines apart, or null when it does not: the
 *  lines end level, or the score does not know about the difference. */
export function balanceOf(x: BalanceInput): Balance | null {
  const [a, b] = [playLine(x.fen, x.played, 24), playLine(x.fen, x.best, 24)];
  const mover = a[0]?.color;
  if (!mover || !b.length || [...a, ...b].some((p) => p.mate) || x.cpBefore === null || x.cpAfter === null) return null;
  const foe: Color = mover === "w" ? "b" : "w";
  const start = leadOf(x.fen);
  const level = (plies: Ply[]) => gains(plies, start, mover).filter((_, i) => i > 0 && counts(plies, i)).slice(-2);
  const [la, lb] = [level(a), level(b)];
  if (la.length < 2 || lb.length < 2) return null;
  const [low, high] = [Math.max(...la), Math.min(...lb)];
  const gap = high - low;
  const far = Math.abs(x.cpBefore);
  const pawn = far >= 400 ? 12 : far >= 300 ? 25 : 40;
  if (gap < 1 || x.cpBefore - x.cpAfter < pawn * Math.min(gap, 3)) return null;
  const heavy = (l: Fall[]) => l.find((f) => PIECE[f.victim.type] >= Math.min(gap, Math.max(...l.map((m) => PIECE[m.victim.type]))));
  const side = (plies: Ply[], other: Ply[], winner: Color, role: Balance["role"], cp: number): Balance | null => {
    const also = falls(other, start, winner, other.length);
    const f = heavy(falls(plies, start, winner, 9).filter((m) => !also.some((o) => same(m, o))));
    if (!f) return null;
    // A guessed recapture can disprove a gain but cannot prove one.
    const supplied = role === "allowed" ? x.played : x.best;
    const count = tally(plies.slice(0, supplied.length), start, winner, f.end, cp);
    return { ...f, arrives: f.victim.type === "p" && plies.slice(1, f.at).some((p) => p.to === f.victim.square), winner, role, gap, ...count };
  };
  const lost = low <= -1 ? side(a, b, foe, "allowed", -x.cpAfter) : null;
  const won = high >= 1 ? side(b, a, mover, "missed", x.cpBefore) : null;
  return lost && won ? (-low > high ? lost : won) : lost ?? won;
}

/** What the first move of `line` attacks and the line then really takes. */
export function harvest(fen: string, line: string[], squares: (s: Square) => boolean): Fall | null {
  const plies = playLine(fen, line, 16);
  const first = plies[0];
  if (!first || plies.some((p) => p.mate)) return null;
  const found = falls(plies, leadOf(fen), first.color, 6).filter((f) => f.at > 0 && squares(f.victim.square)
    // It stood there when the move was made, or it is another piece's story.
    && !plies.slice(0, f.at).some((p) => p.to === f.victim.square));
  return found.sort((m, n) => PIECE[n.victim.type] - PIECE[m.victim.type] || m.at - n.at)[0] ?? null;
}
