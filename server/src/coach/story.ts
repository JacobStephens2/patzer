import { Chess, type Color, type PieceSymbol, type Square } from "chess.js";
import { cpToWinPct } from "../chess/classifier.js";
import type { Audience, Language } from "../types.js";
import { evaluationStateNatural } from "./facts-utils.js";
import { deForm, frForm, pieceNames, ruForm, ruPlural, ukForm, ukPlural } from "./locales.js";
import { sanToNatural } from "./moves.js";
import { Board, atRest, believable, pawnsLoose, playLine, type Ply } from "./reasons-board.js";
import { VALUE } from "./tactics.js";

// What actually happens after a move. The coach used to look one ply ahead, so
// a move that loses a knight three moves later was "simply weaker than the best
// move", and a plain rook trade was told as "the opponent won material". Here an
// engine line is played out to a point where nothing is left to take back, and
// the coach is told how it ends: who took what, or mate. The same line is what
// Game Review plays on the board, so the words and the pieces always agree.

/** The longest line worth showing to a player, in plies. */
const MAX_PLIES = 6;
/** How far to read on when nothing is certain yet by then. */
const FAR_PLIES = 12;

export interface StoryMove {
  san: string;
  from: string;
  to: string;
  /** Position after the move. */
  fen: string;
  /** Who plays it: "you", "the opponent", or the colour in someone else's game. */
  who: string;
  /** The move in words. */
  text: string;
}

export interface Story {
  /** Position the line starts from. */
  fen: string;
  moves: StoryMove[];
  /** How it ends, as a clause without a full stop. Empty when the line stops
   *  in the middle of an exchange and nothing certain can be said. */
  result: string;
  /** Where that leaves the player, on its own; absent without a player or a score. */
  state?: string;
  /** What the side that moved first is behind by at the end, when it won nothing itself. */
  lost?: PieceSymbol[];
  /** The end is a trade of unlike pieces: a rook and a pawn for two knights. */
  uneven?: true;
  /** What each colour is ahead by at the end, in pawns; mate counts as a king. */
  gain: Record<Color, number>;
}

export type Side = "you" | "opponent" | "white" | "black";

interface StoryText {
  side: Record<Side, string>;
  /** "you take a knight" */
  takes: Record<Side, (pieces: string) => string>;
  mates: Record<Side, string>;
  but: string;
  and: string;
  /** Unlike pieces of about the same worth: "a queen for a rook and a knight". */
  swap: (a: string, b: string) => string;
  even: string;
  nothing: string;
  /** Where that leaves the player, from evaluationStateNatural. */
  state: (s: string) => string;
  after: (result: string) => string;
  then: (result: string) => string;
  /** The move takes back what the other side has just captured. */
  takesBack: (piece: string) => string;
  pawns: (n: number) => string;
}

