import { Chess, type Color, type PieceSymbol, type Square } from "chess.js";
import type { PieceRef } from "./tactics.js";

// A bare 64-square board for the reason detectors. chess.js is exact but
// building one verbose move list takes milliseconds, and "can this piece
// really be won?" needs hundreds of them for one mistake. This board only
// answers geometry questions (attacks, pins, exchanges); every line the coach
// shows is still played through chess.js.
//
// Counting attackers is not enough to say a piece hangs: a pinned defender
// does not defend, and a queen "attacking" a pawn guarded by a pawn threatens
// nothing. So exchanges are played out here, legal captures only.

export const PIECE: Record<PieceSymbol, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 100 };
export const opposite = (c: Color): Color => (c === "w" ? "b" : "w");

interface Cell { type: PieceSymbol; color: Color }

const FILES = "abcdefgh";
export const fileOf = (s: Square): number => s.charCodeAt(0) - 97;
export const rankOf = (s: Square): number => s.charCodeAt(1) - 49;
export const squareAt = (f: number, r: number): Square | null =>
  (f >= 0 && f < 8 && r >= 0 && r < 8 ? (`${FILES[f]}${r + 1}` as Square) : null);
/** Rank counted from the side's own back rank: 0 to 7. */
export const rankFor = (s: Square, c: Color): number => (c === "w" ? rankOf(s) : 7 - rankOf(s));
export const distance = (a: Square, b: Square): number => Math.max(Math.abs(fileOf(a) - fileOf(b)), Math.abs(rankOf(a) - rankOf(b)));

const idx = (s: Square): number => rankOf(s) * 8 + fileOf(s);
const name = (i: number): Square => `${FILES[i % 8]}${Math.floor(i / 8) + 1}` as Square;

type Step = readonly [number, number];
const DIAG: Step[] = [[1, 1], [1, -1], [-1, 1], [-1, -1]];
const LINE: Step[] = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const KNIGHT: Step[] = [[1, 2], [2, 1], [2, -1], [1, -2], [-1, -2], [-2, -1], [-2, 1], [-1, 2]];
const KING: Step[] = [...DIAG, ...LINE];

export interface Pin { square: Square; piece: PieceSymbol; by: PieceRef; to: PieceRef }

export class Board {
  private readonly cells: (Cell | null)[];

  constructor(fen: string) {
    this.cells = new Array<Cell | null>(64).fill(null);
    const rows = (fen.split(" ")[0] ?? "").split("/");
    rows.forEach((row, i) => {
      let f = 0;
      for (const ch of row) {
        if (ch >= "1" && ch <= "8") { f += Number(ch); continue; }
        const type = ch.toLowerCase() as PieceSymbol;
        this.cells[(7 - i) * 8 + f] = { type, color: ch === type ? "b" : "w" };
        f++;
      }
    });
  }

  get(s: Square): Cell | null { return this.cells[idx(s)] ?? null; }
  set(s: Square, cell: Cell | null): void { this.cells[idx(s)] = cell; }

  pieces(color: Color): PieceRef[] {
    const out: PieceRef[] = [];
    this.cells.forEach((c, i) => { if (c && c.color === color) out.push({ type: c.type, square: name(i) }); });
    return out;
  }

  king(color: Color): Square | null {
    const i = this.cells.findIndex((c) => c?.type === "k" && c.color === color);
    return i < 0 ? null : name(i);
  }

  material(color: Color): number {
    return this.cells.reduce((n, c) => n + (c && c.color === color && c.type !== "k" ? PIECE[c.type] : 0), 0);
  }

  /** Squares the piece on `s` attacks (own pieces included: it guards those). */
  attacks(s: Square): Square[] {
    const c = this.get(s);
    if (!c) return [];
    const f = fileOf(s);
    const r = rankOf(s);
    const out: Square[] = [];
    if (c.type === "p") {
      const d = c.color === "w" ? 1 : -1;
      for (const df of [-1, 1]) { const t = squareAt(f + df, r + d); if (t) out.push(t); }
      return out;
    }
    if (c.type === "n" || c.type === "k") {
      for (const [df, dr] of c.type === "n" ? KNIGHT : KING) { const t = squareAt(f + df, r + dr); if (t) out.push(t); }
      return out;
    }
    for (const [df, dr] of c.type === "b" ? DIAG : c.type === "r" ? LINE : KING) {
      for (let k = 1; ; k++) {
        const t = squareAt(f + df * k, r + dr * k);
        if (!t) break;
        out.push(t);
        if (this.get(t)) break;
      }
    }
    return out;
  }

