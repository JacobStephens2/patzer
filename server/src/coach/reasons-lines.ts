import type { Color, PieceSymbol, Square } from "chess.js";
import { Board, PIECE, atRest, believable, pawnsLoose, opposite, passFen, playLine, rankFor, type Ply } from "./reasons-board.js";
import type { Reason, ReasonInput } from "./reasons-types.js";
import { netCaptures, sameCount, wholeCount } from "./story.js";
import type { PieceRef } from "./tactics.js";

// Reasons that an engine line proves on its own: mate, and material that is
// really gone once nothing is left to take back. Two lines are compared, the
// one after the played move and the one after the better move, because a pawn
// that falls either way is not the reason this move was worse.

/** Plies read from an engine line. Further out the line is a guess. */
const HORIZON = 20;
const MATE_CP = 9000;

/** How long a material edge has to last to count as one. */
const LASTING = 4;

interface Outcome {
  plies: Ply[];
  /** Mover's material change at each ply, taken at the last quiet position so far. */
  net: number[];
  /** The side that mates in the line, if any. */
  mates: Color | null;
}

export function leadOf(fen: string): number {
  const b = new Board(fen);
  return b.material("w") - b.material("b");
}

function outcome(fen: string, line: string[], mover: Color, easy: boolean): Outcome | null {
  const plies = playLine(fen, line, HORIZON).map((p) => (easy ? { ...p, settled: p.calm } : p));
  if (!plies.some((p) => p.settled)) return null;
  const sign = mover === "w" ? 1 : -1;
  const start = leadOf(fen);
  let now = 0;
  const net = plies.map((p) => (p.settled ? (now = (p.lead - start) * sign) : now));
  // Captures added to finish an exchange are ours, not the engine's: a mate
  // among them is one that nobody has to allow.
  const last = plies.at(-1)!;
  return { plies, net, mates: last.mate && plies.length <= line.length ? last.color : null };
}

/** Where the better line is ahead in material, and by how much. The end of an
 *  engine line is its weakest part (it often stops halfway through winning the
 *  pawn back), so the edge must hold over several plies, not at the last one.
 *  `most` is what the score allows: a pawn that falls at once is still the
 *  story when the line goes on to a bigger gap the engine does not believe. */
function edge(a: number[], b: number[], most: number, lasting = LASTING): { gap: number; lost: number; won: number; until: number } | null {
  const n = Math.max(a.length, b.length);
  const at = (x: number[], i: number) => x[Math.min(i, x.length - 1)]!;
  let best: { gap: number; lost: number; won: number; until: number } | null = null;
  for (let i = 0; i < n; i++) {
    const span = Array.from({ length: lasting }, (_, k) => i + k);
    // Two plies of proof at least, unless the line is a short, forced one.
    if (n >= 8 && i + 1 >= n) break;
    const gap = Math.min(...span.map((k) => at(b, k) - at(a, k)));
    if (gap < 1 || gap > most) continue;
    const next = { gap, lost: -Math.max(...span.map((k) => at(a, k))), won: Math.min(...span.map((k) => at(b, k))), until: i + lasting };
    // A gap that shifts from one line to the other names nothing; of two equal
    // ones take the one where something is really lost or won.
    if (!best || gap > best.gap || (gap === best.gap && Math.max(best.lost, best.won) < 1 && Math.max(next.lost, next.won) >= 1)) best = next;
  }
  return best;
}

/** What the mover has gained once the line has come to an end, or null when it
 *  stops in the middle of something. Two quiet moments in a row have to agree. */
export function settledEnd(o: Pick<Outcome, "plies" | "net"> | null): number | null {
  if (!o) return null;
  const still = o.plies.map((p, i) => ({ p, net: o.net[i]! })).filter(({ p }) => p.settled);
  const [last, before] = [still.at(-1), still.at(-2)];
  if (!last || !before || last.net !== before.net) return null;
  // A check or a capture hanging in the air after that moment changes it again.
  return o.plies.length - 1 - o.plies.indexOf(last.p) <= 1 ? last.net : null;
}

/** The difference the two lines end with. What falls in the very last moves of
 *  a line has no four moves behind it, and is still what the move cost. */
function endEdge(a: Outcome | null, b: Outcome, loss: number | null, pawn: number): ReturnType<typeof edge> {
  const [x, y] = [settledEnd(a), settledEnd(b)];
  if (x === null || y === null || loss === null || y - x < 1) return null;
  // The score has to know about it, or it is given back after the line ends.
  if (loss < pawn * (y - x)) return null;
  return { gap: y - x, lost: -x, won: y, until: HORIZON + 4 };
}

/** A piece that is gone for a moment only, in a line that ends before anyone
 *  gets it back for good. Believed only when the score has collapsed too. */
function sudden(a: number[], b: number[], loss: number | null): ReturnType<typeof edge> {
  const d = loss !== null && loss >= 250 ? edge(a, b, Infinity, 2) : null;
  return d && d.gap >= 2 ? d : null;
}

