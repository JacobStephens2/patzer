import { Chess, type Color } from "chess.js";
import type { Audience, Classification, Language } from "../types.js";
import { phrases, type ExplainCoaching } from "./coaching.js";
import { pieceNames } from "./locales.js";
import { TAILS } from "./reasons-tails.js";
import type { Reason } from "./reasons-types.js";
import { storyText } from "./story.js";
import { moveMotifs } from "./tactics.js";
import { splitSentences } from "./verify-text.js";
import { buildLedger, movesFromWords, type Ledger, type Scope } from "./verify-ledger.js";

// The proved sentences of an answer, ready to be shown, in the order a coach
// says them. The model only rewrites these to sound warmer: it is never asked
// for a chess fact, and a sentence it spoils is replaced by the line it came
// from. They also ARE the answer when there is no usable model.

export type LineKind = "verdict" | "why" | "next" | "better" | "then" | "history" | "rule";

export interface ScriptLine {
  kind: LineKind;
  text: string;
  /** Which line of play the sentence is about. */
  scope: Scope;
}

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Only an answer to a move that was a mistake has a rule and a better move. */
export function explainScript(coaching: ExplainCoaching, lang: Language, opts: { verdict?: boolean; trueHanging?: string | null } = {}): ScriptLine[] {
  const f = coaching.facts;
  const T = storyText(lang);
  const lines: ScriptLine[] = [];
  const add = (kind: LineKind, text: string | null | undefined, scope: Scope) => {
    if (text && !lines.some((l) => l.text === text)) lines.push({ kind, text, scope });
  };
  const ends = (x: unknown) => (x as { result?: string } | null | undefined)?.result;
  if (opts.verdict !== false) add("verdict", `${capital(String(f.verdict ?? ""))}.`, "played");
  for (const w of (f.why as string[] | undefined) ?? []) {
    // With a proved reason the better move is one of the reasons.
    if (w.startsWith(TAILS[lang].better)) add("better", w, "better");
    else add("why", w, "played");
  }
  if (opts.trueHanging) add("why", opts.trueHanging, "played");
  if (ends(f.if_played)) add("next", T.after(ends(f.if_played)!), "played");
  // With a proved reason the bare moves of the line add nothing.
  else if (!coaching.reasons.length) add("next", f.opponent_reply as string | null, "played");
  if (f.better_move) add("better", `${TAILS[lang].better} ${String(f.better_move)}.`, "better");
  if (f.better_move && ends(f.if_better)) add("then", T.then(ends(f.if_better)!), "better");
  add("history", (f.player_history as string[] | undefined)?.[0], "played");
  add("rule", f.takeaway as string | null, "played");
  return lines;
}

/** "Left unprotected: the queen on d4" is only literally true without a single
 *  defender. For a piece that is defended but attacked by something cheaper
 *  this gives the wording that is: attacked and not safe. */
export function attackedNotSafe(fen: string, san: string, lang: Language, aud: Audience): string | null {
  const hangs = moveMotifs(fen, san)?.hangs.slice(0, 2) ?? [];
  if (!hangs.length) return null;
  const after = new Chess(fen);
  after.move(san, { strict: false });
  const side = other(after.turn());
  if (hangs.every((p) => after.attackers(p.square, side).length === 0)) return null;
  const P = phrases(lang);
  return P.hint.ourHanging(hangs.map((p) => `${pieceNames(lang, aud)[p.type.toUpperCase()]} ${P.on} ${p.square}`).join(", "));
}
const other = (c: Color): Color => (c === "w" ? "b" : "w");

export interface ExplainedMove {
  fen: string;
  played_san: string;
  classification: Classification;
  player: Color | null;
  previous?: { fen: string; san: string } | null;
  best_pv?: string[];
  reply_pv?: string[];
}

/** The ledger of an explained move: its two lines, the engine's view, the
 *  proved reasons and the numbers its own sentences use. */
