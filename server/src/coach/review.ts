// Per-game written Game Review — chess.com Game Report parity.
// Stockfish analysis + ECO + key moments, told by the coach. What each part
// says is written here from proved lines; the model only words it more warmly,
// in one small call per part, so that weak local models (gemma2:2b,
// qwen2.5:3b) manage and one that fails costs a single part.
//
// Every move says who played it. A key moment that was the opponent's move is
// described as the opponent's, never as "you played …". The page already shows
// accuracy and Elo, so no part repeats them.
//
// Parts are written one after the other, with a `progress` event after each
// for the stepper on the page: a local model serves one request at a time.
//
// Output is cached in `analyses.prose_json`, keyed by (prose_version,
// language, audience). It is written again only when one of those changes.

import { generate } from './explain.js';
import { rewritePrompt } from './facts.js';
import { systemPrompt, sanToNatural, verdictPhrase } from './prompts.js';
import { explainCoaching, phrases } from './coaching.js';
import { habitName } from './habits-text.js';
import { habitOf } from './reasons.js';
import { storyText } from './story.js';
import { cpToWinPct } from '../chess/classifier.js';
import type { Ledger } from './verify-ledger.js';
import { explainAnswer, type LineKind, type ScriptLine, toSay } from './verify-script.js';
import { plainText, rewriteLines } from './verify.js';
import type { AnalysisResult, AnalyzedMove, Audience, Classification, GamePhase, KeyMomentSummary, Language } from '../types.js';

// Bump on every output-shape or prompt change so cached prose at the old
// version is invalidated.
// v2 = chess.com parity pass.
// v3 = anti-hallucination FACTS pass: piece inventory + win-prob in key moments.
// v4 = whose move it was; coaching facts in key moments; a summary with content.
// v5 = no numbers anywhere (R12); fallbacks explain from the coach's facts.
// v6 = key moments tell what follows the move and the better one, played out
//      to the end; everyday words instead of chess-report phrases.
// v7 = every sentence is a proved line or a checked rewording of one.
export const REVIEW_PROSE_VERSION = 7;

// The review is made of proved lines, like every other answer of the coach
// (verify-script.ts). The model only says them again more warmly, and what it
// spoils is replaced by the line itself (verify.ts).
//
// Every language-dependent string in this file lives in REVIEW_TEXT so adding
// a language is one table entry (same pattern as prompts.ts).
interface ReviewText {
  /** How a line names the mover: the player ("you") or their opponent. */
  you: string;
  opponent: string;
  result: Record<'win' | 'loss' | 'draw', string>;
  phase: Record<GamePhase, string>;
  // Never numbers: "the cost was 6.2 pawns" teaches a beginner nothing.
  fallbackPhaseClean: (phase: string) => string;
  fallbackPhaseCostly: (phase: string, move: number, played: string, better: string | null) => string;
  /** One move of the game and what it was worth. */
  move: (n: number, by: string, played: string, verdict: string) => string;
  fallbackTurn: (move: number, by: string, played: string, verdict: string) => string;
  fallbackFix: (move: number, played: string, better: string) => string;
  fallbackClean: string;
  fallbackHabit: string;
  opened: (name: string) => string;
  /** How far both sides followed known opening moves. */
  known: (n: number) => string;
}

