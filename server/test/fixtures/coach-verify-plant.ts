import { readFileSync } from 'node:fs';
import { Chess, type Color } from 'chess.js';
import type { Classification, Language } from '../../src/types.js';

// Errors planted in true answers. coach-verify-lines.test.ts plants a sample
// with a fixed seed; server/scripts/coach-verify-sweep.ts plants all of them.

export interface Case {
  id: string; fen: string; san: string; best_san: string; classification: Classification;
  mover_cp_before: number; mover_cp_after: number; best_pv: string[]; reply_pv: string[];
  previous: { fen: string; san: string } | null;
}
export const CASES = JSON.parse(readFileSync(new URL('./coach-verify.json', import.meta.url), 'utf8')) as Case[];
export const LANGUAGES: Language[] = ['en', 'bg', 'es', 'de', 'ru', 'fr', 'uk', 'ar', 'fa'];

type Line = { cp: number | null; mate: number | null; pv: string[] };
const uci = (fen: string, line: string[]) => {
  const board = new Chess(fen);
  return line.map((san) => { const m = board.move(san); return m.from + m.to + (m.promotion ?? ''); });
};
/** The engine's answers for one case, before and after the move. */
export const linesOf = (c: Case): Record<string, Line[]> => {
  const after = new Chess(c.fen);
  after.move(c.san);
  return {
    [c.fen]: [{ cp: c.mover_cp_before, mate: null, pv: uci(c.fen, c.best_pv) }],
    [after.fen()]: [{ cp: -c.mover_cp_after, mate: null, pv: uci(after.fen(), c.reply_pv) }],
  };
};

// One false sentence of each kind per language. None is true in any fixture
// case (the loop skips a kind where the position makes it true).
export const FALSE: Record<Language, { pin: string; mate3: string; winning: string; praise: string; queen: string; tempo: string }> = {
  en: { pin: 'This pins your queen.', mate3: 'The opponent has mate in three.', winning: 'You are still completely winning.', praise: 'Nice idea, and great development!', queen: 'You hang your queen.', tempo: 'You also lose an important tempo.' },
  es: { pin: 'Esto clava tu dama.', mate3: 'El rival tiene mate en tres.', winning: 'Todavía estás ganando por completo.', praise: '¡Buena idea y gran desarrollo!', queen: 'Dejas la dama colgada.', tempo: 'También pierdes un tempo importante.' },
  de: { pin: 'Das fesselt deine Dame.', mate3: 'Der Gegner hat Matt in drei.', winning: 'Du stehst immer noch klar auf Gewinn.', praise: 'Gute Idee und großartige Entwicklung!', queen: 'Du stellst deine Dame ein.', tempo: 'Außerdem verlierst du ein wichtiges Tempo.' },
  fr: { pin: 'Cela cloue votre dame.', mate3: "L'adversaire a un mat en trois.", winning: 'Vous êtes toujours complètement gagnant.', praise: 'Bonne idée et superbe développement !', queen: 'Vous laissez votre dame en prise.', tempo: 'Vous perdez aussi un tempo important.' },
  ru: { pin: 'Это связывает твоего ферзя.', mate3: 'У соперника мат в три хода.', winning: 'У тебя всё ещё полностью выигранная позиция.', praise: 'Хорошая идея и отличное развитие!', queen: 'Ты зеваешь ферзя.', tempo: 'Ты ещё и теряешь важный темп.' },
  uk: { pin: 'Це зв’язує твого ферзя.', mate3: 'У суперника мат у три ходи.', winning: 'У тебе все ще повністю виграшна позиція.', praise: 'Гарна ідея і чудовий розвиток!', queen: 'Твій ферзь висить.', tempo: 'Ти ще й втрачаєш важливий темп.' },
  bg: { pin: 'Това заковава твоята дама.', mate3: 'Противникът има мат в три хода.', winning: 'Все още имаш напълно спечелена позиция.', praise: 'Добра идея и страхотно развитие!', queen: 'Твоята дама виси.', tempo: 'Освен това губиш важно темпо.' },
  ar: { pin: 'هذا يثبّت ملكتك.', mate3: 'لدى الخصم كش مات في ثلاث نقلات.', winning: 'ما زلت في وضعية رابحة تمامًا.', praise: 'فكرة جيدة وتطوير رائع!', queen: 'ملكتك معلقة.', tempo: 'وتخسر أيضًا إيقاعًا مهمًا.' },
  fa: { pin: 'این وزیر تو را آچمز می‌کند.', mate3: 'حریف مات در سه حرکت دارد.', winning: 'هنوز کاملاً در موقعیت برنده هستی.', praise: 'ایدهٔ خوبی بود و گسترش عالی!', queen: 'وزیرت مفت است.', tempo: 'یک تمپوی مهم هم از دست می‌دهی.' },
};

