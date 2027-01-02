import type { Language } from "../types.js";
import { phrases } from "./coaching.js";
import { verdictPhrase } from "./locales.js";
import { checkSentence, type SentenceContext } from "./verify-check.js";
import type { PieceRef } from "./tactics.js";
import type { Ledger, MotifKind, Scope } from "./verify-ledger.js";
import type { ScriptLine } from "./verify-script.js";
import { harmless } from "./verify-words.js";
import { normalise, splitSentences, tokenize, wrongLanguage, type Token } from "./verify-text.js";

// The guard in front of the player: every sentence of every coach answer goes
// through here, whichever model wrote it. A sentence is shown when all it says
// is in the ledger; otherwise it is dropped, or replaced by the proved line it
// was meant to say.

export interface Checked { sentence: string; ok: boolean; why?: string; scope: Scope; general?: boolean }

export interface CheckOptions extends Partial<Omit<SentenceContext, "lang">> {
  /** Lines that may be repeated in other words: habits and rules of thumb. */
  said?: string[];
  /** Proper names that are not chess claims (the opening's). */
  names?: string[];
}

/** Words that carry no claim of their own when a proved line is said again. */
const GLUE = new Set(["SEP", "CONJ", "FROM", "TO", "ON", "BY", "BE", "HAVE", "CAN", "THIS", "COND", "MOVE", "GEN", "STILL", "PAST", "BETTER", "NEG"]);
const PIECES = new Set(["K", "Q", "R", "B", "N", "P"]);
const plain = (text: string, lang: Language) => normalise(text, lang).replace(/[^\p{L}\p{N}]+/gu, " ").trim();
/** What a sentence is about, in order: sides, pieces, squares, moves, numbers. */
const side = (t: Token): string | null => {
  if (t.c === "YOU" || t.c === "OPP" || t.c === "WHITE" || t.c === "BLACK") return t.c + (t.flags.some((f) => f.startsWith("poss")) ? "'s" : t.flags.includes("obj") ? " (object)" : "");
  // "ganas": the verb says who.
  return t.flags.includes("you") ? "YOU" : null;
};
const things = (tokens: Token[]) => tokens.filter((t) => t.c === "SQ" || t.c === "SAN" || t.c === "NUM" || (t.c !== null && PIECES.has(t.c))).map((t) => (t.v ? `${t.c}:${t.v}` : t.c!));
const ideas = (tokens: Token[]) => tokens.filter((t) => t.c !== null && !GLUE.has(t.c) && !PIECES.has(t.c) && t.c !== "SQ" && t.c !== "SAN" && t.c !== "NUM").map((t) => t.c!);
const inOrder = (part: string[], whole: string[]) => {
  let at = 0;
  for (const x of part) {
    at = whole.indexOf(x, at) + 1;
    if (!at) return false;
  }
  return true;
};

/** The sentence says a proved line again: the same pieces, squares and numbers
 *  in the same order, no idea the line does not have, and nothing turned
 *  around by a "not". */
export function covered(all: Token[], line: string, lang: Language): boolean {
  // "After your move" is "after this move".
  const tokens = all.filter((t, i) => !(side(t)?.endsWith("'s") && all[i + 1]?.c === "MOVE"));
  const source = tokenize(line, lang);
  const negations = (ts: Token[]) => ts.filter((t) => t.c === "NEG" || t.flags.includes("neg")).length;
  const known = new Set(ideas(source));
  const said = [...things(tokens), ...ideas(tokens)];
  const roles = (ts: Token[]) => ts.flatMap((t) => [...(side(t) ? [side(t)!] : []), ...things([t])]);
  return said.length > 0 && negations(tokens) === negations(source) && inOrder(roles(tokens), roles(source)) && ideas(tokens).every((c) => known.has(c));
}

/** The readings that say "this is false", not "I can't tell". */
const FALSE = /^(gain|loss|nobody|capture|attack|trade|mate|stops mate|check|hanging|fork|pin|skewer|disco|trap|threat|no such piece|move|square|number|result|evaluation|praise|blame|verdict|notation)\b/;

/** The proved line itself, word for word, whole or one of its sentences. */
const isLine = (sentence: string, line: string, lang: Language) => {
  const words = plain(sentence, lang);
  return words === plain(line, lang) || splitSentences(line, lang).some((part) => plain(part, lang) === words);
};

