import { Chess } from "chess.js";
import { cpToWinPct } from "../chess/classifier.js";
import type { Audience, Language, Classification } from "../types.js";
import { verdictPhrase, PIECE_VALUE } from "./locales.js";
import { evaluationStateNatural, materialBalanceNatural } from "./facts-utils.js";


// ─────────────────────────────────────────────────────────────────────────────
// What the model is sent for an explanation and a hint.
// ─────────────────────────────────────────────────────────────────────────────

interface ExplainMoveInput {
  fen: string;
  player: "White" | "Black";
  played_san: string;
  best_san: string | null;
  classification: Classification;
  cp_loss: number;
  /** Optional engine evaluation (cp, white-perspective) before/after the move.
   *  When provided, the FACTS payload gains win-probability and a natural-
   *  language `evaluation_state` field — strong grounding for small models. */
  eval_before_cp?: number | null;
  eval_after_cp?: number | null;
  pv_san?: string[];
  history?: string[];
  user_perspective?: boolean;
}

const SECOND_PERSON_PERSPECTIVE: Record<Language, string> = {
  en: "you",
  bg: "ти",
  es: "tú",
  de: "du",
  ru: "ты",
  fr: "vous",
  uk: "ти",
  ar: "أنت",
  fa: "تو",
};
const white = (input: Pick<ExplainMoveInput, "player">) => input.player === "White";

/** What to do with the numbered lines. The model is not asked to explain the
 *  position: a small one invents when it tries. It says proved lines again in a
 *  coach's voice, and verify.ts holds each answer against its own line. */
const EXPLAIN_TASK: Record<Language, (input: Pick<ExplainMoveInput, "player" | "user_perspective">, tone: string) => string> = {
  en: (i, tone) => `TASK: Say each line of FACTS.say again as a warm, clear coach, line by line, with the same number in front ("1. …"). One short sentence per line, in everyday words. Keep its pieces, squares, numbers and who does what exactly as they are, and add no other chess claim.${tone === "correct" ? " No praise at all." : ""} Address the player as "${i.user_perspective ? "you" : i.player}". No chess notation. No JSON. Natural language only, in English.`,
  bg: (i, tone) => `TASK: Кажи отново всеки ред от FACTS.say като топъл и ясен треньор, ред по ред, със същия номер отпред ("1. …"). По едно кратко изречение на ред, с прости думи. Запази точно фигурите, полетата, числата и кой какво прави и не добавяй друго твърдение за шаха.${tone === "correct" ? " Без никаква похвала." : ""} Обръщай се към играча като "${i.user_perspective ? "ти" : white(i) ? "Бели" : "Черни"}". Без шахматна нотация. Без JSON. Само естествен език на български.`,
  es: (i, tone) => `TASK: Di de nuevo cada línea de FACTS.say como un entrenador cálido y claro, línea por línea, con el mismo número delante ("1. …"). Una frase corta por línea, con palabras sencillas. Conserva exactamente sus piezas, casillas, números y quién hace qué, y no añadas ninguna otra afirmación de ajedrez.${tone === "correct" ? " Ningún elogio." : ""} Dirígete al jugador como "${i.user_perspective ? "tú" : white(i) ? "Blancas" : "Negras"}". Sin notación de ajedrez. Sin JSON. Solo lenguaje natural, en español.`,
  // Not 'Sprich ihn mit "du" an' — small models read that literally and
  // tack "du" on as a form of address ("Gut gemacht, du!").
  de: (i, tone) => `TASK: Sag jede Zeile aus FACTS.say noch einmal wie ein freundlicher, klarer Trainer, Zeile für Zeile, mit derselben Nummer davor ("1. …"). Ein kurzer Satz pro Zeile, in einfachen Worten. Behalte Figuren, Felder, Zahlen und wer was tut genau bei und füge keine andere Aussage über Schach hinzu.${tone === "correct" ? " Kein Lob." : ""} ${i.user_perspective ? 'Duze den Spieler, aber ohne Begrüßung und ohne "du" als Anrede.' : `Nenne den Spieler "${white(i) ? "Weiß" : "Schwarz"}".`} Keine Schachnotation. Kein JSON. Nur natürliche Sprache, auf Deutsch.`,
  ru: (i, tone) => `TASK: Скажи каждую строку из FACTS.say заново, как тёплый и понятный тренер, строка за строкой, с тем же номером впереди ("1. …"). Одно короткое предложение на строку, простыми словами. Точно сохрани фигуры, поля, числа и кто что делает и не добавляй других утверждений о шахматах.${tone === "correct" ? " Никакой похвалы." : ""} Обращайся к игроку как "${i.user_perspective ? "ты" : white(i) ? "Белые" : "Чёрные"}", без глаголов прошедшего времени с родом. Без шахматной нотации. Без JSON. Только естественный язык, по-русски.`,
  fr: (i, tone) => `TASK: Redites chaque ligne de FACTS.say comme un coach chaleureux et clair, ligne par ligne, avec le même numéro devant ("1. …"). Une phrase courte par ligne, avec des mots simples. Gardez exactement les pièces, les cases, les nombres et qui fait quoi, et n'ajoutez aucune autre affirmation sur les échecs.${tone === "correct" ? " Aucun compliment." : ""} ${i.user_perspective ? "Vouvoyez le joueur, sans accorder d'adjectif ni de participe avec lui." : `Désignez le joueur par "${white(i) ? "les Blancs" : "les Noirs"}".`} Pas de notation d'échecs. Pas de JSON. Uniquement du langage naturel, en français.`,
  uk: (i, tone) => `TASK: Скажи кожен рядок із FACTS.say заново, як теплий і зрозумілий тренер, рядок за рядком, із тим самим номером попереду ("1. …"). Одне коротке речення на рядок, простими словами. Точно збережи фігури, поля, числа та хто що робить і не додавай інших тверджень про шахи.${tone === "correct" ? " Жодної похвали." : ""} Звертайся до гравця як "${i.user_perspective ? "ти" : white(i) ? "Білі" : "Чорні"}", без дієслів минулого часу з родом. Без шахової нотації. Без JSON. Лише природна мова, українською.`,
  ar: (i, tone) => `TASK: أعد قول كل سطر من FACTS.say كمدرب ودود وواضح، سطرًا بعد سطر، مع الرقم نفسه في أوله ("1. …"). جملة قصيرة لكل سطر بكلمات بسيطة. أبقِ القطع والمربعات والأعداد ومن يفعل ماذا كما هي تمامًا، ولا تضف أي قول آخر عن الشطرنج.${tone === "correct" ? " لا تمدحها إطلاقًا." : ""} خاطب اللاعب بصفة "${i.user_perspective ? "أنت" : white(i) ? "الأبيض" : "الأسود"}". لا ترميز شطرنج ولا JSON. العربية الفصحى فقط.`,
  fa: (i, tone) => `TASK: هر خط از FACTS.say را مثل یک مربی گرم و روشن دوباره بگو، خط به خط، با همان شماره در ابتدا ("1. …"). برای هر خط یک جملهٔ کوتاه با واژه‌های ساده. مهره‌ها، خانه‌ها، عددها و این‌که چه کسی چه می‌کند را دقیقاً نگه دار و هیچ ادعای شطرنجی دیگری اضافه نکن.${tone === "correct" ? " هیچ تحسینی نکن." : ""} بازیکن را «${i.user_perspective ? "تو" : white(i) ? "سفید" : "سیاه"}» خطاب کن. بدون نمادنویسی شطرنج. بدون JSON. فقط زبان طبیعی، به فارسی.`,
};

