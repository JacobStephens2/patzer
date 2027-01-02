import { Chess, type Square } from "chess.js";
import { Board, PIECE, passFen, playLine, squareAt, type Ply } from "./reasons-board.js";
import { mechanism, reasonsFromLines } from "./reasons-lines.js";
import { candidates, sceneOf, shield, type Candidate, type Scene } from "./reasons-position.js";
import { carries } from "./reasons-share.js";
import { mateInOne } from "./tactics.js";
import type { Reason, ReasonInput } from "./reasons-types.js";

// The causal test. A quiet reason that is merely true of the board ("your
// bishop is passive") is not yet the reason the move was worse. So the board
// is changed and the engine asked again: with the turn passed, with the king
// elsewhere, without the right to castle. A reason counts only when the loss
// goes away together with its cause.

/** Scores are from the side to move, like every engine answer in the coach. */
export interface EvalLine { cp: number | null; mate: number | null; pv: string[] }
/** Best line for each position; null where the engine had no time. */
export type Evaluate = (positions: { fen: string; n: number }[]) => Promise<(EvalLine[] | null)[]>;

const CAP = 1500;
const clip = (n: number): number => Math.max(-CAP, Math.min(CAP, n));
const score = (l: EvalLine[] | null | undefined): number | null => {
  const x = l?.[0];
  if (!x) return null;
  return x.mate !== null ? (x.mate > 0 ? CAP : -CAP) : x.cp === null ? null : clip(x.cp);
};

function toSan(fen: string, pv: string[]): string[] {
  const out: string[] = [];
  const c = new Chess(fen);
  for (const u of pv) {
    try { out.push(c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u.slice(4) || undefined }).san); } catch { break; }
  }
  return out;
}

/** What a line reason is worth next to a quiet one, in centipawns. Material
 *  that falls eight plies deep in one engine line is weaker proof than a
 *  piece that falls at once. */
function lineWeight(r: Reason): number {
  if (r.code === "mate" || r.code === "back_rank") return r.squares.length ? 10_000 : 150;
  const n = r.line.length;
  return r.gain * 100 * (n <= 3 ? 1 : n <= 5 ? 0.85 : n <= 7 ? 0.6 : 0.35);
}

/** The mover's king on another safe square, to see whether the harm needs it where it is. */
function elsewhere(fen: string, scene: Scene): string | null {
  const c = scene.mover;
  const b = new Board(fen);
  const from = b.king(c);
  if (!from) return null;
  const rank = c === "w" ? 0 : 7;
  const wing = from.charCodeAt(0) - 97 >= 4 ? [1, 2, 0] : [6, 7, 5];
  for (const f of wing) {
    const to = squareAt(f, rank) as Square;
    if (b.get(to) || b.attackers(to, scene.foe).length) continue;
    const free = b.with(from, to, () => shield(b, c).length >= 2);
    if (!free) continue;
    try {
      const x = new Chess(fen);
      x.remove(from);
      x.put({ type: "k", color: c }, to);
      const parts = x.fen().split(" ");
      parts[2] = "-";
      parts[3] = "-";
      return new Chess(parts.join(" ")).fen();
    } catch { return null; }
  }
  return null;
}

/** What the side to move wins in this line, as a threat; null when nothing real. */
function threatIn(fen: string, line: string[]): { pieces: Reason["pieces"]; by: Reason["by"]; gain: number; mate: boolean } | null {
  const plies = playLine(fen, line, 5);
  const first = plies[0];
  if (!first) return null;
  const mateAt = plies.findIndex((p) => p.mate);
  if (mateAt >= 0 && mateAt % 2 === 0) {
    const last = plies[mateAt]!;
    return { pieces: [], by: { type: first.piece, square: first.from }, gain: PIECE.k, mate: last.color === first.color };
  }
  const b0 = new Board(fen);
  if (first.captured) {
    const net = b0.exchange(first.from, first.capturedOn!);
    return net >= 1 ? { pieces: [{ type: first.captured, square: first.capturedOn! }], by: { type: first.piece, square: first.from }, gain: net, mate: false } : null;
  }
  // A threat two moves deep: a fork, a pin.
  const m = plies[2]?.captured ? mechanism(plies.slice(0, 3), 2) : null;
  const third = plies[2];
  // A fork can win the piece that *moves* in reply. Its future square
  // cannot be named as an existing target on the player's board.
  if (m && third?.settled && third.captured && third.capturedOn !== plies[1]?.to
    && b0.get(third.capturedOn!)?.type === third.captured && b0.get(third.capturedOn!)?.color !== first.color) {
    return { pieces: [{ type: third.captured, square: third.capturedOn! }], by: undefined, gain: PIECE[third.captured], mate: false };
  }
  return null;
}

