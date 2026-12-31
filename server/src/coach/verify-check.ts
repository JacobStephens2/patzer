import type { Color, PieceSymbol, Square } from "chess.js";
import type { Language } from "../types.js";
import type { EvalStateKey } from "./facts-utils.js";
import type { ReasonCode } from "./reasons-types.js";
import { bareSan, other, piecesOf, stateOf, type Ledger, type LedgerMove, type Motif, type MotifKind, type Scope } from "./verify-ledger.js";
import type { Token } from "./verify-text.js";

// Checks one sentence against the ledger. It reads the sentence as claims
// (who, does what, to which piece, where) and looks each one up. The rule is
// "prove it or drop it": a claim that names chess things in a way the checker
// cannot read counts as not proved.

export interface SentenceContext {
  lang: Language;
  /** Which line the sentence is about when it does not say so itself. */
  scope: Scope;
  /** The caller knows the line, so words like "better" must not change it. */
  fixedScope?: boolean;
  /** A hint speaks about the position on the board. */
  hint?: boolean;
}

export interface SentenceResult {
  ok: boolean;
  /** What could not be proved, for logs and tests. */
  why?: string;
  scope: Scope;
  /** A rule of thumb or a definition: advice that says nothing about this board. */
  general?: boolean;
}

type PieceKind = PieceSymbol | "piece";
type SideRef = Color | "nobody" | null;
interface Np { piece: PieceKind; color: SideRef; count: number; at?: Square; from?: Square; to?: Square; nom: boolean; acc: boolean; ins: boolean; i: number; end: number }
interface Who { color: SideRef; obj: boolean; ins: boolean; nom: boolean; weak: boolean; i: number }
interface Clause {
  tokens: Token[]; nps: Np[]; whos: Who[]; free: { sq: Square; i: number }[];
  /** Whose position it is about: "your position is then", "итог для тебя". */
  topic: Color | null;
}
interface Agent { color: SideRef; np: Np | null; known: boolean }

const ANYONE: Agent = { color: null, np: null, known: false };
const PIECE_OF: Record<string, PieceKind> = { K: "k", Q: "q", R: "r", B: "b", N: "n", P: "p", PIECE: "piece" };
const PREDICATES = new Set([
  "TAKE", "RETAKE", "WIN", "LOSE", "COST", "TRADE", "CHECK", "MATE", "ATTACK", "DEFEND", "UNDEF", "HANG", "FORK", "PIN", "SKEWER", "DISCO", "TRAP",
  "THREAT", "CASTLE", "PROMOTE", "DEVELOP", "SAC", "SAFE", "DANGER", "CENTER", "PASSED", "FILE", "STOP", "SAVE", "MOVE", "AHEAD", "BEHIND", "EVEN",
]);
const VERDICT = new Set(["PRAISE", "BLUNDER", "MISTAKE", "INACC", "MISSED"]);
const SIDES = new Set(["YOU", "OPP", "WHITE", "BLACK"]);
const MOTIFS: Record<string, MotifKind> = { FORK: "fork", PIN: "pin", SKEWER: "skewer", DISCO: "discovered", TRAP: "trap" };
/** Ideas that only a finding of REASONS can prove. An empty list: never. */
const JARGON: Record<string, ReasonCode[]> = {
  "J.tempo": ["lost_tempo"], "J.iso": ["isolated_pawn"], "J.dbl": ["doubled_pawns"], "J.back": ["backward_pawn"], "J.weaksq": ["outpost"],
  "J.passive": ["passive_piece", "blocked_piece"], "J.active": ["king_activity", "seventh_rank", "outpost"], "J.backrank": ["back_rank", "escape_square"],
  "J.pair": ["bishop_pair"], "J.structure": ["isolated_pawn", "doubled_pawns", "backward_pawn"], "J.draw": [], "J.oppo": ["opposition"],
  "J.rank": ["seventh_rank", "open_file", "opens_line", "back_rank", "rook_behind_pawn"], "J.none": [], PASSED: ["passed_pawn"], FILE: ["open_file"],
};
const DIAGONAL = /diagon|диагонал|діагонал|диагонала|قطر|وتر/;
/** Predicates that can also just describe a piece ("a threatened piece"). */
const ASIDE = new Set(["MOVE", "CHECK", "MATE", "EVEN", "THREAT", "HANG", "UNDEF", "SAFE", "DANGER"]);
const NOBODY = /^(nobody|no one|nadie|niemand|personne|никто|ніхто|никой|احد|هیچکس)$/;
const isPiece = (t: Token) => t.c !== null && t.c in PIECE_OF;
const isSide = (t: Token) => t.c !== null && SIDES.has(t.c);
const isPredicate = (t: Token) => t.c !== null && PREDICATES.has(t.c);
const has = (tokens: Token[], ...concepts: string[]) => tokens.some((t) => t.c !== null && concepts.includes(t.c));
const isColor = (c: SideRef): c is Color => c === "w" || c === "b";

function sideColor(concept: string | null, ledger: Ledger): Color | null {
  if (concept === "WHITE") return "w";
  if (concept === "BLACK") return "b";
  const me = ledger.player ?? ledger.mover;
  return concept === "YOU" ? me : concept === "OPP" ? other(me) : null;
}

// ─── Reading ────────────────────────────────────────────────────────────────