  attackers(to: Square, color: Color): Square[] {
    return this.pieces(color).filter((p) => this.attacks(p.square).includes(to)).map((p) => p.square);
  }

  inCheck(color: Color): boolean {
    const k = this.king(color);
    return !!k && this.attackers(k, opposite(color)).length > 0;
  }

  /** Squares strictly between two squares on one line, or null when they share none. */
  between(a: Square, b: Square): Square[] | null {
    const df = fileOf(b) - fileOf(a);
    const dr = rankOf(b) - rankOf(a);
    if ((df !== 0 && dr !== 0 && Math.abs(df) !== Math.abs(dr)) || (df === 0 && dr === 0)) return null;
    const n = Math.max(Math.abs(df), Math.abs(dr));
    const out: Square[] = [];
    for (let k = 1; k < n; k++) out.push(squareAt(fileOf(a) + (df / n) * k, rankOf(a) + (dr / n) * k)!);
    return out;
  }

  /** Try a move, look at the board, and put everything back. */
  with<T>(from: Square, to: Square, look: () => T): T {
    const a = this.get(from);
    const b = this.get(to);
    this.set(from, null);
    // A pawn that arrives on the last rank is worth a queen from then on.
    this.set(to, a && a.type === "p" && rankFor(to, a.color) === 7 ? { type: "q", color: a.color } : a);
    try { return look(); } finally { this.set(from, a); this.set(to, b); }
  }

  /** Whether moving there leaves the mover's own king safe. */
  legal(from: Square, to: Square): boolean {
    const c = this.get(from);
    return !!c && this.with(from, to, () => !this.inCheck(c.color));
  }

  /** What `from` takes on `to` nets once both sides have taken back all they want. */
  exchange(from: Square, to: Square): number {
    const a = this.get(from);
    const b = this.get(to);
    if (!a) return 0;
    const promo = a.type === "p" && rankFor(to, a.color) === 7 ? PIECE.q - PIECE.p : 0;
    return (b ? PIECE[b.type] : 0) + promo - this.with(from, to, () => this.bestExchange(to, opposite(a.color)));
  }

  /** Best net result for `side` of taking on `to`; 0 when it is better not to. */
  bestExchange(to: Square, side: Color): number {
    const from = this.cheapest(to, side);
    return from ? Math.max(0, this.exchange(from, to)) : 0;
  }

  private cheapest(to: Square, side: Color): Square | null {
    return this.attackers(to, side)
      .sort((x, y) => PIECE[this.get(x)!.type] - PIECE[this.get(y)!.type])
      .find((s) => this.legal(s, to)) ?? null;
  }

  /** Pieces of `color` the other side could win right now, with what that nets, biggest first. */
  loose(color: Color): (PieceRef & { net: number })[] {
    return this.pieces(color)
      .filter((p) => p.type !== "k")
      .map((p) => ({ ...p, net: this.bestExchange(p.square, opposite(color)) }))
      .filter((p) => p.net > 0)
      .sort((a, b) => b.net - a.net || PIECE[b.type] - PIECE[a.type]);
  }

  /** The piece on `s` shields something more valuable from an enemy line piece. */
  pin(s: Square): Pin | null {
    const c = this.get(s);
    if (!c || c.type === "k") return null;
    for (const p of this.pieces(opposite(c.color))) {
      if (p.type !== "b" && p.type !== "r" && p.type !== "q") continue;
      if (!this.attacks(p.square).includes(s)) continue;
      const step: Step = [Math.sign(fileOf(s) - fileOf(p.square)), Math.sign(rankOf(s) - rankOf(p.square))];
      for (let k = 1; ; k++) {
        const t = squareAt(fileOf(s) + step[0] * k, rankOf(s) + step[1] * k);
        if (!t) break;
        const behind = this.get(t);
        if (!behind) continue;
        if (behind.color === c.color && (behind.type === "k" || (PIECE[behind.type] > PIECE[c.type] && PIECE[behind.type] > PIECE[p.type]))) {
          return { square: s, piece: c.type, by: p, to: { type: behind.type, square: t } };
        }
        break;
      }
    }
    return null;
  }