/** The first quiet point from which `winner` stays at least `target` ahead. */
function proofEnd(plies: Ply[], start: number, winner: Color, target: number): number {
  const sign = winner === "w" ? 1 : -1;
  let end = -1;
  for (let i = plies.length - 1; i >= 0; i--) {
    const p = plies[i]!;
    if (!p.settled) continue;
    if ((p.lead - start) * sign < target) break;
    end = i;
  }
  return end;
}

const sum = (types: PieceSymbol[]): number => types.reduce((n, t) => n + PIECE[t], 0);

// ─── How a line wins material ───────────────────────────────────────────────

interface Mechanism { code: Reason["code"]; pieces: PieceRef[]; squares: Square[]; by?: PieceRef; at?: number; forced?: true }

/** Name how `plies` (the winner moves first) gets to the capture at `k`. */
export function mechanism(plies: Ply[], k: number): Mechanism | null {
  const hit = plies[k];
  if (!hit?.captured || !hit.capturedOn) return null;
  const winner = hit.color;
  const loser = opposite(winner);
  const victim: PieceRef = { type: hit.captured, square: hit.capturedOn };
  const attacker: PieceRef = { type: hit.piece, square: hit.from };
  if (k < 2) return null;

  // Whether the victim already stood there after ply j.
  const there = (j: number) => {
    const c = new Board(plies[j]!.after).get(victim.square);
    return c?.type === victim.type && c.color === loser && !plies.slice(j + 1, k).some((p) => p.to === victim.square || p.from === victim.square);
  };
  // Whether the capturing piece stood on its last square after ply j.
  const waited = (j: number) => !plies.slice(j + 1, k).some((p) => p.color === winner && p.to === hit.from);

  const setup = plies[k - 2]!;
  const board = new Board(setup.after);
  const reply = plies[k - 1]!;

  // Fork: the piece that takes had just attacked two things at once.
  if (setup.to === hit.from && hit.piece !== "k" && there(k - 2)) {
    const from = hit.from;
    const targets = board.pieces(loser).filter((p) => board.attacks(from).includes(p.square)
      && (p.type === "k" || board.exchange(from, p.square) > 0));
    // A pawn next to a hanging queen is no second target worth naming.
    const others = targets.filter((p) => p.square !== victim.square && (p.type !== "p" || victim.type === "p"))
      .sort((a, b) => PIECE[b.type] - PIECE[a.type]);
    if (targets.some((p) => p.square === victim.square) && others.length) {
      // Two targets on one line with one behind the other cannot both be hit,
      // so this is a real fork, not a skewer.
      return { code: "fork", at: k - 2, by: { type: setup.promotion ?? setup.piece, square: from }, pieces: [others[0]!, victim], squares: [from] };
    }
  }

  // The victim was already caught where it stood: it could only sell itself.
  if (reply.to === victim.square && reply.from !== hit.from && board.get(reply.from)?.type === victim.type && victim.type !== "p") {
    const v: PieceRef = { type: victim.type, square: reply.from };
    const pin = board.pin(v.square);
    if (pin?.to.type === "k" && pin.by.square === reply.to && setup.to === reply.to) return { code: "pin", at: k - 2, by: pin.by, pieces: [v, pin.to], squares: [] };
    if (!board.inCheck(loser) && board.bestExchange(v.square, winner) > 0 && board.safeMoves(v.square).length === 0) {
      return { code: "trapped_piece", at: k - 2, by: { type: setup.promotion ?? setup.piece, square: setup.to }, pieces: [v], squares: [] };
    }
  }

  // Skewer: a line piece hits the front piece, it steps aside, the one behind falls.
  if (there(k - 2) && ["b", "r", "q"].includes(hit.piece) && board.get(hit.from)?.type === hit.piece) {
    const way = board.between(hit.from, victim.square);
    const standing = way?.filter((s) => board.get(s)) ?? [];
    const front = standing.length === 1 ? board.get(standing[0]!) : null;
    if (front && front.color === loser && reply.from === standing[0] && board.attacks(hit.from).includes(standing[0]!)
      && PIECE[front.type] >= PIECE[victim.type] && setup.to === hit.from) {
      return { code: "skewer", at: k - 2, by: attacker, pieces: [{ type: front.type, square: standing[0]! }, victim], squares: [hit.from] };
    }
  }

  // Discovered attack: another piece stepped off the line.
  for (let j = k - 2; j >= 0; j -= 2) {
    const p = plies[j]!;
    if (!there(j) || !waited(j) || p.to === hit.from) break;
    if (!["b", "r", "q"].includes(hit.piece)) break;
    const after = new Board(p.after);
    if (after.between(hit.from, victim.square)?.includes(p.from) && after.attacks(hit.from).includes(victim.square)
      && after.exchange(hit.from, victim.square) > 0) {
      return { code: "discovered_attack", at: j, by: attacker, pieces: [victim, { type: p.promotion ?? p.piece, square: p.to }], squares: [p.from] };
    }
  }

  // One move, two threats: it hits the victim itself and opens a line on
  // another piece, so only one of the two can be saved.
  if (setup.to === hit.from && there(k - 2)) {
    for (const t of board.loose(loser)) {
      if (t.square === victim.square || PIECE[t.type] < PIECE[victim.type]) continue;
      const by = board.attackers(t.square, winner).find((s) => s !== setup.to && board.between(s, t.square)?.includes(setup.from) && board.exchange(s, t.square) > 0);
      if (by) return { code: "discovered_attack", at: k - 2, by: { type: board.get(by)!.type, square: by }, pieces: [{ type: t.type, square: t.square }, { type: setup.promotion ?? setup.piece, square: setup.to }], squares: [setup.from] };
    }
  }

  // The victim cannot run: it shields something bigger.
  if (there(k - 2)) {
    const pin = board.pin(victim.square);
    // A queen that can simply take the queen that pins her is not stuck.
    const takesPinner = pin && board.attacks(victim.square).includes(pin.by.square) && board.exchange(victim.square, pin.by.square) >= 0;
    if (pin && !takesPinner && victim.type !== "p" && (pin.to.type === "k" || pin.by.square !== hit.from)
      && board.bestExchange(victim.square, winner) > 0) {
      return { code: "pin", at: k - 2, by: pin.by, pieces: [victim, pin.to], squares: [] };
    }
  }

  // The guard was taken, or had to leave to take back.
  for (let j = k - 2; j >= 0; j -= 2) {
    const p = plies[j]!;
    const before = new Board(p.before);
    const cell = before.get(victim.square);
    if (cell?.type !== victim.type || cell.color !== loser || plies.slice(j, k).some((q) => q.to === victim.square || q.from === victim.square)) break;
    if (before.bestExchange(victim.square, winner) > 0) continue;
    if (p.captured && p.capturedOn && before.attacks(p.capturedOn).includes(victim.square) && before.legal(p.capturedOn, victim.square)) {
      return { code: "defender_taken", at: j, by: { type: p.piece, square: p.from }, pieces: [victim, { type: p.captured, square: p.capturedOn }], squares: [p.capturedOn] };
    }
    const r = plies[j + 1]!;
    if ((p.check || (p.captured && r.to === p.to)) && before.attacks(r.from).includes(victim.square) && !new Board(r.after).attacks(r.to).includes(victim.square)
      // A king that could step aside and still guard it did not have to stop.
      && !(p.check && r.to !== p.to && couldStayOn(p.after, r.from, victim.square))
      // With another guard still there, the one that left had no second job.
      && new Board(r.after).bestExchange(victim.square, winner) > 0) {
      return { ...(p.captured && r.to === p.to ? {} : { forced: true as const }), code: "overloaded_defender", at: j, by: { type: p.piece, square: p.from }, pieces: [victim, { type: r.piece, square: r.from }], squares: [p.to] };
    }
  }

  // A recapture that is not possible because the would-be recapturer is pinned to its king.
  {
    const before = new Board(hit.before);
    const cell = before.get(victim.square);
    if (cell && PIECE[hit.piece] > PIECE[victim.type]) {
      const stuck = before.attackers(victim.square, loser).map((s) => before.pin(s)).find((p) => p?.to.type === "k" && !before.legal(p.square, victim.square));
      if (stuck && before.attackers(victim.square, loser).length === 1) {
        return { code: "pinned_defender", at: k, by: stuck.by, pieces: [victim, { type: stuck.piece, square: stuck.square }], squares: [] };
      }
    }
  }

  // Trapped: attacked, and nowhere to go.
  if (victim.type !== "p" && there(k - 2) && board.bestExchange(victim.square, winner) > 0
    && !board.inCheck(loser) && board.safeMoves(victim.square).length === 0) {
    const by = board.attackers(victim.square, winner).sort((a, b) => PIECE[board.get(a)!.type] - PIECE[board.get(b)!.type])[0];
    return { code: "trapped_piece", at: k - 2, ...(by ? { by: { type: board.get(by)!.type, square: by } } : {}), pieces: [victim], squares: [] };
  }

  return null;
}