export function explainLedger(move: ExplainedMove, coaching: ExplainCoaching & { reasons?: Reason[] }, lang: Language, aud: Audience): Ledger {
  const f = coaching.facts;
  const safeWords = (text: unknown, fen: string) => (typeof text === "string" ? movesFromWords(text, fen, lang, aud) : []);
  let after: string | null = null;
  try {
    const c = new Chess(move.fen);
    c.move(move.played_san, { strict: false });
    after = c.fen();
  } catch { /* an unplayable move has no line */ }
  const told = coaching.story.played?.moves.map((m) => m.san) ?? [];
  const known = after ? (move.reply_pv?.length ? move.reply_pv : safeWords(f.opponent_reply, after)).slice(0, 6) : [];
  // A mate in one needs no engine line: the board shows it.
  const mate = after && !known.length && told.length < 2 ? new Chess(after).moves().find((san) => san.endsWith("#")) : undefined;
  const reply = mate ? [mate] : known;
  const playedLine = told.length > reply.length ? told : [move.played_san, ...reply];
  const best = coaching.bestSan;
  const better = coaching.story.better?.moves.map((m) => m.san) ?? [];
  const bestPv = move.best_pv?.[0] === best ? move.best_pv!.slice(0, 6) : [];
  const others = ((f.other_good_moves as string[] | undefined) ?? []).map((text) => safeWords(text, move.fen).slice(0, 1)).filter((l) => l.length);
  const history = [...((f.player_history as string[] | undefined) ?? [])].join(" ");
  // Moves named by the player's history (the opening trainer) are proved too.
  const trained = history ? safeWords(history, move.fen).slice(0, 1) : [];
  return buildLedger({
    fen: move.fen, player: move.player, playedSan: move.played_san, bestSan: best, classification: move.classification, previous: move.previous ?? null,
    playedLine, betterLine: better.length > bestPv.length ? better : bestPv.length ? bestPv : best ? [best] : [],
    otherLines: [...others, ...(trained.length ? [trained] : [])],
    story: coaching.story, reasons: coaching.reasons ?? [],
    cpBefore: coaching.eval_before_cp, cpAfter: coaching.eval_after_cp,
    goodSans: others.map((l) => l[0]!), numbers: history.match(/\d+/g) ?? [],
  });
}

/** The lines an explanation is made of, and the ledger that proves them. */
export function explainAnswer(move: ExplainedMove, coaching: ExplainCoaching, lang: Language, aud: Audience, opts: { verdict?: boolean } = {}): { script: ScriptLine[]; ledger: Ledger } {
  const ledger = explainLedger(move, coaching, lang, aud);
  const byReason = coaching.reasons.length > 0;
  const all = explainScript(coaching, lang, { ...opts, trueHanging: byReason || coaching.facts.tone !== "correct" || ledger.player !== ledger.mover ? null : attackedNotSafe(move.fen, move.played_san, lang, aud) });
  // Every line comes with its proof and is shown as written. Only "the position
  // was already losing" goes when the opponent moved: the player would take it
  // to be about their own position.
  const lines = ledger.player === ledger.mover ? all : all.filter((l) => l.text !== phrases(lang).alreadyLost);
  return { script: lines.flatMap((l) => bySentence(l, lang)), ledger };
}

/** The lines the model says again. The rule of thumb at the end is shown as it
 *  is written: it is good advice in every language, and a small model turned
 *  "look for two enemy pieces" into "look for two opponents". */
export const toSay = (script: ScriptLine[]): string[] => (script.at(-1)?.kind === "rule" ? script.slice(0, -1) : script).map((l) => l.text);

/** One claim per line: a model that gets two sentences under one number answers
 *  with two numbers, and all that follow are off by one. */
const bySentence = (line: ScriptLine, lang: Language): ScriptLine[] =>
  (line.kind === "rule" || line.kind === "history" ? [line] : splitSentences(line.text, lang).map((text) => ({ ...line, text: text.trim() })));

/** The lines of a hint: where to look and what a good move would do. */
export function hintScript(facts: Record<string, unknown>, aud: Audience = "beginner"): ScriptLine[] {
  const lines: ScriptLine[] = [];
  const add = (kind: LineKind, text: unknown) => { if (typeof text === "string" && text) lines.push({ kind, text, scope: "now" }); };
  for (const l of ((facts.where_to_look as string[] | undefined) ?? []).slice(0, aud === "kid" ? 1 : 3)) add("why", l);
  add("better", facts.best_move_idea);
  add("history", (facts.player_history as string[] | undefined)?.[0]);
  add("rule", facts.takeaway);
  return lines;
}

