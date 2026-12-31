import { Chess, SQUARES, type Color, type Move, type PieceSymbol, type Square } from "chess.js";
import { cpToWinPct } from "../chess/classifier.js";
import type { Audience, Classification, Language } from "../types.js";
import { getEvalStateKey, type EvalStateKey } from "./facts-utils.js";
import { sanToNatural } from "./moves.js";
import type { Reason, ReasonCode } from "./reasons-types.js";
import { netCaptures, type Story } from "./story.js";
import { hangingPieces, mateInOne, moveMotifs, VALUE, type PieceRef } from "./tactics.js";

// Everything that is proved for one answer, as data without a language: the
// boards of both lines, who moves and takes what on them, how they end, and
// what the engine and the reasons say. verify.ts looks claims up in here, so a
// claim that is not in the ledger is not shown.

/** "now": the position itself; "played": after the move that was played;
 *  "better": after the better one. */
export type Scope = "now" | "played" | "better";

export interface Side { color: Color }
export interface LedgerPiece extends PieceRef { color: Color }

export interface LedgerMove {
  scope: Scope;
  color: Color;
  piece: PieceSymbol;
  from: Square;
  to: Square;
  san: string;
  captured?: PieceSymbol;
  /** En passant: the pawn that falls is not on the square moved to. */
  fell?: Square;
  /** Takes back on the square where the other side has just taken. */
  retakes: boolean;
  /** The other side could take back at once. */
  retakable?: boolean;
  check: boolean;
  mate: boolean;
  castles: boolean;
  promotes: boolean;
  develops: boolean;
  /** Not in a line: it is what one side threatens to play. */
  threat?: boolean;
}

export type MotifKind = "fork" | "pin" | "skewer" | "discovered" | "trap" | "hangs" | "saves" | "threatens" | "threatensMate" | "stopsMate" | "stops" | "opens";
export interface Motif { kind: MotifKind; scope: Scope; color: Color; by?: PieceRef; targets: PieceRef[] }

export interface Mate { by: Color; scope: Scope; /** In how many of the mating side's moves. */ n: number; threat?: boolean }

export interface Ledger {
  /** The player's colour; null in someone else's game: then "you" is nobody. */
  player: Color | null;
  /** Who made the move the answer is about. */
  mover: Color;
  classification: Classification | null;
  playedSan: string | null;
  bestSan: string | null;
  /** Moves the engine rates close to the best one: these may be called good. */
  goodSans: Set<string>;
  boards: { scope: Scope; chess: Chess }[];
  moves: LedgerMove[];
  mates: Mate[];
  /** What each side is ahead by when a line is over, one entry per proved line. */
  net: Record<Scope, Record<Color, PieceSymbol[]>[]>;
  /** The side that comes out ahead on material, per line. */
  lead: Record<Scope, Record<Color, number> | null>;
  /** Even trades, piece by piece. */
  motifs: Motif[];
  /** The proved reasons, and which of the two lines each is about. */
  codes: Map<ReasonCode, Set<Scope>>;
  /** Engine's view for White, 0-100: before the move, after it, after the better one. */
  winPct: Partial<Record<Scope, number>>;
  numbers: Set<string>;
  /** Words that proved lines use (habits, rules of thumb), filled in by verify.ts. */
  names: string[];
}

export const other = (c: Color): Color => (c === "w" ? "b" : "w");

export function piecesOf(chess: Chess, color?: Color): LedgerPiece[] {
  return chess.board().flat().filter((p) => p !== null && (!color || p.color === color)) as LedgerPiece[];
}

function passTurn(chess: Chess): Chess | null {
  if (chess.inCheck()) return null;
  const parts = chess.fen().split(" ");
  parts[1] = other(chess.turn());
  parts[3] = "-";
  try {
    return new Chess(parts.join(" "));
  } catch {
    return null;
  }
}

