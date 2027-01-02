import { Chess, type Color, type Square } from "chess.js";
import { Board, PIECE, distance, fileOf, opposite, passFen, playLine, rankFor, squareAt, type Ply } from "./reasons-board.js";
import { atHome, isPassed, openFile, reaches, scope, shield } from "./reasons-position.js";
import { mateInOne, type PieceRef } from "./tactics.js";

// What a move does on the board: what it attacks, saves, stops, opens. Said of
// the better move ("which stops the king from going to h3") and of the
// opponent's answer ("which leaves the rook on b2 without a safe square").
// Every merit is read off the board and checked against the engine line it
// comes from, and one that the other move has as well is dropped: it does not
// tell the two apart.

export type MeritKind =
  | "contests" | "pinned" | "threatMate" | "cuts" | "checkNext"
  | "fork" | "cages" | "kicks" | "hits" | "pins" | "saves" | "flees" | "guards" | "bars" | "pulls" | "strips" | "aims" | "eyes" | "uncastles" | "readies" | "free" | "storms" | "room" | "chases" | "presses" | "offers"
  | "castles" | "develops" | "clears" | "heads" | "seventh" | "file" | "outpost" | "nears" | "walks" | "runs" | "center" | "space" | "more";

export interface Merit {
  kind: MeritKind;
  pieces: PieceRef[];
  squares: Square[];
  /** How much it explains, 0 to 100. Below 40 it is only better than silence. */
  weight: number;
}

/** From here on a merit is worth saying next to other things. */
export const TELLING = 45;

const CENTER = ["d4", "e4", "d5", "e5"];
const LONG = ["b", "r", "q"];

const heavy = (b: Board): number => (["w", "b"] as const).reduce((n, c) => n + b.material(c) - b.pieces(c).filter((p) => p.type === "p").length, 0);

/** What `line[0]` does for the side that plays it. `taken` is where the move
 *  before it took something: taking back there is no gain. */