/** `ledger` is null for lines about several positions: then a sentence has to
 *  say one of `opts.said` again. */
export function checkText(text: string, ledger: Ledger | null, lang: Language, opts: CheckOptions = {}): Checked[] {
  let scope: Scope = opts.scope ?? (opts.hint ? "now" : "played");
  // Saying a line again may make it harder to read, but not false: a false
  // reading only counts for nothing when the line itself is read that way.
  const turned = (why: string, line: string) => {
    const kind = FALSE.exec(why)?.[1];
    return kind !== undefined && !checkText(line, ledger, lang, { ...opts, said: [] }).some((c) => c.why?.startsWith(kind));
  };
  const names = [...(ledger?.names ?? []), ...(opts.names ?? [])];
  return splitSentences(text, lang).map((sentence) => {
    const foreign = wrongLanguage(sentence, lang, names);
    if (foreign) return { sentence, ok: false, why: `language: ${foreign}`, scope };
    if (/[{}<>|\\]|FACTS|TASK|https?:/i.test(sentence)) return { sentence, ok: false, why: "leaked prompt", scope };
    if (!ledger) {
      const said = tokenize(sentence, lang, names);
      const ok = !!opts.said?.some((line) => isLine(sentence, line, lang) || covered(said, line, lang)) || (!things(said).length && !ideas(said).length);
      return ok ? { sentence, ok, scope } : { sentence, ok, why: "not one of the proved lines", scope };
    }
    const tokens = tokenize(sentence, lang, names, ledger.classification ? verdictPhrase(ledger.classification, lang) : "");
    const result = checkSentence(tokens, ledger, { lang, scope, ...(opts.fixedScope ? { fixedScope: true } : {}), ...(opts.hint ? { hint: true } : {}) });
    scope = result.scope;
    if (!result.ok && opts.said?.some((line) => isLine(sentence, line, lang) || (covered(tokens, line, lang) && !turned(result.why ?? "", line) && (things(tokens).length > 0 || !FALSE.test(result.why ?? ""))))) return { sentence, ok: true, scope };
    return { sentence, ...result };
  });
}

/** Whether a proved line stands up to the checker's own reading of it. */
export function lineHolds(line: ScriptLine, ledger: Ledger, lang: Language): Checked[] {
  // A reason says itself whether it is about this move or the better one.
  return checkText(line.text, ledger, lang, { scope: line.scope, fixedScope: line.kind !== "why" });
}

// ─── From a model's answer to what is shown ─────────────────────────────────

export interface Assembled {
  /** Null: too little is left to show; ask again or use the facts. */
  text: string | null;
  /** Sentences the model wrote that are shown, and those that were not. */
  kept: number;
  dropped: Checked[];
}

const NUMBERED = /^\s*(?:\*\*)?(\d{1,2})[.)\]:](?:\*\*)?\s*(\S.*)$/;

/** The model was given numbered lines and asked to say each one again. Every
 *  answer is held against its own line; one that is missing or says something
 *  else gives way to the line itself, so nothing true is lost and nothing
 *  false gets in. Null when the answer is not numbered. */