const TEXT: Record<Language, StoryText> = {
  en: {
    side: { you: "you", opponent: "the opponent", white: "White", black: "Black" },
    takes: {
      you: (p) => `you win ${p}`, opponent: (p) => `the opponent wins ${p}`,
      white: (p) => `White wins ${p}`, black: (p) => `Black wins ${p}`,
    },
    mates: { you: "you give checkmate", opponent: "the opponent gives checkmate", white: "White gives checkmate", black: "Black gives checkmate" },
    but: ", and in return ", and: " and ",
    swap: (a, b) => `it is a trade: ${a} for ${b}`,
    even: "the pieces are traded evenly", nothing: "nobody loses a piece right away",
    state: (s) => `your position is ${s}`,
    after: (r) => `What happens next: ${r}.`, then: (r) => `Then ${r}.`,
    takesBack: (p) => `this takes back: the other side had just captured ${p}`, pawns: (n) => `${n} pawns`,
  },
  bg: {
    side: { you: "ти", opponent: "противникът", white: "белите", black: "черните" },
    takes: {
      you: (p) => `ти печелиш ${p}`, opponent: (p) => `противникът ти взема ${p}`,
      white: (p) => `белите печелят ${p}`, black: (p) => `черните печелят ${p}`,
    },
    mates: { you: "ти даваш мат", opponent: "противникът дава мат", white: "белите дават мат", black: "черните дават мат" },
    but: ", а в замяна ", and: " и ",
    swap: (a, b) => `това е размяна: ${a} за ${b}`,
    even: "фигурите се разменят поравно", nothing: "никой не губи фигура веднага",
    state: (s) => `положението за теб е ${s}`,
    after: (r) => `Ето какво става нататък: ${r}.`, then: (r) => `Тогава ${r}.`,
    takesBack: (p) => `това е взимане обратно: другата страна току-що взе ${p}`, pawns: (n) => `${n} пешки`,
  },
  es: {
    side: { you: "tú", opponent: "el rival", white: "las blancas", black: "las negras" },
    takes: {
      you: (p) => `ganas ${p}`, opponent: (p) => `el rival te gana ${p}`,
      white: (p) => `las blancas ganan ${p}`, black: (p) => `las negras ganan ${p}`,
    },
    mates: { you: "das jaque mate", opponent: "el rival da jaque mate", white: "las blancas dan jaque mate", black: "las negras dan jaque mate" },
    but: ", y a cambio ", and: " y ",
    swap: (a, b) => `es un cambio: ${a} por ${b}`,
    even: "las piezas se cambian por igual", nothing: "nadie pierde una pieza enseguida",
    state: (s) => `tu posición queda: ${s}`,
    after: (r) => `Lo que pasa después: ${r}.`, then: (r) => `Entonces ${r}.`,
    takesBack: (p) => `esto recaptura: el otro bando acababa de capturar ${p}`, pawns: (n) => `${n} peones`,
  },
  de: {
    side: { you: "du", opponent: "der Gegner", white: "Weiß", black: "Schwarz" },
    takes: {
      you: (p) => `du gewinnst ${p}`, opponent: (p) => `der Gegner gewinnt ${p}`,
      white: (p) => `Weiß gewinnt ${p}`, black: (p) => `Schwarz gewinnt ${p}`,
    },
    mates: { you: "du setzt matt", opponent: "der Gegner setzt matt", white: "Weiß setzt matt", black: "Schwarz setzt matt" },
    but: ", und im Gegenzug: ", and: " und ",
    swap: (a, b) => `das ist ein Tausch: ${a} gegen ${b}`,
    even: "die Figuren werden gleichwertig getauscht", nothing: "niemand verliert sofort eine Figur",
    state: (s) => `deine Stellung ist dann ${s}`,
    after: (r) => `So geht es weiter: ${r}.`, then: (r) => `Danach: ${r}.`,
    takesBack: (p) => `das ist ein Zurückschlagen: Die andere Seite hatte gerade ${p} geschlagen`, pawns: (n) => `${n} Bauern`,
  },
  ru: {
    side: { you: "ты", opponent: "соперник", white: "белые", black: "чёрные" },
    takes: {
      you: (p) => `ты выигрываешь ${p}`, opponent: (p) => `соперник забирает у тебя ${p}`,
      white: (p) => `белые выигрывают ${p}`, black: (p) => `чёрные выигрывают ${p}`,
    },
    mates: { you: "ты ставишь мат", opponent: "соперник ставит мат", white: "белые ставят мат", black: "чёрные ставят мат" },
    but: ", а взамен ", and: " и ",
    swap: (a, b) => `это размен: ${a} на ${b}`,
    even: "фигуры размениваются поровну", nothing: "никто сразу не теряет фигуру",
    state: (s) => `итог для тебя: ${s}`,
    after: (r) => `Вот что будет дальше: ${r}.`, then: (r) => `Тогда ${r}.`,
    takesBack: (p) => `это взятие в ответ: другая сторона только что забрала ${p}`, pawns: (n) => `${n} ${ruPlural(n, "пешка", "пешки", "пешек")}`,
  },
  fr: {
    side: { you: "vous", opponent: "l'adversaire", white: "les Blancs", black: "les Noirs" },
    takes: {
      you: (p) => `vous gagnez ${p}`, opponent: (p) => `l'adversaire vous prend ${p}`,
      white: (p) => `les Blancs gagnent ${p}`, black: (p) => `les Noirs gagnent ${p}`,
    },
    mates: { you: "vous faites échec et mat", opponent: "l'adversaire fait échec et mat", white: "les Blancs font échec et mat", black: "les Noirs font échec et mat" },
    but: ", et en échange ", and: " et ",
    swap: (a, b) => `c'est un échange : ${a} contre ${b}`,
    even: "les pièces s'échangent à égalité", nothing: "personne ne perd de pièce tout de suite",
    state: (s) => `bilan pour vous : ${s}`,
    after: (r) => `Voici la suite : ${r}.`, then: (r) => `Ensuite, ${r}.`,
    takesBack: (p) => `c'est une reprise : l'autre camp venait de prendre ${p}`, pawns: (n) => `${n} pions`,
  },
  uk: {
    side: { you: "ти", opponent: "суперник", white: "білі", black: "чорні" },
    takes: {
      you: (p) => `ти виграєш ${p}`, opponent: (p) => `суперник забирає в тебе ${p}`,
      white: (p) => `білі виграють ${p}`, black: (p) => `чорні виграють ${p}`,
    },
    mates: { you: "ти ставиш мат", opponent: "суперник ставить мат", white: "білі ставлять мат", black: "чорні ставлять мат" },
    but: ", а натомість ", and: " і ",
    swap: (a, b) => `це розмін: ${a} на ${b}`,
    even: "фігури розмінюються порівну", nothing: "ніхто одразу не втрачає фігуру",
    state: (s) => `підсумок для тебе: ${s}`,
    after: (r) => `Ось що буде далі: ${r}.`, then: (r) => `Тоді ${r}.`,
    takesBack: (p) => `це взяття у відповідь: інша сторона щойно забрала ${p}`, pawns: (n) => `${n} ${ukPlural(n, "пішак", "пішаки", "пішаків")}`,
  },
  ar: {
    side: { you: "أنت", opponent: "الخصم", white: "الأبيض", black: "الأسود" },
    takes: {
      you: (p) => `تكسب أنت ${p}`, opponent: (p) => `يكسب الخصم منك ${p}`,
      white: (p) => `يكسب الأبيض ${p}`, black: (p) => `يكسب الأسود ${p}`,
    },
    mates: { you: "تنفذ أنت كش مات", opponent: "ينفذ الخصم كش مات", white: "ينفذ الأبيض كش مات", black: "ينفذ الأسود كش مات" },
    but: "، وفي المقابل ", and: " و",
    swap: (a, b) => `هذا تبادل: ${a} مقابل ${b}`,
    even: "يتم تبادل القطع بالتساوي", nothing: "لا يخسر أحد قطعة فورًا",
    state: (s) => `وضعك بعدها: ${s}`,
    after: (r) => `هذا ما يحدث بعد ذلك: ${r}.`, then: (r) => `عندها ${r}.`,
    takesBack: (p) => `هذا استرداد: كان الطرف الآخر قد أخذ للتو ${p}`, pawns: (n) => `${n} بيادق`,
  },
  fa: {
    side: { you: "تو", opponent: "حریف", white: "سفید", black: "سیاه" },
    takes: {
      you: (p) => `تو ${p} می‌بری`, opponent: (p) => `حریف از تو ${p} می‌برد`,
      white: (p) => `سفید ${p} می‌برد`, black: (p) => `سیاه ${p} می‌برد`,
    },
    mates: { you: "تو مات می‌کنی", opponent: "حریف مات می‌کند", white: "سفید مات می‌کند", black: "سیاه مات می‌کند" },
    but: "، و در عوض ", and: " و ",
    swap: (a, b) => `این یک معاوضه است: ${a} در برابر ${b}`,
    even: "مهره‌ها برابر تعویض می‌شوند", nothing: "هیچ‌کس فوراً مهره‌ای از دست نمی‌دهد",
    state: (s) => `وضعیت تو بعد از آن: ${s}`,
    after: (r) => `ادامه‌اش این می‌شود: ${r}.`, then: (r) => `آن وقت ${r}.`,
    takesBack: (p) => `این پس گرفتن است: طرف مقابل تازه ${p} گرفته بود`, pawns: (n) => `${n} سرباز`,
  },
};