/** Why `victim` could be taken at once after the played move. */
function whyLoose(input: ReasonInput, played: Ply, hit: Ply): Mechanism {
  const victim: PieceRef = { type: hit.captured!, square: hit.capturedOn! };
  const by: PieceRef = { type: hit.piece, square: hit.from };
  const winner = hit.color;
  const base = { by, pieces: [victim], squares: [victim.square] };
  if (victim.square === played.to) {
    return played.captured
      ? { ...base, code: "bad_capture", pieces: [victim, { type: played.captured, square: played.capturedOn! }] }
      : { ...base, code: "hanging_piece" };
  }
  const before = new Board(input.fen);
  const now = before.get(victim.square);
  if (!now || now.color === winner) return { ...base, code: "hanging_piece" };
  // Another piece could take there already, but this one could not: then the
  // threat "still" there is not the one that is carried out.
  const could = before.attacks(hit.from).includes(victim.square) ? before.exchange(hit.from, victim.square) : before.bestExchange(victim.square, winner);
  if (could > 0) {
    // In check the player had no free choice, so "you ignored it" is unfair.
    return { ...base, code: before.inCheck(opposite(winner)) ? "hanging_piece" : "ignored_threat" };
  }
  const moved: PieceRef = { type: played.piece, square: played.from };
  const after = new Board(played.after);
  if (before.attacks(played.from).includes(victim.square) && !after.attacks(played.to).includes(victim.square)) {
    return { ...base, code: "removes_defender", pieces: [victim, moved] };
  }
  if (before.between(hit.from, victim.square)?.includes(played.from) && ["b", "r", "q"].includes(hit.piece)) {
    return { ...base, code: "opens_line", pieces: [victim, moved] };
  }
  return { ...base, code: "hanging_piece" };
}