export function rewriteLines(answer: string, script: ScriptLine[], ledger: Ledger | null, lang: Language, opts: CheckOptions & {
  /** The model was to choose: lines it left out stay out. */
  choose?: boolean;
} = {}): Assembled | null {
  const said = new Map<number, string>();
  // "1. … 2. …" on one row.
  let last = 0;
  const rows = answer.replace(/(^|\s)(\d{1,2})\.(?=\s+\p{L})/gmu, (all, before: string, n: string) => {
    if (last && Number(n) !== last + 1) return all;
    last = Number(n);
    return `${before && "\n"}${n}.`;
  }).split("\n");
  for (const row of rows) {
    const m = NUMBERED.exec(row);
    if (m && !said.has(Number(m[1]))) said.set(Number(m[1]), m[2]!.trim());
  }
  if (!said.size || (said.size === 1 && script.length > 2 && !opts.choose)) return null;
  const problem = (text: string, line: ScriptLine): Checked | null => {
    if (plain(text, lang) === plain(line.text, lang)) return null;
    const checked = checkText(text, ledger, lang, { ...opts, scope: line.scope, fixedScope: line.kind !== "why" && line.scope !== "now", said: [line.text] });
    const board = ledger !== null && onBoard(checked, ledger, lang);
    const extra = board ? null : beyond(text, line.text, lang);
    const added = changed(text, line, ledger, lang, board);
    return checked.find((c) => !c.ok && !excused(c, line, ledger, lang))
      ?? (extra ? { sentence: text, ok: false, why: `not in the line: ${extra}`, scope: line.scope } : null)
      ?? (added ? { sentence: text, ok: false, why: `not what the line says: ${added}`, scope: line.scope } : null)
      ?? (saysLess(text, line, ledger, lang) ? { sentence: text, ok: false, why: "lost the point", scope: line.scope } : null);
  };
  const good = new Map<number, string>();
  const wrong = new Map<number, Checked>();
  for (const [n, text] of said) {
    const line = script[n - 1];
    // The rule of thumb is shown as written: general words are easy to say and
    // hard to check.
    const rule = line?.kind === "rule";
    if (rule) good.set(n - 1, line.text);
    const bad = line && !rule ? problem(text, line) : { sentence: text, ok: false, why: "no such line", scope: "now" as const };
    if (bad) wrong.set(n, bad);
    else good.set(n - 1, text);
  }
  // Small models lose count. A row may still say a line that has no good one.
  for (const n of [...wrong.keys()]) {
    const text = said.get(n)!;
    const about = things(tokenize(text, lang));
    const other = script.findIndex((line, i) => !good.has(i) && line.kind !== "rule" && i !== n - 1 && about.length > 0 && inOrder(about, things(tokenize(line.text, lang))) && !problem(text, line));
    if (other < 0) continue;
    good.set(other, text);
    wrong.delete(n);
  }
  const lines = script.map((line, i) => good.get(i) ?? (opts.choose && !wrong.has(i + 1) ? "" : line.text));
  // A rule said in other words is no mistake, it just isn't used.
  for (const [i, line] of script.entries()) if (line.kind === "rule") wrong.delete(i + 1);
  return { text: once(lines.filter(Boolean).join(" "), lang) || null, kept: good.size, dropped: [...wrong.values()] };
}

/** Who comes out ahead by which pieces: "the opponent wins a pawn" and "you
 *  lose a pawn" are the same. Null when a sentence says anything else. */
function outcome(tokens: Token[]): string | null {
  const won: Record<"YOU" | "OPP", string[]> = { YOU: [], OPP: [] };
  let who: "YOU" | "OPP" | null = null;
  let verb: "WIN" | "LOSE" | null = null;
  for (const t of tokens) {
    if (t.c === "NEG" || t.flags.includes("neg") || t.c === "SQ" || t.c === "SAN") return null;
    // "In return": the other half says for itself who does what.
    if (t.c === "RETURN") { who = null; verb = null; continue; }
    const s = side(t);
    // "Wins a pawn from you": an object does not win.
    if (s === "OPP" || s === "YOU") who = s;
    if (t.c === "WIN" || t.c === "LOSE") verb = t.c;
    else if (t.c !== null && PIECES.has(t.c)) {
      if (!who || !verb) return null;
      won[verb === "WIN" ? who : who === "YOU" ? "OPP" : "YOU"].push(t.c);
    } else if (t.c !== null && !GLUE.has(t.c) && !side(t)) return null;
  }
  return won.YOU.length + won.OPP.length ? JSON.stringify([won.YOU.sort(), won.OPP.sort()]) : null;
}

const sameOutcome = (said: Token[], line: ScriptLine, lang: Language): boolean => {
  const ends = outcome(said);
  return ends !== null && splitSentences(line.text, lang).some((part) => outcome(tokenize(part, lang)) === ends);
};

/** A reading that fails only because the same thing is said another way. */
function excused(c: Checked, line: ScriptLine, ledger: Ledger | null, lang: Language): boolean {
  const why = c.why ?? "";
  const said = tokenize(c.sentence, lang, ledger?.names ?? []);
  if (/^(gain|loss|not readable|result)/.test(why)) {
    if (sameOutcome(said, line, lang)) return true;
  }
  // "Zieht der Bauer auf f7 nach f5": the verb in another place, everything
  // else where the line has it.
  if (why.startsWith("move") && !said.some((t) => t.c === "BY" || t.c === "NEG") && covered(said, line.text, lang)
    && things(said).join() === things(tokenize(line.text, lang)).join()) return true;
  const judged = (...concepts: string[]) => said.some((t) => t.c !== null && concepts.includes(t.c));
  // "A much better move was there" says no more than the verdict does.
  if (why.startsWith("evaluation") && (line.kind === "verdict" || line.kind === "better") && judged("MOVE", "BETTER") && !judged("BEHIND", "EVEN", "OPP") && !said.some((t) => side(t) === "YOU")) return true;
  if (/^(evaluation|result)/.test(why) && line.text === phrases(lang).alreadyLost && judged("BEHIND", "LOSE") && !judged("AHEAD", "OPP", "WIN")) return true;
  // A missed win, and not one where the player is still winning.
  return why.startsWith("result") && line.kind === "verdict" && ledger?.classification === "miss"
    && plain(line.text, lang) === plain(verdictPhrase("miss", lang), lang) && !judged("NEG", "OPP", "BEHIND");
}