const REVIEW_TEXT: Record<Language, ReviewText> = {
  en: {
    you: 'you',
    opponent: 'the opponent',
    result: { win: 'you won', loss: 'you lost', draw: 'draw' },
    phase: { opening: 'opening', middlegame: 'middlegame', endgame: 'endgame' },
    fallbackPhaseClean: (phase) => `No serious mistakes in the ${phase}.`,
    fallbackPhaseCostly: (phase, n, played, better) => `In the ${phase}, the costly move was ${played} on move ${n}${better ? `; better was ${better}` : ''}.`,
    move: (n, by, played, verdict) => `Move ${n} (${by}): ${played} — ${verdict}.`,
    fallbackTurn: (n, by, played, verdict) => `The game turned on move ${n} (${by}): ${played} — ${verdict}.`,
    fallbackFix: (n, played, better) => `The most important thing to fix: ${played} on move ${n} — better was ${better}.`,
    fallbackClean: 'No big mistakes from you in this game — keep checking every move like this.',
    fallbackHabit: 'The habit that helps most: before every move, check what the opponent can capture and every check they can give.',
    opened: (name) => `The opening was ${name}.`,
    known: (n) => `Both sides played known opening moves up to move ${n}.`,
  },
  ar: {
    you: 'أنت',
    opponent: 'الخصم',
    result: { win: 'لقد فزت', loss: 'لقد خسرت', draw: 'تعادل' },
    phase: { opening: 'الافتتاحية', middlegame: 'وسط اللعب', endgame: 'نهاية اللعب' },
    fallbackPhaseClean: (phase) => `لا أخطاء كبيرة في مرحلة ${phase}.`,
    fallbackPhaseCostly: (phase, n, played, better) => `في مرحلة ${phase} كانت النقلة المكلفة ${played} في النقلة رقم ${n}${better ? `؛ وكانت الأفضل ${better}` : ''}.`,
    move: (n, by, played, verdict) => `النقلة ${n} (${by}): ${played} — ${verdict}.`,
    fallbackTurn: (n, by, played, verdict) => `تحولت المباراة في النقلة رقم ${n} (${by}): ${played} — ${verdict}.`,
    fallbackFix: (n, played, better) => `أهم ما ينبغي إصلاحه: ${played} في النقلة رقم ${n} — الأفضل ${better}.`,
    fallbackClean: 'لم ترتكب أخطاء كبيرة في هذه المباراة — واصل التحقق من كل نقلة بهذه الطريقة.',
    fallbackHabit: 'أفضل عادة: قبل كل نقلة، تحقق مما يمكن للخصم أخذه وكل كش يمكنه توجيهه.',
    opened: (name) => `كانت الافتتاحية ${name}.`,
    known: (n) => `حتى النقلة ${n} لعب الطرفان نقلات افتتاحية معروفة.`,
  },

  fa: {
    you: 'تو',
    opponent: 'حریف',
    result: { win: 'تو بردی', loss: 'تو باختی', draw: 'مساوی' },
    phase: { opening: 'گشایش', middlegame: 'وسط بازی', endgame: 'آخر بازی' },
    fallbackPhaseClean: (phase) => `در مرحلهٔ «${phase}» اشتباه جدی‌ای نبود.`,
    fallbackPhaseCostly: (phase, n, played, better) => `در مرحلهٔ «${phase}»، حرکت پرهزینه ${played} در حرکت ${n} بود${better ? `؛ بهتر بود ${better}` : ''}.`,
    move: (n, by, played, verdict) => `حرکت ${n} (${by}): ${played} — ${verdict}.`,
    fallbackTurn: (n, by, played, verdict) => `بازی در حرکت ${n} (${by}) ورق خورد: ${played} — ${verdict}.`,
    fallbackFix: (n, played, better) => `مهم‌ترین چیزی که باید درست شود: ${played} در حرکت ${n} — بهتر بود ${better}.`,
    fallbackClean: 'در این بازی اشتباه بزرگی نکردی — همین‌طور هر حرکت را بررسی کن.',
    fallbackHabit: 'عادتی که بیشترین کمک را می‌کند: قبل از هر حرکت ببین حریف چه چیزی را می‌تواند بگیرد و چه کیش‌هایی می‌تواند بدهد.',
    opened: (name) => `گشایش بازی ${name} بود.`,
    known: (n) => `تا حرکت ${n} هر دو طرف حرکت‌های شناخته‌شدهٔ گشایش را بازی کردند.`,
  },
  bg: {
    you: 'ти',
    opponent: 'противникът',
    result: { win: 'ти спечели', loss: 'ти загуби', draw: 'реми' },
    phase: { opening: 'дебют', middlegame: 'мителшпил', endgame: 'ендшпил' },
    fallbackPhaseClean: (phase) => `Без сериозни грешки в ${phase}а.`,
    fallbackPhaseCostly: (phase, n, played, better) => `В ${phase}а скъпият ход беше ${played} на ход ${n}${better ? `; по-добре беше ${better}` : ''}.`,
    move: (n, by, played, verdict) => `Ход ${n} (${by}): ${played} — ${verdict}.`,
    fallbackTurn: (n, by, played, verdict) => `Партията се обърна на ход ${n} (${by}): ${played} — ${verdict}.`,
    fallbackFix: (n, played, better) => `Най-важното за поправяне: ${played} на ход ${n} — по-добре беше ${better}.`,
    fallbackClean: 'Без големи грешки от теб в тази партия — продължавай да проверяваш всеки ход така.',
    fallbackHabit: 'Навикът, който помага най-много: преди всеки ход провери какво може да вземе противникът и всички шахове, които може да даде.',
    opened: (name) => `Дебютът беше ${name}.`,
    known: (n) => `До ход ${n} и двете страни играха познати дебютни ходове.`,
  },
  es: {
    you: 'tú',
    opponent: 'el rival',
    result: { win: 'ganaste', loss: 'perdiste', draw: 'tablas' },
    phase: { opening: 'apertura', middlegame: 'medio juego', endgame: 'final' },
    fallbackPhaseClean: (phase) => `Fase «${phase}»: sin errores serios.`,
    fallbackPhaseCostly: (phase, n, played, better) => `Fase «${phase}»: la jugada costosa fue ${played} en la jugada ${n}${better ? `; era mejor ${better}` : ''}.`,
    move: (n, by, played, verdict) => `Jugada ${n} (${by}): ${played} — ${verdict}.`,
    fallbackTurn: (n, by, played, verdict) => `La partida cambió en la jugada ${n} (${by}): ${played} — ${verdict}.`,
    fallbackFix: (n, played, better) => `Lo más importante que corregir: ${played} en la jugada ${n}; era mejor ${better}.`,
    fallbackClean: 'Ningún error grande tuyo en esta partida: sigue revisando cada jugada así.',
    fallbackHabit: 'El hábito que más ayuda: antes de cada jugada, mira qué puede capturar el rival y todos los jaques que puede dar.',
    opened: (name) => `La apertura fue ${name}.`,
    known: (n) => `Hasta la jugada ${n}, los dos bandos hicieron jugadas de apertura conocidas.`,
  },
  de: {
    you: 'du',
    opponent: 'der Gegner',
    result: { win: 'du hast gewonnen', loss: 'du hast verloren', draw: 'remis' },
    phase: { opening: 'Eröffnung', middlegame: 'Mittelspiel', endgame: 'Endspiel' },
    fallbackPhaseClean: (phase) => `Phase „${phase}“: keine ernsten Fehler.`,
    fallbackPhaseCostly: (phase, n, played, better) => `Phase „${phase}“: teuer war ${played} im ${n}. Zug${better ? `; besser war ${better}` : ''}.`,
    move: (n, by, played, verdict) => `Zug ${n} (${by}): ${played} — ${verdict}.`,
    fallbackTurn: (n, by, played, verdict) => `Die Partie kippte im ${n}. Zug (${by}): ${played} — ${verdict}.`,
    fallbackFix: (n, played, better) => `Das Wichtigste zum Verbessern: ${played} im ${n}. Zug — besser war ${better}.`,
    fallbackClean: 'Keine großen Fehler in dieser Partie — prüf weiter jeden Zug so.',
    fallbackHabit: 'Die Gewohnheit, die am meisten hilft: Prüf vor jedem Zug, was der Gegner schlagen kann und welche Schachs er geben kann.',
    opened: (name) => `Die Eröffnung war ${name}.`,
    known: (n) => `Bis Zug ${n} spielten beide Seiten bekannte Eröffnungszüge.`,
  },
  ru: {
    you: 'ты',
    opponent: 'соперник',
    result: { win: 'ты выиграл', loss: 'ты проиграл', draw: 'ничья' },
    phase: { opening: 'дебют', middlegame: 'миттельшпиль', endgame: 'эндшпиль' },
    fallbackPhaseClean: (phase) => `Стадия «${phase}»: без серьёзных ошибок.`,
    fallbackPhaseCostly: (phase, n, played, better) => `Стадия «${phase}»: дорогой ход — ${played} на ${n}-м ходу${better ? `; лучше было ${better}` : ''}.`,
    move: (n, by, played, verdict) => `Ход ${n} (${by}): ${played} — ${verdict}.`,
    fallbackTurn: (n, by, played, verdict) => `Партия перевернулась на ${n}-м ходу (${by}): ${played} — ${verdict}.`,
    fallbackFix: (n, played, better) => `Главное, что исправить: ${played} на ${n}-м ходу — лучше было ${better}.`,
    fallbackClean: 'В этой партии без больших ошибок — продолжай так же проверять каждый ход.',
    fallbackHabit: 'Привычка, которая помогает больше всего: перед каждым ходом проверь, что может взять соперник и какие шахи он может дать.',
    opened: (name) => `Дебют партии — ${name}.`,
    known: (n) => `До хода ${n} обе стороны играли известные дебютные ходы.`,
  },
  fr: {
    you: 'vous',
    opponent: "l'adversaire",
    result: { win: 'vous avez gagné', loss: 'vous avez perdu', draw: 'nulle' },
    phase: { opening: 'ouverture', middlegame: 'milieu de partie', endgame: 'finale' },
    fallbackPhaseClean: (phase) => `Phase « ${phase} » : aucune erreur sérieuse.`,
    fallbackPhaseCostly: (phase, n, played, better) => `Phase « ${phase} » : le coup coûteux était ${played} au coup ${n}${better ? ` ; mieux valait ${better}` : ''}.`,
    move: (n, by, played, verdict) => `Coup ${n} (${by}) : ${played} — ${verdict}.`,
    fallbackTurn: (n, by, played, verdict) => `La partie a basculé au coup ${n} (${by}) : ${played} — ${verdict}.`,
    fallbackFix: (n, played, better) => `Le plus important à corriger : ${played} au coup ${n} — mieux valait ${better}.`,
    fallbackClean: 'Aucune grosse erreur de votre part dans cette partie — continuez à vérifier chaque coup ainsi.',
    fallbackHabit: "L'habitude qui aide le plus : avant chaque coup, regardez ce que l'adversaire peut prendre et tous les échecs qu'il peut donner.",
    opened: (name) => `L'ouverture était ${name}.`,
    known: (n) => `Jusqu'au coup ${n}, les deux camps ont joué des coups d'ouverture connus.`,
  },
  uk: {
    you: 'ти',
    opponent: 'суперник',
    result: { win: 'твоя перемога', loss: 'твоя поразка', draw: 'нічия' },
    phase: { opening: 'дебют', middlegame: 'мітельшпіль', endgame: 'ендшпіль' },
    fallbackPhaseClean: (phase) => `Стадія «${phase}»: без серйозних помилок.`,
    fallbackPhaseCostly: (phase, n, played, better) => `Стадія «${phase}»: дорогий хід — ${played} на ${n}-му ході${better ? `; краще було ${better}` : ''}.`,
    move: (n, by, played, verdict) => `Хід ${n} (${by}): ${played} — ${verdict}.`,
    fallbackTurn: (n, by, played, verdict) => `Партія перевернулася на ${n}-му ході (${by}): ${played} — ${verdict}.`,
    fallbackFix: (n, played, better) => `Найважливіше, що виправити: ${played} на ${n}-му ході — краще було ${better}.`,
    fallbackClean: 'У цій партії без великих помилок — і далі перевіряй кожен хід так.',
    fallbackHabit: 'Звичка, яка допомагає найбільше: перед кожним ходом перевір, що може взяти суперник і які шахи він може дати.',
    opened: (name) => `Дебют партії — ${name}.`,
    known: (n) => `До ходу ${n} обидві сторони грали відомі дебютні ходи.`,
  },
};