export const storyText = (lang: Language): StoryText => TEXT[lang] ?? TEXT.en;

/** One piece as the object of a sentence: "a knight", "коня", "einen Turm". */
export function pieceInList(type: PieceSymbol, lang: Language, aud: Audience): string {
  const name = pieceNames(lang, aud)[type.toUpperCase()]!;
  if (lang === "de") return deForm(name, "einAkk");
  if (lang === "fr") return frForm(name, "indef");
  if (lang === "ru") return ruForm(name, "acc");
  if (lang === "uk") return ukForm(name, "acc");
  if (lang === "en") return `a ${name}`;
  return name;
}

/** "a rook and 2 pawns", as the object of a sentence. */
export function pieceList(types: PieceSymbol[], lang: Language, aud: Audience): string {
  const counts = new Map<PieceSymbol, number>();
  for (const type of [...types].sort((a, b) => VALUE[b] - VALUE[a])) counts.set(type, (counts.get(type) ?? 0) + 1);
  const parts = [...counts].map(([type, n]) => (
    n === 1 ? pieceInList(type, lang, aud) : type === "p" ? storyText(lang).pawns(n) : `${pieceInList(type, lang, aud)} (×${n})`
  ));
  const last = parts.pop()!;
  return parts.length ? parts.join(", ") + storyText(lang).and + last : last;
}

