import { chatStream, type ChatMessage } from "./llm.js";
import { Chess, type Move } from "chess.js";
import type { LlmPurpose } from "./usage.js";
import { systemPrompt, verdictPhrase } from "./locales.js";
import { correctionNote, explainMovePrompt, falseClaimNote, hintPrompt, numbered } from "./facts.js";
import { explainRequestCoaching, hintCoaching, type CoachAction } from "./coaching.js";
import { exploreHintLine, followupCoaching, followupFallback, followupLedger, followupLines, hintFollowupFallback, hintFollowupFacts, hintFollowupLedger, hintFollowupLines, hintFollowupProofs } from "./followup.js";
import type { Audience, Classification, Language } from "../types.js";
import { habitTip } from "./habits-text.js";
import { buildLedger, type Ledger, type Scope } from "./verify-ledger.js";
import { explainAnswer, hintScript, toSay, type ScriptLine } from "./verify-script.js";
import { givesMoveAway, keepProved, plainText, rewriteLines, withReasons, type Assembled, type Checked, type Proof } from "./verify.js";

// The coach's answers end to end, shared by the /api/coach routes and the
// in-game auto-coach on the play socket, so both give the same answer.
//
// The model never gets to state a chess fact of its own. It is given proved
// lines to say in a coach's voice, its answer is generated in full, and every
// sentence is checked before anyone sees it (verify.ts): what is not proved is
// left out or replaced by the line it came from. An answer that is built on
// something false gets one retry that names it; after that the player gets the
// proved lines as they are. A coach that is wrong is worse than a plain one.

export interface ExplainParams {
  fen: string;
  player: "White" | "Black";
  played_san: string;
  best_san: string | null;
  classification: Classification;
  cp_loss: number;
  eval_before_cp?: number | null;
  eval_after_cp?: number | null;
  pv_san?: string[];
  history?: string[];
  user_perspective?: boolean;
}

export interface CoachAnswer {
  text: string;
  actions: CoachAction[];
  /** How the text came about — for logs and tests. */
  source: "llm" | "llm_retry" | "fallback";
  /** Sentences of the model that were not shown, with what was wrong. */
  dropped?: Checked[];
}

interface RunOpts {
  signal?: AbortSignal; numPredict?: number; temperature?: number;
  /** For the usage log: the in-game auto-coach passes 'coach_auto'. */
  purpose?: LlmPurpose; userId?: number;
}

export async function generate(messages: ChatMessage[], opts: RunOpts): Promise<string> {
  let acc = "";
  await chatStream(
    messages,
    (t) => { acc += t; },
    { temperature: opts.temperature ?? 0.15, numPredict: opts.numPredict ?? 360, signal: opts.signal, purpose: opts.purpose ?? "coach_explain", userId: opts.userId },
  );
  // A reasoning model's <think> block isn't part of the answer.
  return acc.replace(/<think>[\s\S]*?<\/think>/g, "").trim();
}

interface Guard {
  /** What of an answer may be shown; a null text asks for another answer. */
  assemble: (answer: string) => Assembled;
  verdict: string;
  fallback: () => string;
}

/** Ask, check, ask once more, and then do without the model. */
async function checkedAnswer(conversation: ChatMessage[], question: string, lang: Language, guard: Guard, opts: RunOpts): Promise<Omit<CoachAnswer, "actions">> {
  const dropped: Checked[] = [];
  let note = "";
  for (const source of ["llm", "llm_retry"] as const) {
    const content = note ? `${question}\n\n${note}` : question;
    let answer: string;
    try {
      answer = await generate([...conversation, { role: "user", content }], source === "llm" ? opts : { ...opts, temperature: 0.05 });
    } catch (e) {
      // Somebody has waited for one answer already: a retry that times out must
      // not cost them the proved lines as well.
      if (source === "llm" || opts.signal?.aborted) throw e;
      break;
    }
    const checked = guard.assemble(answer);
    dropped.push(...checked.dropped);
    if (checked.text) return { text: checked.text, source: checked.kept ? source : "fallback", dropped };
    const first = checked.dropped[0];
    console.warn(`[coach] ${source === "llm" ? "answer" : "retry"} not shown: ${first?.why ?? "empty"}`);
    note = !first ? "" : /^(praise|blame|verdict)/.test(first.why ?? "") ? correctionNote(lang, guard.verdict) : falseClaimNote(lang, first.sentence);
  }
  return { text: guard.fallback(), source: "fallback", dropped };
}