  /** Squares the piece can go to (enemy king safety of its own side respected). */
  moves(s: Square): Square[] {
    const c = this.get(s);
    if (!c) return [];
    const to = c.type === "p" ? this.pawnMoves(s, c.color) : this.attacks(s).filter((t) => this.get(t)?.color !== c.color);
    return to.filter((t) => this.legal(s, t));
  }

  private pawnMoves(s: Square, color: Color): Square[] {
    const d = color === "w" ? 1 : -1;
    const out = this.attacks(s).filter((t) => this.get(t)?.color === opposite(color));
    const one = squareAt(fileOf(s), rankOf(s) + d);
    if (one && !this.get(one)) {
      out.push(one);
      const two = squareAt(fileOf(s), rankOf(s) + 2 * d);
      if (rankFor(s, color) === 1 && two && !this.get(two)) out.push(two);
    }
    return out;
  }

  /** Squares where the piece can stand without being lost for less. */
  safeMoves(s: Square): Square[] {
    const c = this.get(s);
    if (!c) return [];
    return this.moves(s).filter((t) => {
      const taken = this.get(t);
      return this.with(s, t, () => this.bestExchange(t, opposite(c.color))) <= (taken ? PIECE[taken.type] : 0);
    });
  }
}

/** The position with the other side to move: "what if this side did nothing?".
 *  Null when that is not a legal position. */
export function passFen(fen: string): string | null {
  try {
    const c = new Chess(fen);
    if (c.inCheck()) return null;
    const parts = fen.split(" ");
    parts[1] = parts[1] === "w" ? "b" : "w";
    parts[3] = "-";
    const flipped = new Chess(parts.join(" "));
    return flipped.moves().length ? flipped.fen() : null;
  } catch {
    return null;
  }
}

export interface Ply {
  san: string;
  color: Color;
  piece: PieceSymbol;
  from: Square;
  to: Square;
  captured?: PieceSymbol;
  /** Where the captured piece stood (not `to` for en passant). */
  capturedOn?: Square;
  promotion?: PieceSymbol;
  before: string;
  after: string;
  check: boolean;
  mate: boolean;
  /** White's material lead after the move. */
  lead: number;
  /** Nothing is left hanging in the middle of an exchange. */
  settled: boolean;
  /** As `settled`, but a loose pawn elsewhere on the board does not count. */
  calm: boolean;
}

/** Nothing can be won by a capture any more, by either side: only then is it
 *  certain who has won what. */
export function atRest(p: Ply): boolean {
  if (p.mate) return true;
  if (p.check || !p.settled) return false;
  const b = new Board(p.after);
  return !b.loose("w").length && !b.loose("b").length;
}

/** As `atRest`, but a pawn may still hang on either side. */
export function pawnsLoose(p: Ply): boolean {
  if (p.mate) return true;
  if (p.check || !p.calm) return false;
  const b = new Board(p.after);
  return [...b.loose("w"), ...b.loose("b")].every((x) => x.net < 2);
}

/** Whether the engine's score supports "this side ends up `gain` pawns ahead of
 *  where it was". Material that the score knows nothing about is about to be
 *  given back. `lead` is what the side was ahead by before the line. */
export function believable(cp: number | null | undefined, lead: number, gain: number): boolean {
  if (cp === null || cp === undefined) return true;
  // "Nothing is lost" is a claim too: a piece may fall right after the line ends.
  if (gain === 0) return Math.abs(cp) >= 600 ? lead === 0 || Math.sign(cp) === Math.sign(lead) : Math.abs(cp / 100 - lead) < 2.5;
  // Far ahead or behind, scores flatten out and only the direction counts.
  if (Math.abs(cp) >= 600) return Math.sign(cp) === Math.sign(gain) || Math.sign(lead + gain) === Math.sign(cp);
  // A rook and a knight more do not add up to a score of three pawns.
  return (cp / 100 - lead) / gain >= (Math.abs(gain) >= 5 ? 0.45 : 0.25);
}