export function meritsOf(line: Ply[], taken: Square | null = null): Merit[] {
  const move = line[0];
  if (!move || move.mate) return [];
  const out: Merit[] = [];
  const c = move.color;
  const foe = opposite(c);
  const b0 = new Board(move.before);
  const b1 = new Board(move.after);
  const add = (kind: MeritKind, weight: number, pieces: PieceRef[] = [], squares: Square[] = []) => { out.push({ kind, weight, pieces, squares }); };
  const me: PieceRef = { type: move.promotion ?? move.piece, square: move.to };
  const next = line[1];
  const kingAt = b1.king(foe)!;
  const castles = move.san.startsWith("O-O");
  const endgame = heavy(b0) <= 26;
  // A piece that is taken back at once attacks nothing any more.
  const gone = next?.capturedOn === move.to;
  /** Whether `side` takes on that square within the next plies, and at which. */
  const falls = (s: Square, side: Color, upto: number): number => {
    let at = s;
    for (let i = 1; i < line.length && i <= upto; i++) {
      const p = line[i]!;
      if (p.color === side && p.capturedOn === at) return i;
      if (p.color !== side && p.from === at) at = p.to;
    }
    return -1;
  };

  // ── What it attacks ──
  if (!gone && !castles) {
    const seen = b1.attacks(move.to);
    const targets = b1.pieces(foe).filter((p) => p.type !== "k" && seen.includes(p.square) && b1.legal(move.to, p.square));
    // In check nothing can take back: what is attacked has to be loose after
    // the check is answered too.
    const answered = move.check && next ? new Board(next.after) : null;
    const holds = (p: PieceRef) => !answered || answered.get(p.square)?.type !== p.type || answered.get(p.square)?.color !== foe || answered.bestExchange(p.square, c) > 0;
    const real = targets.filter((p) => holds(p) && b1.exchange(move.to, p.square) > 0 && b0.bestExchange(p.square, c) <= 0)
      .sort((x, y) => PIECE[y.type] - PIECE[x.type]);
    const main = real[0];
    // In a discovered check it is another piece that attacks the king.
    const two = move.check && seen.includes(kingAt) && main && main.type !== "p" ? [{ type: "k" as const, square: kingAt }, main] : real.filter((p) => p.type !== "p" || main?.type === "p").slice(0, 2);
    const safe = b1.bestExchange(move.to, foe) <= 0;
    for (const p of targets) {
      const pin = b1.pin(p.square);
      if (safe && pin?.to.type === "k" && pin.by.square !== move.to && !b0.attacks(move.from).includes(p.square)
        && (next?.from === pin.to.square || line[2]?.capturedOn === p.square)) {
        add("pinned", 82, [p, pin.to]);
      }
    }
    if (two.length === 2 && safe) add("fork", 88, two);
    else if (main) {
      const ran = next?.from === main.square && !next.captured ? next.to : null;
      const w = main.type === "p" ? (falls(main.square, c, 7) > 0 ? 56 : 44) : safe ? 74 + PIECE[main.type] : 60;
      if (ran && main.type !== "p") add("kicks", w, [main], [ran]);
      else if (main.type === "p" && b1.attackers(main.square, foe).length) add("presses", w, [main]);
      else add("hits", w, [main]);
    }
    for (const p of targets) {
      if (real.includes(p) || b0.attackers(p.square, c).includes(move.from)) continue;
      const even = p.type !== "p" && Math.abs(PIECE[p.type] - PIECE[me.type]) < 1;
      if (even && (line[2]?.capturedOn === p.square || next?.capturedOn === move.to || (next?.from === p.square && next.captured))) { add("offers", 50, [p]); continue; }
      const near = distance(p.square, kingAt) <= 1 && !endgame;
      const taken = falls(p.square, c, 8) > 0;
      const crowd = b1.attackers(p.square, c).length >= Math.max(2, b1.attackers(p.square, foe).length);
      const solid = p.type === "p" && b1.attackers(p.square, foe).some((s) => b1.get(s)!.type === "p");
      if (near || taken || crowd) add("presses", (taken ? 52 : near ? 48 : 44) - (solid && !taken ? 12 : 0), [p]);
      else if (!solid) add("presses", 28, [p]);
    }
    if (LONG.includes(me.type)) {
      for (const p of b1.pieces(foe)) {
        const pin = p.type === "p" || p.type === "k" ? null : b1.pin(p.square);
        if (pin?.by.square === move.to && !b0.pin(p.square)) add("pins", pin.to.type === "k" ? 72 : 62, [p, pin.to]);
      }
    }
  }
  // Something else can now be taken that could not be before: a pinned guard,
  // one attacker more.
  if (!move.check && !gone) {
    const loose = b1.pieces(foe).find((p) => p.type !== "k" && !out.some((m) => m.pieces.some((q) => q.square === p.square) && m.weight > 40)
      && b0.get(p.square)?.type === p.type && (!b0.inCheck(c) || move.captured) && b0.bestExchange(p.square, c) <= 0
      // Two rooks for the queen is a trade, not a rook won.
      && b1.bestExchange(p.square, c) >= (p.type === "p" ? 1 : 2) && (p.type !== "p" || falls(p.square, c, 5) > 0));
    if (loose) add("aims", loose.type === "p" ? 58 : 72 + PIECE[loose.type], [loose]);
  }
  // An enemy piece that had a way out and has none now, and pays for it.
  for (const p of b1.pieces(foe)) {
    if (p.type === "p" || p.type === "k" || move.check || gone) continue;
    if (b1.safeMoves(p.square).length || !b0.safeMoves(p.square).length) continue;
    const i = falls(p.square, c, 10);
    const attacked = b1.bestExchange(p.square, c) > 0;
    // It may also sell itself for less, right where it stands or next door.
    // Only under attack: otherwise it was free to stay, and the sale is a sacrifice.
    const sold = !b1.attackers(p.square, c).length ? -1 : line.findIndex((q, j) => j <= 7 && q.color === foe && q.from === p.square && !!q.captured && PIECE[q.captured] < PIECE[p.type] && line[j + 1]?.capturedOn === q.to);
    // A piece that is never touched where it stands was not caged there.
    if (attacked || (i > 0 && line[i]!.to === p.square && !(line[i + 1]?.capturedOn === line[i]!.to && PIECE[line[i]!.piece] >= PIECE[p.type])) || sold > 0) add("cages", 84, [p]);
  }

  // ── What it protects ──
  const lossOf = (b: Board, s: Square) => b.bestExchange(s, foe);
  for (const p of b0.pieces(c)) {
    if (p.type === "k" || b0.inCheck(c)) continue;
    const now = p.square === move.from ? move.to : p.square;
    if (b1.get(now)?.color !== c) continue;
    // In check nothing else can be taken: what counts is how it stands after.
    const calm = move.check && next ? new Board(next.after) : b1;
    if (calm.get(now)?.color !== c) continue;
    const [was, is] = [lossOf(b0, p.square), lossOf(calm, now)];
    if (was > 0 && is <= 0) {
      // Safe has to mean that it stays, not that it goes one move later.
      const j = falls(now, foe, 5);
      if (j > 0 && !(line[j + 1]?.capturedOn === line[j]!.to && PIECE[line[j]!.piece] >= PIECE[p.type])) continue;
      const w = p.type === "p" ? (endgame && move.piece === "k" ? 65 : 50) : 70 + PIECE[p.type];
      if (p.square === move.from) add("flees", w, [{ ...p, square: move.to }]); else add("saves", w, [p]);
    } else if (now !== move.to && b1.attacks(move.to).includes(now) && b1.legal(move.to, now)
      && !b0.attacks(move.from).includes(now) && b1.attackers(now, foe).length && is <= 0) {
      add("guards", 34, [p]);
    }
  }

  // ── The other king ──
  if (!endgame && next) {
    const cover = shield(b0, foe);
    // Only a check, or a piece offered to it, pulls a king anywhere.
    if (next.piece === "k" && (move.check || next.capturedOn === move.to) && rankFor(next.to, foe) >= 2 && b1.pieces(c).some((p) => p.type === "q" || p.type === "r")) add("pulls", 74, [{ type: "k", square: next.from }], [next.to]);
    else if (cover.length && kingOnWing(kingAt)) {
      if (move.capturedOn && cover.includes(move.capturedOn)) add("strips", 58, [{ type: "k", square: kingAt }]);
      else if (move.captured && next.capturedOn === move.to && next.piece === "p" && cover.includes(next.from)) add("strips", 60, [{ type: "k", square: kingAt }]);
    }
  }

  // A king that walks off, or takes back where another piece could, gave the
  // right away itself.
  const onlyKing = () => {
    const replies = new Chess(move.after).moves({ verbose: true });
    return (move.check ? replies : replies.filter((m) => m.to === move.to)).every((m) => m.piece === "k");
  };
  if (next?.piece === "k" && !next.san.startsWith("O-O") && (move.check || next.capturedOn === move.to) && onlyKing() && b1.pieces(c).some((p) => p.type === "q") && rights(next.before, foe) && !rights(next.after, foe)) add("uncastles", 62, [{ type: "k", square: next.from }]);
  // A capture that nothing answers.
  if (move.captured && move.to !== taken && !gone && !line.slice(1, 6).some((p) => p.color === foe && p.captured)
    && b0.exchange(move.from, move.capturedOn!) >= PIECE[move.captured]) add("free", 66);
  if (!gone && !castles && minorOrMore(move.piece) && !endgame && !out.some((m) => m.pieces[0]?.type === "k")) {
    const ring = b1.attacks(kingAt).filter((s) => b1.get(s)?.color !== foe && !b1.attackers(s, foe).some((q) => b1.get(q)!.type === "p"));
    const [now, was] = [ring.filter((s) => b1.attacks(move.to).includes(s)).length, ring.filter((s) => b0.attacks(move.from).includes(s)).length];
    // "The squares next to the king" has to be more than one.
    if (now > was && now >= 2) add("eyes", 42, [{ type: "k", square: kingAt }]);
  }

  // ── Where the pieces go ──
  if (castles) add("castles", 60);
  const minor = move.piece === "n" || move.piece === "b";
  if (!castles && minor && !gone && atHome(b0, c).some((p) => p.square === move.from)) add("develops", heavy(b0) > 44 ? 46 : 42);
  if (!castles && !gone && move.piece !== "k") {
    // The next stop of the same piece says what it is going there for.
    const i = [2, 4].find((j) => line[j]?.from === move.to && line[j]!.color === c);
    const stop = i ? line[i]! : undefined;
    if (stop && !stop.captured && move.piece !== "p" && !b0.attacks(move.from).includes(stop.to)) {
      const chased = new Board(stop.before).bestExchange(move.to, foe) > 0;
      const there = new Board(stop.after);
      const good = there.bestExchange(stop.to, foe) <= 0 && rankFor(stop.to, c) >= rankFor(move.to, c);
      if (!chased && good) {
        if (stop.check && i === 2 && there.attacks(stop.to).includes(there.king(foe)!)) add("checkNext", 65, [], [stop.to]);
        else add("heads", rankFor(stop.to, c) >= 3 ? 47 : 36, [], [stop.to]);
      }
    }
    if (move.piece === "r") {
      const f = fileOf(move.to);
      // An unobstructed rook line between the king and the pawns matters
      // even if the king never tries to cross it in this variation.
      if (endgame && !move.check && b1.bestExchange(move.to, foe) <= 0) {
        const barredStep = b0.moves(kingAt).find((s) => !b0.get(s) && !b1.get(s)
          && b1.attacks(move.to).includes(s) && !b1.moves(kingAt).includes(s)
          && b1.pieces(c).some((p) => p.type === "p" && distance(s, p.square) < distance(kingAt, p.square)));
        if (barredStep) add("cuts", 62, [{ type: "k", square: kingAt }], [barredStep]);
      }
      if (openFile(b1, f) && (f !== fileOf(move.from) || !openFile(b0, f))) add("file", 48);
      if (rankFor(move.to, c) === 6 && rankFor(move.from, c) !== 6 && b1.bestExchange(move.to, foe) <= 0) add("seventh", 54);
    }
    if (minor && !move.captured && !endgame) {
      const r = rankFor(move.to, c);
      const chaser = b1.pieces(foe).some((p) => p.type === "p" && Math.abs(fileOf(p.square) - fileOf(move.to)) === 1 && rankFor(p.square, foe) < rankFor(move.to, foe));
      if (r >= 3 && r <= 5 && !chaser && b1.attackers(move.to, c).length && b1.bestExchange(move.to, foe) <= 0) add("outpost", 47);
    }
    if (move.piece !== "p" && !move.captured) {
      const up = scope(b1, move.to) - scope(b0, move.from);
      if (up >= 3 && reaches(b1, move.to) > reaches(b0, move.from)) add("more", 28 + Math.min(10, up));
    }
  }

  // ── Pawns and files ──
  if (move.piece === "p" && !gone && !move.captured) {
    const f = fileOf(kingAt);
    const beside = Math.abs(fileOf(move.to) - f) <= 1;
    // A pawn that walks up to the other king, with queens on the board.
    if (beside && kingOnWing(kingAt) && !endgame && rankFor(kingAt, foe) <= 1 && rankFor(move.to, c) >= 3 && !onOwnKingFileOrAdjacent(b0, c, move.to) && b1.pieces(c).some((p) => p.type === "q")) add("storms", rankFor(move.to, c) >= 4 ? 56 : 48, [{ type: "k", square: kingAt }]);
    // One step more and it hits a piece.
    const up = squareAt(fileOf(move.to), Number(move.to[1]) - 1 + (c === "w" ? 1 : -1));
    if (up && !b1.get(up) && b1.bestExchange(move.to, foe) <= 0) {
      const prey = b1.with(move.to, up, () => (b1.bestExchange(up, foe) > 0 ? undefined : b1.pieces(foe).find((p) => p.type !== "p" && p.type !== "k" && b1.attacks(up).includes(p.square))));
      if (prey && line.slice(1, 6).some((p) => p.to === up || p.from === prey.square)) add("chases", 47, [prey]);
    }
    // A neighbour that could have come up beside it now only comes up to be taken.
    for (const p of b1.pieces(foe)) {
      const step = p.type === "p" && Math.abs(fileOf(p.square) - fileOf(move.to)) === 1 ? squareAt(fileOf(p.square), Number(p.square[1]) - 1 + (c === "w" ? -1 : 1)) : null;
      const cost = (b: Board) => b.with(p.square, step!, () => b.bestExchange(step!, c));
      if (step && !b1.get(step) && !b0.get(step) && cost(b0) <= 0 && cost(b1) > 0) { add("bars", 41, [p], [step]); break; }
    }
    // It steps out of the way of a piece that comes out next.
    const i = [2, 4].find((j) => line[j] && line[j]!.color === c && line[j]!.piece !== "p" && !line[j]!.captured && !castlesNow(line[j]!) && b0.get(line[j]!.from)?.type === line[j]!.piece && !b0.attacks(line[j]!.from).includes(line[j]!.to) && b1.attacks(line[j]!.from).includes(line[j]!.to));
    if (i) add("room", 46, [{ type: line[i]!.piece, square: line[i]!.from }]);
  }
  if (move.piece === "p" && !move.promotion) {
    if (isPassed(b1, move.to, c) && !gone) add("runs", 30 + 6 * rankFor(move.to, c) + (endgame ? 8 : 0));
    const r = rankFor(move.to, c);
    if (CENTER.includes(move.to) && heavy(b0) > 50 && !move.captured) add("center", 44);
    else if (r >= 4 && !gone && !move.captured && b1.attackers(move.to, c).length) add("space", 30);
  }
  if (move.piece === "p" || move.captured === "p" || next?.captured === "p") {
    // A file without its own pawn, and a rook or queen that uses it soon.
    const pawnsOn = (b: Board, f: number) => b.pieces(c).filter((p) => p.type === "p" && fileOf(p.square) === f).length;
    const later = line.slice(0, 5).filter((p) => !p.captured || p.settled).at(-1);
    const b2 = later ? new Board(later.after) : b1;
    const soon = new Board((next?.capturedOn === move.to ? next : move).after);
    for (const f of new Set([fileOf(move.from), fileOf(move.to)])) {
      // Open means open: with a pawn of theirs on it nothing gets through, and
      // the pawn must be gone at once, not after five more moves.
      if (!pawnsOn(b0, f) || !openFile(b2, f) || !openFile(soon, f)) continue;
      // Only a pawn that takes its way off the file opens it: one that the
      // opponent takes there is lost, and a piece that lands there shuts it.
      if (!line.slice(0, 5).some((p) => p.color === c && p.piece === "p" && fileOf(p.from) === f && fileOf(p.to) !== f)) continue;
      const user = line.slice(2, 11).some((p) => p.color === c && (p.piece === "r" || p.piece === "q") && fileOf(p.to) === f)
        || b2.pieces(c).some((p) => p.type === "r" && fileOf(p.square) === f);
      if (user) { add("clears", 50, [], [squareAt(f, 0)!]); break; }
    }
  }

  // Taking back opens the file their own king still stands on.
  const home = fileOf(kingAt);
  if (move.captured && next?.capturedOn === move.to && next.piece === "p" && fileOf(next.from) === home && home >= 3 && home <= 4 && openFile(new Board(next.after), home)
    && line.slice(2, 11).some((p) => p.color === c && (p.piece === "r" || p.piece === "q") && fileOf(p.to) === home)) add("clears", 59, [], [squareAt(home, 0)!]);
  // A pawn that takes lets its own bishop out.
  if (move.piece === "p" && move.captured && !gone) {
    const out2 = atHome(b0, c).find((p) => p.type === "b" && b1.get(p.square)?.type === "b" && scope(b1, p.square) >= scope(b0, p.square) + 3);
    if (out2) add("room", 46, [out2]);
  }

  // ── King in the endgame ──
  if (move.piece === "k" && endgame && !castles && !b0.inCheck(c)) {
    const advance = line[2];
    if (advance?.piece === "p" && !advance.captured && b0.get(advance.from)?.color === c
      && distance(move.to, advance.from) === 1 && distance(move.to, advance.to) === 1
      && distance(move.from, advance.to) > 1) {
      add("guards", 64, [{ type: "p", square: advance.from }]);
    }
    const goal = b1.pieces(foe).filter((p) => p.type === "p" && distance(move.to, p.square) < distance(move.from, p.square))
      .sort((x, y) => Number(falls(y.square, c, 12) > 0) - Number(falls(x.square, c, 12) > 0) || distance(move.to, x.square) - distance(move.to, y.square))[0];
    if (goal && (falls(goal.square, c, 12) > 0 || distance(move.to, goal.square) <= 2)) add("nears", 50, [goal]);
    else if (rankFor(move.to, c) > rankFor(move.from, c)) add("walks", 38);
  }
  return out.sort((x, y) => y.weight - x.weight);
}