function readNps(tokens: Token[], lang: Language, ledger: Ledger): { nps: Np[]; owners: Set<number>; squares: Set<number> } {
  const nps: Np[] = [];
  const owners = new Set<number>();
  const squares = new Set<number>();
  const slavic = lang === "ru" || lang === "uk" || lang === "bg";
  for (const [i, t] of tokens.entries()) {
    const piece = t.c ? PIECE_OF[t.c] : undefined;
    if (!piece) continue;
    // "the king pawn" and "the queen pawn" are pawns.
    if ((piece === "k" || piece === "q") && tokens[i + 1]?.c === "P" && lang === "en") continue;
    const np: Np = { piece, color: null, count: 1, nom: t.flags.includes("nom"), acc: t.flags.includes("acc"), ins: t.flags.includes("ins"), i, end: i };
    if (t.flags.includes("poss2")) np.color = sideColor("YOU", ledger);
    // Owner and number in front: "your two knights", "White's queen".
    for (let k = i - 1; k >= 0 && i - k <= 3 && np.color === null; k--) {
      const b = tokens[k]!;
      if (b.c === "NUM") { np.count = Number(b.v); continue; }
      if (isSide(b)) {
        const owns = b.flags.includes("poss") || ((b.c === "WHITE" || b.c === "BLACK") && i - k === 1 && lang !== "ar" && lang !== "fa");
        if (owns && !owners.has(k)) { np.color = sideColor(b.c, ledger); owners.add(k); }
        break;
      }
      if (b.c !== null && b.c !== "PRAISE" && !b.c.startsWith("J.")) break;
    }
    // Owner behind: "le cavalier adverse", "конь соперника", "la dame des Noirs".
    for (let k = i + 1; np.color === null && k <= i + 2 && k < tokens.length; k++) {
      const b = tokens[k]!;
      if (isSide(b)) {
        const link = tokens[i + 1]!;
        const linked = k === i + 1 ? lang !== "en" : link.c === "FROM" || link.c === "ON" || /^(des|der|of|del)$/.test(link.w);
        const owns = b.flags.includes("poss") || (linked && !b.flags.includes("obj") && !b.flags.includes("nom") && !(slavic && (b.c === "YOU" || b.c === "OPP")));
        if (owns && !owners.has(k)) { np.color = sideColor(b.c, ledger); owners.add(k); np.end = k; }
        break;
      }
      if (b.c !== "FROM" && b.c !== "ON" && b.c !== null) break;
    }
    // Squares: "on f3", "to d4", "from g8 to e7", "the f7 pawn".
    if (tokens[i - 1]?.c === "SQ" && !squares.has(i - 1) && !["FROM", "ON", "TO"].includes(tokens[i - 2]?.c ?? "")) {
      np.at = tokens[i - 1]!.v as Square;
      squares.add(i - 1);
    }
    if (tokens[np.end + 1]?.c === "TIMES") np.count = Number(tokens[++np.end]!.v);
    let link: string | null = null;
    let gap = 0;
    for (let k = np.end + 1; k < tokens.length && gap <= 2; k++) {
      const b = tokens[k]!;
      if (b.c === "SQ" && !squares.has(k)) {
        const sq = b.v as Square;
        if (link === "FROM" && !np.from) np.from = sq;
        else if (link === "TO" || np.from) np.to = sq;
        else if (!np.at) np.at = sq;
        else break;
        squares.add(k);
        np.end = k;
        link = null;
        gap = 0;
      } else if (b.c === "FROM" || b.c === "TO" || b.c === "ON") link = b.c;
      else if (b.c === "MOVE" || b.c === null) gap++;
      else break;
    }
    // After an en passant capture the taker stands where the taken pawn is said to be.
    if (np.color === null && np.at && !ledger.moves.some((m) => m.fell && m.to === np.at)) {
      // "the king on e5": the square says whose king it is.
      const owners = new Set(ledger.boards.flatMap(({ chess }) => { const p = chess.get(np.at!); return p && fits(np, p.type) ? [p.color] : []; }));
      if (owners.size === 1) np.color = [...owners][0]!;
    }
    if (np.from && !np.to) { np.at ??= np.from; delete np.from; }
    nps.push(np);
  }
  return { nps, owners, squares };
}

const isPredicateAt = (tokens: Token[], i: number) => i < tokens.length && isPredicate(tokens[i]!);

function readClause(tokens: Token[], lang: Language, ledger: Ledger): Clause {
  const { nps, owners, squares } = readNps(tokens, lang, ledger);
  const whos: Who[] = [];
  let topic: Color | null = null;
  const add = (color: SideRef, i: number, t: Token, weak: boolean, nom = t.flags.includes("nom")) =>
    whos.push({ color, obj: t.flags.includes("obj"), ins: t.flags.includes("ins"), nom, weak, i });
  for (const [i, t] of tokens.entries()) {
    if (isSide(t) && !owners.has(i)) {
      if (t.flags.includes("poss")) {
        // "your opponent": the first word only says whose opponent. "Your
        // king has a problem" owns a piece, which readNps has taken already.
        const next = tokens.slice(i + 1, i + 5);
        if (next.slice(0, 2).some((n) => n.c === "OPP") || !next.some((n) => n.c === "REPLY" || n.c === "MOVE")) {
          if (!next.slice(0, 2).some((n) => n.c === "OPP")) topic = sideColor(t.c, ledger);
          continue;
        }
      }
      // French "l'adversaire vous prend un pion": "vous" is who it is done to.
      const object = lang === "fr" && t.c === "YOU" && isPredicateAt(tokens, i + 1) && tokens.slice(Math.max(0, i - 2), i).some((b) => isSide(b) || isPiece(b));
      add(sideColor(t.c, ledger), i, object ? { ...t, flags: [...t.flags, "obj"] } : t, false);
    } else if (t.c === "NEG" && NOBODY.test(t.w)) add("nobody", i, t, false, true);
    else if (t.c === "REPLY") add(other(ledger.mover), i, t, true);
    else if (t.c === "THIS") add(ledger.mover, i, t, true);
    if (t.flags.includes("you") && t.c !== null) add(ledger.player ?? ledger.mover, i, t, false, true);
  }
  const free = tokens.flatMap((t, i) => (t.c === "SQ" && !squares.has(i) ? [{ sq: t.v as Square, i }] : []));
  topic ??= whos.filter((w) => w.obj && isColor(w.color)).map((w) => w.color as Color)[0] ?? null;
  return { tokens, nps, whos, free, topic };
}

/** Cut a sentence into clauses that each say one thing. Lists in brackets and
 *  after a colon stay with the verb they belong to, and "the opponent — …"
 *  stays with the move it labels. */
