import { Chess, SQUARES, type Move } from "chess.js";
import { cpToWinPct } from "../chess/classifier.js";
import type { Audience, Language } from "../types.js";
import { evaluateCoachPositions, explainRequestCoaching, moveReasons, naturalLine, type EngineLine } from "./coaching.js";
import type { ExplainParams } from "./explain.js";
import { evaluationStateNatural } from "./facts-utils.js";
import { sanToNatural } from "./moves.js";
import { moveMotifs } from "./tactics.js";
import type { Proof } from "./verify.js";
import type { ScriptLine } from "./verify-script.js";
import { addOtherLine, bareSan, buildLedger, movesFromWords, type Ledger } from "./verify-ledger.js";

const SAN_TOKEN = /(?<![\p{L}\p{N}])(?:[O0]-[O0](?:-[O0])?|[KQRBN](?:[a-h][1-8]?|[1-8])?x?[a-h][1-8]|(?:[a-h]x)?[a-h][1-8](?:=?[QRBN])?)[+#]?(?![\p{L}\p{N}])/gu;
const BARE_SQUARE = /^[a-h][1-8]$/;

const pawnMoveCues: Record<Language, RegExp> = {
  en: /\b(?:what if|move|play(?:ed)?|after|instead)\b/i,
  bg: /ами ако|ход|игра|след|вместо/iu,
  es: /y si|jugad[ao]|jugar|después|en vez/iu,
  de: /was (?:wäre|wenn)|zug|spiel|nach|statt/iu,
  ru: /что если|ход|сыгра|после|вместо/iu,
  fr: /et si|coup|jou[ée]|après|à la place/iu,
  uk: /що якби|хід|зігра|після|замість/iu,
  ar: /ماذا لو|نقلة|لعب|بعد|بدل/u,
  fa: /اگر|حرکت|بازی|بعد|به[‌ ]جای/u,
};

const squareCues: Record<Language, RegExp> = {
  en: /\b(?:on|at|from|square)\s*$/i,
  bg: /(?:на|от|поле)\s*$/iu,
  es: /\b(?:en|desde|casilla)\s*$/iu,
  de: /\b(?:auf|von|feld)\s*$/iu,
  ru: /(?:на|с|поле)\s*$/iu,
  fr: /\b(?:sur|depuis|case)\s*$/iu,
  uk: /(?:на|з|полі)\s*$/iu,
  ar: /(?:على|في|من|المربع)\s*$/u,
  fa: /(?:روی|در|از|خانهٔ?)\s*$/u,
};

const wording = {
  en: { white: "White", black: "Black", illegal: "That move isn't legal here.", unavailable: "I don't have an engine line for that move.", line: "Engine line" },
  bg: { white: "Белите", black: "Черните", illegal: "Този ход не е позволен в тази позиция.", unavailable: "Нямам вариант от двигателя за този ход.", line: "Вариант на двигателя" },
  es: { white: "Blancas", black: "Negras", illegal: "Esa jugada no es legal aquí.", unavailable: "No tengo una variante del motor para esa jugada.", line: "Variante del motor" },
  de: { white: "Weiß", black: "Schwarz", illegal: "Dieser Zug ist hier nicht erlaubt.", unavailable: "Für diesen Zug habe ich keine Engine-Variante.", line: "Engine-Variante" },
  ru: { white: "Белые", black: "Чёрные", illegal: "В этой позиции такой ход невозможен.", unavailable: "У меня нет варианта движка для этого хода.", line: "Вариант движка" },
  fr: { white: "Les blancs", black: "Les noirs", illegal: "Ce coup n’est pas légal dans cette position.", unavailable: "Je n’ai pas de variante du moteur pour ce coup.", line: "Variante du moteur" },
  uk: { white: "Білі", black: "Чорні", illegal: "У цій позиції такий хід неможливий.", unavailable: "Я не маю варіанта рушія для цього ходу.", line: "Варіант рушія" },
  ar: { white: "الأبيض", black: "الأسود", illegal: "هذه النقلة غير قانونية هنا.", unavailable: "ليست لدي متابعة من المحرّك لهذه النقلة.", line: "متابعة المحرّك" },
  fa: { white: "سفید", black: "سیاه", illegal: "این حرکت در این وضعیت مجاز نیست.", unavailable: "موتور برای این حرکت دنباله‌ای ندارد.", line: "دنبالهٔ موتور" },
} satisfies Record<Language, { white: string; black: string; illegal: string; unavailable: string; line: string }>;

export function replayHintLine(fen: string, san: string[]): Move[] | null {
  try {
    const board = new Chess(fen);
    return san.map((move) => board.move(move, { strict: true }));
  } catch {
    return null;
  }
}

const CENTER = ["d4", "d5", "e4", "e5"] as const;

export function hintFollowupFacts(line: Move[], lang: Language, aud: Audience) {
  const engineLine = line.map((move) => ({
    side: move.color === "w" ? wording[lang].white : wording[lang].black,
    san: move.san,
    move_in_words: sanToNatural(move.san, move.before, lang, aud),
  }));
  const firstMoves = line.slice(0, 2).map((move) => {
    const before = new Chess(move.before);
    const after = new Chess(move.after);
    const openedBishopDiagonals = before.board().flat()
      .filter((piece) => piece?.type === "b" && piece.color === move.color && piece.square !== move.from)
      .flatMap((bishop) => {
        if (!bishop) return [];
        const squares = SQUARES.filter((square) =>
          after.get(square)?.color !== move.color &&
          after.attackers(square, move.color).includes(bishop.square) &&
          (before.get(square)?.color === move.color || !before.attackers(square, move.color).includes(bishop.square)));
        return squares.length ? [{ bishop: bishop.square, new_squares: squares }] : [];
      });
    return {
      san: move.san,
      from: move.from,
      to: move.to,
      occupies_center: CENTER.some((square) => square === move.to),
      central_squares_attacked_by_moved_piece: CENTER.filter((square) => after.attackers(square, move.color).includes(move.to)),
      opened_bishop_diagonals: openedBishopDiagonals,
      motifs: moveMotifs(move.before, move.san),
    };
  });
  return {
    suggestion: firstMoves[0],
    likely_reply: firstMoves[1] ?? null,
    engine_pv: engineLine,
    first_moves: firstMoves.map((m, i) => ({ ...m, piece: line[i]!.piece.toUpperCase() })),
  };
}

function readMove(fen: string, san: string): Move | null {
  try {
    return new Chess(fen).move(san.replaceAll("0", "O"), { strict: true });
  } catch {
    return null;
  }
}

function proposedMoves(fen: string, question: string, lang: Language): Map<string, Move | null> {
  const moves = new Map<string, Move | null>();
  for (const token of question.matchAll(SAN_TOKEN)) {
    const san = token[0];
    const bare = BARE_SQUARE.test(san);
    if (bare && squareCues[lang].test(question.slice(0, token.index))) continue;
    const move = readMove(fen, san);
    // A bare coordinate may describe an occupied square. Treat it as an
    // attempted illegal pawn move only when the question signals that intent.
    if (!move && bare && !pawnMoveCues[lang].test(question) && question.trim().replace(/[?؟.!]+$/, "") !== san) {
      continue;
    }
    moves.set(move?.san ?? san, move);
  }
  return moves;
}

const explorationCues: Record<Language, RegExp> = {
  en: /\b(explor\w*|alternatives?|compar\w*|other (?:moves?|lines?|options?)|what if|instead|(?:go|dig) deeper|(?:tell|show) me more)\b/iu,
  bg: /проучи|разгледай|сравни|алтернатив|други ходове|ами ако/iu,
  es: /explor|alternativ|compar|otras jugadas|otras líneas|y si/iu,
  de: /erkund|vertief|alternativ|vergleich|andere züge|was wäre wenn/iu,
  ru: /изучи|подробнее|альтернатив|сравни|другие ходы|что если/iu,
  fr: /explor|alternativ|compar|autres coups|approfond|et si/iu,
  uk: /дослід|детальніше|альтернатив|порівняй|інші ходи|що якби/iu,
  ar: /استكشف|تعمق|بدائل|قارن|نقلات أخرى|ماذا لو/u,
  fa: /بررسی|بیشتر|مقایسه|جایگزین|حرکت[‌ ]های دیگر|اگر/u,
};

/** A fresh, bounded search only when the player asks for more than the displayed line. */
export async function exploreHintLine(hint: Move, question: string, lang: Language, aud: Audience) {
  const fen = hint.before;
  const alternative = [...proposedMoves(fen, question, lang).values()].find((move) => move && move.san !== hint.san);
  if (!alternative && !explorationCues[lang].test(question)) return undefined;

  const [top, checked] = await evaluateCoachPositions([{ fen, n: 3 }, ...(alternative ? [{ fen: alternative.after, n: 1 }] : [])]);
  const labels = wording[lang];
  const side = (ply: number) => ((ply % 2 === 0) === (hint.color === "w") ? labels.white : labels.black);
  const moverEvaluation = (line: EngineLine) => {
    const winPct = line.mate != null ? (line.mate > 0 ? 100 : 0) : line.cp != null ? cpToWinPct(line.cp) : null;
    return winPct === null ? null : evaluationStateNatural(winPct, lang);
  };
  return {
    candidates: (top ?? []).map((line) => ({
      evaluation_for_player: moverEvaluation(line),
      continuation: naturalLine(fen, line.pv, 6, lang, aud, side),
    })).filter((line) => line.continuation.length),
    requested_alternative: alternative ? {
      move: sanToNatural(alternative.san, fen, lang, aud),
      evaluation_for_player: checked?.[0] ? moverEvaluation(flipScorePerspective(checked[0])) : null,
      continuation: checked?.[0] ? naturalLine(alternative.after, checked[0].pv, 5, lang, aud, (ply) => side(ply + 1)) : [],
    } : null,
  };
}

function terminalLine(board: Chess): EngineLine | null {
  if (board.isCheckmate()) return { cp: null, mate: 0, pv: [] };
  if (board.isDraw()) return { cp: 0, mate: null, pv: [] };
  return null;
}

function flipScorePerspective(line: EngineLine): EngineLine {
  return {
    ...line,
    cp: line.cp === null ? null : -line.cp,
    mate: line.mate === null ? null : line.mate === 0 ? 1 : -line.mate,
  };
}

export async function followupCoaching(
  params: ExplainParams, question: string, userId: number, lang: Language, aud: Audience, earlierQuestions: string[] = [],
) {
  const { fen, played_san } = params;
  const moverIsWhite = new Chess(fen).turn() === "w";
  const coaching = await explainRequestCoaching(params, userId, lang, aud);
  const labels = wording[lang];
  const side = (ply: number) => ((ply % 2 === 0) === moverIsWhite ? labels.white : labels.black);

  let named = proposedMoves(fen, question, lang);
  if (!named.size) {
    for (const earlier of [...earlierQuestions].reverse()) {
      const mentioned = proposedMoves(fen, earlier, lang);
      const legal = [...mentioned].filter(([, move]) => move !== null);
      if (legal.length) {
        named = new Map(legal);
        break;
      }
    }
  }
  const best = coaching.bestSan ? readMove(fen, coaching.bestSan) : null;

  const positions = new Map<string, EngineLine | null>();
  for (const move of named.values()) {
    if (!move) continue;
    if (move.san === best?.san && coaching.bestLine) {
      positions.set(move.after, { ...flipScorePerspective(coaching.bestLine), pv: coaching.bestLine.pv.slice(1) });
    } else {
      positions.set(move.after, terminalLine(new Chess(move.after)));
    }
  }
  // The explained best move may miss this search's top lines. Search its
  // reply separately so the continuation still comes from the engine.
  if (best && !coaching.bestLine && !positions.has(best.after)) {
    positions.set(best.after, terminalLine(new Chess(best.after)));
  }
  const toSearch = [...positions].filter(([, line]) => !line).map(([fen]) => ({ fen, n: 1 }));
  const lines = await evaluateCoachPositions(toSearch);
  toSearch.forEach(({ fen }, i) => positions.set(fen, lines[i]?.[0] ?? null));

  const bestReply = best ? positions.get(best.after) : null;
  const bestScore = coaching.bestLine ?? (bestReply ? flipScorePerspective(bestReply) : null);
  const principalVariation = coaching.bestLine
    ? naturalLine(fen, coaching.bestLine.pv, 8, lang, aud, side)
    : best && bestReply
      ? [`${side(0)} — ${sanToNatural(best.san, fen, lang, aud)}`, ...naturalLine(best.after, bestReply.pv, 7, lang, aud, (ply) => side(ply + 1))]
      : [];
  const winPctForMover = (line: EngineLine | null | undefined) => {
    if (line?.mate != null) return line.mate > 0 ? 100 : 0;
    return line?.cp != null ? cpToWinPct(line.cp) : null;
  };
  const bestWinPct = winPctForMover(bestScore);
  const namedMoves = [...named].map(([san, move]) => {
    const analysis = move ? positions.get(move.after) : null;
    const replies = move && analysis ? naturalLine(move.after, analysis.pv, 4, lang, aud, (ply) => side(ply + 1)) : [];
    const score = analysis ? flipScorePerspective(analysis) : null;
    const winPct = winPctForMover(score);
    return {
      san,
      legal: !!move,
      natural: move ? sanToNatural(move.san, fen, lang, aud) : null,
      evaluation: winPct === null ? null : evaluationStateNatural(winPct, lang),
      mate_for_mover: score?.mate ?? null,
      centipawn_change_vs_best: score?.cp != null && bestScore?.cp != null ? score.cp - bestScore.cp : null,
      win_pct_point_change_vs_best: winPct !== null && bestWinPct !== null ? Math.round(winPct - bestWinPct) : null,
      best_reply: replies[0] ?? null,
      continuation: replies.slice(1),
    };
  });
  const facts = {
    verdict: String(coaching.facts.verdict),
    played_san,
    best_san: best?.san ?? null,
    principal_variation: principalVariation,
    named_moves: namedMoves,
  };
  return { facts, coaching };
}

export type FollowupFacts = Awaited<ReturnType<typeof followupCoaching>>["facts"];

/** How much worse than the best move one may be and still be called good. */
const GOOD_WITHIN = 7;

/** Adds the moves the player asked about to what is proved. */
export function followupLedger(ledger: Ledger, fen: string, facts: FollowupFacts, lang: Language, aud: Audience): void {
  addOtherLine(ledger, movesFromWords(facts.principal_variation.join(", "), fen, lang, aud, 8));
  for (const move of facts.named_moves) {
    if (!move.legal) continue;
    const after = new Chess(fen);
    after.move(move.san);
    const replies = movesFromWords([move.best_reply, ...move.continuation].filter(Boolean).join(", "), after.fen(), lang, aud);
    addOtherLine(ledger, [move.san, ...replies]);
    if (bareSan(move.san) !== bareSan(facts.played_san) && move.win_pct_point_change_vs_best !== null && move.win_pct_point_change_vs_best >= -GOOD_WITHIN) ledger.goodSans.add(bareSan(move.san));
  }
}

const sentence = (text: string) => text.replace(/^\p{L}/u, (c) => c.toUpperCase());
/** "Engine line: White — the queen to f3, Black — …" */
const lineOf = (moves: string[], lang: Language): string => (moves.length ? `${wording[lang].line}: ${moves.join(", ")}.` : "");

/** What a follow-up may be answered with, next to the lines of the answer
 *  itself: the moves the player asked about, and how the best line goes. */
export function followupLines(facts: FollowupFacts, lang: Language): ScriptLine[] {
  const asked = facts.named_moves.filter((m) => m.legal && m.natural && m.evaluation).map((m) => ({
    kind: "next" as const, scope: "better" as const,
    text: [sentence(`${m.natural} — ${m.evaluation}.`), lineOf([m.best_reply, ...m.continuation].filter((x) => x !== null), lang)].filter(Boolean).join(" "),
  }));
  const best = lineOf(facts.principal_variation.slice(0, 4), lang);
  return best ? [...asked, { kind: "then", scope: "better", text: best }] : asked;
}

type FreshSearch = Awaited<ReturnType<typeof exploreHintLine>>;

/** What is proved about a hint: its line and whatever was searched since. */
export function hintFollowupLedger(line: Move[], fresh: FreshSearch, lang: Language, aud: Audience): Ledger {
  const fen = line[0]!.before;
  const found = (fresh?.candidates ?? []).map((c) => movesFromWords(c.continuation.join(", "), fen, lang, aud));
  const asked = fresh?.requested_alternative;
  const first = asked ? movesFromWords(asked.move, fen, lang, aud, 1) : [];
  if (first[0]) {
    const after = new Chess(fen);
    after.move(first[0]);
    found.push([first[0], ...movesFromWords(asked!.continuation.join(", "), after.fen(), lang, aud)]);
  }
  return buildLedger({
    fen, player: line[0]!.color, bestSan: line[0]!.san, betterLine: line.map((m) => m.san),
    otherLines: found.filter((l) => l.length), goodSans: [],
  });
}

/** The proved lines about a hint that has been shown: what its move does, how
 *  the line goes, and the moves searched since. */
export function hintFollowupLines(line: Move[], fresh: FreshSearch, lang: Language, aud: Audience): ScriptLine[] {
  const [first] = line;
  const motifs = first ? moveMotifs(first.before, first.san) : null;
  const does = motifs ? moveReasons(motifs, lang, aud, 3) : [];
  const say = (kind: ScriptLine["kind"], text: string): ScriptLine[] => (text ? [{ kind, text: sentence(text), scope: "better" }] : []);
  const asked = fresh?.requested_alternative;
  return [
    ...say("better", first && does.length ? `${sanToNatural(first.san, first.before, lang, aud)}: ${does.join("; ")}.` : ""),
    ...say("next", lineOf(hintFollowupFacts(line, lang, aud).engine_pv.slice(0, 4).map((m) => `${m.side} — ${m.move_in_words}`), lang)),
    ...say("then", asked ? [`${asked.move}${asked.evaluation_for_player ? ` — ${asked.evaluation_for_player}` : ""}.`, lineOf(asked.continuation, lang)].filter(Boolean).join(" ") : ""),
    ...(asked ? [] : (fresh?.candidates ?? []).slice(1).flatMap((c) => say("then", `${lineOf(c.continuation.slice(0, 4), lang)}`))),
  ];
}

/** Where the first moves of the line stand and what they reach. */
export function hintFollowupProofs(line: Move[]): Proof[] {
  return hintFollowupFacts(line, "en", "intermediate").first_moves.flatMap((m) => [
    { things: [m.piece, `SQ:${m.to}`, ...(m.opened_bishop_diagonals.length ? ["B"] : [])], ideas: [...(m.occupies_center ? ["CENTER"] : []), ...(m.opened_bishop_diagonals.length ? ["J.rank"] : [])] },
    { things: [m.piece, `SQ:${m.to}`, ...m.central_squares_attacked_by_moved_piece.map((s) => `SQ:${s}`)], ideas: ["ATTACK", "DEVELOP", "CENTER"] },
  ]);
}

export function hintFollowupFallback(line: Move[], fresh: FreshSearch, lang: Language, aud: Audience): string {
  const labels = wording[lang];
  const say = (moves: string[]) => `${labels.line}: ${moves.join(", ")}.`;
  const asked = fresh?.requested_alternative;
  if (asked) return [`${asked.move}${asked.evaluation_for_player ? ` — ${asked.evaluation_for_player}` : ""}.`, asked.continuation.length ? say(asked.continuation) : ""].filter(Boolean).join(" ").replace(/^\p{L}/u, (c) => c.toUpperCase());
  return say(hintFollowupFacts(line, lang, aud).engine_pv.map((m) => `${m.side} — ${m.move_in_words}`));
}

export function followupFallback(facts: FollowupFacts, plain: string, lang: Language): string {
  const labels = wording[lang];
  if (facts.named_moves.length) {
    return facts.named_moves.map((move) => {
      if (!move.legal) return `${move.san} — ${labels.illegal}`;
      if (!move.evaluation) return `${move.san} — ${labels.unavailable}`;
      const line = [move.best_reply, ...move.continuation].filter(Boolean).join(", ");
      return `${move.san} — ${move.evaluation}.${line ? ` ${labels.line}: ${line}.` : ""}`;
    }).join(" ");
  }
  const line = facts.principal_variation.join(", ");
  return line ? `${plain} ${labels.line}: ${line}.` : plain;
}