export const numbered = (say: string[]) => say.map((line, i) => `${i + 1}. ${line}`);

/** Build the user-message body for /api/coach/explain. `coaching.say` holds the
 *  proved lines of the answer (verify-script.ts); nothing else about the board
 *  is sent, because what a small model sees and doesn't understand it retells
 *  wrongly. */
export function explainMovePrompt(
  input: ExplainMoveInput,
  language: Language,
  audience: Audience = "beginner",
  coaching: { tone?: string; say?: string[] } = {},
  correction?: string,
): string {
  const { state, material } = factsAfter(input, language, audience);
  const tone = coaching.tone ?? "";
  // Words only: numbers (pawns, win chances) explain nothing to a beginner,
  // and a model that sees them quotes them.
  const facts = {
    perspective: input.user_perspective ? SECOND_PERSON_PERSPECTIVE[language] : input.player,
    tone,
    verdict: verdictPhrase(input.classification, language),
    say: numbered(coaching.say ?? []),
    evaluation_state: state,
    material_balance: material,
  };
  return `FACTS:\n${JSON.stringify(facts, null, 1)}\n\n${EXPLAIN_TASK[language](input, tone)}${correction ? `\n\n${correction}` : ""}`;
}

/** Lines of a Game Review to be said again. */
export function rewritePrompt(say: string[], language: Language, tone = ""): string {
  const task = EXPLAIN_TASK[language]({ player: "White", user_perspective: true }, tone);
  return `FACTS:\n${JSON.stringify({ tone, say: numbered(say) }, null, 1)}\n\n${task}`;
}