/** A mate by rook or queen along the back rank, the king shut in by its own pawns. */
function isBackRank(last: Ply): boolean {
  const loser = opposite(last.color);
  const b = new Board(last.after);
  const king = b.king(loser);
  if (!king || rankFor(king, loser) !== 0 || rankFor(last.to, loser) !== 0) return false;
  const type = last.promotion ?? last.piece;
  if (type !== "r" && type !== "q") return false;
  // Every square in front must be one of its own pawns: a square the enemy
  // guards is another story, and "shut in by its own pawns" would be untrue.
  const ahead = b.attacks(king).filter((s) => rankFor(s, loser) === 1);
  return ahead.every((s) => { const c = b.get(s); return c?.color === loser && c.type === "p"; });
}

/** The back rank is only the story when the king never left it. */
function mateBy(last: Ply, plies: number, king: Square): Pick<Reason, "code" | "pieces" | "by" | "at"> {
  const pieces: PieceRef[] = [{ type: "k", square: king }];
  if (!isBackRank(last) || new Board(last.after).king(opposite(last.color)) !== king) return { code: "mate", pieces };
  return { code: "back_rank", pieces, by: { type: last.promotion ?? last.piece, square: last.to }, at: plies - 1 };
}

/** Whether the same line already worked before the move: then it was a threat all along. */
function wasStanding(input: ReasonInput, line: string[], winner: Color, gain: number): boolean {
  const pass = passFen(input.fen);
  if (!pass) return false;
  const plies = playLine(pass, line, line.length);
  // The loser's replies may no longer fit; the first two winner moves decide.
  if (plies.length < Math.min(3, line.length)) return false;
  const last = [...plies].reverse().find((p) => p.settled);
  if (!last) return false;
  return last.mate ? last.color === winner : (last.lead - leadOf(input.fen)) * (winner === "w" ? 1 : -1) >= gain;
}