function reviewText(language: Language): ReviewText {
  return REVIEW_TEXT[language] ?? REVIEW_TEXT.en;
}

export interface PhaseProse {
  from_ply: number;
  to_ply: number;
  accuracy: number;
  acpl: number;
  prose: string;
}

export interface KeyMomentProse extends KeyMomentSummary {
  title: string;
  prose: string;
  /** Whether the move was the player's own (false: the opponent's). */
  by_user: boolean;
}

export interface GameReview {
  version: number;
  language: Language;
  audience: Audience;
  opening: { eco: string; name: string; prose: string } | null;
  summary: string;
  skill_assessment: string;
  phases: { opening: PhaseProse | null; middlegame: PhaseProse | null; endgame: PhaseProse | null };
  key_moments: KeyMomentProse[];
  /** Some parts were written without the model (it was unreachable). */
  degraded?: boolean;
}

export type ProgressEvent =
  | { step: 'opening' | 'phase:opening' | 'phase:middlegame' | 'phase:endgame' | 'summary'; done: number; total: number }
  | { step: 'moment'; index: number; done: number; total: number };

export interface BuildReviewArgs {
  pgn: string;
  analysis: AnalysisResult;
  language: Language;
  audience: Audience;
  userColor: 'white' | 'black';
  /** The player, for the coach's memory of their past games (optional). */
  userId?: number;
  onProgress?: (ev: ProgressEvent) => void;
  signal?: AbortSignal;
  /** How each key moment went on (move number and side → how it ends), filled
   *  in while the moments are written, so the summary tells the same story. */
  endings?: Map<string, string>;
  /** The lesson of the player's own costliest moment, and how much it cost. */
  lesson?: { text: string; cost: number };
  /** Called whenever a part had to be written without the model. */
  onFallback?: () => void;
}