/** How the player stands after the move, in words. */
function factsAfter(input: ExplainMoveInput, language: Language, audience: Audience) {
  let diffWhite = 0;
  try {
    const c = new Chess(input.fen);
    c.move(input.played_san, { strict: false });
    for (const ch of c.fen().split(" ")[0] ?? "") {
      const value = PIECE_VALUE[ch.toUpperCase()] ?? 0;
      diffWhite += ch === ch.toUpperCase() ? value : -value;
    }
  } catch {
    /* leave 0 */
  }
  const cp = input.eval_after_cp;
  const winPct = cp == null ? null : white(input) ? cpToWinPct(cp) : 100 - cpToWinPct(cp);
  return {
    state: winPct === null ? null : evaluationStateNatural(winPct, language),
    material: materialBalanceNatural(white(input) ? diffWhite : -diffWhite, language, audience),
  };
}

/** Sent with a retry when the first answer contradicted the verdict. */
export function correctionNote(language: Language, verdict: string): string {
  const notes: Record<Language, string> = {
    en: `IMPORTANT: your previous answer contradicted FACTS.verdict ("${verdict}"). Begin with that verdict and do not praise the move.`,
    bg: `ВАЖНО: предишният ти отговор противоречи на FACTS.verdict ("${verdict}"). Започни с тази оценка и не хвали хода.`,
    es: `IMPORTANTE: tu respuesta anterior contradecía FACTS.verdict ("${verdict}"). Empieza con ese veredicto y no elogies la jugada.`,
    de: `WICHTIG: Deine vorige Antwort widersprach FACTS.verdict ("${verdict}"). Beginne mit diesem Urteil und lobe den Zug nicht.`,
    ru: `ВАЖНО: твой прошлый ответ противоречил FACTS.verdict ("${verdict}"). Начни с этого вердикта и не хвали ход.`,
    fr: `IMPORTANT : votre réponse précédente contredisait FACTS.verdict ("${verdict}"). Commencez par ce verdict et ne félicitez pas le coup.`,
    uk: `ВАЖЛИВО: твоя попередня відповідь суперечила FACTS.verdict ("${verdict}"). Почни з цього вердикту й не хвали хід.`,
    ar: `مهم: تعارضت إجابتك السابقة مع FACTS.verdict ("${verdict}"). ابدأ بهذا الحكم ولا تمدح النقلة.`,
    fa: `مهم: پاسخ قبلی‌ات با FACTS.verdict ("${verdict}") در تناقض بود. با همین حکم شروع کن و حرکت را تحسین نکن.`,
  };
  return notes[language] ?? notes.en;
}

/** Sent with a retry when a sentence said something the facts don't hold. */
export function falseClaimNote(language: Language, sentence: string): string {
  const notes: Record<Language, string> = {
    en: `IMPORTANT: this sentence of your previous answer is not in FACTS and is false: "${sentence}". Leave it out and say only what FACTS say.`,
    bg: `ВАЖНО: това изречение от предишния ти отговор го няма във FACTS и не е вярно: "${sentence}". Махни го и кажи само това, което е във FACTS.`,
    es: `IMPORTANTE: esta frase de tu respuesta anterior no está en FACTS y es falsa: "${sentence}". Quítala y di solo lo que dicen los FACTS.`,
    de: `WICHTIG: Dieser Satz deiner vorigen Antwort steht nicht in FACTS und ist falsch: "${sentence}". Lass ihn weg und sag nur, was in FACTS steht.`,
    ru: `ВАЖНО: этого предложения из твоего прошлого ответа нет в FACTS, и оно неверно: "${sentence}". Убери его и говори только то, что есть в FACTS.`,
    fr: `IMPORTANT : cette phrase de votre réponse précédente n'est pas dans FACTS et elle est fausse : "${sentence}". Retirez-la et dites seulement ce que contiennent les FACTS.`,
    uk: `ВАЖЛИВО: цього речення з твоєї попередньої відповіді немає у FACTS, і воно хибне: "${sentence}". Прибери його й кажи лише те, що є у FACTS.`,
    ar: `مهم: هذه الجملة من إجابتك السابقة ليست في FACTS وهي خاطئة: "${sentence}". احذفها وقل ما في FACTS فقط.`,
    fa: `مهم: این جمله از پاسخ قبلی‌ات در FACTS نیست و نادرست است: «${sentence}». حذفش کن و فقط آنچه در FACTS هست بگو.`,
  };
  return notes[language];
}