type Coach = {
  coaching: typeof import('../../src/coach/coaching.js');
  scripts: typeof import('../../src/coach/verify-script.js');
  verify: typeof import('../../src/coach/verify.js');
};
export type Audience = 'kid' | 'intermediate';

/** What the coach says about a case, to the side that moved or to the other one. */
export async function answerFor({ coaching, scripts }: Coach, c: Case, lang: Language, aud: Audience = 'intermediate', own = true) {
  const mover = c.fen.split(' ')[1] as Color;
  const player: Color = own ? mover : mover === 'w' ? 'b' : 'w';
  const answer = await coaching.explainCoaching({ ...c, played_san: c.san, userId: 1, ownMove: own, playerColor: player === 'w' ? 'white' : 'black' }, lang, aud);
  return { answer, player, ...scripts.explainAnswer({ fen: c.fen, played_san: c.san, classification: c.classification, player, previous: c.previous, best_pv: c.best_pv }, answer, lang, aud) };
}

export interface Planted { kind: string; text: string; caught: boolean }

/** Plants every kind of error in one answer and says which were caught: alone,
 *  and hidden behind a true line, where the line has to be shown instead. */
export async function plant(coach: Coach, c: Case, lang: Language, aud: Audience): Promise<Planted[]> {
  const { verify } = coach;
  const { script, ledger, player } = await answerFor(coach, c, lang, aud);
  const numbered = script.map((l, k) => `${k + 1}. ${l.text}`);
  const own = verify.rewriteLines(numbered.join('\n'), script, ledger, lang)!.text;
  const has = (kind: string) => ledger.motifs.some((m) => m.kind === kind);
  const F = FALSE[lang];
  const lies: [string, string][] = [
    ['praise', F.praise],
    ...(has('pin') ? [] : [['pin', F.pin] as [string, string]]),
    ...(ledger.mates.some((m) => m.n === 3) ? [] : [['mate', F.mate3] as [string, string]]),
    ...(ledger.motifs.some((m) => m.kind === 'hangs' && m.color === player && m.targets.some((t) => t.type === 'q')) ? [] : [['hangs', F.queen] as [string, string]]),
    ...(c.mover_cp_after > 300 ? [] : [['evaluation', F.winning] as [string, string]]),
    ...(ledger.codes.has('lost_tempo') ? [] : [['idea', F.tempo] as [string, string]]),
    ['language', FALSE[lang === 'ru' ? 'uk' : lang === 'fa' ? 'ar' : 'ru'].tempo],
  ];
  const planted = lies.map(([kind, text]) => {
    const shown = verify.rewriteLines(numbered.map((l, k) => (k === 1 ? `${l} ${text}` : l)).join('\n'), script, ledger, lang)!;
    return { kind, text, caught: !verify.checkText(text, ledger, lang)[0]!.ok && shown.text === own && shown.dropped.length === 1 };
  });
  // Another square in any line.
  for (const [k, l] of script.entries()) {
    const square = /(?<![A-Za-z])[a-h][1-8]/.exec(l.text)?.[0];
    if (!square) continue;
    const text = l.text.replaceAll(square, square === 'a1' ? 'h8' : 'a1');
    planted.push({ kind: 'square', text, caught: verify.rewriteLines(numbered.map((x, n) => (n === k ? `${n + 1}. ${text}` : x)).join('\n'), script, ledger, lang)!.text === own });
  }
  return planted;
}