function materialReason(
  input: ReasonInput, plies: Ply[], offset: number, winner: Color, role: Reason["role"], target: number, mover: Color, all: Ply[], easy = false, elsewhere = 0,
): Reason | null {
  const start = leadOf(input.fen);
  // Lead with the piece that falls first, not with the pawn that follows it
  // five moves later: the earliest quiet point with most of the gain is the story.
  const first = proofEnd(plies, start, winner, target >= 2 ? Math.max(2, Math.ceil(target * 0.6)) : target);
  if (first < offset) return null;
  // What is won is only said when it is certain: nothing left to take for
  // either side, nothing given back later in the line, and the engine's score
  // knows about it. Otherwise the reason shows how the line starts, no more.
  const sign = winner === "w" ? 1 : -1;
  const cp = role === "allowed" ? input.cpAfter : input.cpBefore;
  const forWinner = cp === null || cp === undefined ? null : winner === mover ? cp : -cp;
  // What falls after the other move as well is not what this one cost.
  const shared = Math.max(0, elsewhere);
  const holds = (j: number) => all.slice(j + 1).every((q) => !q.settled || (all[j]!.lead - q.lead) * sign < 1)
    && (all[j]!.lead - start) * sign - shared >= 1 && believable(forWinner, start * sign, (all[j]!.lead - start) * sign);
  const sure = (j: number) => atRest(all[j]!) && holds(j);
  // Loose pawns alone do not put a whole piece in doubt.
  const pieces = (j: number) => target >= 2 && pawnsLoose(all[j]!) && holds(j);
  const own = shared * 2 >= target;
  let settled = easy || own ? -1 : all.findIndex((_, j) => j >= first && sure(j));
  const rough = settled < 0 && !easy && !own;
  if (rough) settled = all.findIndex((_, j) => j >= first && pieces(j));
  const end = settled >= 0 ? settled : first;
  if (settled >= 0) plies = all;
  const gain = (plies[end]!.lead - start) * sign;
  const line = plies.slice(offset, end + 1);
  const upto = plies.slice(0, end + 1);
  const taken = (c: Color) => upto.filter((p) => p.color === c && p.captured).map((p) => p.captured!);
  let [won, paid] = netCaptures(taken(winner), taken(opposite(winner)));
  if (rough && settled >= 0) {
    // How many pawns go with it is not certain, so only the pieces are named.
    const big = (l: PieceSymbol[]) => l.filter((t) => t !== "p");
    if (sum(big(won)) - sum(big(paid)) >= 2) [won, paid] = [big(won), big(paid)];
    else settled = -1;
  }
  // The first quiet point proves the tactic. It need not be the final
  // balance if the supplied line goes on to another exchange.
  const supplied = role === "allowed" ? 1 + (input.replyPv?.length ?? 0) : input.bestPv?.length ?? 0;
  const finish = all[Math.min(supplied, all.length) - 1];
  if (finish && supplied > end + 1 && ((finish.lead - plies[end]!.lead) * sign < 0 || (finish.captured && !finish.settled))) settled = -1;
  // Who ends up with what is counted over the whole line the engine gave, and
  // left out when that is not certain or says something else.
  const whole = wholeCount(input.fen, role === "allowed" ? [input.san, ...(input.replyPv ?? [])] : input.bestPv ?? [], winner);
  const counted = settled >= 0 && whole && whole.won.length && sum(whole.won) - sum(whole.paid) >= 1 ? { won: whole.won, paid: whole.paid, ...(sameCount(whole, { won, paid }) ? {} : { far: true as const }) } : {};
  const common: Pick<Reason, "role" | "line" | "gain" | "proof" | "mover" | "won" | "paid" | "far"> = { role, line: line.map((p) => p.san), gain, proof: "line", mover, ...counted };

  // What falls at once leads, even when a pawn queens ten moves later.
  const now = line[0]!;
  if (role === "allowed" && now.captured && now.capturedOn && gain >= 2 && line.slice(1).some((p) => p.color === winner && p.promotion)) {
    // Taking back is the second half of a trade.
    const back = plies[0]!.captured && plies[0]!.to === now.capturedOn ? PIECE[plies[0]!.captured] : 0;
    const net = new Board(now.before).exchange(now.from, now.capturedOn);
    // What the played move had taken there is part of the count.
    const balance = (p: Ply, n: number) => {
      const [w, l] = netCaptures([p.captured!], [...(back ? [plies[0]!.captured!] : []), ...(n < PIECE[p.captured!] ? [p.piece] : [])]);
      return whole && sameCount(whole, { won: w, paid: l }) ? { won: w, paid: l } : {};
    };
    if (net - back >= 2) return { ...common, ...whyLoose(input, plies[0]!, now), ...balance(now, net) };
  }
  const promo = line.findIndex((p) => p.color === winner && p.promotion);
  if (promo >= 0 && sum(won) - sum(paid) < gain) {
    const p = line[promo]!;
    let home = p.from;
    for (let i = promo - 1; i >= 0; i--) if (line[i]!.to === home) home = line[i]!.from;
    return { ...common, code: "promotion", pieces: [{ type: "p", square: home }, { type: p.promotion!, square: p.to }], squares: [p.to], at: promo };
  }
  // How it is won shows by the first quiet moment; a trade much later may
  // cancel out the very piece that fell.
  const early = plies.slice(0, first + 1);
  const [main] = netCaptures(early.filter((p) => p.color === winner && p.captured).map((p) => p.captured!), early.filter((p) => p.color !== winner && p.captured).map((p) => p.captured!));
  const fallen = (until: number, types: PieceSymbol[]) => line.map((p, i) => ({ p, i })).filter(({ p, i }) => i <= until && p.color === winner && p.captured && types.includes(p.captured));
  const soon = fallen(first - offset, main);
  const falls = soon.length ? soon : fallen(line.length, won);
  if (!falls.length) return null;
  const sight = [new Board(line[0]!.before), new Board(line[0]!.after)];
  const inSight = (p: PieceRef, c: Color) => sight.some((b) => b.get(p.square)?.type === p.type && b.get(p.square)?.color === c);
  /** What each side took where the played move captured. */
  const swap = () => {
    const stop = plies.findIndex((p, i) => i > 0 && p.capturedOn !== plies[0]!.to);
    const at = (c: Color) => (stop < 0 ? plies : plies.slice(0, stop)).filter((p) => p.color === c && p.captured).map((p) => p.captured!);
    return netCaptures(at(winner), at(opposite(winner)));
  };
  const explain = (i: number): Mechanism | null => {
    if (i > 0) {
      const m = mechanism(line, i);
      // A piece that only arrives further down the line cannot be pointed at.
      // The forking or skewering piece may arrive: the sentence says where it goes.
      // A trapped piece is named without the piece that attacks it.
      const arrives = m && ["fork", "skewer", "trapped_piece"].includes(m.code);
      return m && m.pieces.every((p) => inSight(p, opposite(winner)) || (m.code === "discovered_attack" && p.square === line[m.at ?? 0]?.to))
        && (arrives || !m.by || inSight(m.by, winner)) ? m : null;
    }
    // A guarded pawn that is only swapped off is not "can be taken".
    const at = line[0]!;
    if (new Board(at.before).exchange(at.from, at.capturedOn!) < 1) return null;
    if (role === "allowed") {
      const why = whyLoose(input, plies[0]!, at);
      // An even trade has not "cost more than it brought in".
      if (why.code === "bad_capture") { const [w, l] = swap(); if (sum(w) - sum(l) < 1) return null; }
      return why;
    }
    const prev = input.previous ? playLine(input.previous.fen, [input.previous.san], 1)[0] : undefined;
    const back = prev?.captured && prev.to === line[0]!.to;
    const hit = line[0]!;
    return { code: back ? "missed_recapture" : "hanging_piece", by: { type: hit.piece, square: hit.from }, pieces: [{ type: hit.captured!, square: hit.capturedOn! }], squares: [hit.capturedOn!] };
  };
  // Pieces that were only swapped off are not what the line wins.
  const swapped = (i: number) => {
    const next = line[i + 1];
    return !!next?.captured && next.capturedOn === line[i]!.to && PIECE[next.captured] >= PIECE[line[i]!.captured!];
  };
  // The capture that carries most of the gain, and among those the first one
  // whose mechanism can be named.
  const kept = falls.filter(({ i }) => !swapped(i));
  const heavy = (kept.length ? kept : falls).filter(({ p }, _i, falls) => PIECE[p.captured!] >= Math.min(gain, Math.max(...falls.map((f) => PIECE[f.p.captured!]))) * 0.5);
  let how: Mechanism | null = null;
  let k = heavy.at(-1)!.i;
  for (const { i } of heavy) {
    how = explain(i);
    if (how) { k = i; break; }
  }
  // A capture that cost more than it brought in is counted on its own square:
  // what falls ten moves later belongs to another story.
  if (how?.code === "bad_capture" && k === 0) {
    const [w, l] = swap();
    if (sum(w) - sum(l) <= gain + 1 && whole && sameCount(whole, { won: w, paid: l })) { common.won = w; common.paid = l; delete common.far; }
  }
  if (!how && k === 0 && role === "allowed" && plies[0]!.captured && line[0]!.capturedOn === plies[0]!.to) return null;
  const hit = line[k]!;
  // A gain that only a guessed capture brings proves nothing (see playLine).
  if (offset + k >= supplied) return null;
  // Both moves take there, so taking is not what was missed.
  if (role === "missed" && k === 0 && playLine(input.fen, [input.san], 1)[0]?.capturedOn === hit.capturedOn) return null;

  // Name the piece where the player sees it now, not where it falls later.
  let home = hit.capturedOn!;
  for (let i = k - 1; i >= 0; i--) if (line[i]!.color !== winner && line[i]!.to === home) home = line[i]!.from;
  const victim: PieceRef = { type: hit.captured!, square: home };
  const small = gain < 2 && won.every((t) => t === "p");
  const opening = how ? null : beginning(line, k, winner, victim);
  // "The rook goes to e1" and nothing else teaches nothing, nor does a capture
  // that is taken back. A check that starts a sure win does.
  const opener = line[0]!;
  const back = line[1]?.captured && line[1].capturedOn === opener.to && opener.captured && new Board(opener.before).exchange(opener.from, opener.capturedOn!) < 1;
  // A whole piece that is lost for sure is always said, however quietly it starts.
  const plain = settled >= 0 ? !opening?.takes && !opening?.check && gain - shared < 2 : !opening?.takes || back;
  if (opening && !opening.hit && !opening.falls && plain) return null;
  const { by, ...rest } = how ?? { code: small ? "pawn" as const : "material" as const, pieces: [victim], squares: [hit.capturedOn!], at: k, by: undefined };
  return {
    ...common, ...rest, ...(by ? { by } : {}), ...(opening ? { how: opening } : {}),
    ...(role === "allowed" && rest.code !== "ignored_threat" && wasStanding(input, common.line, winner, gain) ? { standing: true } : {}),
  };
}