function ledgerMove(m: Move, scope: Scope, before: Move | null): LedgerMove {
  const home = m.color === "w" ? "1" : "8";
  return {
    scope, color: m.color, piece: m.piece, from: m.from, to: m.to, san: m.san,
    ...(m.captured ? { captured: m.captured } : {}),
    ...(m.isEnPassant() ? { fell: `${m.to[0]}${m.from[1]}` as Square } : {}),
    retakes: !!m.captured && !!before?.captured && before.to === m.to,
    check: /[+#]$/.test(m.san), mate: m.san.endsWith("#"),
    castles: m.isKingsideCastle() || m.isQueensideCastle(), promotes: !!m.promotion,
    develops: ["n", "b", "q", "r"].includes(m.piece) && m.from[1] === home && m.to[1] !== home,
  };
}

const RAYS: [number, number, PieceSymbol][] = [
  [1, 0, "r"], [-1, 0, "r"], [0, 1, "r"], [0, -1, "r"], [1, 1, "b"], [1, -1, "b"], [-1, 1, "b"], [-1, -1, "b"],
];

/** Pins and skewers that stand on a board, by geometry: a line piece, an enemy
 *  piece in front and a second one behind it. */
function lineMotifs(chess: Chess, scope: Scope): Motif[] {
  const out: Motif[] = [];
  for (const p of piecesOf(chess)) {
    for (const [dx, dy, kind] of RAYS) {
      if (p.type !== "q" && p.type !== kind) continue;
      const seen: LedgerPiece[] = [];
      for (let x = p.square.charCodeAt(0) - 97 + dx, y = Number(p.square[1]) - 1 + dy; x >= 0 && x < 8 && y >= 0 && y < 8 && seen.length < 2; x += dx, y += dy) {
        const square = `${String.fromCharCode(97 + x)}${y + 1}` as Square;
        const hit = chess.get(square);
        if (hit) seen.push({ ...hit, square });
      }
      const [front, back] = seen;
      if (!front || !back || front.color === p.color || back.color === p.color) continue;
      const free = chess.attackers(back.square, back.color).length === 0;
      if (back.type === "k" || (VALUE[back.type] > VALUE[front.type] && (VALUE[back.type] > VALUE[p.type] || free))) {
        out.push({ kind: "pin", scope, color: p.color, by: p, targets: [front] });
      } else if (front.type === "k" || (VALUE[front.type] > VALUE[p.type] && VALUE[front.type] > VALUE[back.type] && (free || VALUE[back.type] > VALUE[p.type]))) {
        out.push({ kind: "skewer", scope, color: p.color, by: p, targets: [front, back] });
      }
    }
  }
  return out;
}

export interface LedgerInput {
  fen: string;
  player: Color | null;
  playedSan?: string | null;
  bestSan?: string | null;
  classification?: Classification | null;
  previous?: { fen: string; san: string } | null;
  /** Lines from `fen`, starting with the move itself. */
  playedLine?: string[];
  betterLine?: string[];
  /** Other lines from `fen` (alternatives, hints, follow-ups). */
  otherLines?: string[][];
  story?: { played: Story | null; better: Story | null } | null;
  reasons?: Reason[];
  /** Centipawns for White: before the move (best play) and after it. */
  cpBefore?: number | null;
  cpAfter?: number | null;
  goodSans?: string[];
  numbers?: (string | number)[];
  names?: string[];
}

export function buildLedger(input: LedgerInput): Ledger {
  const start = new Chess(input.fen);
  const mover = start.turn();
  const ledger: Ledger = {
    player: input.player, mover, classification: input.classification ?? null,
    playedSan: input.playedSan ?? null, bestSan: input.bestSan ?? null,
    goodSans: new Set([input.bestSan, ...(input.goodSans ?? [])].filter((s): s is string => !!s).map(bareSan)),
    boards: [{ scope: "now", chess: start }], moves: [], mates: [],
    net: { now: [], played: [], better: [] }, lead: { now: null, played: null, better: null },
    motifs: lineMotifs(start, "now"), codes: new Map(), winPct: {},
    numbers: new Set((input.numbers ?? []).map(String)), names: input.names ?? [],
  };
  if (input.cpBefore != null) ledger.winPct.now = ledger.winPct.better = cpToWinPct(input.cpBefore);
  if (input.cpAfter != null) ledger.winPct.played = cpToWinPct(input.cpAfter);

  let previous: Move | null = null;
  if (input.previous) {
    try {
      previous = new Chess(input.previous.fen).move(input.previous.san, { strict: false });
      ledger.moves.push(ledgerMove(previous, "now", null));
      ledger.boards.push({ scope: "now", chess: new Chess(input.previous.fen) });
    } catch { /* not a legal move there: nothing to prove from it */ }
  }

  addThreats(ledger, start, "now");
  // The board as it was, but with the hanging pieces of both sides noted.
  addHanging(ledger, start, "now");
  addLine(ledger, input.fen, input.playedLine ?? (input.playedSan ? [input.playedSan] : []), "played", previous);
  addLine(ledger, input.fen, input.betterLine ?? (input.bestSan ? [input.bestSan] : []), "better", previous);
  for (const line of input.otherLines ?? []) addLine(ledger, input.fen, line, "better", previous, true);

  for (const scope of ["played", "better"] as const) {
    const story = input.story?.[scope];
    if (story) {
      const taken: Record<Color, PieceSymbol[]> = { w: [], b: [] };
      if (previous?.captured && story.moves[0] && previous.to === story.moves[0].to) taken[previous.color].push(previous.captured);
      const board = new Chess(story.fen);
      for (const m of story.moves) {
        const played = board.move(m.san);
        if (played.captured) taken[played.color].push(played.captured);
      }
      const [w, b] = netCaptures(taken.w, taken.b);
      ledger.net[scope].push({ w, b });
      ledger.lead[scope] = story.gain;
    }
  }
  addReasons(ledger, input.reasons ?? [], input.fen);
  return ledger;
}

export const bareSan = (san: string) => san.replace(/0/g, "O").replace(/[+#]+$/, "");

function addHanging(ledger: Ledger, chess: Chess, scope: Scope) {
  for (const color of ["w", "b"] as const) {
    const targets = hangingPieces(chess, color);
    if (targets.length) ledger.motifs.push({ kind: "hangs", scope, color, targets });
  }
}

/** Mate in one for either side, as if it were their move. */
function addThreats(ledger: Ledger, chess: Chess, scope: Scope) {
  for (const side of [chess, passTurn(chess)]) {
    const san = side && mateInOne(side);
    if (!side || !san) continue;
    ledger.mates.push({ by: side.turn(), scope, n: 1, threat: true });
    const at = new Chess(side.fen());
    ledger.moves.push({ ...ledgerMove(at.move(san), scope, null), threat: true });
    ledger.boards.push({ scope, chess: at });
  }
}

/** One answer asks for the same move several times, and a follow-up asks for
 *  the moves of the answer before it. */
const seen = new Map<string, ReturnType<typeof moveMotifs>>();
function motifsOf(fen: string, san: string) {
  const key = `${fen} ${san}`;
  let motifs = seen.get(key);
  if (motifs === undefined) {
    motifs = moveMotifs(fen, san);
    if (seen.size >= 500) seen.delete(seen.keys().next().value!);
    seen.set(key, motifs);
  }
  return motifs;
}

function addLine(ledger: Ledger, fen: string, line: string[], scope: Scope, previous: Move | null, extra = false) {
  const board = new Chess(fen);
  let last = previous;
  const count: Record<Color, number> = { w: 0, b: 0 };
  for (const [ply, san] of line.entries()) {
    const at = board.fen();
    let m: Move;
    try {
      m = board.move(san, { strict: false });
    } catch {
      break;
    }
    count[m.color]++;
    ledger.moves.push({ ...ledgerMove(m, scope, last), retakable: !!m.captured && board.attackers(m.to, other(m.color)).length > 0 });
    last = m;
    const after = new Chess(board.fen());
    ledger.boards.push({ scope, chess: after });
    if (m.san.endsWith("#")) ledger.mates.push({ by: m.color, scope, n: count[m.color] });
    ledger.motifs.push(...lineMotifs(after, scope));
    if (ply < 2) {
      // Moving away can open a line for a bishop, a rook or the queen behind.
      const before = new Chess(at);
      const reach = (c: Chess, from: Square) => SQUARES.filter((sq) => c.attackers(sq, m.color).includes(from)).length;
      const freed = piecesOf(after, m.color).filter((p) => "brq".includes(p.type) && p.square !== m.to && before.get(p.square)?.type === p.type && reach(after, p.square) > reach(before, p.square) + 1);
      if (freed.length) ledger.motifs.push({ kind: "opens", scope, color: m.color, by: { type: m.piece, square: m.to }, targets: freed });
    }
    // The longer search is only worth it where the text talks: the first moves.
    if (ply > 3 || extra && ply > 1) continue;
    const motifs = motifsOf(at, m.san);
    if (!motifs) continue;
    const by = motifs.piece;
    const add = (kind: MotifKind, targets: PieceRef[], color = m.color) => { if (targets.length) ledger.motifs.push({ kind, scope, color, by, targets }); };
    add("fork", motifs.fork);
    add("saves", motifs.saves);
    add("threatens", motifs.threatens);
    if (motifs.stopsMate) { add("stopsMate", [by]); add("stops", [by]); }
    if (motifs.threatensMate) add("threatensMate", [by]);
    if (motifs.saves.length) add("stops", [by]);
    addHanging(ledger, after, scope);
    if (ply === 0) addThreats(ledger, after, scope);
  }
}

const REASON_MOTIF: Partial<Record<ReasonCode, MotifKind>> = {
  fork: "fork", pin: "pin", pinned_defender: "pin", skewer: "skewer", discovered_attack: "discovered", trapped_piece: "trap", hanging_piece: "hangs",
};

function addReasons(ledger: Ledger, reasons: Reason[], fen: string) {
  for (const r of reasons) {
    const scope: Scope = r.role === "allowed" ? "played" : "better";
    // What the move allowed is the opponent's doing, what it missed the mover's.
    const color = r.role === "allowed" ? other(r.mover) : r.mover;
    ledger.codes.set(r.code, new Set([...(ledger.codes.get(r.code) ?? []), scope]));
    const kind = REASON_MOTIF[r.code];
    if (kind) ledger.motifs.push({ kind, scope, color: kind === "hangs" ? other(color) : color, ...(r.by ? { by: r.by } : {}), targets: r.pieces });
    if (r.mateIn) ledger.mates.push({ by: color, scope, n: r.mateIn });
    if (r.won) {
      const [won, paid] = netCaptures(r.won, r.paid ?? []);
      ledger.net[scope].push(color === "w" ? { w: won, b: paid } : { w: paid, b: won });
      ledger.lead[scope] ??= color === "w" ? { w: r.gain, b: -r.gain } : { w: -r.gain, b: r.gain };
    }
    if (r.line.length) {
      const from = scope === "better" ? fen : ledger.boards.find((b) => b.scope === "played")?.chess.fen();
      if (from) try { addLine(ledger, from, r.line, scope, null, true); } catch { /* keep what is proved so far */ }
    }
  }
}

/** One more line from the starting position, found after the ledger was made. */
export function addOtherLine(ledger: Ledger, line: string[]): void {
  if (line.length) addLine(ledger, ledger.boards[0]!.chess.fen(), line, "better", null, true);
}

/** The engine's word for a side at one point, or null when it was not asked. */
export function stateOf(ledger: Ledger, color: Color, scope: Scope): EvalStateKey | null {
  const pct = ledger.winPct[scope];
  return pct === undefined ? null : getEvalStateKey(color === "w" ? pct : 100 - pct);
}

/** The moves behind a line that only exists in words ("the opponent — the
 *  knight from b8 to c6, you — …"): the legal move whose words come next. */
export function movesFromWords(text: string, fen: string, lang: Language, aud: Audience, max = 6): string[] {
  const out: string[] = [];
  const board = new Chess(fen);
  let at = 0;
  while (out.length < max) {
    const found = board.moves()
      .map((san) => ({ san, words: sanToNatural(san, board.fen(), lang, aud) }))
      .map((m) => ({ ...m, index: text.indexOf(m.words, at) }))
      .filter((m) => m.index >= 0)
      .sort((a, b) => a.index - b.index || b.words.length - a.words.length)[0];
    if (!found) break;
    out.push(found.san);
    at = found.index + found.words.length;
    board.move(found.san);
  }
  return out;
}