const castlesNow = (p: Ply): boolean => p.san.startsWith("O-O");
/** The pawn covers its own king: pushing it is no attack. */
const onOwnKingFileOrAdjacent = (b: Board, c: Color, s: Square): boolean => { const k = b.king(c); return !!k && Math.abs(fileOf(k) - fileOf(s)) <= 1; };
const minorOrMore = (t: string): boolean => t !== "p" && t !== "k";
const rights = (fen: string, c: Color): boolean => (c === "w" ? /[KQ]/ : /[kq]/).test(fen.split(" ")[2] ?? "");

/** A king behind its own pawns, not one that is walking about. */
const kingOnWing = (s: Square): boolean => fileOf(s) >= 5 || fileOf(s) <= 2;

const keyOf = (m: Merit): string => {
  const kind = m.kind === "kicks" ? "hits" : m.kind;
  const target = m.pieces[0];
  return [kind, target?.type, target?.square, ...m.squares].join(":");
};

/** Defenses that matter one move later. A pawn or piece can come under
 *  attack in the played line and step away before it is actually taken. */
function meetsAttack(played: Ply[], better: Ply[]): Merit[] {
  const reply = played[1];
  const best = better[0];
  if (!best || !reply || reply.check || best.check || best.mate) return [];
  const before = new Board(best.before);
  const after = new Board(best.after);
  const attacked = new Board(reply.after);
  const out: Merit[] = [];
  for (const target of before.pieces(best.color)) {
    const s = target.square;
    if (target.type === "k" || played[0]?.from === s || best.from === s || target.type === "p") continue;
    // Castling takes the rook along.
    if (after.get(s)?.type !== target.type || after.get(s)?.color !== best.color) continue;
    if (before.attacks(best.from).includes(s) || !after.attacks(best.to).includes(s) || !after.legal(best.to, s)) continue;
    if (!attacked.attacks(reply.to).includes(s) || !attacked.legal(reply.to, s) || before.bestExchange(s, reply.color) > 0) continue;
    if (attacked.exchange(reply.to, s) <= 0 && played[2]?.from !== s) continue;
    if (after.bestExchange(s, reply.color) > 0 || better.some((p) => p.capturedOn === s)) continue;
    out.push({ kind: "guards", weight: 73, pieces: [target], squares: [] });
  }
  return out;
}