/** What a sentence adds to its line, when it is all one thing the move does. */
const onBoard = (checked: Checked[], ledger: Ledger, lang: Language) => checked.every((c) => {
  const tokens = tokenize(c.sentence, lang, ledger.names);
  const about = things(tokens);
  const does = ideas(tokens).filter((x) => !VERDICTS.has(x) && !["YOU", "OPP", "WHITE", "BLACK"].includes(x));
  return c.ok && about.some((x) => x.startsWith("SQ:")) && does.length > 0
    && moveProofs(ledger).some((p) => inOrder(about, p.things) && does.every((x) => p.ideas.includes(x)));
});

/** Small models repeat themselves; the same sentence is shown once. */
const once = (text: string, lang: Language) => {
  const seen = new Set<string>();
  return splitSentences(text, lang).filter((s) => {
    const words = plain(s, lang);
    return !words || (!seen.has(words) && !!seen.add(words));
  }).map((s) => s.trim()).join(" ");
};

/** A piece, square or number the line doesn't have, or not that often (a rook
 *  won where the line has a queen): true or not, the model
 *  was not asked for it, and a proved line says more. */
function beyond(text: string, line: string, lang: Language): string | null {
  const [source, said] = [things(tokenize(line, lang)), things(tokenize(text, lang))];
  const times = (all: string[], x: string) => all.filter((y) => y === x).length;
  const extra = said.find((x) => times(said, x) > times(source, x));
  if (extra) return extra;
  // "the tower on f6" for "the rook on f6": the square is there, but what
  // stands on it was said in a word nobody checked.
  const lost = source.find((x, i) => PIECES.has(x) && source[i + 1]?.startsWith("SQ:") && said.includes(source[i + 1]!) && !said.includes(x));
  return lost ? `${lost} is gone` : null;
}

/** What the model put in on its own: a "you" that does something, a "not", an
 *  idea or a word the line does not have. Real answers of a small model were
 *  true up to such an extra ("…, and your king is exposed"). */
function changed(text: string, line: ScriptLine, ledger: Ledger | null, lang: Language, board: boolean): string | null {
  const verdict = ledger?.classification ? verdictPhrase(ledger.classification, lang) : "";
  const source = tokenize(line.text, lang);
  const said = tokenize(text, lang, ledger?.names ?? [], verdict);
  const ideasOf = (ts: Token[]) => ideas(ts).filter((x) => !["YOU", "OPP", "WHITE", "BLACK", "REPLY", "GAME"].includes(x));
  const have = ideasOf(source);
  const judges = line.kind === "verdict" || line.text === phrases(lang).alreadyLost || source.some((t) => t.c !== null && VERDICTS.has(t.c));
  const idea = ideasOf(said).find((x) => !have.includes(x) && !SAME[x]?.some((y) => have.includes(y)) && !(VERDICTS.has(x) && (judges || line.kind === "better")));
  const missed = line.kind === "verdict" && have.includes("MISSED") && idea === "WIN";
  if (idea && !board && !missed) return idea;
  // "You should have moved the king": the better move and the verdict are the player's own.
  const doer = (ts: Token[]) => ts.filter((t) => side(t) === "YOU" || side(t) === "OPP").map((t) => t.c === "OPP" ? "OPP" : "YOU");
  const extra = doer(said).find((x) => !doer(source).includes(x) && !(x === "YOU" && ledger?.player === ledger?.mover && (line.kind === "verdict" || line.kind === "better")));
  if (extra && !sameOutcome(said, line, lang)) return extra;
  // The opponent's answer is the best move for them. Told as "the best move",
  // it is what the player should have done; and the other way round.
  const answers = (ts: Token[]) => ts.some((t) => t.c === "REPLY" || (t.c === "OPP" && !t.flags.includes("obj")));
  const answered = source.some((t) => t.c === "REPLY");
  if (answered ? !answers(said) : line.kind === "better" && answers(said) && !answers(source)) return "whose move it is";
  const nots = (ts: Token[]) => ts.some((t) => t.c === "NEG" || t.flags.includes("neg"));
  // "Not the best move" is what a verdict on a bad move says; praise with a
  // "not" has been held against the engine's verdict already.
  if (nots(said) !== nots(source) && line.kind !== "verdict") return "not";
  const known = new Set(source.map((t) => t.w));
  const stems = new Set(source.map((t) => t.w.slice(0, 5)));
  return said.find((t) => t.c === null && t.w.length > 3 && !(line.kind === "verdict" && t.w === "qverdict") && !known.has(t.w) && !stems.has(t.w.slice(0, 5)) && !harmless(t.w, lang))?.w ?? null;
}