function totalSteps(args: BuildReviewArgs): number {
  let n = 1; // opening lookup
  if (args.analysis.phase_split?.opening) n++;
  if (args.analysis.phase_split?.middlegame) n++;
  if (args.analysis.phase_split?.endgame) n++;
  n += args.analysis.key_moments.length;
  n += 1; // summary
  return n;
}

const sideOf = (ply: number): 'white' | 'black' => (ply % 2 === 1 ? 'white' : 'black');
const moveNumber = (ply: number) => Math.ceil(ply / 2);

/** Win chance (0-100) before and after a move, for the side that played it. */
function moverWinPct(m: Pick<AnalyzedMove, 'ply' | 'eval_before_cp' | 'eval_after_cp'>): { before: number; after: number } {
  const white = sideOf(m.ply) === 'white';
  const pov = (cp: number | null) => (white ? cpToWinPct(cp ?? 0) : 100 - cpToWinPct(cp ?? 0));
  return { before: Math.round(pov(m.eval_before_cp)), after: Math.round(pov(m.eval_after_cp)) };
}

const BAD: Classification[] = ['inaccuracy', 'mistake', 'blunder', 'miss'];
const COSTLY: Classification[] = ['mistake', 'blunder', 'miss'];

/** "a blunder", without what the verdict adds after the dash. */
const shortVerdict = (c: Classification, language: Language) => verdictPhrase(c, language).split(/\s+[—–]\s+/)[0]!;