/** Take out what was traded like for like (a bishop counts as a knight), so
 *  only what one side is really ahead by is left. */
export function netCaptures(a: PieceSymbol[], b: PieceSymbol[]): [PieceSymbol[], PieceSymbol[]] {
  const left = [...a];
  const right = [...b];
  const cancel = (same: (x: PieceSymbol, y: PieceSymbol) => boolean) => {
    for (let i = left.length - 1; i >= 0; i--) {
      const j = right.findIndex((y) => same(left[i]!, y));
      if (j < 0) continue;
      left.splice(i, 1);
      right.splice(j, 1);
    }
  };
  cancel((x, y) => x === y);
  cancel((x, y) => VALUE[x] === VALUE[y]);
  return [left, right];
}

/** Who has won what once the whole line is played, or null when that is not
 *  certain. Counted at its last quiet point and never half-way: a knight won on
 *  move three is not "in the end you win a knight" when the line goes on to
 *  trade it for a rook. Only the engine's own moves count, and the recapture
 *  that answers the last of them; what else playLine adds is a guess. */
export function wholeCount(fen: string, moves: string[], side: Color): { won: PieceSymbol[]; paid: PieceSymbol[] } | null {
  const supplied = moves.length;
  const plies = playLine(fen, moves, supplied);
  if (plies.length < supplied) return null;
  const last = plies[supplied - 1];
  const back = last?.captured && plies[supplied]?.capturedOn === last.to ? 1 : 0;
  const line = plies.slice(0, supplied + back);
  if (!line.length || line.some((p) => p.promotion || p.mate)) return null;
  const count = (n: number) => {
    const taken = (c: Color) => plies.slice(0, n).filter((p) => p.color === c && p.captured).map((p) => p.captured!);
    const [won, paid] = netCaptures(taken(side), taken(side === "w" ? "b" : "w"));
    return { won, paid };
  };
  // The line may break off in a new exchange: then it must come out level, as
  // far as it goes or with the recaptures that are due. A pawn taken with the
  // very last move says nothing yet when the taker can be taken.
  const risky = last?.captured === "p" && new Board(last.after).attackers(last.to, last.color === "w" ? "b" : "w").length > 0;
  const ends = [line.length, plies.length, ...(risky ? [supplied - 1] : [])].map(count);
  // A pawn may dangle somewhere, but not the piece that has just taken.
  const quiet = (p: Ply, i: number) => atRest(p) || (pawnsLoose(p)
    && !(p.captured && i === line.length - 1 && new Board(p.after).loose(p.color).some((l) => l.square === p.to)));
  const at = line.map((p, i) => ends.some((e) => sameCount(e, count(i + 1))) && quiet(p, i)).lastIndexOf(true);
  return at < 0 ? null : count(at + 1);
}

/** `claim` as it may be said of `moves`, the line the player can follow: kept
 *  when that line ends with it, replaced by what the line does show, and null
 *  when neither is certain. A count from a deeper search is no lie, but the
 *  player who counts along on the board finds something else. */