/** A hint works the same way, but must not give the move away. */
const HINT_TASK: Record<Language, string> = {
  en: `TASK: Coach the player before their move. Say each line of FACTS.where_to_look again in a warm, clear way, with the same number in front ("1. …"), one short sentence per line, and add no other chess claim. Do NOT name the best move or any concrete move. End with one question, without a number, that makes them look at the board. No chess notation. Natural language only, in English.`,
  bg: `TASK: Коучвай играча преди хода му. Кажи отново всеки ред от FACTS.where_to_look топло и ясно, със същия номер отпред ("1. …"), по едно кратко изречение на ред, и не добавяй друго твърдение за шаха. НЕ казвай най-добрия ход и никакъв конкретен ход. Завърши с един въпрос без номер, който го кара да погледне дъската. Без шахматна нотация. Само естествен език на български.`,
  es: `TASK: Entrena al jugador antes de su jugada. Di de nuevo cada línea de FACTS.where_to_look de forma cálida y clara, con el mismo número delante ("1. …"), una frase corta por línea, sin añadir ninguna otra afirmación de ajedrez. NO digas la mejor jugada ni ninguna jugada concreta. Termina con una pregunta, sin número, que le haga mirar el tablero. Sin notación de ajedrez. Solo lenguaje natural, en español.`,
  de: `TASK: Coache den Spieler vor seinem Zug. Sag jede Zeile aus FACTS.where_to_look freundlich und klar noch einmal, mit derselben Nummer davor ("1. …"), ein kurzer Satz pro Zeile, ohne andere Aussagen über Schach. Nenne NICHT den besten Zug und keinen konkreten Zug. Schließe mit einer Frage ohne Nummer, die ihn aufs Brett schauen lässt. Keine Schachnotation. Nur natürliche Sprache, auf Deutsch.`,
  ru: `TASK: Помоги игроку как тренер перед его ходом. Скажи каждую строку из FACTS.where_to_look заново, тепло и понятно, с тем же номером впереди ("1. …"), одно короткое предложение на строку, без других утверждений о шахматах. НЕ называй лучший ход и вообще конкретные ходы. Закончи одним вопросом без номера, который заставит посмотреть на доску. Без шахматной нотации. Только естественный язык, по-русски.`,
  fr: `TASK: Coachez le joueur avant son coup, en le vouvoyant. Redites chaque ligne de FACTS.where_to_look de façon chaleureuse et claire, avec le même numéro devant ("1. …"), une phrase courte par ligne, sans autre affirmation sur les échecs. Ne donnez PAS le meilleur coup ni aucun coup concret. Terminez par une question sans numéro qui le pousse à regarder l'échiquier. Pas de notation d'échecs. Uniquement du langage naturel, en français.`,
  uk: `TASK: Допоможи гравцеві як тренер перед його ходом. Скажи кожен рядок із FACTS.where_to_look заново, тепло й зрозуміло, із тим самим номером попереду ("1. …"), одне коротке речення на рядок, без інших тверджень про шахи. НЕ називай найкращий хід і взагалі конкретні ходи. Закінчи одним запитанням без номера, яке змусить подивитися на дошку. Без шахової нотації. Лише природна мова, українською.`,
  ar: `TASK: درّب اللاعب قبل نقلته. أعد قول كل سطر من FACTS.where_to_look بأسلوب ودود وواضح، مع الرقم نفسه في أوله ("1. …")، جملة قصيرة لكل سطر، دون أي قول آخر عن الشطرنج. لا تذكر أفضل نقلة أو أي نقلة محددة. اختم بسؤال بلا رقم يدفعه للنظر إلى الرقعة. لا ترميز شطرنج. العربية الفصحى فقط.`,
  fa: `TASK: پیش از حرکت بازیکن مثل یک مربی کمکش کن. هر خط از FACTS.where_to_look را گرم و روشن دوباره بگو، با همان شماره در ابتدا ("1. …")، برای هر خط یک جملهٔ کوتاه، بدون هیچ ادعای شطرنجی دیگر. بهترین حرکت یا هیچ حرکت مشخصی را نگو. با یک سؤال بدون شماره تمام کن که او را وادار کند به صفحه نگاه کند. بدون نمادنویسی شطرنج. فقط زبان طبیعی، به فارسی.`,
};

export function hintPrompt(
  fen: string,
  _audience: Audience,
  language: Language,
  coaching: { say?: string[]; phase?: string } = {},
): string {
  const facts = {
    phase: coaching.phase,
    side_to_move: fen.split(" ")[1] === "w" ? "white" : "black",
    where_to_look: numbered(coaching.say ?? []),
  };
  return `FACTS:\n${JSON.stringify(facts, null, 1)}\n\n${HINT_TASK[language]}`;
}