/** SAN to squares without chess.js, which writes out every legal move to read
 *  one: most of the time a reason takes went there. Null when it is not plain. */
function coordinates(fen: string, san: string): { from: Square; to: Square; promotion?: PieceSymbol } | null {
  const m = /^([KQRBN])?([a-h])?([1-8])?x?([a-h][1-8])(?:=([QRBN]))?[+#]?$/.exec(san);
  if (!m) return null;
  const b = new Board(fen);
  const color: Color = fen.split(" ")[1] === "b" ? "b" : "w";
  const type = (m[1]?.toLowerCase() ?? "p") as PieceSymbol;
  const to = m[4] as Square;
  const from = b.pieces(color).filter((p) => p.type === type && (!m[2] || p.square[0] === m[2]) && (!m[3] || p.square[1] === m[3])
    && (type === "p" ? (p.square[0] === to[0] ? b.moves(p.square).includes(to) : b.attacks(p.square).includes(to)) : b.attacks(p.square).includes(to)));
  const fits = from.length > 1 ? from.filter((p) => b.legal(p.square, to)) : from;
  return fits.length === 1 ? { from: fits[0]!.square, to, ...(m[5] ? { promotion: m[5].toLowerCase() as PieceSymbol } : {}) } : null;
}

/** Play a line. Stops at the first move that does not fit the position. A line
 *  that ends in the middle of an exchange is finished with the best taking
 *  back, or "wins a rook" would be said of a rook taken for a rook. */
export function playLine(fen: string, line: string[], max = 14): Ply[] {
  const key = `${fen}|${max}|${line.slice(0, max).join(" ")}|${line.length > max}`;
  let plies = played.get(key);
  if (!plies) {
    if (played.size >= 64) played.delete(played.keys().next().value!);
    played.set(key, plies = playOut(fen, line, max));
  }
  return [...plies];
}

/** One explanation asks for the same few lines again and again. */
const played = new Map<string, readonly Ply[]>();

function playOut(fen: string, line: string[], max: number): Ply[] {
  const out: Ply[] = [];
  let c: Chess;
  try { c = new Chess(fen); } catch { return out; }
  const play = (move: string | { from: Square; to: Square; promotion: "q" }): boolean => {
    const before = out.at(-1)?.after ?? c.fen();
    try {
      const m = c.move(typeof move === "string" ? coordinates(before, move) ?? move : move, { strict: false });
      const b = new Board(m.after);
      const check = c.inCheck();
      const mate = m.san.endsWith("#");
      const loose = check || mate ? [] : b.loose(m.color);
      out.push({
        san: m.san, color: m.color, piece: m.piece, from: m.from, to: m.to,
        ...(m.captured ? { captured: m.captured, capturedOn: m.isEnPassant() ? squareAt(fileOf(m.to), rankOf(m.from))! : m.to } : {}),
        ...(m.promotion ? { promotion: m.promotion } : {}),
        before, after: m.after, check, mate,
        lead: b.material("w") - b.material("b"),
        settled: mate || (!check && !loose.length),
        // In check, only what may be taken as an answer to the check is loose.
        calm: mate || !loose.some((p) => (p.net >= 2 || p.square === m.to)
          && (!check || b.attackers(p.square, opposite(m.color)).some((s) => b.legal(s, p.square)))),
      });
      return true;
    } catch { return false; }
  };
  for (const san of line.slice(0, max)) if (!play(san)) return out;
  if (line.length > max) return out;
  for (let i = 0; i < 3 && out.length && !out.at(-1)!.settled; i++) {
    const last = out.at(-1)!;
    const b = new Board(last.after);
    const target = b.loose(last.color)[0];
    if (!target) { last.settled = true; break; }
    const from = b.attackers(target.square, opposite(last.color))
      .filter((s) => b.legal(s, target.square)).sort((x, y) => b.exchange(y, target.square) - b.exchange(x, target.square))[0]!;
    if (!play({ from, to: target.square, promotion: "q" })) break;
  }
  return out;
}