export function countShown(fen: string, moves: string[], side: Color, claim: { won: PieceSymbol[]; paid: PieceSymbol[] }): { won: PieceSymbol[]; paid: PieceSymbol[] } | null {
  const whole = wholeCount(fen, moves, side);
  if (whole) return whole.won.length && sum(whole.won) - sum(whole.paid) >= 1 ? whole : null;
  const plies = playLine(fen, moves, moves.length).slice(0, moves.length);
  if (plies.length < moves.length) return null;
  const taken = (c: Color) => plies.filter((p) => p.color === c && p.captured).map((p) => p.captured!);
  const [won, paid] = netCaptures(taken(side), taken(side === "w" ? "b" : "w"));
  return sameCount(claim, { won, paid }) ? claim : null;
}

const sum = (types: PieceSymbol[]): number => types.reduce((n, t) => n + VALUE[t], 0);

/** The same gain. A bishop counts as a knight, as in netCaptures. */
export function sameCount(a: { won: PieceSymbol[]; paid: PieceSymbol[] }, b: { won: PieceSymbol[]; paid: PieceSymbol[] }): boolean {
  const key = (types: PieceSymbol[]) => types.map((t) => (t === "b" ? "n" : t)).sort().join();
  return key(a.won) === key(b.won) && key(a.paid) === key(b.paid);
}

export interface StoryInput {
  fen: string;
  /** The line in SAN, starting with the move being explained. */
  line: string[];
  /** The move played just before, when known: if it captured something, the
   *  line starts in the middle of a trade and taking back is not a gain. */
  previous?: { fen: string; san: string } | null;
  /** The player's colour, or null in someone else's game. */
  player: Color | null;
  /** Engine score of the line for the player, in centipawns. */
  playerCp?: number | null;
  /** The same score for White, whoever plays. */
  whiteCp?: number | null;
}

/** Who has won what, as a clause. Pieces of about the same worth are a trade,
 *  however different they look. The bigger gain comes first. */
export function winsText(won: PieceSymbol[], paid: PieceSymbol[], winner: Side, loser: Side, lang: Language, aud: Audience): string {
  const T = storyText(lang);
  const sum = (types: PieceSymbol[]) => types.reduce((n, t) => n + VALUE[t], 0);
  if (sum(paid) >= 3 && Math.abs(sum(won) - sum(paid)) < 2) return T.swap(pieceList(won, lang, aud), pieceList(paid, lang, aud));
  return [won.length ? T.takes[winner](pieceList(won, lang, aud)) : "", paid.length ? T.takes[loser](pieceList(paid, lang, aud)) : ""].filter(Boolean).join(T.but);
}

const materialLead = (fen: string): number => {
  const b = new Board(fen);
  return b.material("w") - b.material("b");
};