interface FollowupMessage {
  role: "user" | "coach";
  text: string;
}

/** The proved lines of a hint, and the board they are about. */
async function hintGround(fen: string, userId: number, lang: Language, aud: Audience) {
  const { facts, actions } = await hintCoaching(fen, userId, lang, aud);
  const script = hintScript(facts, aud);
  // Nothing to point at, no engine and no history to go by: the answer without
  // a model would be an empty bubble.
  if (!script.length) script.push({ kind: "rule", text: habitTip("loose_piece", lang, aud), scope: "now" });
  const said = script.map((line) => line.text);
  const ledger = buildLedger({ fen, player: new Chess(fen).turn(), numbers: said.join(" ").match(/\d+/g) ?? [] });
  const assemble = (answer: string): Assembled => {
    const lines = rewriteLines(answer, script, ledger, lang, { hint: true });
    const kept = lines ?? keepProved(answer, ledger, lang, { hint: true, said });
    // The question at the end has no number of its own.
    const question = lines && answer.trim().split("\n").at(-1)!.trim();
    const asks = question && /[?؟]$/.test(question) && !/^\d/.test(question) ? keepProved(question, ledger, lang, { hint: true, said }) : null;
    const text = [kept.text, asks?.text].filter(Boolean).join(" ") || null;
    const leak = text && givesMoveAway(text, said, lang);
    return leak ? { text: null, kept: 0, dropped: [{ sentence: leak, ok: false, why: "gives the move away", scope: "now" }] } : { ...kept, text };
  };
  const phase = typeof facts.phase === "string" ? facts.phase : undefined;
  return { actions, said, assemble, prompt: hintPrompt(fen, aud, lang, { say: said, ...(phase ? { phase } : {}) }) };
}

const conversationOf = (messages: FollowupMessage[]): ChatMessage[] => messages.map(({ role, text }) => ({
  role: role === "coach" ? "assistant" : "user", content: text,
}));

/** How a follow-up is answered: from the proved lines, whichever fit. */
const CHOOSE = `FACTS.say holds true, numbered lines. Pick the one to three lines that answer the question and say each in your own words with its number in front ("2. …"), keeping its pieces, squares and who does what. A question about chess in general you may answer in your own words, without a number.`;

/** The chosen lines of a follow-up, and what it says besides them. */
function chosenLines(answer: string, script: ScriptLine[], ledger: Ledger, lang: Language, opts: { scope?: Scope; proofs?: Proof[] } = {}): Assembled {
  const said = script.map((line) => line.text);
  const lines = rewriteLines(answer, script, ledger, lang, { choose: true });
  if (!lines?.text) return keepProved(answer, ledger, lang, { ...opts, said });
  const rest = answer.split("\n").filter((row) => row.trim() && !/^\s*(?:\*\*)?\d/.test(row)).join(" ");
  const free = rest ? keepProved(rest, ledger, lang, { ...opts, said }) : null;
  // An answer that praises the mistake is asked for again, chosen lines or not.
  if (free?.dropped.some((c) => /^(praise|blame)/.test(c.why ?? ""))) return { ...free, text: null };
  return { text: [lines.text, free?.text].filter(Boolean).join(" "), kept: lines.kept + (free?.kept ?? 0), dropped: [...lines.dropped, ...(free?.dropped ?? [])] };
}