/** A true sentence that leaves out the verdict, the better move or what the
 *  line is about has not said the line again. */
function saysLess(text: string, line: ScriptLine, ledger: Ledger | null, lang: Language): boolean {
  const verdict = ledger?.classification ? verdictPhrase(ledger.classification, lang) : "";
  const said = tokenize(text, lang, [], line.kind === "verdict" ? "" : verdict);
  if (line.kind === "verdict") return !said.some((t) => t.c !== null && ["BLUNDER", "MISTAKE", "INACC", "MISSED", "PRAISE", "BETTER", "MOVE"].includes(t.c));
  const have = new Set(things(said));
  const all = things(tokenize(line.text, lang));
  if (all.length && !have.size) return true;
  const want = all.filter((x) => x.startsWith("SQ:"));
  if (!ledger) return !want.every((x) => have.has(x));
  return want.length > 0 && !want.some((x) => have.has(x));
}

/** What the player may be told about: pieces and squares in the order they are
 *  named, and the ideas that go with them. */
export interface Proof { things: string[]; ideas: string[] }

/** Said of the verdict, which the checker compares with the engine's. */
const VERDICTS = new Set(["BLUNDER", "MISTAKE", "INACC", "MISSED", "PRAISE", "AHEAD", "BEHIND", "EVEN"]);
/** "Try the queen pawn" asks the player to look, it claims nothing. */
const INVITES = /^(try|prueba|probier|probiere|essayez|попробуй|спробуй|опитай|пробвай|جرب|امتحان)$/;
const ADVICE = new Set(["DEVELOP", "CASTLE", "CENTER", "SAFE", "DEFEND", "PIECE", "J.active"]);
/** "threatens to take", "attacks" and "can take" are one idea. */
const SAME: Record<string, string[]> = { THREAT: ["MATE", "TAKE", "ATTACK", "WIN"], ATTACK: ["THREAT", "TAKE"], RETAKE: ["TAKE"], TAKE: ["RETAKE", "WIN"], WIN: ["TAKE", "LOSE"], LOSE: ["WIN", "TAKE"], SAFE: ["DANGER"], DANGER: ["SAFE"], HANG: ["UNDEF"], UNDEF: ["HANG"] };

/** The words for what a move does. Which piece does it to which has been
 *  checked by the time these count. */
const DOES: Record<MotifKind, string[]> = {
  fork: ["FORK", "ATTACK"], pin: ["PIN"], skewer: ["SKEWER", "ATTACK"], discovered: ["DISCO", "ATTACK"], trap: ["TRAP"], hangs: ["HANG", "UNDEF", "ATTACK"],
  saves: ["SAVE", "SAFE"], threatens: ["ATTACK", "THREAT"], threatensMate: ["THREAT", "MATE"], stopsMate: ["STOP", "THREAT", "MATE"], stops: ["STOP", "THREAT"], opens: ["ATTACK"],
};
const named = (p: PieceRef) => [p.type.toUpperCase(), `SQ:${p.square}`];

/** The first move of each line with everything it does. */
function moveProofs(ledger: Ledger): Proof[] {
  return (["played", "better"] as const).flatMap((scope) => {
    const move = ledger.moves.find((m) => m.scope === scope && !m.threat);
    const motifs = ledger.motifs.filter((m) => m.scope === scope);
    if (!move || !motifs.length) return [];
    const start = [move.piece.toUpperCase(), `SQ:${move.from}`, `SQ:${move.to}`];
    return [{ things: [...start, ...motifs.flatMap((m) => m.targets.flatMap(named))], ideas: motifs.flatMap((m) => DOES[m.kind]) },
      ...motifs.map((m) => ({ things: [...(m.by ? named(m.by) : start), ...m.targets.flatMap(named)], ideas: DOES[m.kind] }))];
  });
}