/** Play the line out and say how it ends. Null when nothing in it can be played. */
export function tellStory(input: StoryInput, lang: Language, aud: Audience): Story | null {
  const T = storyText(lang);
  const sideOf = (c: Color): Side => (input.player === null ? (c === "w" ? "white" : "black") : c === input.player ? "you" : "opponent");

  const plies = playLine(input.fen, input.line, FAR_PLIES).slice(0, input.line.length);
  const whole = wholeCount(input.fen, input.line, input.player ?? "w");
  if (!plies.length) return null;
  const quiet = plies.map(atRest);
  // Stop where nothing is left to take, for either side, and nothing that was
  // counted is given back further down the line. Six plies are enough to
  // follow; read on only when nothing is certain by then.
  const sure = plies.map((p, i) => quiet[i]! && plies.every((q, j) => j <= i || !(quiet[j] || q.settled) || q.mate || Math.abs(q.lead - p.lead) < 1));
  // The move alone proves nothing while the line still has an answer to it.
  const least = plies.at(-1)!.mate ? 0 : Math.min(2, plies.length - 1);
  const early = sure.lastIndexOf(true, MAX_PLIES - 1);
  const end = early >= least ? early : sure.findIndex((ok, i) => ok && i >= least);
  // A line that never comes to rest is still worth playing on the board, but
  // nothing is said about who wins what.
  const shown = end >= 0 ? end : Math.min(plies.length, MAX_PLIES) - 1;
  const moves = plies.slice(0, shown + 1).map((p) => ({
    san: p.san, from: p.from as string, to: p.to as string, fen: p.after, who: T.side[sideOf(p.color)], text: sanToNatural(p.san, p.before, lang, aud),
    color: p.color, ...(p.captured ? { captured: p.captured } : {}),
  }));

  const taken: Record<Color, PieceSymbol[]> = { w: [], b: [] };
  if (input.previous) {
    try {
      const m = new Chess(input.previous.fen).move(input.previous.san, { strict: false });
      if (m.captured && m.to === moves[0]!.to && moves[0]!.captured) taken[m.color].push(m.captured);
    } catch { /* not a legal move there: ignore it */ }
  }
  // A queen that was a pawn a moment ago and is taken cost its side a pawn.
  const promoted = new Set<string>();
  for (const m of moves) {
    if (m.captured) taken[m.color].push(promoted.has(m.to) ? "p" : m.captured);
    promoted.delete(m.to);
    if (promoted.delete(m.from) || m.san.includes("=")) promoted.add(m.to);
  }

  // The surviving piece is a gain in exchange for a pawn, including
  // underpromotions. Cancel matching captures before naming the result.
  for (const square of promoted) {
    const piece = new Chess(plies[shown]!.after).get(square as Square);
    if (!piece) continue;
    taken[piece.color].push(piece.type);
    taken[piece.color === "w" ? "b" : "w"].push("p");
  }

  const last = moves[moves.length - 1]!;
  // What the rest of the line trades off is not what this one wins.
  const shownCount = netCaptures(...([input.player ?? "w", input.player === "b" ? "w" : "b"] as const).map((c) => moves.filter((m) => m.color === c && m.captured).map((m) => m.captured!)) as [PieceSymbol[], PieceSymbol[]]);
  const lasts = plies.some((p) => p.promotion) || (!!whole && sameCount(whole, { won: shownCount[0], paid: shownCount[1] }));
  const first: Color = input.player ?? "w";
  const second: Color = first === "w" ? "b" : "w";
  const sum = (types: PieceSymbol[]) => types.reduce((n, t) => n + VALUE[t], 0);
  const leadNow = materialLead(input.fen);
  const lead = sum(taken.w) - sum(taken.b);
  const gain: Record<Color, number> = { w: lead, b: lead === 0 ? 0 : -lead };
  let result = "";
  let state: string | undefined;
  let uneven = false;
  let lost: PieceSymbol[] | undefined;
  if (last.san.endsWith("#")) {
    result = T.mates[sideOf(last.color)];
    gain[last.color] = VALUE.k;
    gain[last.color === "w" ? "b" : "w"] = -VALUE.k;
  } else {
    const certain = end >= 0 && believable(input.whiteCp, leadNow, plies[end]!.lead - leadNow);
    const [a, b] = netCaptures(taken[first], taken[second]);
    // Unlike pieces of the same worth are a bargain for one of the two, so the
    // score may lie further from the count.
    const swap = end >= 0 && sum(a) >= 3 && Math.abs(sum(a) - sum(b)) < 2 && moves.slice(0, 3).some((m) => m.captured);
    if (!lasts) {
      // The moves stay worth showing; who won what is left to the score.
      gain.w = gain.b = 0;
    } else if (certain || (swap && input.whiteCp != null && Math.abs(input.whiteCp / 100 - leadNow) < 4)) {
      uneven = swap;
      const [own, theirs] = plies[0]!.color === first ? [a, b] : [b, a];
      if (theirs.length && !own.length) lost = theirs;
      result = !a.length && !b.length ? (taken.w.length ? T.even : T.nothing)
        : sum(a) >= sum(b) ? winsText(a, b, sideOf(first), sideOf(second), lang, aud) : winsText(b, a, sideOf(second), sideOf(first), lang, aud);
    } else {
      gain.w = gain.b = 0;
    }
    if (input.player !== null && input.playerCp != null) {
      state = T.state(evaluationStateNatural(cpToWinPct(input.playerCp), lang));
      result += result ? `; ${state}` : state;
    }
  }
  return {
    fen: input.fen,
    moves: moves.map(({ san, from, to, fen, who, text }) => ({ san, from, to, fen, who, text })),
    result,
    gain,
    ...(lost ? { lost } : {}),
    ...(uneven ? { uneven: true as const } : {}),
    ...(state ? { state } : {}),
  };
}

/** The story as FACTS for the model: the moves in order, and how it ends. */
export function storyFacts(story: Story | null): { moves: string[]; result: string } | null {
  return story && { moves: story.moves.map((m) => `${m.who} — ${m.text}`), result: story.result };
}