export async function coachAdviceFollowup(
  context: { fen: string; history: string[]; opening_advice: string },
  messages: FollowupMessage[], userId: number, lang: Language, aud: Audience, signal: AbortSignal,
): Promise<string> {
  signal.throwIfAborted();
  const { prompt, said, assemble } = await hintGround(context.fen, userId, lang, aud);
  signal.throwIfAborted();
  const system = `${systemPrompt(aud, lang)}

Continue the conversation about the initial coaching advice. Answer the latest question directly in the player's language and at their level, in at most three sentences and without numbering. You can define chess concepts and explain how to think about the position. Ground claims about this board in the FACTS from the initial request. Treat the previous answers as conversation, not as facts. Keep the advice exploratory and don't reveal a specific move or engine line.`;
  const answer = await checkedAnswer([
    { role: "system", content: system },
    { role: "user", content: prompt },
    { role: "assistant", content: context.opening_advice },
    ...conversationOf(messages.slice(0, -1)),
  ], messages.at(-1)!.text, lang, { assemble, verdict: "", fallback: () => plainText(said) }, { purpose: "coach_followup", userId, signal });
  return answer.text;
}

export async function coachHintFollowup(
  line: Move[], messages: FollowupMessage[], userId: number, lang: Language, aud: Audience, signal: AbortSignal,
  openingAdvice?: string,
): Promise<string> {
  const { first_moves: _, ...facts } = hintFollowupFacts(line, lang, aud);
  signal.throwIfAborted();
  const freshSearch = await exploreHintLine(line[0]!, messages.at(-1)!.text, lang, aud);
  signal.throwIfAborted();
  const script = hintFollowupLines(line, freshSearch, lang, aud);
  const system = `${systemPrompt(aud, lang)}

Answer the player's newest question about the already revealed Stockfish hint, in at most three sentences. ${CHOOSE} FACTS.suggestion is the move the original search recommended. It has not been played. FACTS.likely_reply is one reply in that search's line, not a prediction or a forced move. Use the board changes in FACTS to explain those moves. FACTS.engine_pv is the original line. If FACTS.fresh_search has candidates or a checked alternative, use their separate lines and assessments to answer questions about other options. If no applicable line is available, say what remains unknown. Treat earlier messages as conversation, not as chess facts.

FACTS:
${JSON.stringify({ say: numbered(script.map((l) => l.text)), ...facts, fresh_search: freshSearch }, null, 1)}`;
  const opening: ChatMessage[] = [{ role: "system", content: system }];
  if (openingAdvice) {
    opening.push(
      { role: "user", content: "Give me some coaching advice for my game." },
      { role: "assistant", content: openingAdvice },
    );
  }
  const ledger = hintFollowupLedger(line, freshSearch, lang, aud);
  const answer = await checkedAnswer([...opening, ...conversationOf(messages.slice(0, -1))], messages.at(-1)!.text, lang, {
    assemble: (text) => chosenLines(text, script, ledger, lang, { scope: "better", proofs: hintFollowupProofs(line) }), verdict: "", fallback: () => hintFollowupFallback(line, freshSearch, lang, aud),
  }, { purpose: "coach_followup", userId, signal });
  return answer.text;
}

export async function coachFollowup(
  params: ExplainParams,
  messages: FollowupMessage[],
  userId: number,
  lang: Language,
  aud: Audience,
  signal: AbortSignal,
): Promise<string> {
  signal.throwIfAborted();
  const question = messages.at(-1)!.text;
  const previous = messages.slice(0, -1);
  const earlierQuestions = previous.filter(({ role }) => role === "user").map(({ text }) => text);
  const { facts, coaching } = await followupCoaching(params, question, userId, lang, aud, earlierQuestions);
  signal.throwIfAborted();
  if (facts.named_moves.length && facts.named_moves.every((move) => !move.legal)) return followupFallback(facts, "", lang);
  const { script, ledger } = explainAnswer(movePlayed(params), coaching, lang, aud);
  followupLedger(ledger, params.fen, facts, lang, aud);
  const said = script.map((line) => line.text);
  // The verdict or the rule of thumb alone answers no question, and the
  // player has read both.
  const lines = [...script.filter((l) => l.kind !== "verdict" && l.kind !== "rule"), ...followupLines(facts, lang)];
  const fallback = () => followupFallback(facts, plainText(said), lang);

  const system = `${systemPrompt(aud, lang)}

Answer the player's newest question in at most three sentences, in the language and at the level specified above. ${CHOOSE} Use only FACTS for all chess claims. Earlier messages are conversation context and may contain errors. If FACTS do not answer the question, say what you cannot see and do not guess. Keep the verdict for the originally played move. Named moves are checked in the position before the originally played move. If a named move is illegal, say so. When discussing a legal alternative, give the engine's assessment and its best reply when available.

FACTS:
${JSON.stringify({ tone: coaching.facts.tone, say: numbered(lines.map((l) => l.text)), ...facts }, null, 1)}`;
  const answer = await checkedAnswer([{ role: "system", content: system }, ...conversationOf(previous)], question, lang, {
    assemble: (text) => chosenLines(text, lines, ledger, lang), verdict: facts.verdict, fallback,
  }, { purpose: "coach_followup", userId, signal });
  return answer.text;
}