/** The lines of play themselves: each move with what it does, in order. */
function playProofs(ledger: Ledger): Proof[] {
  const lines = new Map<Scope | string, typeof ledger.moves>();
  for (const m of ledger.moves) if (!m.threat) lines.set(m.scope, [...(lines.get(m.scope) ?? []), m]);
  return [...lines.values()].map((moves) => ({
    things: moves.flatMap((m) => [m.piece.toUpperCase(), `SQ:${m.from}`, ...(m.captured ? [m.captured.toUpperCase()] : []), `SQ:${m.to}`]),
    ideas: moves.flatMap((m) => [
      ...(m.captured ? ["TAKE"] : []), ...(m.check ? ["CHECK"] : []), ...(m.mate ? ["MATE"] : []),
      ...(m.develops ? ["DEVELOP"] : []), ...(m.castles ? ["CASTLE"] : []), ...(m.promotes ? ["PROMOTE"] : []),
      ...(/^[cdef][3-6]$/.test(m.to) ? ["CENTER"] : []),
    ]),
  }));
}

/** In free prose "nothing false was found" is not enough: a word the checker
 *  does not know can hide any claim. So a sentence has to say one of the
 *  proved lines again, or be general advice that says nothing about this
 *  board. */
function backed(c: Checked, ledger: Ledger, lang: Language, said: string[], proofs: Proof[]): boolean {
  if (c.general) return true;
  if (said.some((line) => isLine(c.sentence, line, lang))) return true;
  const tokens = tokenize(c.sentence, lang, ledger.names, ledger.classification ? verdictPhrase(ledger.classification, lang) : "");
  // Moves in notation have been looked up in the ledger already.
  const about = things(tokens).filter((x) => !x.startsWith("SAN:"));
  const idea = ideas(tokens).filter((x) => !VERDICTS.has(x) && !["YOU", "OPP", "WHITE", "BLACK", "REPLY"].includes(x));
  const judged = tokens.some((t) => t.c !== null && (VERDICTS.has(t.c) || t.c === "SAN"));
  // "That was a mistake", "Good question": nothing named, nothing claimed.
  if (!about.length && !idea.length) return judged || !tokens.some((t) => t.c === "THIS" || t.c === "OPP" || t.c === "MOVE");
  // "The knight on f6 feels lonely": a piece, and nothing the checker knows about it.
  if (about.length && !idea.length && !judged && !tokens.some((t) => ["MOVE", "TO", "FROM", "BETTER", "GEN"].includes(t.c ?? "") || INVITES.test(t.w))) return false;
  // "Develop your pieces" tells the player what to do, not what is on the board.
  if (!about.length && idea.every((x) => ADVICE.has(x)) && !tokens.some((t) => ["THIS", "OPP", "PAST", "STILL"].includes(t.c ?? "") || (t.c === "YOU" && !t.flags.some((f) => f.startsWith("poss"))))) return true;
  const lines = said.map((line): Proof => { const ts = tokenize(line, lang); return { things: things(ts), ideas: ideas(ts) }; });
  return [...lines, ...playProofs(ledger), ...moveProofs(ledger), ...proofs].some((p) => inOrder(about, p.things) && idea.every((x) => p.ideas.includes(x) || SAME[x]?.some((y) => p.ideas.includes(y))));
}

/** "The best move was the pawn to g6", when g6 is the opponent's answer, and
 *  "the best answer is the knight to g6" when that is what the player missed. */
function wrongSide(tokens: Token[], ledger: Ledger): boolean {
  if (!tokens.some((t) => t.c === "BETTER")) return false;
  const answers = tokens.some((t) => t.c === "REPLY" || (t.c === "OPP" && !t.flags.includes("obj")));
  const about = things(tokens);
  const to = about.find((x, i) => x.startsWith("SQ:") && !about[i + 1]?.startsWith("SQ:"))?.slice(3);
  const who = new Set(ledger.moves.filter((m) => !m.threat && m.to === to && about[0] === m.piece.toUpperCase()).map((m) => m.color));
  return who.size === 1 && who.has(ledger.mover) === answers;
}