/** Whether the piece has a legal move after which it still guards the square. */
function couldStayOn(fen: string, from: Square, guarded: Square): boolean {
  const b = new Board(fen);
  return b.moves(from).some((s) => b.with(from, s, () => b.attacks(s).includes(guarded)));
}

/** The first move of a winning line and what it attacks, for a win that has no
 *  name such as a fork: the player should see where it begins. */
function beginning(line: Ply[], k: number, winner: Color, victim: PieceRef): NonNullable<Reason["how"]> {
  const p = line[0]!;
  const b = new Board(p.after);
  const before = new Board(p.before);
  // A piece that is taken back at once threatens nothing, and a loose pawn that
  // the line never touches is not what it is about.
  // (A quiet move that attacks something bigger does threaten it, taken or not.)
  const gone = !!p.captured && !!line[1]?.captured && line[1].capturedOn === p.to;
  const taken = (t: { type: PieceSymbol; square: Square }) => line.some((q) => q.color === winner && q.captured === t.type && q.capturedOn === t.square);
  // An attack left in place is no explanation for the first move of a
  // longer combination, even if a later exchange wins material.
  // While the king is in check nothing else can take back, so a guarded piece
  // looks loose. Ask again once the check is answered.
  const answered = p.check && line[1] ? new Board(line[1].after) : null;
  const holds = (t: { type: PieceSymbol; square: Square }) => !answered || answered.get(t.square)?.type !== t.type
    || answered.get(t.square)?.color === winner || answered.bestExchange(t.square, winner) > 0;
  const loose = gone ? [] : b.loose(opposite(winner)).filter((t) => holds(t) &&
    (t.type !== "p" || t.square === victim.square || taken(t)) && before.bestExchange(t.square, winner) === 0);
  const target = loose.find((t) => t.square === victim.square) ?? loose[0];
  const from = target && b.attackers(target.square, winner).filter((s) => b.legal(s, target.square) && b.exchange(s, target.square) > 0)
    .sort((x, y) => Number(y === p.to) - Number(x === p.to) || PIECE[b.get(x)!.type] - PIECE[b.get(y)!.type])[0];
  const hit = line[k]!;
  // Only pieces the player sees standing there: "the rook on d1 takes the queen
  // on d3" is a riddle when neither has got there yet.
  const seen = (s: Square, type: PieceSymbol, c: Color) => b.get(s)?.type === type && b.get(s)?.color === c;
  const visible = (q: Ply | undefined) => !!q?.captured && seen(q.from, q.piece, winner) && seen(q.capturedOn!, q.captured, opposite(winner))
    && !(target?.square === q.capturedOn && target.type === q.captured);
  // A bare check or a swap says little: show what the next move takes for free.
  const next = line[2];
  const free = visible(next) && !(line[3]?.captured && line[3].capturedOn === next!.to);
  const fall = k > 0 && visible(hit) ? hit : (gone || (p.check && !p.captured)) && !target && free ? next! : null;
  return {
    by: { type: p.piece, square: p.from }, to: p.to, ...(p.captured ? { takes: { type: p.captured, square: p.capturedOn! } } : {}), ...(p.check ? { check: true } : {}),
    ...(target && from ? { hit: { by: { type: b.get(from)!.type, square: from }, target: { type: target.type, square: target.square } } } : {}),
    ...(fall ? { falls: { by: { type: fall.piece, square: fall.from }, target: { type: fall.captured!, square: fall.capturedOn! }, ...(fall === next ? { next: true as const } : {}) } } : {}),
  };
}

