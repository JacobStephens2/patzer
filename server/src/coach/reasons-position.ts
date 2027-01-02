import type { Color, PieceSymbol, Square } from "chess.js";
import { Board, PIECE, distance, fileOf, opposite, passFen, playLine, rankFor, rankOf, squareAt, type Ply } from "./reasons-board.js";
import type { Reason, ReasonCode, ReasonInput } from "./reasons-types.js";
import type { PieceRef } from "./tactics.js";

// Reasons for the quiet mistakes, where nothing is taken. The two lines are
// played out and the boards compared: whose king has lost its cover, whose
// pawns are weak, which piece is still at home. That gives CANDIDATES that
// are true of the board. reasons.ts then asks the engine which of them
// carries the loss.

/** How far a line is read for a quiet reason. */
const REACH = 8;

export interface Candidate {
  reason: Reason;
  /** Rough worth in centipawns, to rank candidates. */
  weight: number;
  /** Whether the harm comes from what the move did, or from what it left undone. */
  from: "harm" | "undone" | "either";
  /** An engine question that can confirm or refute this very cause. */
  test?: "king_safety" | "castling" | "threat";
}

export interface Scene {
  input: ReasonInput;
  mover: Color;
  foe: Color;
  played: Ply;
  best: Ply;
  /** The played line and the better line, each starting with its own move. */
  a: Ply[];
  b: Ply[];
  start: Board;
  afterPlayed: Board;
  afterBest: Board;
  endPlayed: Board;
  endBest: Board;
  phase: "opening" | "middlegame" | "endgame";
}

const pieceMaterial = (b: Board): number =>
  [...b.pieces("w"), ...b.pieces("b")].reduce((n, p) => n + (p.type === "k" || p.type === "p" ? 0 : PIECE[p.type]), 0);

export function sceneOf(input: ReasonInput, reach = REACH): Scene | null {
  if (!input.bestSan) return null;
  const a = playLine(input.fen, [input.san, ...(input.replyPv ?? [])], reach + 1);
  const b = playLine(input.fen, input.bestPv?.length ? input.bestPv : [input.bestSan], reach);
  if (!a.length || !b.length || a[0]!.san === b[0]!.san) return null;
  const mover = a[0]!.color;
  const start = new Board(input.fen);
  // Compare quiet positions; half a trade says nothing about structure.
  const quiet = (l: Ply[]) => new Board(([...l].reverse().find((p) => p.settled) ?? l[0]!).after);
  const mat = pieceMaterial(start);
  const move = Number(input.fen.split(" ")[5] ?? 1);
  return {
    input, mover, foe: opposite(mover), played: a[0]!, best: b[0]!, a, b, start,
    afterPlayed: new Board(a[0]!.after), afterBest: new Board(b[0]!.after), endPlayed: quiet(a), endBest: quiet(b),
    phase: mat <= 26 ? "endgame" : move <= 12 ? "opening" : "middlegame",
  };
}

// ─── What can be read off one board ─────────────────────────────────────────

const pawns = (b: Board, c: Color): Square[] => b.pieces(c).filter((p) => p.type === "p").map((p) => p.square);
const ahead = (s: Square, t: Square, c: Color): boolean => rankFor(t, c) > rankFor(s, c);

export function isPassed(b: Board, s: Square, c: Color): boolean {
  return !pawns(b, opposite(c)).some((t) => Math.abs(fileOf(t) - fileOf(s)) <= 1 && ahead(s, t, c))
    && !pawns(b, c).some((t) => fileOf(t) === fileOf(s) && ahead(s, t, c));
}
const isIsolated = (b: Board, s: Square, c: Color): boolean => !pawns(b, c).some((t) => Math.abs(fileOf(t) - fileOf(s)) === 1);
const isDoubled = (b: Board, s: Square, c: Color): boolean => pawns(b, c).some((t) => t !== s && fileOf(t) === fileOf(s));

/** Behind its neighbours, and the square in front is guarded by an enemy pawn on a file it cannot contest. */
function isBackward(b: Board, s: Square, c: Color): boolean {
  if (isIsolated(b, s, c) || isPassed(b, s, c)) return false;
  if (pawns(b, c).some((t) => Math.abs(fileOf(t) - fileOf(s)) === 1 && rankFor(t, c) <= rankFor(s, c))) return false;
  const front = squareAt(fileOf(s), rankOf(s) + (c === "w" ? 1 : -1));
  if (!front || pawns(b, opposite(c)).some((t) => fileOf(t) === fileOf(s))) return false;
  return b.attackers(front, opposite(c)).some((t) => b.get(t)!.type === "p");
}