/** One move in words, with who played it. */
function describeMove(m: AnalyzedMove, userColor: 'white' | 'black', language: Language, audience: Audience) {
  const text = reviewText(language);
  const better = m.best_move_san && m.best_move_san !== m.san ? sanToNatural(m.best_move_san, m.fen_before, language, audience) : null;
  const by = sideOf(m.ply) === userColor ? text.you : text.opponent;
  return {
    move_number: moveNumber(m.ply),
    by,
    played: sanToNatural(m.san, m.fen_before, language, audience),
    verdict: shortVerdict(m.classification, language),
    // Only for the player's own moves: next to an opponent's move it reads as
    // something the player missed.
    ...(better && by === text.you && BAD.includes(m.classification) ? { better_move: better } : {}),
  };
}

/** "1-0" / "0-1" / "1/2-1/2" from the PGN's Result tag, from the player's side. */
function resultFor(pgn: string, userColor: 'white' | 'black'): 'win' | 'loss' | 'draw' | null {
  const r = /\[Result\s+"([^"]+)"\]/.exec(pgn)?.[1];
  if (r === '1/2-1/2') return 'draw';
  if (r === '1-0') return userColor === 'white' ? 'win' : 'loss';
  if (r === '0-1') return userColor === 'black' ? 'win' : 'loss';
  return null;
}

const line = (kind: LineKind, text: string): ScriptLine => ({ kind, text, scope: 'played' });

/** The proved lines in the coach's voice. Without a ledger the lines are about
 *  several positions, and only their own words in a new order will do. */
async function sayAgain(script: ScriptLine[], ledger: Ledger | null, args: BuildReviewArgs, tone = ''): Promise<string> {
  const said = script.map((l) => l.text);
  let answer = '';
  try {
    answer = await generate([
      { role: 'system', content: systemPrompt(args.audience, args.language) },
      { role: 'user', content: rewritePrompt(toSay(script), args.language, tone) },
    ], { temperature: 0.2, numPredict: 450, signal: args.signal, purpose: 'review', userId: args.userId });
  } catch { /* the lines themselves are the review then */ }
  // Only a model that said nothing makes the review worth asking for again.
  if (!answer) args.onFallback?.();
  return rewriteLines(answer, script, ledger, args.language)?.text ?? plainText(said);
}

type PhaseData = { from_ply: number; to_ply: number; accuracy_white: number; accuracy_black: number; acpl_white: number; acpl_black: number };

const swing = (m: AnalyzedMove) => { const w = moverWinPct(m); return w.before - w.after; };