/** Reasons the stored engine lines prove, biggest first. Never calls an engine.
 *  In some positions a pawn hangs for the whole line and no point ever counts
 *  as settled. `easy` looks past such pawns; it miscounts now and then, so it
 *  is only for when nothing else was found. */
export function reasonsFromLines(input: ReasonInput, easy = false): Reason[] {
  const mover: Color = input.fen.split(" ")[1] === "b" ? "b" : "w";
  const foe = opposite(mover);
  const played = playLine(input.fen, [input.san], 1)[0];
  if (!played || played.mate) return [];
  const bestPlayed = input.bestSan === played.san;
  const a = outcome(input.fen, [input.san, ...(input.replyPv ?? [])], mover, easy);
  const b = !bestPlayed && input.bestPv?.length ? outcome(input.fen, input.bestPv, mover, easy) : null;
  const cp = { before: input.cpBefore ?? null, after: input.cpAfter ?? null };

  // Mate first: nothing else matters next to it.
  if (a?.mates === foe && !(b?.mates === foe) && !(cp.before !== null && cp.before <= -MATE_CP)) {
    const line = a.plies.slice(1, a.plies.findIndex((p) => p.mate) + 1);
    const last = line.at(-1)!;
    // The king where the player sees it now, not where it is hunted down.
    const king = new Board(played.after).king(mover)!;
    return [{
      ...mateBy(last, line.length, king), role: "allowed", squares: [last.to], line: line.map((p) => p.san), gain: PIECE.k, proof: "line", mover,
      mateIn: Math.ceil(line.length / 2), ...(wasStanding(input, line.map((p) => p.san), foe, PIECE.k) ? { standing: true } : {}),
    }];
  }
  const out: Reason[] = [];
  if (b?.mates === mover && a?.mates !== mover && !(cp.after !== null && cp.after >= MATE_CP)) {
    const line = b.plies.slice(0, b.plies.findIndex((p) => p.mate) + 1);
    const last = line.at(-1)!;
    out.push({
      ...mateBy(last, line.length, new Board(input.fen).king(foe)!), role: "missed", squares: [last.to], line: line.map((p) => p.san), gain: PIECE.k, proof: "line", mover,
      mateIn: Math.ceil(line.length / 2),
    });
  }
  // The engine sees a forced mate that the stored line does not reach.
  const unseen: Reason[] = [];
  if (cp.after !== null && cp.after <= -MATE_CP && cp.before !== null && cp.before > -MATE_CP && a && !a.mates) {
    unseen.push({ code: "mate", role: "allowed", pieces: [{ type: "k", square: new Board(played.after).king(mover)! }], squares: [], line: a.plies.slice(1, 6).map((p) => p.san), gain: PIECE.k, proof: "line", mover });
  }
  if (cp.before !== null && cp.before >= MATE_CP && cp.after !== null && cp.after < MATE_CP && b && !b.mates) {
    unseen.push({ code: "mate", role: "missed", pieces: [{ type: "k", square: new Board(input.fen).king(foe)! }], squares: [], line: b.plies.slice(0, 5).map((p) => p.san), gain: PIECE.k, proof: "line", mover });
  }
  const finish = (rs: Reason[]) => [...rs.sort((x, y) => y.gain - x.gain), ...unseen];
  if (a?.mates || b?.mates) {
    // One line ends in mate, so its material count is meaningless; the other
    // can still show what the played move gives away.
    const lost = a ? -Math.max(...a.net.slice(-2)) : 0;
    if (a && !a.mates && lost >= 1) {
      const r = materialReason(input, a.plies, 1, foe, "allowed", lost, mover, a.plies, easy);
      if (r) out.push(r);
    }
    return finish(out);
  }
  // A pawn or piece that is given back in activity is not why the move is
  // worse: the score has to agree with the material.
  const loss = cp.before !== null && cp.after !== null ? cp.before - cp.after : null;
  const open = cp.before !== null && cp.after !== null && Math.abs(cp.before) < 600 && Math.abs(cp.after) < 600;
  // Scores flatten out once one side is well ahead: a piece costs less there.
  const far = cp.before !== null ? Math.abs(cp.before) : 0;
  const pawn = far >= 400 ? 12 : far >= 300 ? 25 : 40;
  const most = loss !== null && open && loss < 200 ? Math.floor(loss / pawn) : Infinity;
  // Without a reply line only the missed chance can be told.
  const steady = b && edge(a?.net ?? [0], b.net, most);
  const early = steady && Math.max(steady.lost, steady.won) >= 1 ? steady : b && (sudden(a?.net ?? [0], b.net, loss) ?? steady);
  // The end of the lines leads when it explains clearly more of the loss.
  const late = b && endEdge(a, b, loss, Math.min(30, pawn));
  const part = (e: ReturnType<typeof edge>) => (e ? Math.min(e.gap * 100, loss ?? e.gap * 100) : 0);
  const d = late && part(late) >= 1.5 * part(early) ? late : early;
  const ends = { a: settledEnd(a), b: settledEnd(b) };
  // One pawn read off a line that never settles cannot explain a collapse.
  if (!b || !d || (easy && d.gap < 2 && loss !== null && loss > 200)) return finish(out);

  if (a && d.lost >= 1) {
    const r = materialReason(input, a.plies.slice(0, d.until), 1, foe, "allowed", d.lost, mover, a.plies, easy, -(ends.b ?? b.net.at(-1)!));
    // The better move left the same capture there and cost hardly more: then
    // that capture is not what tells the two moves apart.
    const same = r && r.line[0]?.includes("x") && r.pieces[0] && a.plies[1]!.capturedOn === r.pieces[0].square
      && new Board(b.plies[0]!.after).get(r.pieces[0].square)?.color === mover
      && new Board(b.plies[0]!.after).bestExchange(r.pieces[0].square, foe) > 0 && loss !== null && loss < 70 * r.gain;
    // A pawn that falls after the better move as well was not lost by this one.
    const either = r?.code === "pawn" || r?.code === "material" ? b.plies.some((p, i) => p.color === foe && r.gain < 2 && p.captured === "p" && r.pieces[0]?.type === "p" && p.capturedOn === r.pieces[0].square && !b.plies[i + 1]?.captured) : false;
    if (r && !same && !either) out.push({ ...r, gain: Math.min(d.gap, r.gain) });
  }
  if (d.won >= 1) {
    const r = materialReason(input, b.plies.slice(0, d.until), 0, mover, "missed", d.won, mover, b.plies, easy, ends.a ?? a?.net.at(-1) ?? 0);
    if (r) out.push({ ...r, gain: Math.min(d.gap, r.gain) });
  }
  // Taking back is the other half of the player's own trade, not a loss.
  const back = out.find((r) => r.role === "allowed" && r.how?.takes && played.captured && PIECE[played.captured] >= PIECE[r.how.takes.type] && r.how.to === played.to);
  if (back && out.some((r) => r.role === "missed" && r.gain >= back.gain)) out.splice(out.indexOf(back), 1);
  if (d.lost >= 1 && d.won >= 1 && out.filter((r) => r.gain < PIECE.k).length > 1) return finish(out.map((r) => (r.gain < PIECE.k ? { ...r, gap: d.gap } : r)));
  return finish(out);
}