/** Own pawns still standing close in front of the king. */
export function shield(b: Board, c: Color): Square[] {
  const k = b.king(c);
  if (!k) return [];
  return pawns(b, c).filter((s) => Math.abs(fileOf(s) - fileOf(k)) <= 1 && rankFor(s, c) - rankFor(k, c) >= 1 && rankFor(s, c) - rankFor(k, c) <= 2);
}

export const openFile = (b: Board, f: number): boolean => ![...pawns(b, "w"), ...pawns(b, "b")].some((s) => fileOf(s) === f);
const halfOpen = (b: Board, f: number, c: Color): boolean => !pawns(b, c).some((s) => fileOf(s) === f);

const HOME: Record<Color, Partial<Record<Square, PieceSymbol>>> = {
  w: { b1: "n", g1: "n", c1: "b", f1: "b" },
  b: { b8: "n", g8: "n", c8: "b", f8: "b" },
};
export function atHome(b: Board, c: Color): PieceRef[] {
  return b.pieces(c).filter((p) => HOME[c][p.square] === p.type);
}

/** Squares a piece can really use: not its own men, not where a pawn takes it. */
export function scope(b: Board, s: Square): number {
  const c = b.get(s);
  if (!c) return 0;
  const foe = opposite(c.color);
  return b.attacks(s).filter((t) => b.get(t)?.color !== c.color && !b.attackers(t, foe).some((x) => b.get(x)!.type === "p")).length;
}

/** Every square the piece can go to, safe or not: what "can reach" says. */
export const reaches = (b: Board, s: Square): number => b.attacks(s).filter((t) => b.get(t)?.color !== b.get(s)!.color).length;

const hasPair = (b: Board, c: Color): boolean => b.pieces(c).filter((p) => p.type === "b").length >= 2;
const rights = (fen: string, c: Color): string => (fen.split(" ")[2] ?? "-").replace(c === "w" ? /[^KQ]/g : /[^kq]/g, "");
const hasQueen = (b: Board, c: Color): boolean => b.pieces(c).some((p) => p.type === "q");
const castles = (p: Ply): boolean => p.san.startsWith("O-O");
const CENTER: Square[] = ["d4", "e4", "d5", "e5"];

/** Whether a pawn of `c` could ever chase a piece off `s`. */
function canChase(b: Board, s: Square, c: Color): boolean {
  return pawns(b, c).some((t) => Math.abs(fileOf(t) - fileOf(s)) === 1 && rankFor(t, c) < rankFor(s, c));
}

// ─── Candidates ─────────────────────────────────────────────────────────────