async function callPhase(phase: GamePhase, data: PhaseData, args: BuildReviewArgs): Promise<PhaseProse> {
  const own = args.userColor === 'white';
  const slice = args.analysis.moves.filter((m) => m.ply >= data.from_ply && m.ply <= data.to_ply);
  const script = phaseScript(phase, slice, args.userColor, args.language, args.audience);
  // One plain sentence is not worth a model call.
  const prose = script.length > 1 ? await sayAgain(script, null, args) : plainText(script.map((l) => l.text));
  return {
    from_ply: data.from_ply, to_ply: data.to_ply,
    accuracy: own ? data.accuracy_white : data.accuracy_black, acpl: own ? data.acpl_white : data.acpl_black, prose,
  };
}

/** The phase in lines: the player's costliest move and the better one (or that
 *  there was no serious mistake), then the best find and the opponent's gift. */
function phaseScript(phase: GamePhase, slice: AnalyzedMove[], userColor: 'white' | 'black', language: Language, audience: Audience): ScriptLine[] {
  const text = reviewText(language);
  const mine = slice.filter((m) => sideOf(m.ply) === userColor);
  const worst = mine.filter((m) => COSTLY.includes(m.classification)).sort((a, b) => swing(b) - swing(a))[0];
  const best = mine.find((m) => m.classification === 'brilliant' || m.classification === 'great');
  const gift = slice.filter((m) => sideOf(m.ply) !== userColor && COSTLY.includes(m.classification)).sort((a, b) => swing(b) - swing(a))[0];
  const tell = (m: AnalyzedMove) => {
    const d = describeMove(m, userColor, language, audience);
    return line('why', text.move(d.move_number, d.by, d.played, d.verdict));
  };
  const first = worst ? describeMove(worst, userColor, language, audience) : null;
  return [
    line('why', first ? text.fallbackPhaseCostly(text.phase[phase], first.move_number, first.played, first.better_move ?? null) : text.fallbackPhaseClean(text.phase[phase])),
    ...[best, gift].filter((m) => m !== undefined).sort((a, b) => a.ply - b.ply).map(tell),
  ];
}

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** One key moment as proved lines, with a title, the lesson and how it ends.
 *  Exported for tests. */
export async function momentLines(
  moment: KeyMomentSummary,
  moves: AnalyzedMove[],
  userColor: 'white' | 'black',
  language: Language,
  audience: Audience,
  userId?: number,
) {
  const text = reviewText(language);
  const byUser = moment.side === userColor;
  const prev = moves.find((m) => m.ply === moment.ply - 1);
  const reply = moves.find((m) => m.ply === moment.ply + 1);
  const self = moves.find((m) => m.ply === moment.ply);
  const previous = prev ? { fen: prev.fen_before, san: prev.san } : null;
  const short = shortVerdict(moment.classification, language);
  const n = moveNumber(moment.ply);

  // What the move did or allowed, the best answer to it, the better move and
  // what that does. Engine-backed; if the engine isn't there it still answers
  // from chess.js alone.
  const coaching = await explainCoaching({
    fen: moment.fen_before,
    played_san: moment.san,
    best_san: moment.best_san,
    classification: moment.classification,
    userId: userId ?? 0,
    ownMove: byUser,
    playerColor: userColor,
    best_pv: moment.best_pv,
    reply_pv: reply?.best_pv,
    previous,
  }, language, audience).catch(() => null);
  const who = byUser ? text.you : text.opponent;
  const moveLine = line('verdict', text.move(n, who, sanToNatural(moment.san, moment.fen_before, language, audience), short));
  if (!coaching) return { script: [byUser ? line('verdict', `${capital(verdictPhrase(moment.classification, language))}.`) : moveLine], ledger: null, title: capital(short), lesson: null, ending: null, tone: '' };

  // The review already has the engine's numbers; the coach's own search is
  // only for callers without them.
  coaching.eval_before_cp = self?.eval_before_cp ?? coaching.eval_before_cp;
  coaching.eval_after_cp = self?.eval_after_cp ?? coaching.eval_after_cp;
  const { script, ledger } = explainAnswer({
    fen: moment.fen_before, played_san: moment.san, classification: moment.classification,
    player: userColor === 'white' ? 'w' : 'b', previous, best_pv: moment.best_pv,
  }, coaching, language, audience);
  const ending = (coaching.facts.if_played as { result: string } | null)?.result ?? null;
  const reason = coaching.reasons[0];
  if (byUser) {
    const lesson = script.find((l) => l.kind === 'rule')?.text ?? null;
    return { script, ledger, title: reason ? habitName(habitOf(reason), language) : capital(short), lesson, ending, tone: String(coaching.facts.tone ?? '') };
  }
  // The opponent's move: what it was, what it gives the player, and whether
  // the player's own answer used it. What the opponent should have played
  // teaches the player little, and reads as advice for them.
  const P = phrases(language);
  // These speak of the mover's position and of the better move, which isn't shown.
  const unproved = [P.smallSlip, P.noOneCause, P.missedChance];
  const answer = reply && describeMove(reply, userColor, language, audience);
  return {
    script: [
      moveLine, ...script.filter((l) => (l.kind === 'why' && !unproved.includes(l.text)) || l.kind === 'next'),
      ...(answer ? [line('history', text.move(answer.move_number, answer.by, answer.played, answer.verdict))] : []),
    ],
    ledger, title: `${capital(text.opponent)}: ${short}`, lesson: null, ending, tone: '',
  };
}