/** Whether the move put a new guard on the square. Taking or blocking the
 *  attacker saves the piece there, but protects nothing. */
const guardsNow = (b0: Board, b1: Board, s: Square, c: Color): boolean => {
  const old = b0.attackers(s, c);
  return b1.attackers(s, c).some((x) => !old.includes(x));
};

/** What the better move keeps the opponent from doing, out of what the
 *  opponent does after the played one. `idle` is the opponent's line when the
 *  mover passes: a move that is in it was a real threat. */
export function barred(played: Ply[], better: Ply[], idle: Ply[]): Merit[] {
  const best = better[0];
  if (!best || !played[0]) return [];
  const mover = best.color;
  const foe = opposite(mover);
  const b0 = new Board(best.before);
  const b1 = new Board(best.after);
  const out: Merit[] = [];
  for (const i of [1, 3, 5]) {
    const r = played[i];
    if (!r) break;
    // Taking back is no plan, and neither is what happens after the better move too.
    if (r.captured && played[i - 1]!.captured && played[i - 1]!.to === r.capturedOn) continue;
    if (better.some((p) => p.color === foe && p.piece === r.piece && p.to === r.to)) continue;
    let from = r.from;
    for (let j = i - 2; j >= 1; j -= 2) if (played[j]!.to === from) from = played[j]!.from;
    if (b0.get(from)?.type !== r.piece || b0.get(from)?.color !== foe || (b1.get(from)?.color !== foe && best.capturedOn !== from)) continue;
    if (!b0.moves(from).includes(r.to) || best.check) continue;
    /** What moving there costs at once. */
    const price = (b: Board) => {
      const taken = b.get(r.to);
      return b.with(from, r.to, () => b.bestExchange(r.to, mover)) - (taken && taken.color === mover ? PIECE[taken.type] : 0);
    };
    // A pawn break can be worth a pawn in both lines. What changes is
    // which piece can meet it, e.g. a knight that now covers c4 itself.
    if (i === 1 && r.piece === "p" && !r.captured && !r.promotion && !b1.get(r.to)
      && b1.moves(from).includes(r.to) && !b0.attacks(best.from).includes(r.to)
      && b1.attacks(best.to).includes(r.to)
      && b1.with(from, r.to, () => b1.legal(best.to, r.to) && b1.exchange(best.to, r.to) >= 0)) {
      out.push({ kind: "contests", weight: 60, pieces: [{ type: "p", square: from }], squares: [r.to] });
      continue;
    }
    if (price(b0) > 0) continue;
    const stopped = best.capturedOn === from || !b1.moves(from).includes(r.to) || price(b1) > 0;
    if (!stopped) continue;
    const meant = idle.slice(0, 4).some((p) => p.color === foe && p.piece === r.piece && p.to === r.to);
    const w = best.capturedOn === from ? 43 : (meant ? 78 : i === 1 ? 56 : 40) + (r.check ? 8 : 0) - (i - 1) * 2;
    if (r.capturedOn && b1.get(r.capturedOn)?.color === mover) {
      // A piece that could only be traded needs no saving.
      const kind = guardsNow(b0, b1, r.capturedOn, mover) ? "guards" as const : price(b0) < 0 ? "saves" as const : null;
      if (kind) out.push({ kind, weight: w, pieces: [{ type: r.captured!, square: r.capturedOn }], squares: [] });
    }
    else if (!r.captured) out.push({ kind: "bars", weight: w, pieces: [{ type: r.piece, square: from }], squares: [r.to] });
  }
  return out;
}