/** Free prose: the sentences that hold are shown, the others are left out. */
export function keepProved(answer: string, ledger: Ledger, lang: Language, opts: CheckOptions & { proofs?: Proof[] } = {}): Assembled {
  const checked = checkText(answer.replace(/^\s*(?:\d{1,2}[.)]|[-*•])\s+/gmu, ""), ledger, lang, opts);
  for (const c of checked) if (c.ok && !backed(c, ledger, lang, opts.said ?? [], opts.proofs ?? [])) Object.assign(c, { ok: false, why: "not one of the proved lines" });
  for (const c of checked) if (c.ok && wrongSide(tokenize(c.sentence, lang, ledger.names), ledger)) Object.assign(c, { ok: false, why: "whose move it is" });
  // About a piece or a square, a word nobody knows may be the claim itself
  // ("which leaves the pawn on c7 open to attack").
  const words = new Set((opts.said ?? []).flatMap((line) => tokenize(line, lang).map((t) => t.w.slice(0, 5))));
  const verdict = ledger.classification ? verdictPhrase(ledger.classification, lang) : "";
  for (const c of checked) {
    const tokens = c.ok ? tokenize(c.sentence, lang, ledger.names, verdict) : [];
    if (!things(tokens).length) continue;
    const odd = tokens.find((t) => t.c === null && t.w.length > 3 && t.w !== "qverdict" && !words.has(t.w.slice(0, 5)) && !harmless(t.w, lang));
    if (odd) Object.assign(c, { ok: false, why: `a word nobody checked: ${odd.w}` });
  }
  // "That wins a rook" says nothing once the sentence it points to is gone.
  checked.forEach((c, i) => {
    const before = checked[i - 1];
    if (c.ok && before && !before.ok && tokenize(c.sentence, lang).find((t) => t.c !== "SEP")?.c === "THIS") Object.assign(c, { ok: false, why: "points to a sentence that is not shown" });
  });
  const good = checked.filter((c) => c.ok);
  const dropped = checked.filter((c) => !c.ok);
  // Praise for a mistake is not a slip in one sentence: the answer is built on
  // it. The same goes for an answer that is mostly wrong.
  const broken = dropped.some((c) => /^(praise|blame|language)/.test(c.why ?? "")) || good.length < dropped.length || !good.length;
  return { text: broken ? null : good.map((c) => c.sentence).join(" "), kept: good.length, dropped };
}

/** Prose without numbers can lose the reason or the better move with a sentence
 *  that did not hold. Those lines are then added as written. */
export function withReasons(shown: Assembled, script: ScriptLine[], lang: Language): Assembled {
  if (!shown.text || !shown.dropped.length) return shown;
  const has = new Set(things(tokenize(shown.text, lang)));
  // The squares say which move it was; a line without any goes by its pieces.
  const missing = (line: string) => {
    const all = things(tokenize(line, lang));
    const squares = all.filter((x) => x.startsWith("SQ:"));
    return (squares.length ? squares : all).some((x) => !has.has(x));
  };
  const lost = script.filter((l) => (l.kind === "why" || l.kind === "better") && missing(l.text));
  return { ...shown, text: [shown.text, ...lost.map((l) => l.text)].join(" ") };
}

/** The proved lines as they are: the answer without a model. */
export const plainText = (said: string[]): string => said.join(" ");

/** The sentence of a hint that names the move, or null. The lines of a hint say
 *  what a good move does; which piece goes where is for the player to find. */
export function givesMoveAway(text: string, said: string[], lang: Language): string | null {
  const known = new Set(said.flatMap((line) => ideas(tokenize(line, lang))));
  return splitSentences(text, lang).find((sentence) => {
    const tokens = tokenize(sentence, lang);
    if (tokens.some((t) => t.c === "SAN")) return true;
    if (said.some((line) => isLine(sentence, line, lang))) return false;
    const piece = tokens.some((t) => t.c !== null && PIECES.has(t.c) && !t.flags.includes("pl"));
    return (piece || tokens.some((t) => t.c === "SQ")) && tokens.some((t) => (t.c === "MOVE" && !!t.flags.length) || (["TAKE", "CASTLE", "PROMOTE", "DEVELOP"].includes(t.c ?? "") && !known.has(t.c!)));
  }) ?? null;
}