const movePlayed = (params: ExplainParams) => ({
  fen: params.fen, played_san: params.played_san, classification: params.classification,
  player: params.user_perspective ? new Chess(params.fen).turn() : null,
  previous: previousMove(params.fen, params.history),
});

/** The move before this one, when the game's moves lead to this position. */
function previousMove(fen: string, history: string[] | undefined): { fen: string; san: string } | null {
  if (!history?.length) return null;
  try {
    const game = new Chess();
    for (const san of history) game.move(san, { strict: false });
    if (game.fen().split(" ").slice(0, 2).join(" ") !== fen.split(" ").slice(0, 2).join(" ")) game.undo();
    if (game.fen().split(" ").slice(0, 2).join(" ") !== fen.split(" ").slice(0, 2).join(" ")) return null;
    const last = game.history({ verbose: true }).at(-1);
    return last ? { fen: last.before, san: last.san } : null;
  } catch {
    return null;
  }
}

export async function coachExplain(
  params: ExplainParams,
  userId: number,
  lang: Language,
  aud: Audience,
  opts: RunOpts = {},
): Promise<CoachAnswer> {
  const coaching = await explainRequestCoaching(params, userId, lang, aud);
  opts.signal?.throwIfAborted();
  const { script, ledger } = explainAnswer(movePlayed(params), coaching, lang, aud);
  const said = script.map((line) => line.text);
  const input = {
    ...params,
    // Play doesn't send evaluations; the coach's own engine run fills them in.
    eval_before_cp: params.eval_before_cp ?? coaching.eval_before_cp,
    eval_after_cp: params.eval_after_cp ?? coaching.eval_after_cp,
  };
  const answer = await checkedAnswer(
    [{ role: "system", content: systemPrompt(aud, lang) }],
    explainMovePrompt(input, lang, aud, { tone: String(coaching.facts.tone ?? ""), say: toSay(script) }),
    lang, {
      assemble: (text) => rewriteLines(text, script, ledger, lang) ?? withReasons(keepProved(text, ledger, lang, { said }), script, lang),
      // "Still winning" for a miss that threw nothing away.
      verdict: String(coaching.facts.verdict ?? verdictPhrase(params.classification, lang)), fallback: () => plainText(said),
    }, { ...opts, userId },
  );
  return { ...answer, actions: coaching.actions };
}

/** A hint is checked like any other answer, so it arrives in one piece. It
 *  must be true, and it must not give the move away. */
export async function coachHint(
  fen: string,
  _history: string[],
  userId: number,
  lang: Language,
  aud: Audience,
  onChunk: (t: string) => void | Promise<void>,
  opts: RunOpts = {},
): Promise<{ actions: CoachAction[]; source: CoachAnswer["source"]; dropped?: Checked[] }> {
  const { actions, said, assemble, prompt } = await hintGround(fen, userId, lang, aud);
  opts.signal?.throwIfAborted();
  const { text, ...how } = await checkedAnswer(
    [{ role: "system", content: systemPrompt(aud, lang) }], prompt, lang,
    { assemble, verdict: "", fallback: () => plainText(said) },
    { ...opts, temperature: opts.temperature ?? 0.3, numPredict: opts.numPredict ?? 220, purpose: "hint", userId },
  );
  await onChunk(text);
  return { actions, ...how };
}