/** A pawn that comes at the king later in the line, and does not in the other. */
export function stormLater(line: Ply[], other: Ply[]): { pawn: PieceRef; to: Square; king: PieceRef } | null {
  for (let i = 2; i <= 7 && i < line.length; i++) {
    const p = line[i]!;
    if (p.color !== line[0]!.color || p.piece !== "p" || other.some((q) => q.color === p.color && q.piece === "p" && q.to === p.to)) continue;
    const m = meritsOf(line.slice(i)).find((x) => x.kind === "storms");
    if (m) return { pawn: { type: "p", square: p.from }, to: p.to, king: m.pieces[0]! };
  }
  return null;
}

/** Of all that the better move protects, the piece that really falls after the
 *  played move is the one to name, and the others are not the point. */
function whatFalls(a: Ply[], b: Ply[], better: Merit[]): Merit[] {
  const me = b[0]?.color;
  if (!me || !a.length) return better;
  const [b0, b1] = [new Board(b[0]!.before), new Board(b[0]!.after)];
  // Taken where it stood, and not just the first half of a trade.
  const lost = (l: Ply[]) => l.slice(0, 11).filter((p, i) => p.color !== me && p.captured && p.capturedOn && b0.get(p.capturedOn)?.color === me
    && b0.get(p.capturedOn)?.type === p.captured && !l.slice(0, i).some((q) => q.to === p.capturedOn || q.from === p.capturedOn)
    && !(l[i + 1]?.capturedOn === p.to && PIECE[p.piece] >= PIECE[p.captured])).map((p) => p.capturedOn!);
  const kept = new Set(lost(b));
  const gone = lost(a).filter((s) => !kept.has(s) && b1.get(s)?.color === me);
  if (!gone.length) return better;
  const out = better.map((m) => {
    if (m.kind !== "saves" && m.kind !== "guards") return m;
    return gone.includes(m.pieces[0]!.square) ? { ...m, weight: Math.max(m.weight, 66) } : { ...m, weight: m.kind === "guards" ? Math.min(m.weight, 30) : m.weight - 12 };
  });
  for (const s of gone) {
    if (s === b[0]!.to || out.some((m) => m.pieces[0]?.square === s)) continue;
    const guard = b[0]!.to;
    if (b1.attacks(guard).includes(s) && b1.legal(guard, s) && b1.attackers(s, opposite(me)).length
      && b1.bestExchange(s, opposite(me)) <= 0) {
      out.push({ kind: "guards", weight: 66, pieces: [{ type: b0.get(s)!.type, square: s }], squares: [] });
    }
  }
  // "Protects f2" and "saves the pawn on f2" are one thing.
  return out.filter((m, i) => !((m.kind === "saves" || m.kind === "guards") && out.some((n, j) => j !== i && (n.kind === "saves" || n.kind === "guards") && n.pieces[0]!.square === m.pieces[0]!.square && (n.weight > m.weight || (n.weight === m.weight && j < i)))));
}