/** What happens after the other move too does not tell the two apart: the same
 *  piece going to the same square in both lines, or a better move praised for
 *  what the played move did at once. */
function told(input: ReasonInput, scene: Scene | null): (r: Reason) => boolean {
  if (!scene) return () => true;
  return (r) => {
    const k = r.how ? 0 : r.at ?? 0;
    const same = (p: Ply | undefined, q: Ply) => !!p && p.color === q.color && p.piece === q.piece && p.to === q.to && p.captured === q.captured;
    if (r.role === "missed") return !(k > 0 && r.line[k] && same(playLine(input.fen, input.bestPv ?? [], k + 1)[k], scene.played));
    if (!r.line.length || (r.gain > 0 && r.proof === "line" && !r.how)) return true;
    const key = playLine(input.fen, [input.san, ...(input.replyPv ?? [])], k + 2)[k + 1];
    return !key || key.captured !== undefined || !scene.b.some((q) => same(key, q));
  };
}

/** What is true of the two boards and too small to be called the cause: for
 *  the slips where nothing bigger can be said. */
export function plainReasons(input: ReasonInput): Reason[] {
  const scene = sceneOf(input, 11);
  return scene ? candidates(scene, true).map((c) => c.reason).filter(told(input, scene)) : [];
}

export async function findReasonsWith(input: ReasonInput, evaluate: Evaluate): Promise<Reason[]> {
  const apart = told(input, sceneOf(input));
  const lines = reasonsFromLines(input).filter(apart);
  const top = lines[0];
  // Clear-cut: a mate, or a piece gone within a move or two. No need to ask more.
  const leads = (r: Reason) => carries(r, input);
  // What is lost or won on the board comes before any quiet cause.
  const rank = (r: Reason) => (!leads(r) ? 0 : r.code === "opposition" ? 3 : r.gain > 0 && r.proof === "line" ? 2 : 1);
  // With only kings and pawns left, the pawn that queens is the result; how
  // the king makes way for it is what there is to learn.
  const bare = top?.code === "promotion" && !/[qrbn]/i.test(input.fen.split(" ")[0]!);
  if (top && leads(top) && !bare && lineWeight(top) >= 200) return lines;
  const scene = sceneOf(input);
  if (!scene) return lines;
  let found = candidates(scene).filter((c) => apart(c.reason));
  const best = input.cpBefore ?? null;
  const after = input.cpAfter ?? null;
  const loss = best !== null && after !== null ? Math.max(1, clip(best) - clip(after)) : null;

  const pass = passFen(input.fen);
  const passBest = passFen(scene.best.after);
  const ask = async (fens: (string | null)[]): Promise<(EvalLine[] | null)[]> => {
    const real = fens.filter((f): f is string => f !== null);
    let got: (EvalLine[] | null)[] = [];
    try { got = real.length ? await evaluate(real.map((fen) => ({ fen, n: 1 }))) : []; } catch { /* no engine: fall through to what the board alone proves */ }
    let i = 0;
    return fens.map((f) => (f === null ? null : got[i++] ?? null));
  };
  // The reply, and then nothing: shows what the reply threatens.
  const reply = scene.a[1];
  const passReply = reply && !reply.captured && !reply.check && scene.b[1]?.san !== reply.san ? passFen(reply.after) : null;
  const [passed, again, hit] = await ask([pass, passBest, passReply]);
  const idle = score(passed);
  // Mover's score had it simply passed.
  const still = idle === null ? null : -idle;
  const harm = still !== null && after !== null && loss ? (still - clip(after)) / loss : null;

  // What the better move was threatening.
  if (again?.[0] && passBest && best !== null) {
    const free = score(again)!;
    const t = threatIn(passBest, toSan(passBest, again[0].pv));
    // A different attacker can still win the same piece. Compare both
    // alternatives and the original position, even without a stored PV.
    const prize = t?.pieces[0]?.square;
    const available = (b: Board) => prize && b.get(prize)?.color === scene.foe && b.bestExchange(prize, scene.mover) > 0;
    const old = prize && (scene.played.capturedOn === prize || available(scene.start) || available(scene.afterPlayed));
    if (t && !old && free - clip(best) >= 100 && (!t.mate || !mateInOne(new Chess(input.fen)))) {
      found.push({
        reason: { code: "missed_threat", role: "missed", pieces: t.pieces, squares: [scene.best.to], ...(t.by ? { by: t.by } : {}), line: [scene.best.san], gain: t.mate ? PIECE.k : t.gain, proof: "what_if", mover: scene.mover },
        weight: Math.min(75, 45 + 8 * t.gain), from: "undone",
      });
    }
  }

  // What the opponent's reply threatens, when it could not do so before.
  if (hit?.[0] && passReply && reply && after !== null) {
    const free = score(hit)!;
    const t = threatIn(passReply, toSan(passReply, hit[0].pv));
    const old = pass && passed?.[0] ? threatIn(pass, toSan(pass, passed[0].pv)) : null;
    // "It goes to f8 and that threatens your knight" only when it is the piece
    // that moved which hits the knight, not another one behind it.
    const direct = t && (t.mate || (t.pieces[0] && new Board(reply.after).attacks(reply.to).includes(t.pieces[0].square)));
    if (t && direct && free - -clip(after) >= 100 && !(old && old.pieces[0]?.square === t.pieces[0]?.square)) {
      found.push({
        reason: { code: "allows_threat", role: "allowed", pieces: t.pieces, squares: [reply.to], by: { type: reply.piece, square: reply.from }, line: [reply.san], gain: t.mate ? PIECE.k : t.gain, proof: "what_if", mover: scene.mover },
        weight: Math.min(65, 35 + 8 * t.gain), from: "either",
      });
    }
  }

  // The two dear tests, for the strongest candidate of each kind only.
  const first = (test: Candidate["test"]) => found.find((c) => c.test === test);
  const king = harm === null || harm >= 0.4 ? first("king_safety") : undefined;
  const castling = first("castling");
  const swapped = king ? [pass && elsewhere(pass, scene), elsewhere(scene.played.after, scene)] : [null, null];
  const noRights = castling && pass ? withoutCastling(pass, scene.mover) : null;
  const both = swapped[0] && swapped[1];
  const [k1, k2, c1] = await ask([both ? swapped[0]! : null, both ? swapped[1]! : null, noRights]);
  if (king && still !== null && after !== null) {
    const x = score(k1);
    const y = score(k2);
    if (x !== null && y !== null) {
      const gone = -x - -y <= 0.5 * (still - clip(after));
      if (gone) {
        king.reason.proof = "what_if";
        king.weight += 30;
        // Of what the move did, how much needs the king where it is.
        king.reason.share = Math.min(1, (harm ?? 1) * Math.min(1, 1 - (-x - -y) / Math.max(1, still - clip(after))));
      } else found = found.filter((c) => c !== king);
    }
  }
  if (castling && still !== null && loss) {
    const x = score(c1);
    if (x !== null) {
      if (still - -x >= 0.3 * loss) {
        castling.reason.proof = "what_if";
        castling.reason.share = Math.min(1, (still - -x) / loss);
      }
      else found = found.filter((c) => c !== castling);
    }
  }

  // In a decided game a centipawn is worth less, so ask less of the reason.
  const size = loss === null ? 60 : Math.min(200, loss) * (best !== null && Math.abs(best) > 500 ? 0.5 : 1);
  const pickFrom = (least: number) => found.flatMap((c) => {
    const share = harm === null ? 0.6 : c.from === "harm" ? (harm < 0 ? 0.5 : harm) : c.from === "undone" ? 1 - harm : Math.max(harm, 1 - harm, 0.8);
    if (share < 0.35) return [];
    const w = c.weight * Math.min(1, share);
    if (w < least * size || w < 26) return [];
    // An even trade or the pair of bishops is no answer to where a whole
    // piece's worth went.
    if (loss !== null && loss > 200 && (c.reason.code === "bad_trade" || c.reason.code === "bishop_pair")) return [];
    // Passing tells how much the move itself did and how much was missed; the
    // cause carries at most that part. "Either" lies in both moves.
    const measured = c.reason.share ?? (harm === null || c.from === "either" ? undefined : Math.min(1, share));
    return [{ r: measured === undefined ? c.reason : { ...c.reason, share: measured }, w }];
  });
  // "It attacks the queen, which has to go to b4" says more than "it threatens
  // the queen": the cost is the move, not the queen.
  const chased = found.filter((c) => c.reason.code === "driven_back").map((c) => c.reason);
  found = found.filter((c) => !(c.reason.code === "allows_threat" || c.reason.code === "missed_threat")
    || !chased.some((d) => d.role === c.reason.role && d.pieces[0]?.square === c.reason.pieces[0]?.square));
  found = found.filter((c) => apart(c.reason));
  const ranked = (least: number) => [...lines.map((r) => ({ r, w: lineWeight(r) })), ...pickFrom(least)]
    // A cause that carries at least half of the loss goes before one that does
    // not, however weighty the other looks on the board.
    .sort((x, y) => rank(y.r) - rank(x.r) || y.w - x.w).map((x) => x.r);
  const all = ranked(0.22);
  if (all[0] && leads(all[0])) return all;
  // Nothing big enough yet. The lines may stop one move too early: play both on.
  const more = await longer(input, scene, ask);
  // An extension can finish a trade. Mate from its starting position does
  // not prove mate was forced from the original position. The original
  // lines and scores above already cover mates proven there.
  const further = (more ? reasonsFromLines(more) : [])
    .filter((r) => r.code !== "mate" && r.code !== "back_rank").filter(apart);
  const easy = reasonsFromLines(input, true).filter(apart);
  // Better a small true cause than none, as long as it carries a fair share.
  for (const set of [further, easy, ranked(0.14)]) {
    const lead = set.find(leads);
    if (lead) return [lead, ...set.filter((r) => r !== lead)];
  }
  // A pawn that falls is worth telling as a part of it. A passive rook next to
  // a loss of three pawns is not.
  const part = [...all, ...further, ...easy].find((r) => r.gain > 0);
  return part ? [{ ...part, part: true }] : [];
}