/** `far` reads weak pawns that only show later in the line. */
export function candidates(s: Scene, far = false): Candidate[] {
  const out: Candidate[] = [];
  const { mover, foe, played, best, a, b, start, afterPlayed, afterBest, endPlayed, endBest, phase } = s;
  const foeQueen = hasQueen(start, foe);
  const add = (
    code: ReasonCode, role: Reason["role"], weight: number, from: Candidate["from"],
    d: { pieces?: PieceRef[]; squares?: Square[]; by?: PieceRef; upto?: number; at?: number; test?: Candidate["test"]; behind?: boolean } = {},
  ) => {
    // `upto` counts plies of the line (the played line without the played move).
    const line = role === "allowed" ? a.slice(1, 1 + (d.upto ?? 0)) : b.slice(0, d.upto ?? 1);
    out.push({
      reason: {
        code, role, pieces: d.pieces ?? [], squares: d.squares ?? [], line: line.map((p) => p.san), gain: 0, mover,
        proof: line.length > 1 || (role === "allowed" && line.length) ? "line" : "static",
        ...(d.by ? { by: d.by } : {}), ...(d.at !== undefined ? { at: d.at } : {}), ...(d.behind ? { uneven: true } : {}),
      },
      weight, from, ...(d.test ? { test: d.test } : {}),
    });
  };
  const movedTo: PieceRef = { type: played.promotion ?? played.piece, square: played.to };
  const bestTo: PieceRef = { type: best.promotion ?? best.piece, square: best.to };
  const king = (board: Board, c: Color): PieceRef => ({ type: "k", square: board.king(c)! });

  // ── King ──
  const had = rights(played.before, mover);
  if (foeQueen && phase !== "endgame") {
    if (had && !rights(played.after, mover) && !castles(played) && !best.san.startsWith("K")) {
      add("lost_castling", "allowed", played.piece === "k" ? 90 : 50, "harm", { pieces: [king(afterPlayed, mover)], test: "castling" });
    } else if (had && rights(played.after, mover)) {
      const i = a.findIndex((p, j) => j > 0 && j <= 5 && p.color === mover && p.piece === "k");
      const keeps = !b.slice(0, 6).some((p) => p.color === mover && p.piece === "k" && !castles(p));
      // The king has to be driven: a king move of its own free will, moves later, is
      // the engine's taste and no cost of this move.
      if (i > 0 && !castles(a[i]!) && keeps && (a[i - 1]!.check || a[i]!.captured)) {
        add("lost_castling", "allowed", 80, "either", { pieces: [{ type: "k", square: a[i]!.from }], upto: i, at: i - 1 });
      }
    }
    if (castles(best) && !castles(played)) add("king_in_center", "missed", 75, "undone", { pieces: [king(start, mover)], squares: [best.to] });
  }
  if (foeQueen && phase !== "endgame") {
    const k = start.king(mover)!;
    const nearKing = Math.abs(fileOf(played.from) - fileOf(k)) <= 1 && rankFor(k, mover) <= 1 && rankFor(played.from, mover) <= 3;
    const wing = fileOf(k) >= 5 || fileOf(k) <= 2;
    if (played.piece === "p" && nearKing && wing && rankFor(played.from, mover) > rankFor(k, mover)) {
      add("king_exposed", "allowed", 70, "harm", { pieces: [king(start, mover), { type: "p", square: played.to }], squares: [played.from], test: "king_safety" });
    } else if (played.piece === "k" && !castles(played) && shield(afterPlayed, mover).length < shield(start, mover).length) {
      add("king_exposed", "allowed", 70, "harm", { pieces: [king(afterPlayed, mover)], squares: [played.from] });
    }
    // Cover that is gone by the end of one line and still there in the other.
    // A king still in the middle with its castling ahead of it has no cover yet.
    const lostCover = (c: Color, x: Board, y: Board) => {
      const f = fileOf(start.king(c)!);
      // The pawn on the king's own file counts twice: without it that file is a road to the king.
      const cover = (z: Board) => shield(z, c).length + (shield(z, c).some((q) => fileOf(q) === fileOf(z.king(c)!)) ? 1 : 0);
      return (f >= 3 && f <= 4 && rights(played.before, c)) ? 0 : cover(y) - cover(x);
    };
    if (hasQueen(endPlayed, foe) && endPlayed.king(mover) === endBest.king(mover) && lostCover(mover, endPlayed, endBest) >= 1 && out.every((c) => c.reason.code !== "king_exposed")) {
      const gone = shield(endBest, mover).find((q) => !shield(endPlayed, mover).includes(q))!;
      // Only when it was taken, or had to leave to take back: a pawn the player
      // chose to push is not cover the opponent broke.
      const i = a.findIndex((p, j) => j > 0 && broke(p, gone));
      // The king must be behind that pawn when it goes, not castle there later.
      if (i > 0 && i <= 6 && new Board(a[i]!.before).king(mover) === endPlayed.king(mover)) add("king_exposed", "allowed", 45 * lostCover(mover, endPlayed, endBest), "either", { pieces: [king(endPlayed, mover)], squares: [gone], upto: i, at: i - 1 });
    }
    if (hasQueen(endBest, mover) && endPlayed.king(foe) === endBest.king(foe) && lostCover(foe, endBest, endPlayed) >= 1) {
      const gone = shield(endPlayed, foe).find((q) => !shield(endBest, foe).includes(q))!;
      const i = b.findIndex((p) => broke(p, gone));
      if (i >= 0 && i <= 4 && new Board(b[i]!.before).king(foe) === endBest.king(foe)) add("king_exposed", "missed", 45 * lostCover(foe, endBest, endPlayed), "undone", { pieces: [king(endBest, foe)], squares: [gone], upto: i + 1, at: i });
    }
  }

  if (foeQueen) {
    // A check or capture pulls the king out in front of its own pawns.
    const i = a.findIndex((p, j) => j > 0 && j <= 5 && p.color === mover && p.piece === "k" && rankFor(p.to, mover) > rankFor(p.from, mover) && a[j - 1]!.check);
    // g2 or b2 next to the pawns is still home: only the middle files are open.
    if (i > 0 && phase !== "endgame" && (rankFor(a[i]!.to, mover) >= 2 || (fileOf(a[i]!.to) >= 2 && fileOf(a[i]!.to) <= 5)) && rankFor(endPlayed.king(mover)!, mover) >= 1 && rankFor(endBest.king(mover)!, mover) === 0) {
      add("king_dragged_out", "allowed", 100, "either", { pieces: [{ type: "k", square: a[i]!.from }], squares: [a[i]!.to], upto: i, at: i - 1 });
    }
  }
  {
    // A king with no way off the back rank, and heavy pieces that can get there.
    const k = start.king(mover)!;
    const shut = (x: Board) => rankFor(k, mover) === 0 && x.moves(k).every((q) => rankFor(q, mover) === 0);
    const heavy = start.pieces(foe).some((p) => (p.type === "r" || p.type === "q"));
    // A pawn that charges two squares has other plans than giving the king air.
    // One that attacks a piece on its way is played for that.
    const chases = start.pieces(foe).some((p) => p.type !== "p" && afterBest.attackers(p.square, mover).includes(best.to));
    if (best.piece === "p" && !best.captured && !chases && Math.abs(rankOf(best.to) - rankOf(best.from)) === 1 && heavy && (fileOf(k) >= 5 || fileOf(k) <= 2) && Math.abs(fileOf(best.from) - fileOf(k)) <= 1 && shut(start) && !shut(afterBest) && shut(afterPlayed)) {
      add("escape_square", "missed", 65, "undone", { pieces: [king(start, mover), { type: "p", square: best.from }], squares: [best.to] });
    }
  }

  // ── Trades ──
  const gaveBishop = (l: Ply[]) => l.findIndex((p, i) => i <= 3 && ((p.color === mover && p.piece === "b" && p.captured === "n") || (p.color === foe && p.captured === "b" && p.piece === "n")));
  if (hasPair(start, mover) && !hasPair(endPlayed, mover) && hasPair(endBest, mover)) {
    const i = gaveBishop(a);
    if (i >= 0) add("bishop_pair", "allowed", hasPair(endPlayed, foe) ? 60 : 45, "either", { pieces: [{ type: "b", square: i === 0 ? played.from : a[i]!.color === mover ? a[i]!.from : a[i]!.capturedOn! }], upto: i, at: Math.max(0, i - 1) });
  } else if (hasPair(start, foe) && hasPair(endPlayed, foe) && !hasPair(endBest, foe)) {
    const i = b.findIndex((p, j) => j <= 2 && p.color === mover && p.piece === "n" && p.captured === "b");
    if (i >= 0) add("bishop_pair", "missed", 45, "undone", { pieces: [{ type: "b", square: b[i]!.capturedOn! }], by: { type: "n", square: b[i]!.from }, upto: i + 1, at: i });
  }
  // The same kind of piece leaves the board on both sides, in one line only.
  const swap = (l: Ply[]): { type: PieceSymbol; i: number; square: Square } | null => {
    for (let i = 0; i <= 2 && i + 1 < l.length; i++) {
      const x = l[i]!;
      const y = l[i + 1]!;
      if (i > 0 && l[i - 1]!.captured && l[i - 1]!.to === x.to) continue;
      if (!x.captured || x.captured === "p" || y.capturedOn !== x.to || !y.captured) continue;
      // Exchanging two nominally equal pieces can be just the middle
      // of a longer sequence, e.g. a rook, a queen and a second rook.
      if (l[i + 2]?.capturedOn === x.to || l[i + 2]?.check && l[i + 3]?.capturedOn === x.to) continue;
      if (PIECE[y.captured] === PIECE[x.captured]) return { type: x.captured, i, square: x.to };
    }
    return null;
  };
  const sa = swap(a);
  const sb = swap(b);
  // Counted once the trade is over: a piece still to be taken back is no lead.
  const leadAfter = (p: Ply) => (mover === "w" ? p.lead : -p.lead);
  const short = !!sa && leadAfter(a[sa.i + 1]!) <= -2;
  const upBest = !!sb && leadAfter(b[sb.i + 1]!) >= 2;
  const count = (x: Board, t: PieceSymbol) => x.pieces(mover).filter((p) => p.type === t).length + x.pieces(foe).filter((p) => p.type === t).length;
  if (sa && (!sb || PIECE[sb.type] < PIECE[sa.type]) && count(endPlayed, sa.type) < count(endBest, sa.type)) {
    add("bad_trade", "allowed", (short ? 60 : 35) + (sa.type === "q" ? 25 : 0), "either", { pieces: [{ type: sa.type, square: sa.square }], squares: [sa.square], behind: short, upto: sa.i + 1, at: Math.max(0, sa.i - 1) });
  }
  if (sb && (!sa || PIECE[sa.type] < PIECE[sb.type]) && count(endBest, sb.type) < count(endPlayed, sb.type)) {
    add("missed_trade", "missed", (upBest ? 60 : 35) + (sb.type === "q" ? 20 : 0), "undone", { pieces: [{ type: sb.type, square: sb.square }], squares: [sb.square], behind: upBest, upto: sb.i + 2, at: sb.i });
  }

  // ── Time ──
  // The reply hits a piece, and that piece has to move again at once.
  const kicked = (l: Ply[], i: number): PieceRef | null => {
    const hit = l[i];
    const run = l[i + 1];
    if (!hit || !run || run.captured || hit.check || castles(run)) return null;
    const x = new Board(hit.after);
    const p = x.get(run.from);
    if (!p || p.type === "k" || p.type === "p") return null;
    const was = new Board(hit.before);
    return x.attacks(hit.to).includes(run.from) && x.exchange(hit.to, run.from) > 0 && was.bestExchange(run.from, hit.color) <= 0
      ? { type: p.type, square: run.from } : null;
  };
  const ka = kicked(a, 1);
  if (ka) add("driven_back", "allowed", ka.square === played.to ? 60 : 40, ka.square === played.to ? "either" : "either", { pieces: [ka], by: { type: a[1]!.promotion ?? a[1]!.piece, square: a[1]!.to }, squares: [a[2]!.to], upto: 2, at: 0 });
  const kb = kicked(b, 0);
  if (kb) add("driven_back", "missed", 50, "undone", { pieces: [kb], by: bestTo, squares: [b[1]!.to], upto: 2, at: 0 });

  // ── Opening ──
  if (phase === "opening") {
    const home = atHome(start, mover);
    const develops = home.some((p) => p.square === best.from);
    const repeats = !["p", "k"].includes(played.piece) && HOME[mover][played.from] !== played.piece && rankFor(played.from, mover) > 0 && !played.captured;
    if (develops && atHome(afterPlayed, mover).length > atHome(afterBest, mover).length) {
      add("undeveloped", "missed", 45, "undone", { pieces: [{ type: best.piece, square: best.from }], squares: [best.to] });
    }
    if (repeats && atHome(afterPlayed, mover).some((p) => p.square !== played.to) && home.length >= (HOME[mover][played.to] === played.piece ? 1 : 2) && !start.attackers(played.from, foe).length) {
      // Back to the square it came from: two moves for nothing.
      add("lost_tempo", "allowed", HOME[mover][played.to] === played.piece ? 80 : 50, "either", { pieces: [{ type: played.piece, square: played.to }, ...atHome(afterPlayed, mover).filter((p) => p.square !== played.to).slice(0, 2)], squares: [played.from] });
    }
    if (best.piece === "p" && !best.captured && (CENTER.includes(best.to) || ((best.to === "c4" || best.to === "c5" || best.to === "f4" || best.to === "f5") && afterBest.attacks(best.to).some((q) => CENTER.includes(q) && start.get(q)?.color === foe)))
      && !(played.piece === "p" && CENTER.includes(played.to))) {
      add("center", "missed", 50, "undone", { pieces: [{ type: "p", square: best.from }], squares: [best.to] });
    }
  }

  // A piece asleep at home costs more, not less, once the opening is over.
  if (phase !== "opening" && HOME[mover][best.from] === best.piece && HOME[mover][played.from] !== played.piece && !best.captured && afterBest.bestExchange(best.to, foe) <= 0) {
    add("undeveloped", "missed", 55, "undone", { pieces: [{ type: best.piece, square: best.from }], squares: [best.to] });
  }
  {
    // The f-pawn stands on the best square of its own knight, next to the king.
    const third = mover === "w" ? "f3" : "f6";
    const knight = mover === "w" ? "g1" : "g8";
    if (phase === "opening" && played.piece === "p" && played.to === third && !played.captured && start.get(knight)?.type === "n" && start.get(knight)?.color === mover) {
      add("blocked_piece", "allowed", 60, "harm", { pieces: [movedTo, { type: "n", square: knight }] });
    }
  }

  // A pawn that shuts in its own bishop, which the better move still lets out.
  if (played.piece === "p" && phase === "opening") {
    const bishop = atHome(afterPlayed, mover).find((p) => p.type === "b" && scope(start, p.square) - scope(afterPlayed, p.square) >= 2 && scope(afterPlayed, p.square) <= 2);
    const out2 = bishop && (best.from === bishop.square || scope(afterBest, bishop.square) > scope(afterPlayed, bishop.square) + 1);
    if (bishop && out2) add("blocked_piece", "allowed", 55, "harm", { pieces: [movedTo, bishop] });
  }

  // ── Pawns ──
  // A pawn that was as weak before the move, on another square, is not new.
  const weakNew = (test: (x: Board, q: Square, c: Color) => boolean, x: Board, y: Board, c: Color) =>
    pawns(x, c).filter((q) => test(x, q, c)).length > pawns(y, c).filter((q) => test(y, q, c)).length
      ? pawns(x, c).filter((q) => test(x, q, c) && !(pawns(y, c).includes(q) && test(y, q, c))
        && !pawns(start, c).some((t) => fileOf(t) === fileOf(q) && test(start, t, c))) : [];
  // Doubled pawns are named together.
  const named = (code: ReasonCode, x: Board, q: Square, c: Color): PieceRef[] => {
    const mate = code === "doubled_pawns" ? pawns(x, c).find((t) => t !== q && fileOf(t) === fileOf(q)) : undefined;
    return [{ type: "p", square: q }, ...(mate ? [{ type: "p" as const, square: mate }] : [])];
  };
  const WEAK: [ReasonCode, (x: Board, q: Square, c: Color) => boolean, number][] = [["isolated_pawn", isIsolated, 32], ["doubled_pawns", isDoubled, 28], ["backward_pawn", isBackward, 30]];
  for (const [code, test, w] of WEAK) {
    const now = weakNew(test, afterPlayed, start, mover);
    const later = weakNew(test, endPlayed, endBest, mover);
    const hit = later.find((q) => now.includes(q));
    if (hit) add(code, "allowed", w + 15, "harm", { pieces: named(code, afterPlayed, hit, mover) });
    else if (later.length && pawns(endPlayed, mover).length >= pawns(endBest, mover).length) {
      const q = later[0]!;
      const i = lastPawnChange(a, q, mover);
      if (i > 0 && i <= (far ? 9 : 5)) add(code, "allowed", w, "either", { pieces: named(code, new Board(a[i]!.after), q, mover), upto: i, at: i - 1 });
    }
    const theirs = weakNew(test, endBest, endPlayed, foe);
    if (theirs.length) {
      const i = lastPawnChange(b, theirs[0]!, foe);
      if (i >= 0 && i <= (far ? 6 : 3)) add(code, "missed", w, "undone", { pieces: named(code, new Board(b[i]!.after), theirs[0]!, foe), upto: i + 1, at: i });
    }
  }
  // Free once it gets there, not only after an exchange further on.
  const passers = (x: Board, c: Color) => pawns(x, c).filter((q) => isPassed(x, q, c));
  const reach = (x: Board, c: Color) => Math.max(0, ...passers(x, c).map((q) => rankFor(q, c)));
  {
    const x = passers(endPlayed, foe).sort((p, q) => rankFor(q, foe) - rankFor(p, foe))[0];
    if (x && rankFor(x, foe) >= 3 && reach(endPlayed, foe) > reach(endBest, foe) && passers(endPlayed, foe).length >= passers(endBest, foe).length) {
      const i = a.findIndex((p, j) => j > 0 && p.to === x && p.piece === "p");
      if (i > 0 && (i <= 3 || phase === "endgame") && isPassed(new Board(a[i]!.after), x, foe)) add("passed_pawn", "allowed", 20 + 15 * rankFor(x, foe) + (phase === "endgame" ? 20 : 0), "either", { pieces: [{ type: "p", square: x }], squares: [x], upto: i, at: i - 1 });
    }
    const y = passers(endBest, mover).sort((p, q) => rankFor(q, mover) - rankFor(p, mover))[0];
    if (y && rankFor(y, mover) >= 3 && reach(endBest, mover) > reach(endPlayed, mover)) {
      const i = b.findIndex((p) => p.to === y && p.piece === "p");
      // Before the endgame a pawn that is free five moves on is not the point.
      if (i >= 0 && (i <= 2 || phase === "endgame") && isPassed(new Board(b[i]!.after), y, mover)) add("passed_pawn", "missed", 20 + 15 * rankFor(y, mover) + (phase === "endgame" ? 20 : 0), "undone", { pieces: [{ type: "p", square: y }], squares: [y], upto: i + 1, at: i });
    }
  }

  // ── Pieces ──
  const settledMinor = (l: Ply[], end: Board, other: Board, c: Color): number => l.findIndex((p, i) => {
    // Further out, a piece landing somewhere nice is an accident of the line.
    // And when it takes a piece there, the piece is the story, not the square.
    if (p.color !== c || (p.piece !== "n" && p.piece !== "b") || i > 3 || p.captured) return false;
    const r = rankFor(p.to, c);
    const f = fileOf(p.to);
    return r >= 3 && r <= 5 && f >= 1 && f <= 6 && end.get(p.to)?.type === p.piece && end.get(p.to)?.color === c
      && !(other.get(p.to)?.type === p.piece && other.get(p.to)?.color === c) && !canChase(end, p.to, opposite(c))
      && end.attackers(p.to, c).length > 0 && end.bestExchange(p.to, opposite(c)) <= 0;
  });
  if (phase !== "endgame") {
    const i = settledMinor(a, endPlayed, endBest, foe);
    if (i > 0) add("outpost", "allowed", p3(a[i]!, 45), "either", { pieces: [{ type: a[i]!.piece, square: a[i]!.from }], squares: [a[i]!.to], upto: i, at: i - 1 });
    const j = settledMinor(b, endBest, endPlayed, mover);
    if (j >= 0) add("outpost", "missed", p3(b[j]!, 45), "undone", { pieces: [{ type: b[j]!.piece, square: b[j]!.from }], squares: [b[j]!.to], upto: j + 1, at: j });
  }
  /** Where a rook that came to the seventh rank stands later, if it never left. */
  const staysOn = (l: Ply[], i: number): Square => l.slice(i + 1).reduce((at, q) => (q.from === at && rankFor(q.to, q.color) === 6 ? q.to : at), l[i]!.to);
  const rookOn = (l: Ply[], end: Board, other: Board, c: Color, seventh: boolean): number => l.findIndex((p, i) => {
    const there = seventh ? [p.to, staysOn(l, i)] : [p.to];
    if (p.color !== c || p.piece !== "r" || i > (seventh ? 5 : 1) || (p.captured && p.captured !== "p") || !there.some((s) => end.get(s)?.type === "r" && end.get(s)?.color === c)) return false;
    const has = (x: Board) => x.pieces(c).filter((q) => q.type === "r" && (seventh ? rankFor(q.square, c) === 6 : openFile(x, fileOf(q.square)))).length;
    return (seventh ? rankFor(p.to, c) === 6 && rankFor(p.from, c) !== 6 : openFile(end, fileOf(p.to)) && fileOf(p.to) !== fileOf(p.from)) && has(end) > has(other);
  });
  for (const [code, seventh, w] of [["seventh_rank", true, 60], ["open_file", false, 40]] as const) {
    // A rook that got to the same place in the other line too is no difference.
    const also = (l: Ply[], p: Ply) => l.some((q) => q.color === p.color && q.piece === "r" && (seventh ? rankFor(q.to, q.color) === 6 : fileOf(q.to) === fileOf(p.to)));
    const i = rookOn(a, endPlayed, endBest, foe, seventh);
    if (i > 0 && !also(b, a[i]!)) add(code, "allowed", w, "either", { pieces: [{ type: "r", square: a[i]!.from }], squares: [a[i]!.to], upto: i, at: i - 1 });
    const j = rookOn(b, endBest, endPlayed, mover, seventh);
    if (j >= 0 && !also(a, b[j]!)) add(code, "missed", w, "undone", { pieces: [{ type: "r", square: b[j]!.from }], squares: [b[j]!.to], upto: j + 1, at: j });
  }
  // The moved piece stands in the way of its own men.
  if (played.piece !== "p" && !played.captured) {
    const front = squareAt(fileOf(played.to), rankOf(played.to) + (mover === "w" ? -1 : 1));
    const pawn = front ? start.get(front) : null;
    if (front && pawn?.type === "p" && pawn.color === mover && rankFor(front, mover) === 1 && (fileOf(front) === 3 || fileOf(front) === 4)) {
      const shut = atHome(afterPlayed, mover).find((p) => p.type === "b" && afterPlayed.moves(p.square).length === 0 && Math.abs(fileOf(p.square) - fileOf(front)) === 1);
      add("blocked_piece", "allowed", shut ? 55 : 40, "harm", { pieces: [movedTo, { type: "p", square: front }, ...(shut ? [shut] : [])] });
    }
  }
  if (played.piece !== "p" && played.piece !== "k") {
    // Shut in: it is still on the board at the end, but it can never leave. A
    // piece that stands well guarded has a safe square: its own.
    const i = a.findIndex((p, j) => j > 0 && j <= 4 && p.color === foe && !p.check && (() => {
      const x = new Board(p.after);
      return x.get(played.to)?.type === played.piece && x.get(played.to)?.color === mover && x.safeMoves(played.to).length === 0 && x.bestExchange(played.to, foe) > 0;
    })());
    if (i > 0 && rankFor(played.to, mover) >= 4 && !b.some((p) => p.to === played.to && p.color === mover) && endPlayed.get(played.to)?.color === mover) {
      add("trapped_piece", "allowed", 100, "harm", { pieces: [movedTo], upto: i, at: i - 1, by: { type: a[i]!.piece, square: a[i]!.to } });
    }
  }
  if (["n", "b", "r", "q"].includes(played.piece)) {
    const same = best.from === played.from;
    const here = scope(afterPlayed, played.to);
    if (same) {
      const there = scope(afterBest, best.to);
      if (there - here >= 2 && reaches(afterBest, best.to) > reaches(afterPlayed, played.to)) add("passive_piece", "allowed", 25 + 6 * (there - here), "either", { pieces: [movedTo], squares: [best.to] });
    } else if (scope(start, played.from) - here >= 3 && !played.captured && reaches(start, played.from) > reaches(afterPlayed, played.to)) {
      add("passive_piece", "allowed", 20 + 6 * (scope(start, played.from) - here), "harm", { pieces: [movedTo], squares: [played.from] });
    }
  }
  if (["n", "b", "r"].includes(best.piece) && best.from !== played.from && !best.captured && phase !== "opening") {
    const up = scope(afterBest, best.to) - scope(start, best.from);
    if (up >= 3 && reaches(afterBest, best.to) > reaches(start, best.from)) add("passive_piece", "missed", 20 + 6 * up, "undone", { pieces: [{ type: best.piece, square: best.from }], squares: [best.to] });
  }

  // ── Endgame ──
  if (phase === "endgame") {
    if (best.piece === "k" && !best.captured && !start.inCheck(mover)) {
      const goals = [...pawns(start, "w"), ...pawns(start, "b")];
      const toCenter = (q: Square) => Math.min(...CENTER.map((c) => distance(q, c)));
      const now = afterPlayed.king(mover)!;
      const near = (q: Square) => goals.reduce((n, g) => n + distance(q, g), 0) / Math.max(1, goals.length) + toCenter(q);
      if (kingsOpposed(best.to, start.king(foe)!) && pieceMaterial(start) === 0 && !kingsOpposed(now, start.king(foe)!)) {
        add("opposition", "missed", 90, "either", { pieces: [king(start, mover), king(start, foe)], squares: [best.to] });
      } else if (near(best.to) < near(now) && toCenter(best.to) <= toCenter(now)) {
        add("king_activity", "missed", 60, "either", { pieces: [king(start, mover)], squares: [best.to] });
      }
    }
    if (best.piece === "r") {
      for (const c of [mover, foe]) {
        const q = passers(afterBest, c).find((x) => fileOf(x) === fileOf(best.to) && ahead(best.to, x, c) && afterBest.between(best.to, x)?.every((y) => !afterBest.get(y)));
        const already = q && start.pieces(mover).some((p) => p.type === "r" && fileOf(p.square) === fileOf(q) && ahead(p.square, q, c));
        if (q && !already && !(played.piece === "r" && fileOf(played.to) === fileOf(q) && ahead(played.to, q, c))) {
          add("rook_behind_pawn", "missed", 70, "undone", { pieces: [{ type: "r", square: best.from }, { type: "p", square: q }], squares: [best.to] });
        }
      }
    }
  }
  return out.sort((x, y) => y.weight - x.weight);
}

const broke = (p: Ply, pawn: Square): boolean => p.capturedOn === pawn || (p.from === pawn && !!p.captured);

const p3 = (p: Ply, w: number): number => (p.piece === "n" ? w + 10 : w);

/** Kings facing each other with one square between. */
const kingsOpposed = (p: Square, q: Square): boolean =>
  (fileOf(p) === fileOf(q) && Math.abs(rankOf(p) - rankOf(q)) === 2) || (rankOf(p) === rankOf(q) && Math.abs(fileOf(p) - fileOf(q)) === 2);

/** The ply that last changed the pawns around the weak pawn on `q`. */
function lastPawnChange(l: Ply[], q: Square, c: Color): number {
  for (let i = l.length - 1; i >= 0; i--) {
    const p = l[i]!;
    const own = p.color === c && p.piece === "p" && (p.to === q || Math.abs(fileOf(p.from) - fileOf(q)) <= 1);
    const taken = p.color !== c && p.captured === "p" && Math.abs(fileOf(p.capturedOn!) - fileOf(q)) <= 1;
    if (own || taken) return i;
  }
  return -1;
}

export { passFen };