async function callKeyMoment(moment: KeyMomentSummary, moves: AnalyzedMove[], args: BuildReviewArgs): Promise<KeyMomentProse> {
  const { language, audience, userColor } = args;
  const byUser = moment.side === userColor;
  const { script, ledger, title, lesson, ending, tone } = await momentLines(moment, moves, userColor, language, audience, args.userId);
  if (ending) args.endings?.set(`${moveNumber(moment.ply)} ${byUser ? reviewText(language).you : reviewText(language).opponent}`, ending);
  if (lesson && (!args.lesson || moment.win_pct_delta > args.lesson.cost)) args.lesson = { text: lesson, cost: moment.win_pct_delta };
  return { ...moment, title, prose: await sayAgain(script, ledger, args, tone), by_user: byUser };
}

/** What the summary is made of. Exported for tests. */
export function summaryFacts(
  analysis: AnalysisResult,
  pgn: string,
  userColor: 'white' | 'black',
  language: Language,
  audience: Audience,
) {
  const mine = analysis.moves.filter((m) => sideOf(m.ply) === userColor);
  const theirs = analysis.moves.filter((m) => sideOf(m.ply) !== userColor);
  const describe = (m: AnalyzedMove) => describeMove(m, userColor, language, audience);
  const result = resultFor(pgn, userColor);

  // The turning point: the move that swung the win chance the most, either
  // side. In a game without a real swing nothing turned.
  const turning = analysis.moves.filter((m) => COSTLY.includes(m.classification) || (m.classification === 'inaccuracy' && swing(m) >= 10)).sort((a, b) => swing(b) - swing(a))[0];
  return {
    result: result ? reviewText(language).result[result] : null,
    turning_point: turning ? describe(turning) : null,
    your_costliest_moves: mine.filter((m) => COSTLY.includes(m.classification) || (m.classification === 'inaccuracy' && swing(m) >= 8))
      .sort((a, b) => swing(b) - swing(a)).slice(0, 3).map(describe),
    your_best_moves: mine.filter((m) => m.classification === 'brilliant' || m.classification === 'great').slice(0, 2).map(describe),
    opponent_gifts: theirs.filter((m) => COSTLY.includes(m.classification)).sort((a, b) => swing(b) - swing(a)).slice(0, 2).map((m) => {
      const answer = analysis.moves.find((x) => x.ply === m.ply + 1);
      return { ...describe(m), your_answer: answer ? describe(answer) : null };
    }),
  };
}

/** The game in lines: the result, how it turned, what went well, the one thing
 *  to fix, and whether the opponent's gift was taken. Exported for tests. */