export interface Lines { fen: string; san: string; reply: string[]; best: string[]; /** Where the opponent's last move took something. */ taken?: Square | null; /** The opponent's line when the mover passes. */ idle?: { fen: string; line: string[] } }

/** What tells the better move and the opponent's answer apart from what
 *  happens anyway: merits of each, the strongest first. */
export function meritsOfBoth({ fen, san, reply, best, idle, taken = null }: Lines): { better: Merit[]; answer: Merit[]; storm: ReturnType<typeof stormLater> } {
  const a = playLine(fen, [san, ...reply], 14);
  const b = playLine(fen, best, 14);
  // A check protects nothing: it only puts the capture off by one move.
  const own = new Set<string>();
  // Moving an attacked piece away and protecting it where it stands both
  // save that same piece. Compare it at its original square.
  for (const merit of meritsOf(a, taken)) {
    if (a[0]!.check && (merit.kind === "saves" || merit.kind === "guards")) continue;
    own.add(keyOf(merit));
    if (merit.kind === "flees") {
      own.add(keyOf({ ...merit, kind: "saves", pieces: [{ type: a[0]!.piece, square: a[0]!.from }] }));
    }
  }
  const plans = barred(a, b, idle ? playLine(idle.fen, idle.line, 6) : []);
  const better = whatFalls(a, b, [...meetsAttack(a, b), ...plans, ...meritsOf(b, taken)].filter((m) => !own.has(keyOf(m))));
  // Castling comes next, and after the played move it does not come at all.
  const me = b[0]?.color;
  const castleIn = (l: Ply[]) => l.findIndex((p) => p.color === me && castlesNow(p));
  const soon = castleIn(b);
  // Only a piece that stood between king and rook clears the way.
  const way = soon > 0 ? (b[soon]!.san.startsWith("O-O-O") ? [1, 2, 3] : [5, 6]) : [];
  if (soon > 0 && soon <= 4 && castleIn(a) < 0 && rankFor(b[0]!.from, me!) === 0 && b[0]!.piece !== "r" && way.includes(fileOf(b[0]!.from))) better.push({ kind: "readies", weight: rights(a[0]!.after, me!) && a[0]!.piece !== "r" ? 47 : 60, pieces: [], squares: [] });
  // The same answer to both moves is not what this move allowed.
  const theirs = b.slice(1);
  const same = new Set(theirs.length ? meritsOf(theirs, b[0]!.captured ? b[0]!.to : null).map(keyOf) : []);
  // A piece of theirs that steps aside does so because it was just attacked:
  // that says what the played move did, not what is wrong with it.
  const answer = meritsOf(a.slice(1), a[0]?.captured ? a[0].to : null).filter((m) => !same.has(keyOf(m))).map((m) => (m.kind === "flees" || m.kind === "saves" ? { ...m, weight: 36 } : m));
  // The reply can force a concession without playing out the mate. Compare
  // the opponent's own turns, including the position before the reply.
  const replyMove = a[1];
  if (replyMove && !replyMove.check && b[0] && replyMove.san !== b[1]?.san) {
    const pass = passFen(replyMove.after);
    if (pass && mateInOne(new Chess(pass)) && !mateInOne(new Chess(replyMove.before)) && !mateInOne(new Chess(b[0].after))) {
      answer.push({ kind: "threatMate", weight: 96, pieces: [], squares: [] });
    }
  }
  const seen = new Set<string>();
  const once = (l: Merit[]) => l.sort((x, y) => y.weight - x.weight).filter((m) => !seen.has(keyOf(m)) && seen.add(keyOf(m)));
  const first = once(better);
  seen.clear();
  return { better: first, answer: once(answer), storm: a.length > 2 ? stormLater(a.slice(1), theirs) : null };
}