/** Both lines with the engine's next moves added, or null when there are none. */
async function longer(input: ReasonInput, scene: Scene, ask: (fens: (string | null)[]) => Promise<(EvalLine[] | null)[]>): Promise<ReasonInput | null> {
  // playLine finishes an exchange by itself; only the engine's own moves count here.
  const played = (line: string[]) => playLine(input.fen, line, line.length).slice(0, line.length);
  const end = (l: Ply[]) => (l.length && !l.at(-1)!.mate ? l.at(-1)!.after : null);
  const reply = input.replyPv ?? [];
  const a = played([input.san, ...reply]);
  const b = played(input.bestPv?.length ? input.bestPv : [scene.best.san]);
  const ends = [end(a), end(b)];
  const [x, y] = await ask(ends);
  if (!x?.[0] && !y?.[0]) return null;
  return {
    ...input, replyPv: [...a.slice(1).map((p) => p.san), ...(x?.[0] ? toSan(ends[0]!, x[0].pv) : [])], bestPv: [...b.map((p) => p.san), ...(y?.[0] ? toSan(ends[1]!, y[0].pv) : [])],
  };
}

function withoutCastling(fen: string, c: "w" | "b"): string | null {
  const parts = fen.split(" ");
  const left = parts[2]!.replace(c === "w" ? /[KQ]/g : /[kq]/g, "") || "-";
  if (left === parts[2]) return null;
  parts[2] = left;
  return parts.join(" ");
}