function clauses(tokens: Token[]): { tokens: Token[]; reset: boolean }[] {
  const parts: { tokens: Token[]; glue: boolean; reset: boolean }[] = [];
  let current: Token[] = [];
  let glue = false;
  let reset = false;
  const flush = () => { if (current.length) { parts.push({ tokens: current, glue, reset }); reset = false; } current = []; };
  for (const [i, t] of tokens.entries()) {
    if (t.c === "SEP") { flush(); glue = /^[(:,،—–-]$/.test(t.w); reset ||= /^[;؛]$/.test(t.w); continue; }
    const joins = t.c === "CONJ" || t.flags.includes("and");
    const verb = (x: Token) => isPredicate(x) && x.c !== "MOVE";
    if (joins && current.some(verb)) {
      const rest = tokens.slice(i + 1);
      const stop = rest.findIndex((r) => r.c === "SEP" || r.c === "CONJ");
      const next = [t, ...(stop < 0 ? rest : rest.slice(0, stop))];
      if (next.some(verb)) { flush(); glue = false; }
    }
    current.push(t);
  }
  flush();
  const out: { tokens: Token[]; reset: boolean }[] = [];
  let label: Token[] = [];
  for (const { tokens: part, glue: joined, reset: anew } of parts) {
    const content = part.filter((t) => t.c !== null && t.c !== "CONJ");
    const onlyPieces = content.length > 0 && content.every((t) => isPiece(t) || ["SQ", "ON", "NUM", "TIMES"].includes(t.c!));
    if (content.length === 1 && isSide(content[0]!)) { label = part; continue; }
    const last = out[out.length - 1];
    if (joined && onlyPieces && last && !label.length) last.tokens.push({ w: ",", c: "SEP", flags: [] }, ...part);
    else out.push({ tokens: [...label, ...part], reset: anew });
    label = [];
  }
  if (label.length) out.push({ tokens: label, reset: false });
  return out;
}

// ─── Proving ────────────────────────────────────────────────────────────────

const CENTER = new Set(["c4", "d4", "e4", "c5", "d5", "e5", "c3", "d3", "e3", "f3", "c6", "d6", "e6", "f6"]);
const MINOR_HOME: Record<Color, Record<string, string[]>> = { w: { n: ["b1", "g1"], b: ["c1", "f1"] }, b: { n: ["b8", "g8"], b: ["c8", "f8"] } };

/** "A piece" covers everything but the king; for what is won, not a pawn. */
const fits = (np: Np, type: PieceSymbol) => (np.piece === "piece" ? type !== "k" : np.piece === type);
const fitsWon = (np: Np, type: PieceSymbol) => (np.piece === "piece" ? type !== "k" && type !== "p" : np.piece === type);
const colorFits = (want: SideRef, color: Color) => want === null || want === color;
type Step = Pick<LedgerMove, "piece" | "color" | "to" | "from" | "captured" | "fell">;

class Prover {
  constructor(private readonly ledger: Ledger, private readonly scope: Scope, private readonly ctx: SentenceContext) {}

  private scopes(): Scope[] { return this.ctx.hint ? ["now", "better"] : [this.scope]; }
  private inScope<T extends { scope: Scope }>(items: T[]): T[] { return items.filter((x) => this.scopes().includes(x.scope)); }
  private inLines(test: (s: Scope) => boolean): boolean { return this.scopes().some(test); }

  /** The piece stands there (or that side has it) on a board of the answer. */
  exists(np: Np): boolean {
    if (np.from || np.to) return true; // read as a move, see move()
    return this.ledger.boards.some(({ chess }) => piecesOf(chess).filter((p) => fits(np, p.type) && colorFits(np.color, p.color) && (!np.at || np.at === p.square)).length >= (np.at ? 1 : np.count));
  }

  move(np: Np, color: SideRef, modal: boolean): boolean {
    const ok = (m: Step) => fits(np, m.piece) && colorFits(np.color, m.color) && (color === "nobody" || colorFits(color, m.color))
      && (!np.from || np.from === m.from) && (!np.to || np.to === m.to) && (!np.at || np.at === m.from || np.at === m.to);
    // A line that names its moves names them in that line.
    const lines: Scope[] = [...this.scopes(), "now"];
    return this.ledger.moves.some((m) => ok(m) && (!this.ctx.fixedScope || lines.includes(m.scope))) || (modal && this.ledger.boards.some(({ chess }) => chess.moves({ verbose: true }).some(ok)));
  }

  take(agent: Agent, victims: Np[], squares: Square[], modal: boolean, retake: boolean): boolean {
    // Several victims are taken one after the other.
    if (victims.length > 1) return victims.every((v) => this.take(agent, [v], squares, modal, retake));
    const times = victims[0]?.count ?? 1;
    const ok = (m: Step) => !!m.captured && colorFits(agent.color, m.color)
      && (!agent.np || (fits(agent.np, m.piece) && (!agent.np.at || agent.np.at === m.from || (agent.np.ins && agent.np.at === m.to)) && (!agent.np.to || agent.np.to === m.to)))
      && victims.every((v) => fits(v, m.captured!) && colorFits(v.color, other(m.color)) && (!v.at || v.at === m.to || v.at === m.fell))
      && squares.every((s) => s === m.to || s === m.from);
    if (retake) {
      // "the opponent takes back (bishop on g3)": what is named may be the
      // piece that was taken first, and the answer may still be to come.
      const v = victims[0];
      return this.ledger.moves.some((m) => m.captured && ((m.retakes && ok(m)) || (m.retakable && colorFits(agent.color, other(m.color)) && !agent.np
        && (!v || (fits(v, m.captured) && (!v.at || v.at === m.to))) && squares.every((s) => s === m.to))));
    }
    // "takes three pawns" is about what is gone when the line is over.
    if (times > 1) return this.gains(agent.color, victims, false, false);
    if (this.ledger.moves.some(ok)) return true;
    return modal && this.ledger.boards.some(({ chess }) => (["w", "b"] as const).some((side) =>
      piecesOf(chess, other(side)).some((v) => chess.attackers(v.square, side).some((from) =>
        ok({ piece: chess.get(from)!.type, color: side, from, to: v.square, captured: v.type })))));
  }

  /** `winner` comes out ahead by these pieces when the line is over. */
  gains(winner: SideRef, victims: Np[], material: boolean, modal: boolean): boolean {
    const one = (c: Color): boolean => {
      const loose = this.inScope(this.ledger.motifs).some((m) => m.kind === "hangs" && m.color === other(c));
      if (material) return (this.inLines((s) => (this.ledger.lead[s]?.[c] ?? 0) > 0) || (modal && loose)) && (!victims.length || this.gains(c, victims, false, true));
      if (!victims.length) return false;
      return this.scopes().flatMap((s) => this.ledger.net[s]).some((net) => {
        const won = [...net[c]];
        return victims.every((v) => {
          if (v.color !== null && v.color !== other(c)) return false;
          for (let n = 0; n < v.count; n++) {
            const at = won.findIndex((t) => fitsWon(v, t));
            if (at < 0) return false;
            won.splice(at, 1);
          }
          return !v.at || this.ledger.moves.some((m) => m.color === c && m.captured && m.to === v.at);
        });
      }) || (modal && victims.every((v) => this.hangs(v, other(c))));
    };
    return (isColor(winner) ? [winner] : (["w", "b"] as const)).some(one);
  }

  /** The line is played out and neither side has lost such a piece for nothing. */
  nobodyLoses(victims: Np[]): boolean {
    const nets = this.scopes().flatMap((s) => this.ledger.net[s]);
    return victims.length > 0 && nets.length > 0 && nets.every((net) => [...net.w, ...net.b].every((t) => !victims.some((v) => fitsWon(v, t))));
  }

  /** Attacked and undefended, or attacked by something cheaper. */
  hangs(np: Np | null, color: Color | null): boolean {
    return this.inScope(this.ledger.motifs).some((m) => m.kind === "hangs" && (color === null || m.color === color)
      && (!np || m.targets.some((t) => fits(np, t.type) && colorFits(np.color, m.color) && (!np.at || np.at === t.square))));
  }

  /** Attacked and with no defender at all, which is what "unprotected" says. */
  undefended(np: Np): boolean {
    return this.inScope(this.ledger.boards).some(({ chess }) => piecesOf(chess).some((p) => p.type !== "k" && fits(np, p.type) && colorFits(np.color, p.color)
      && (!np.at || np.at === p.square) && chess.attackers(p.square, p.color).length === 0 && chess.attackers(p.square, other(p.color)).length > 0));
  }

  attacks(agent: Agent, victims: Np[], squares: Square[]): boolean {
    if (!victims.length && !squares.length) return false;
    return this.ledger.boards.some(({ chess }) => {
      const by = (sq: Square, color: Color) => colorFits(agent.color, color) && chess.attackers(sq, color).some((s) =>
        !agent.np || (fits(agent.np, chess.get(s)!.type) && (!agent.np.at || agent.np.at === s) && (!agent.np.to || agent.np.to === s)));
      return victims.every((v) => piecesOf(chess).filter((p) => fits(v, p.type) && colorFits(v.color, p.color) && (!v.at || v.at === p.square) && by(p.square, other(p.color))).length >= v.count)
        && squares.every((sq) => (["w", "b"] as const).some((c) => by(sq, c)));
    });
  }

  defends(agent: Agent, wards: Np[], squares: Square[]): boolean {
    if (!wards.length && !squares.length) return false;
    return this.ledger.boards.some(({ chess }) => {
      const by = (sq: Square, color: Color) => colorFits(agent.color, color) && chess.attackers(sq, color).some((s) =>
        !agent.np || (fits(agent.np, chess.get(s)!.type) && (!agent.np.at || agent.np.at === s)));
      return wards.every((v) => piecesOf(chess).some((p) => fits(v, p.type) && colorFits(v.color, p.color) && (!v.at || v.at === p.square) && by(p.square, p.color)))
        && squares.every((sq) => (["w", "b"] as const).some((c) => by(sq, c)));
    });
  }

  motif(kind: MotifKind, agent: Agent, targets: Np[]): boolean {
    const ok = (m: Motif) => {
      const side = kind === "saves" || kind === "opens" ? m.color : other(m.color);
      return m.kind === kind && colorFits(agent.color, m.color)
        && (!agent.np || (!!m.by && fits(agent.np, m.by.type) && (!agent.np.at || agent.np.at === m.by.square)))
        && targets.every((np) => colorFits(np.color, side) && m.targets.some((t) => fits(np, t.type) && (!np.at || np.at === t.square)));
    };
    return this.ledger.motifs.some((m) => (this.scopes().includes(m.scope) || m.scope === "now") && ok(m));
  }

  mate(by: SideRef, n: number | null, squares: Square[], np: Np | null): boolean {
    const mates = this.ledger.mates.filter((m) => this.scopes().includes(m.scope) || m.scope === "now");
    if (!mates.some((m) => colorFits(by, m.by) && (n === null || m.n === n))) return false;
    if (!squares.length && !np) return true;
    return this.ledger.moves.some((m) => m.mate && colorFits(by, m.color) && squares.every((s) => s === m.to || s === m.from) && (!np || fits(np, m.piece)));
  }

  noMate(by: SideRef): boolean { return !this.inScope(this.ledger.mates).some((m) => colorFits(by, m.by)); }

  check(by: Agent, king: Np | null, squares: Square[]): boolean {
    if (king && this.ledger.boards.some(({ chess }) => chess.inCheck() && colorFits(king.color, chess.turn()) && colorFits(by.color, other(chess.turn())))) return true;
    return this.ledger.moves.some((m) => m.check && colorFits(by.color, m.color) && (!by.np || fits(by.np, m.piece))
      && squares.every((s) => s === m.to || s === m.from) && (!king || colorFits(king.color, other(m.color))));
  }

  trade(victims: Np[], even: boolean): boolean {
    const scopes: Scope[] = this.ctx.fixedScope ? this.scopes() : ["played", "better"];
    return scopes.some((s) => {
      const taken = this.ledger.moves.filter((m) => (m.scope === s || m.scope === "now") && !m.threat && m.captured);
      if (!(["w", "b"] as const).every((c) => taken.some((m) => m.color === c))) return false;
      if (even && (this.ledger.lead[s]?.w ?? 0) !== 0) return false;
      return victims.every((v) => taken.some((m) => fits(v, m.captured!) && (!v.at || v.at === m.to)));
    });
  }

  event(kinds: MotifKind[], color: SideRef): boolean {
    return this.ledger.motifs.some((m) => (this.scopes().includes(m.scope) || m.scope === "now") && kinds.includes(m.kind) && colorFits(color, m.color));
  }

  /** A move of the line in question goes to that square or leaves it. */
  visits(sq: Square): boolean { return this.ledger.moves.some((m) => (this.scopes().includes(m.scope) || m.scope === "now") && (m.to === sq || m.from === sq)); }

  castles(): boolean { return this.ledger.moves.some((m) => m.castles && this.scopes().includes(m.scope)); }

  code(...codes: ReasonCode[]): boolean { return codes.some((c) => this.scopes().some((s) => this.ledger.codes.get(c)?.has(s))); }

  /** The engine's word for this side. "Still" must hold after the move. */
  state(color: Color, allowed: EvalStateKey[], past: boolean, still: boolean): boolean {
    const at: Scope[] = this.ctx.hint ? ["now"] : still ? ["played"] : past ? ["now", this.scope] : [this.scope];
    return at.some((s) => { const k = stateOf(this.ledger, color, s); return k !== null && allowed.includes(k); });
  }

  winningMate(color: Color): boolean { return this.inScope(this.ledger.mates).some((m) => m.by === color && !m.threat); }
}

/** Who does it: the nearest one named before the verb, the case endings where
 *  the language has them, and "by …" in the passive. */
function agentOf(c: Clause, at: number, lang: Language, carried: Agent | null): { agent: Agent; used: Np | null; passive: boolean } {
  const verb = c.tokens[at]!;
  const passive = verb.flags.includes("p") && !has(c.tokens.slice(Math.max(0, at - 3), at), "HAVE");
  const strong = c.whos.filter((w) => !w.weak && !w.obj);
  const linkedBy = (i: number) => i > at && has(c.tokens.slice(at, i), "BY", "FROM");
  if (passive) {
    const np = c.nps.find((x) => x.ins || linkedBy(x.i)) ?? null;
    const who = strong.find((w) => w.ins || linkedBy(w.i));
    if (!np && !who) return { agent: ANYONE, used: null, passive };
    return { agent: { color: np?.color ?? who?.color ?? null, np, known: true }, used: np, passive };
  }
  const tool = c.nps.find((np) => np.ins) ?? null;
  const you = strong.find((w) => w.i === at);
  if (you) return { agent: { color: you.color, np: tool, known: true }, used: tool, passive };
  const cands = [
    ...strong.filter((w) => !w.ins).map((w) => ({ i: w.i, nom: w.nom, color: w.color, np: null as Np | null })),
    ...c.nps.filter((np) => !np.acc && !np.ins && np.piece !== "piece").map((np) => ({ i: np.i, nom: np.nom, color: np.color, np: np as Np | null })),
  ].filter((x) => x.i < at || !has(c.tokens.slice(at, x.i), "SEP")).sort((a, b) => a.i - b.i);
  let before = cands.filter((x) => x.i < at);
  // German puts the verb last: "hättest du eine Dame gewonnen".
  if (lang === "de" && before.some((x) => !x.np)) before = before.filter((x) => !x.np || x.nom);
  const cased = lang === "ru" || lang === "uk" || lang === "bg";
  const pick = (cased ? cands.filter((x) => x.nom).sort((a, b) => Math.abs(a.i - at) - Math.abs(b.i - at))[0] : undefined)
    ?? (lang === "ar" ? before.at(-1) ?? cands.find((x) => x.i > at && !(tool && x.np)) : lang === "fa" ? before[0] : before.at(-1));
  if (pick) {
    // A side in front of its piece ("White: the knight takes") owns the piece.
    const side = pick.np && pick.color === null ? strong.find((w) => w.i < pick.i && !c.tokens.slice(w.i, pick.i).some(isPredicate)) : undefined;
    // "The opponent — the knight takes": the side is named, then its piece.
    const between = pick.np || pick.i > at ? [] : c.nps.filter((np) => np.i > pick.i && np.i < at && !np.acc && !np.ins
      // German: "hast du eine Dame gewonnen" has the object there instead.
      && (lang !== "de" || !/^(ge|ver)\p{L}+(en|t)$/u.test(verb.w)));
    const np = pick.np ?? (between.length > (lang === "fa" ? 1 : 0) ? between[0]! : tool);
    return { agent: { color: side?.color ?? pick.color, np, known: true }, used: np, passive };
  }
  const weak = c.whos.filter((w) => w.weak && w.i < at).at(-1);
  // "The knight takes the pawn, and then it threatens the rook": the knight does.
  if (weak && carried?.np && c.tokens[weak.i]!.w === "it") return { agent: carried, used: null, passive };
  if (weak) return { agent: { color: weak.color, np: tool, known: true }, used: tool, passive };
  if (carried) return { agent: { ...carried, np: tool ?? carried.np }, used: tool, passive };
  return { agent: { ...ANYONE, np: tool }, used: tool, passive };
}

const WINNING_WORD = /winning|won|ganador|ganad|gewonn|gewinn|gagnant|выигр|виграш|печел|رابح|برنده/;
const LOSING_WORD = /losing|lost|hopeless|perdid|verlust|verlor|perdant|проигр|програ|губещ|загуб|خاسر|بازنده/;
const SLIGHT = /slight|liger|etwas|un peu|немного|трохи|малко|قليلا|کمی/;
const UNDER = /^(in|en|im|под|під|في|زیر)$/;
const BOTH = /^(both|a couple|ambos|ambas|beide|beiden|обе|оба|обидва|обидві|двете|двата|هر دو)$/;
const BAD = new Set(["inaccuracy", "mistake", "blunder", "miss"]);
const ALLOWED: Record<string, string[]> = { inaccuracy: ["INACC"], mistake: ["MISTAKE"], blunder: ["BLUNDER", "MISTAKE"], miss: ["MISSED", "MISTAKE"] };

/** Whether every claim in the sentence is proved, and if not, which is not. */
export function checkSentence(tokens: Token[], ledger: Ledger, ctx: SentenceContext): SentenceResult {
  const words = tokens.filter((t) => t.c !== "SEP");
  const sans = words.filter((t) => t.c === "SAN");
  const best = ledger.bestSan ? bareSan(ledger.bestSan) : null;
  const played = ledger.playedSan ? bareSan(ledger.playedSan) : null;
  let scope = ctx.scope;
  if (!ctx.fixedScope) {
    const named = sans.map((t) => bareSan(t.v!));
    const saysBest = best !== null && best !== played && named.includes(best);
    const saysPlayed = (played !== null && named.includes(played)) || has(words, "BLUNDER", "MISTAKE", "INACC")
      || words.some((t, i) => words[i + 1]?.c === "MOVE" && (t.c === "THIS" || (t.c === "YOU" && t.flags.includes("poss"))));
    if (saysPlayed && !saysBest) scope = "played";
    else if (saysBest || has(words, "BETTER", "INSTEAD", "COND")) scope = "better";
  }
  const fail = (why: string): SentenceResult => ({ ok: false, why, scope });

  for (const t of sans) {
    if (t.v!.startsWith("?")) return fail(`notation ${t.v!.slice(1)}`);
    const san = bareSan(t.v!);
    if (san !== played && !ledger.goodSans.has(san) && !ledger.moves.some((m) => bareSan(m.san) === san)) return fail(`move ${san}`);
  }

  // Rules of thumb and definitions are advice, not claims about this board.
  const bound = sans.length > 0 || has(words, "SQ", "WHITE", "BLACK", "TIMES", ...VERDICT) || words.some((t) => t.c === "NUM" && !t.flags.includes("word"));
  const owned = words.some((t, i) => isPiece(t) && t.c !== "K" && t.c !== "PIECE" && (t.flags.includes("poss2") || words.slice(Math.max(0, i - 2), i).some((b) => b.flags.includes("poss"))));
  if (!bound && !owned) {
    if (has(words, "GEN", "DEFN") && !has(words, "PAST")) return { ok: true, scope, general: true };
    const plural = words.some((t) => isPiece(t) && t.flags.includes("pl"));
    const singular = words.some((t) => isPiece(t) && !t.flags.includes("pl"));
    if (plural && !singular && !has(words, "YOU", "OPP", "NUM") && !words.some((t) => t.flags.includes("you"))) return { ok: true, scope, general: true };
  }

  // A number is a claim too.
  for (const [i, t] of words.entries()) {
    if (t.c !== "NUM" || ledger.numbers.has(t.v!)) continue;
    // "two knights" is checked with the knights, "two pieces at once" with the fork.
    const counted = words.slice(i + 1, i + 3).some(isPiece) || (t.flags.includes("word") && t.v === "2" && (has(words, "FORK") || BOTH.test(t.w)));
    const matesIn = has(words, "MATE") && ledger.mates.some((m) => String(m.n) === t.v);
    if (!counted && !matesIn) return fail(`number ${t.w}`);
  }

  const tone = verdictProblem(words, ledger, scope, ctx);
  if (tone) return fail(tone);

  const question = /[?؟]/.test(tokens.at(-1)?.w ?? "");
  const prover = new Prover(ledger, scope, ctx);
  let first: Agent | null = null;
  let carried: Agent | null = null;
  for (const { tokens: part, reset } of clauses(tokens)) {
    // "…: it is a trade — the opponent takes back; attacks a rook": after the
    // semicolon the sentence is about its first subject again.
    // Only "and" keeps the same piece as the subject; after a colon or a dash
    // it is the move, or that side, that does the next thing.
    const goesOn = !reset && (part[0]?.c === "CONJ" || !!part[0]?.flags.includes("and"));
    const before = subjectBefore(reset ? first : carried, goesOn);
    const result = clauseProblem(readClause(part, ctx.lang, ledger), ledger, prover, ctx.lang, before, question);
    if (result.why) return fail(result.why);
    carried = result.agent ?? carried;
    first ??= carried;
  }
  return { ok: true, scope };
}

const subjectBefore = (agent: Agent | null, goesOn: boolean): Agent | null => (agent && !goesOn ? { ...agent, np: null } : agent);

/** The verdict on the move, in every sentence and not only in the first. */
function verdictProblem(words: Token[], ledger: Ledger, scope: Scope, ctx: SentenceContext): string | null {
  const cls = ledger.classification;
  const bad = cls !== null && BAD.has(cls);
  const played = ledger.playedSan ? bareSan(ledger.playedSan) : null;
  for (const [i, t] of words.entries()) {
    if (!t.c || !VERDICT.has(t.c)) continue;
    const negated = has(words.slice(Math.max(0, i - 3), i), "NEG");
    // The nearest move written out is the one being judged.
    const near = words.map((x, k) => ({ x, d: Math.abs(k - i) })).filter(({ x }) => x.c === "SAN").sort((a, b) => a.d - b.d)[0]?.x;
    const about = near ? bareSan(near.v!) : null;
    if (t.c === "PRAISE") {
      if (negated) { if (cls === null || bad) continue; return `verdict ${t.w}`; }
      if (about !== null && about !== played) {
        if (ledger.goodSans.has(about)) continue;
        return `praise for ${about}`;
      }
      // Praise for the better move has to say that it means the better move.
      if (!bad || (about === null && scope === "better" && (words.some((x) => x.c === "BETTER" || x.c === "INSTEAD" || x.c === "COND")))) continue;
      // "the opponent's clever reply": the praise is for the punishing move.
      const around = words.slice(Math.max(0, i - 3), i + 4);
      if (about === null && ((has(around, "REPLY") && has(around, "OPP")) || (has(around, "BETTER") && !ctx.fixedScope))) continue;
      return `praise ${t.w}`;
    }
    if (cls === null) { if (negated || has(words, "GEN")) continue; return `verdict ${t.w}`; }
    if (!bad) { if (negated) continue; return `blame ${t.w}`; }
    if (negated) return `verdict ${t.w}`;
    if (about !== null && about !== played) return `blame for ${about}`;
    // "You missed a fork" is a claim of its own, checked with the fork.
    if (t.c === "MISSED" && (cls === "miss" || words.some(isPredicate))) continue;
    if (!ALLOWED[cls!]!.includes(t.c)) return `verdict ${t.w}`;
  }
  return null;
}

function clauseProblem(c: Clause, ledger: Ledger, prover: Prover, lang: Language, carried: Agent | null, question: boolean): { why?: string; agent?: Agent } {
  const { tokens, nps, free } = c;
  const all = (...concepts: string[]) => has(tokens, ...concepts);
  const predicates = tokens.map((t, i) => ({ t, i })).filter(({ t }) => isPredicate(t));
  const modal = all("CAN", "THREAT", "STOP") || question;
  const player = ledger.player ?? ledger.mover;
  const said = () => tokens.map((x) => x.w).join(" ");

  // "opens the diagonal for your bishop"
  const opened = tokens.some((t) => t.c === "J.rank" && DIAGONAL.test(t.w)) && prover.motif("opens", ANYONE, nps.filter((np) => ["b", "r", "q"].includes(np.piece)));
  for (const t of tokens) {
    if (t.c?.startsWith("J.") && !prover.code(...(JARGON[t.c] ?? [])) && !opened) return { why: `idea ${t.w}` };
  }
  for (const np of nps) if (!prover.exists(np)) return { why: `no such piece: ${np.piece}${np.at ? ` ${np.at}` : ""}` };

  // A negation belongs to the next verb, or to the last one before it.
  const negated = new Set<number>();
  for (const [i, t] of tokens.entries()) {
    if (t.flags.includes("neg")) negated.add(i);
    if (t.c !== "NEG") continue;
    const verbs = predicates.filter(({ t: p }) => p.c !== "MOVE");
    const target = verbs.find((p) => p.i > i) ?? verbs.filter((p) => p.i < i).at(-1) ?? predicates.find((p) => p.i > i);
    if (target) negated.add(target.i);
  }

  let lastAgent: Agent | undefined;
  const used = new Set<Np>(opened ? nps : []);
  const covered = new Set<number>();
  let taker: Agent | null = null;
  for (const { t, i } of predicates) {
    const found = agentOf(c, i, lang, carried);
    const { used: agentNp, passive } = found;
    // "The queen takes the pawn with checkmate": the queen mates, not the pawn.
    const agent: Agent = taker && (t.c === "MATE" || t.c === "CHECK") && tokens[i - 1]?.c === "BY" ? taker : found.agent;
    if (t.c === "TAKE" || t.c === "RETAKE") taker = agent;
    if (agent.known) lastAgent = agent;
    if (agentNp) used.add(agentNp);
    const { color } = agent;
    const no = negated.has(i);
    // What it is done to: the other pieces, on the side where objects stand.
    const rest = nps.filter((np) => np !== agentNp && !np.ins);
    const flexible = passive || lang === "fa" || lang === "ar" || lang === "de" || rest.some((np) => np.acc);
    const nextVerb = predicates.find((p) => p.i > i && !ASIDE.has(p.t.c!) && !(p.t.c === "ATTACK" && all("SAVE")))?.i ?? Infinity;
    let objects = rest.filter((np) => (flexible && np.i < i) || (np.i > i && np.i < nextVerb));
    // "a loose piece (pawn on b2)": the piece in brackets is the piece.
    if (objects.some((np) => np.piece !== "piece")) objects = objects.filter((np) => np.piece !== "piece" || np.at);
    const squares = free.map((f) => f.sq);
    const cover = () => { for (const np of objects) used.add(np); for (const f of free) covered.add(f.i); };
    // Not the squares: a piece may be taken there or a fork land there, but only
    // a square a move of the line goes to is one.
    const coverPieces = () => { for (const np of objects) used.add(np); };
    const coverAll = () => { for (const np of nps) used.add(np); };
    const bad = (what: string) => ({ why: `${what}${no ? " (negated)" : ""}: ${said()}` });

    switch (t.c) {
      case "TAKE": case "RETAKE":
        if (no) return bad("capture");
        // Nobody takes a king: "takes the king out of the middle" is castling.
        if (objects.some((np) => np.piece === "k")) {
          if (!prover.castles()) return bad("capture");
          cover();
          break;
        }
        if (!agent.known && !agent.np && !objects.length && !squares.length && t.c === "TAKE") break;
        if (!prover.take(agent, objects, squares, modal, t.c === "RETAKE")) return bad("capture");
        cover();
        break;
      case "WIN": case "LOSE": case "COST": {
        const loses = t.c !== "WIN";
        // Arabic puts the verb first: what follows it is lost or won.
        if (lang === "ar" && !objects.length && agentNp && agentNp.i > i && agentNp.piece !== "k") objects = [agentNp];
        const material = all("MATERIAL");
        if (!objects.length && !material) {
          if (all("MATE")) break;
          // "you are winning": the engine must say so.
          const who = c.topic ?? color ?? player;
          if (no || who === "nobody") return bad("result");
          if (!prover.state(who, loses ? ["losing"] : ["winning"], all("PAST"), all("STILL")) && !prover.winningMate(loses ? other(who) : who)) return bad("result");
          break;
        }
        if (color === "nobody" || no) {
          if (!prover.nobodyLoses(objects)) return bad("nobody loses");
          coverPieces();
          break;
        }
        // Without a subject, "this loses a knight" is about the side that moved.
        const actor = color ?? (agent.np && agent.np !== objects[0] ? null : ledger.mover);
        const victim = objects[0]?.color ?? null;
        const winner = passive ? (loses ? (isColor(victim) ? other(victim) : null) : color) : loses && actor ? other(actor) : actor;
        if (!prover.gains(winner, objects, material, modal)) return bad(loses ? "loss" : "gain");
        coverPieces();
        break;
      }
      case "TRADE":
        if (no || !prover.trade(agentNp && !passive ? [...objects, agentNp] : objects, all("EVEN"))) return bad("trade");
        coverPieces();
        break;
      case "CHECK": {
        // Only a king is ever in check ("твоя пешка под шахом").
        if (agent.np && agent.np.piece !== "k" && UNDER.test(tokens[i - 1]?.w ?? "")) return bad("check");
        const inCheck = agent.np?.piece === "k" ? agent.np : null;
        const king = inCheck ?? objects.find((o) => o.piece === "k") ?? null;
        if (no || !prover.check(inCheck || passive ? ANYONE : agent, king, all("TAKE", "MOVE") ? [] : squares)) return bad("check");
        cover();
        break;
      }
      case "MATE": {
        // "stops the checkmate threat": what is stopped is the other side's.
        if (!no && all("STOP", "SAFE")) {
          if (!prover.event(["stopsMate"], null)) return bad("stops mate");
          cover();
          break;
        }
        const number = tokens.find((x) => x.c === "NUM");
        // "the king on f1 is checkmated": a king never gives mate.
        const king = agent.np?.piece === "k" ? agent.np : objects.find((o) => o.piece === "k");
        // "You let the opponent mate": the last side named before it does it.
        const doer = (agent === taker ? agent.color : null) ?? c.whos.filter((w) => !w.weak && w.i <= i).at(-1)?.color ?? agent.color;
        // "What can you do about the checkmate threat?" doesn't say whose it is.
        const by = king && isColor(king.color) ? other(king.color) : question && all("THREAT") ? null : doer;
        const np = agent.np && agent.np.piece !== "piece" && agent.np.piece !== "k" ? agent.np : null;
        if (no ? !prover.noMate(isColor(by) ? by : null) : !prover.mate(by, number ? Number(number.v) : null, squares, np)) return bad("mate");
        cover();
        break;
      }
      case "ATTACK": {
        if (all("FORK", "SAVE") || (all("MATE") && !objects.length)) break;
        const victims = objects.length || squares.length ? objects : agentNp ? [agentNp] : [];
        if (no) return bad("attack");
        if (victims.length || squares.length) {
          if (!prover.attacks(victims[0] === agentNp ? ANYONE : agent, victims, squares)) return bad("attack");
        } else if (!all("HANG", "UNDEF", "THREAT", "SAFE") && !prover.event(["threatens", "threatensMate"], color)) return bad("attack");
        cover();
        break;
      }
      case "DEFEND": {
        if (all("STOP") || (all("HANG") && !objects.length)) break;
        const wards = objects.length || squares.length ? objects : agentNp ? [agentNp] : [];
        if (no ? !wards.length || !wards.every((np) => prover.undefended(np)) : !question && !prover.defends(wards[0] === agentNp ? ANYONE : agent, wards, squares)) return bad("defence");
        cover();
        break;
      }
      case "UNDEF": case "HANG": {
        if (no) return bad("hanging");
        const ok = nps.length ? nps.every((np) => (t.c === "UNDEF" ? prover.undefended(np) : prover.hangs(np, null))) : prover.hangs(null, null);
        // "You hang your queen", "the opponent has a loose piece": the side counts.
        const side = nps.some((np) => np.color === null) || !nps.length ? c.whos.find((w) => !w.weak && isColor(w.color))?.color : null;
        if (!ok || (side && isColor(side) && !all("WIN", "ATTACK", "TAKE") && !prover.hangs(nps[0] ?? null, side))) return bad("hanging");
        coverAll();
        break;
      }
      case "FORK": case "PIN": case "SKEWER": case "DISCO": case "TRAP": {
        const targets = passive && !objects.length && agentNp ? [agentNp] : objects;
        if (no || !prover.motif(MOTIFS[t.c]!, passive ? ANYONE : agent, targets.filter((o) => o.piece !== "piece" || o.at))) return bad(t.c.toLowerCase());
        coverPieces();
        break;
      }
      case "THREAT": {
        if (all("MATE", "STOP", "TAKE", "WIN", "SAVE")) break;
        const targets = objects.length ? objects : passive && agentNp ? [agentNp] : [];
        const enemy = isColor(color) && !passive ? other(color) : null;
        // "it threatens the rook": somebody can take it, now or in the line.
        const ok = targets.length ? targets.every((np) => prover.hangs(np, enemy) || prover.take({ ...agent, np: null }, [np], [], true, false)) : prover.event(["threatens", "threatensMate", "hangs"], null) || ledger.mates.length > 0;
        if (no || !ok) return bad("threat");
        cover();
        break;
      }
      case "CASTLE": {
        const who = isColor(color) ? color : no ? player : null;
        if (no) {
          const board = ledger.boards[0]!.chess;
          const king = piecesOf(board, who!).find((p) => p.type === "k")!;
          if (!/^[c-f][1278]$/.test(king.square) || !Object.values(board.getCastlingRights(who!)).some(Boolean)) return bad("castling");
        } else {
          const legal = modal && ledger.boards.some(({ chess }) => colorFits(who, chess.turn()) && chess.moves().some((s) => s.startsWith("O-O")));
          if (!legal && !ledger.moves.some((m) => m.castles && colorFits(who, m.color)) && !prover.code("lost_castling")) return bad("castling");
        }
        coverAll();
        break;
      }
      case "PROMOTE":
        if (no || (!ledger.moves.some((m) => m.promotes && colorFits(color, m.color)) && !prover.code("promotion"))) return bad("promotion");
        cover();
        break;
      case "DEVELOP": {
        const start = ledger.boards[0]!.chess;
        const athome = (np: Np | null) => (["w", "b"] as const).some((s) => piecesOf(start, s).some((p) =>
          (MINOR_HOME[s][p.type] ?? []).includes(p.square) && (!np || (fits(np, p.type) && colorFits(np.color, s) && (!np.at || np.at === p.square)))));
        const comesOut = (np: Np | null) => ledger.moves.some((m) => m.develops && colorFits(np?.color ?? color, m.color) && (!np || (fits(np, m.piece) && (!np.at || np.at === m.to || np.at === m.from))));
        const named = nps.filter((np) => np.piece !== "piece");
        if (named.length ? !named.every((np) => athome(np) || comesOut(np)) : !athome(null) && !comesOut(null) && !prover.code("undeveloped", "lost_tempo")) return bad("development");
        coverAll();
        break;
      }
      case "SAC":
        if (ledger.classification !== "brilliant") return bad("sacrifice");
        break;
      case "SAFE": case "DANGER": {
        if (all("SAVE")) break;
        const danger = (t.c === "DANGER") !== no;
        const piece = nps.find((np) => np.piece !== "k" && np.piece !== "piece") ?? null;
        const king = nps.find((np) => np.piece === "k") ?? null;
        const attacker = king && isColor(king.color) ? other(king.color) : null;
        const kingInDanger = () => prover.mate(attacker, null, [], null) || prover.check(ANYONE, king, []) || prover.code("king_exposed", "king_in_center", "king_dragged_out", "lost_castling");
        const ok = piece ? (danger ? prover.hangs(piece, null) : prover.motif("saves", ANYONE, [piece]))
          : danger ? (!king && prover.hangs(null, null)) || (!all("PIECE") && kingInDanger())
            : prover.castles() || prover.event(["saves", "stopsMate"], null);
        if (!ok) return bad("safety");
        coverAll();
        break;
      }
      case "CENTER":
        if (no || (!ledger.moves.some((m) => CENTER.has(m.to) && colorFits(color, m.color)) && !prover.code("center", "king_in_center"))) return bad("center");
        cover();
        break;
      case "PASSED": case "FILE":
        if (no || !prover.code(...JARGON[t.c]!)) return bad(t.c.toLowerCase());
        cover();
        break;
      case "STOP":
        if (all("MATE")) break;
        if (no || all("LOSE", "WIN", "TAKE") || !prover.event(["stops"], null)) return bad("stops");
        cover();
        break;
      case "SAVE":
        if (no || !prover.motif("saves", { ...agent, np: null }, objects.filter((o) => o.piece !== "piece" || o.at))) return bad("rescue");
        cover();
        break;
      case "AHEAD": case "BEHIND": case "EVEN": {
        if (t.c === "EVEN" && all("TRADE")) break;
        if (no) return bad("evaluation");
        // "a worse move" compares moves, not positions.
        if (t.c === "BEHIND" && all("MOVE") && ledger.classification && BAD.has(ledger.classification)) break;
        const slight = SLIGHT.test(t.w);
        const allowed: EvalStateKey[] = t.c === "EVEN" ? ["equal"]
          : t.c === "AHEAD" ? (WINNING_WORD.test(t.w) ? ["winning"] : slight ? ["slightly_better"] : ["slightly_better", "clearly_better", "winning"])
            : LOSING_WORD.test(t.w) ? ["losing"] : slight ? ["slightly_worse"] : ["slightly_worse", "clearly_worse", "losing"];
        if (!prover.state(c.topic ?? (isColor(color) ? color : player), allowed, all("PAST"), all("STILL"))) return bad("evaluation");
        break;
      }
      case "MOVE": {
        if (predicates.length > 1) break;
        const side = c.whos.find((w) => !w.weak && !w.obj)?.color ?? null;
        for (const np of nps) {
          if (np.piece === "piece" && !np.at) continue;
          if (!prover.move(np, side, modal)) return bad("move");
          used.add(np);
        }
        for (const f of free) {
          if (!ledger.moves.some((m) => m.to === f.sq || m.from === f.sq)) return bad("move");
          covered.add(f.i);
        }
        break;
      }
    }
  }

  // A piece that goes somewhere is a move, whatever the verb.
  const side = predicates.some((p) => p.t.c !== "MOVE") ? null : c.whos.find((w) => !w.weak && !w.obj)?.color ?? null;
  for (const np of nps) {
    if (!np.to && !np.from) continue;
    if (!prover.move(np, side, modal)) return { why: `move ${np.piece} ${np.from ?? ""}-${np.to ?? ""}` };
    used.add(np);
  }
  if (free.length && nps.length && !predicates.some((p) => p.t.c !== "MOVE") && free.some((f) => !covered.has(f.i))) return { why: `not readable: ${said()}` };
  // Squares on their own must at least play a part in the answer.
  for (const f of free) {
    if (!covered.has(f.i) && !prover.visits(f.sq)) return { why: `square ${f.sq}` };
  }
  // Two chess things and no verb the checker knows: not readable, so not proved.
  const left = nps.filter((np) => !used.has(np) && (np.piece !== "piece" || !used.size));
  if (left.length && nps.length >= 2 && !nps.every((np) => np.at)) return { why: `not readable: ${said()}` };
  // One piece and a word the checker does not know may say anything about it.
  if (left.some((np) => np.piece !== "piece" && np.piece !== "k" && !np.at) && !predicates.length && tokens.some((t) => t.c === null && t.w.length > 3)) return { why: `not readable: ${said()}` };
  if (!lastAgent && !predicates.length) {
    const np = nps.find((x) => !x.acc && !x.ins && x.piece !== "piece");
    if (np) lastAgent = { color: np.color ?? (isColor(side) ? side : null), np, known: true };
  }
  const only = c.whos.filter((w) => !w.weak && !w.obj);
  if (!lastAgent && !predicates.length && only.length === 1) lastAgent = { color: only[0]!.color, np: null, known: true };
  if (c.topic && !predicates.length) lastAgent = { color: c.topic, np: null, known: true };
  return lastAgent ? { agent: lastAgent } : {};
}