export function summaryScript(facts: ReturnType<typeof summaryFacts>, language: Language, endings?: Map<string, string>): ScriptLine[] {
  const text = reviewText(language);
  type Told = ReturnType<typeof describeMove>;
  const tell = (m: Told) => text.move(m.move_number, m.by, m.played, m.verdict);
  const same = (a: Told | null | undefined, b: Told | null | undefined) => !!a && !!b && a.move_number === b.move_number && a.by === b.by;
  const lines: string[] = [];
  if (facts.result) lines.push(`${capital(facts.result)}.`);
  const turn = facts.turning_point;
  if (turn) {
    lines.push(text.fallbackTurn(turn.move_number, turn.by, turn.played, turn.verdict));
    const ending = endings?.get(`${turn.move_number} ${turn.by}`);
    if (ending) lines.push(storyText(language).after(ending));
  }
  const find = facts.your_best_moves[0];
  if (find) lines.push(tell(find));
  const gift = facts.opponent_gifts[0];
  if (gift?.your_answer) lines.push(...(same(gift, turn) ? [] : [tell(gift)]), ...(same(gift.your_answer, find) ? [] : [tell(gift.your_answer)]));
  const fix = facts.your_costliest_moves[0];
  if (fix?.better_move) lines.push(text.fallbackFix(fix.move_number, fix.played, fix.better_move));
  if (!fix) lines.push(text.fallbackClean);
  return lines.map((l) => line('why', l));
}

async function callSummary(args: BuildReviewArgs): Promise<{ summary: string; skill_assessment: string; opening_prose: string }> {
  const { analysis, userColor, language, audience } = args;
  const script = summaryScript(summaryFacts(analysis, args.pgn, userColor, language, audience), language, args.endings);
  return {
    summary: await sayAgain(script, null, args),
    // The one habit to take along, from the moment that cost the most.
    skill_assessment: args.lesson?.text ?? reviewText(language).fallbackHabit,
    opening_prose: openingLines(analysis, language),
  };
}

/** The opening's name and how far both sides knew it: nothing more is proved. */
function openingLines(analysis: AnalysisResult, language: Language): string {
  if (!analysis.opening_name) return '';
  const text = reviewText(language);
  const left = analysis.moves.findIndex((m) => m.classification !== 'book');
  const known = moveNumber(left < 0 ? analysis.moves.length : left);
  return [text.opened(analysis.opening_name), known >= 2 ? text.known(known) : ''].filter(Boolean).join(' ');
}

/** Build the full Game Review. Emits onProgress events as steps complete. */
export async function buildGameReview(argsIn: BuildReviewArgs): Promise<GameReview> {
  // A review the model couldn't (fully) write is still shown, but marked, so
  // it isn't cached for good: the next visit asks the model again.
  let degraded = false;
  const args: BuildReviewArgs = { ...argsIn, endings: new Map(), onFallback: () => { degraded = true; argsIn.onFallback?.(); } };
  const total = totalSteps(args);
  let done = 0;
  const fire = (step: ProgressEvent['step'], extra?: Partial<ProgressEvent>) => {
    args.onProgress?.({ step, done, total, ...(extra as object) } as ProgressEvent);
  };

  // Step 1: opening (already in analysis — local lookup)
  done++;
  fire('opening' as ProgressEvent['step']);

  const phases: GameReview['phases'] = { opening: null, middlegame: null, endgame: null };
  const phaseSplit = args.analysis.phase_split;
  if (phaseSplit?.opening) {
    phases.opening = await callPhase('opening', phaseSplit.opening, args);
    done++; fire('phase:opening');
  }
  if (phaseSplit?.middlegame) {
    phases.middlegame = await callPhase('middlegame', phaseSplit.middlegame, args);
    done++; fire('phase:middlegame');
  }
  if (phaseSplit?.endgame) {
    phases.endgame = await callPhase('endgame', phaseSplit.endgame, args);
    done++; fire('phase:endgame');
  }

  const key_moments: KeyMomentProse[] = [];
  for (let i = 0; i < args.analysis.key_moments.length; i++) {
    const m = args.analysis.key_moments[i]!;
    const km = await callKeyMoment(m, args.analysis.moves, args);
    key_moments.push(km);
    done++;
    args.onProgress?.({ step: 'moment', index: i, done, total });
  }

  const final = await callSummary(args);
  done++; fire('summary');

  return {
    version: REVIEW_PROSE_VERSION,
    language: args.language,
    audience: args.audience,
    opening: args.analysis.opening_name && args.analysis.opening_eco
      ? { eco: args.analysis.opening_eco, name: args.analysis.opening_name, prose: final.opening_prose }
      : null,
    summary: final.summary,
    skill_assessment: final.skill_assessment,
    phases,
    key_moments,
    ...(degraded ? { degraded: true } : {}),
  };
}

/** Lightweight signature so callers can validate cached prose still matches the
 *  current language/audience/version before re-using it. */
export function reviewCacheKey(args: { language: Language; audience: Audience }): string {
  return `${REVIEW_PROSE_VERSION}|${args.language}|${args.audience}`;
}
