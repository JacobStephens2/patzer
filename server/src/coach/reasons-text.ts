import type { Color, PieceSymbol, Square } from "chess.js";
import type { Audience, Language } from "../types.js";
import { deForm, pieceNames, ruForm, ruPlural, ukForm, ukPlural } from "./locales.js";
import type { Balance, Fall } from "./reasons-balance.js";
import { Board, playLine } from "./reasons-board.js";
import type { Merit } from "./reasons-merit.js";
import { TAILS, type TailCtx } from "./reasons-tails.js";
import type { Reason, ReasonCode } from "./reasons-types.js";
import { pieceInList, storyText, winsText } from "./story.js";
import type { MoveMotifs, PieceRef } from "./tactics.js";

// Reasons in the player's language. Each sentence says only what the detector
// proved, names pieces by their squares, and never says "you" about a piece:
// the same reason is told about the player's own move and about the
// opponent's. Who wins what comes from the story texts, which already know
// all sides. Pronouns for pieces are avoided on purpose, because in most of
// these languages they would need the gender of the piece.

/** Whose mistake it was, from the reader's side. */
export type ReasonView = "you" | "opponent" | "color";

interface Ctx {
  /** Piece i with its square, as the subject and as the object of a sentence. */
  n: (i: number) => string;
  a: (i: number) => string;
  /** Piece i without its square. */
  t: (i: number) => string;
  ta: (i: number) => string;
  /** The piece that does it: with its square, and without. */
  by: string;
  byT: string;
  /** The first square of the reason. */
  s: Square | "";
  /** Where piece i stands. */
  sq: (i: number) => Square | "";
  has: (i: number) => boolean;
  mateIn: number;
  /** The new piece a pawn turns into. */
  promoted: string;
}
type Say = (x: Ctx) => string;

interface Words {
  piece: (type: PieceSymbol, square: Square | null, object: boolean, lang: Language, aud: Audience) => string;
  /** Openings: what the move led to, now or a few moves later, and the same for the better move. */
  after: string; afterLater: string; better: string; betterLater: string;
  mate: Say; mateNow: Say; mateUnseen: Say; betterMates: string;
  backRank: Say; promotion: Say;
  canTake: Say; takes: Say; takesBack: Say; threatened: Say; guardGone: Say; lineOpen: Say; costly: Say;
  fork: Say; pin: Say; pinnedGuard: Say; skewer: Say; discovered: Say; guardTaken: Say; twoJobs: Say; trapped: Say;
  threat: Say; threatOn: Say; threatMate: string; comes: Say; comesMate: Say;
  coverPawn: Say; coverKing: Say; coverLost: Say; dragged: Say; escape: Say; noCastle: Say; noCastleLater: Say; castleNow: Say;
  passed: Say; isolated: Say; doubled: Say; backward: Say;
  fewer: Say; more: Say; blocks: Say; blocksIn: Say; kicked: Say; outpost: Say;
  gaveBishop: Say; tookBishop: Say; openFile: Say; seventh: Say;
  trade: Say; worse: string; nicer: string; behind: string; ahead: string;
  develop: Say; again: Say; center: Say; kingWalk: Say; opposition: Say; behindPawn: Say;
  /** Names players meet in books, added for those who know them. */
  term: Partial<Record<ReasonCode, string>>;
}

const BG: Record<string, [string, string]> = {
  цар: ["царят", "царя"], дама: ["дамата", "дамата"], топ: ["топът", "топа"], офицер: ["офицерът", "офицера"], кон: ["конят", "коня"],
  пешка: ["пешката", "пешката"], топче: ["топчето", "топчето"], конче: ["кончето", "кончето"],
};
const ES_FEMALE = new Set(["dama", "reina", "torre"]);
const FR_FEMALE = new Set(["dame", "tour"]);
const name = (t: PieceSymbol, lang: Language, aud: Audience): string => pieceNames(lang, aud)[t.toUpperCase()]!;

const WORDS: Record<Language, Words> = {
  en: {
    piece: (t, s, _o, l, a) => `the ${name(t, l, a)}${s ? ` on ${s}` : ""}`,
    after: "After this move, ", afterLater: "A few moves after this one, ", better: "With the better move, ", betterLater: "A few moves after the better move, ",
    mate: (x) => `${x.n(0)} is checkmated in ${x.mateIn} moves`, mateNow: (x) => `${x.n(0)} can be checkmated at once`,
    mateUnseen: (x) => `checkmate against ${x.a(0)} can be forced, though it takes some moves`, betterMates: "The better move is checkmate.",
    backRank: (x) => `${x.byT} gives checkmate on ${x.s}, on the back row: ${x.n(0)} is shut in by its own pawns`,
    promotion: (x) => `${x.n(0)} gets through to ${x.s} and turns into ${x.promoted}`,
    canTake: (x) => `${x.by} can take ${x.a(0)}`, takes: (x) => `${x.by} takes ${x.a(0)}`, takesBack: (x) => `${x.by} takes back on ${x.s}`,
    threatened: (x) => `${x.by} still attacks ${x.a(0)}. That threat was there before the move, and the move did not stop it`,
    guardGone: (x) => `${x.by} can take ${x.a(0)}, because ${x.n(1)} was guarding ${x.sq(0)} and has left`,
    lineOpen: (x) => `${x.by} can take ${x.a(0)}, because ${x.n(1)} was standing in between and has left`,
    costly: (x) => `${x.by} takes back on ${x.s}, and the capture has cost more than it brought in`,
    fork: (x) => `${x.byT} goes to ${x.s} and attacks two pieces at once: ${x.a(0)} and ${x.a(1)}`,
    pin: (x) => `${x.n(0)} cannot safely move away from ${x.by}, because ${x.n(1)} stands right behind`,
    pinnedGuard: (x) => `${x.n(1)} seems to guard ${x.a(0)}, but taking back would leave the king in check`,
    skewer: (x) => `${x.byT} goes to ${x.s} and attacks ${x.a(0)}, with ${x.n(1)} right behind on the same line`,
    discovered: (x) => `${x.t(1)} leaves ${x.s} and opens the line for ${x.by}, which now attacks ${x.a(0)}`,
    guardTaken: (x) => `${x.by} takes ${x.a(1)}, which was guarding ${x.a(0)}`,
    twoJobs: (x) => `${x.n(1)} has two jobs, taking back on ${x.s} and guarding ${x.a(0)}, and cannot do both`,
    trapped: (x) => `${x.n(0)} has no safe square left`,
    threat: (x) => `${x.by} threatens to take ${x.a(0)}`, threatOn: (x) => `there is a threat to win ${x.a(0)}`, threatMate: "The better move threatens checkmate.",
    comes: (x) => `${x.by} can go to ${x.s}, and that threatens ${x.a(0)}`, comesMate: (x) => `${x.by} can go to ${x.s}, and that threatens checkmate`,
    coverPawn: (x) => `${x.n(0)} has less cover, because the pawn has left ${x.s}`, coverKing: (x) => `${x.n(0)} has fewer of its own pawns in front than before on ${x.s}`,
    coverLost: (x) => `${x.n(0)} loses the cover of the pawn on ${x.s}`, dragged: (x) => `${x.n(0)} is pulled out to ${x.s}, into the open`,
    escape: (x) => `${x.n(0)} gets an escape square off the back row, because ${x.n(1)} moves up. Without one, a check on the back row can be deadly`,
    noCastle: (x) => `${x.n(0)} can no longer castle`, noCastleLater: (x) => `${x.n(0)} moves and can no longer castle`,
    castleNow: (x) => `${x.n(0)} castles right away and leaves the middle of the board`,
    passed: (x) => `a pawn gets to ${x.s}, and no enemy pawn can stop it on its way to the last row`, isolated: (x) => `${x.n(0)} is on its own: no friendly pawn on the files next to it can guard it`,
    doubled: (x) => `${x.n(0)} and ${x.n(1)} stand one behind the other and cannot guard each other`, backward: (x) => `${x.n(0)} is left behind: no other pawn can guard it, and the square in front is covered by an enemy pawn`,
    fewer: (x) => `${x.n(0)} can reach fewer squares than it could on ${x.s}`, more: (x) => `${x.n(0)} goes to ${x.s} and can reach more squares from there`,
    blocks: (x) => `${x.n(0)} stands in the way of ${x.a(1)}`, blocksIn: (x) => `${x.n(0)} stands in the way of ${x.a(1)}, and ${x.n(2)} cannot get out`,
    kicked: (x) => `${x.by} attacks ${x.a(0)}, and that piece has to spend a move on going to ${x.s}`,
    outpost: (x) => `${x.t(0)} gets to ${x.s}, where no enemy pawn can chase it away`,
    gaveBishop: (x) => `${x.n(0)} is gone, and with it the pair of bishops`, tookBishop: (x) => `${x.by} takes ${x.a(0)}, and the other side no longer has both bishops`,
    openFile: (x) => `${x.n(0)} gets to ${x.s}, on a file without any pawns in the way`, seventh: (x) => `${x.n(0)} gets to ${x.s}, deep inside the enemy camp`,
    trade: (x) => `pieces of equal value are traded on ${x.s}`, worse: "The position after that trade is worse than without it.", nicer: "The position after that trade is better than without it.",
    behind: "Whoever has less material should avoid trades.", ahead: "Whoever has more material gains from trades.",
    develop: (x) => `${x.n(0)} leaves its starting square and joins the game on ${x.s}`, again: (x) => `${x.n(0)} has moved again, while ${x.n(1)} has not moved at all yet`,
    center: (x) => `${x.n(0)} goes to ${x.s} and fights for the centre`, kingWalk: (x) => `${x.n(0)} goes to ${x.s}, closer to the action`,
    opposition: (x) => `${x.n(0)} goes to ${x.s} and faces ${x.a(1)} with one square in between, so the other king has to give way`,
    behindPawn: (x) => `${x.n(0)} goes to ${x.s}, right behind ${x.a(1)}. That is the best place for a rook in the endgame`,
    term: { back_rank: "back-rank mate", fork: "fork", pin: "pin", pinned_defender: "pinned defender", skewer: "skewer", discovered_attack: "discovered attack", overloaded_defender: "overloaded defender", passed_pawn: "passed pawn", isolated_pawn: "isolated pawn", doubled_pawns: "doubled pawns", backward_pawn: "backward pawn", outpost: "outpost", opposition: "opposition" },
  },
  bg: {
    piece: (t, s, o, l, a) => { const n = name(t, l, a); return `${BG[n]?.[o ? 1 : 0] ?? n}${s ? ` на ${s}` : ""}`; },
    after: "След този ход ", afterLater: "Няколко хода след този ", better: "При по-добрия ход ", betterLater: "Няколко хода след по-добрия ход ",
    mate: (x) => `${x.n(0)} получава мат в ${x.mateIn} хода`, mateNow: (x) => `${x.n(0)} може да получи мат веднага`,
    mateUnseen: (x) => `матът срещу ${x.a(0)} е неизбежен, макар и след повече ходове`, betterMates: "По-добрият ход е мат.",
    backRank: (x) => `${x.byT} дава мат на ${x.s}, на последния ред: ${x.n(0)} няма изход заради собствените си пешки`,
    promotion: (x) => `${x.n(0)} стига до ${x.s} и се превръща в ${x.promoted}`,
    canTake: (x) => `${x.by} може да вземе ${x.a(0)}`, takes: (x) => `${x.by} взема ${x.a(0)}`, takesBack: (x) => `${x.by} взема обратно на ${x.s}`,
    threatened: (x) => `${x.by} продължава да напада ${x.a(0)}. Заплахата я имаше и преди хода, а той не я спря`,
    guardGone: (x) => `${x.by} може да вземе ${x.a(0)}, защото ${x.n(1)} пазеше ${x.sq(0)}, а вече не пази`,
    lineOpen: (x) => `${x.by} може да вземе ${x.a(0)}, защото ${x.n(1)} стоеше на пътя, а вече не е там`,
    costly: (x) => `${x.by} взема обратно на ${x.s} и взимането струва повече, отколкото донесе`,
    fork: (x) => `${x.byT} отива на ${x.s} и напада две цели едновременно: ${x.a(0)} и ${x.a(1)}`,
    pin: (x) => `${x.n(0)} не може безопасно да се махне: точно отзад стои ${x.n(1)}, а по тази линия действа ${x.by}`,
    pinnedGuard: (x) => `${x.n(1)} само изглежда, че пази ${x.a(0)}: взимането обратно би оставило царя в шах`,
    skewer: (x) => `${x.byT} отива на ${x.s} и напада ${x.a(0)}, а точно отзад на същата линия стои ${x.n(1)}`,
    discovered: (x) => `${x.t(1)} напуска ${x.s} и отваря линията: ${x.by} вече напада ${x.a(0)}`,
    guardTaken: (x) => `${x.by} взема ${x.a(1)} и така ${x.n(0)} губи тази защита`,
    twoJobs: (x) => `${x.n(1)} има две задачи, да вземе обратно на ${x.s} и да пази ${x.a(0)}, и не може да свърши и двете`,
    trapped: (x) => `${x.n(0)} няма нито едно безопасно поле`,
    threat: (x) => `${x.by} заплашва да вземе ${x.a(0)}`, threatOn: (x) => `${x.n(0)} е под заплаха`, threatMate: "По-добрият ход заплашва мат.",
    comes: (x) => `${x.by} може да отиде на ${x.s} и това заплашва ${x.a(0)}`, comesMate: (x) => `${x.by} може да отиде на ${x.s} и това заплашва с мат`,
    coverPawn: (x) => `${x.n(0)} е по-слабо защитен, защото пешката напусна ${x.s}`, coverKing: (x) => `${x.n(0)} има пред себе си по-малко свои пешки, отколкото на ${x.s}`,
    coverLost: (x) => `${x.n(0)} губи прикритието на пешката на ${x.s}`, dragged: (x) => `${x.n(0)} е изваден на открито, на ${x.s}`,
    escape: (x) => `${x.n(0)} получава изход от последния ред, защото ${x.n(1)} се придвижва напред. Без изход шах на последния ред може да е смъртоносен`,
    noCastle: (x) => `${x.n(0)} вече не може да направи рокада`, noCastleLater: (x) => `${x.n(0)} се премества и вече не може да направи рокада`,
    castleNow: (x) => `${x.n(0)} прави рокада веднага и напуска средата на дъската`,
    passed: (x) => `пешка стига до ${x.s} и никоя вражеска пешка не може да я спре по пътя към последния ред`, isolated: (x) => `${x.n(0)} е сама: на съседните линии няма своя пешка, която да я пази`,
    doubled: (x) => `${x.n(0)} и ${x.n(1)} стоят една зад друга и не могат да се пазят взаимно`, backward: (x) => `${x.n(0)} изостава: никоя друга пешка не може да я пази, а полето пред нея се държи от вражеска пешка`,
    fewer: (x) => `${x.n(0)} стига до по-малко полета, отколкото от ${x.s}`, more: (x) => `${x.n(0)} отива на ${x.s} и оттам стига до повече полета`,
    blocks: (x) => `${x.n(0)} пречи на ${x.a(1)}`, blocksIn: (x) => `${x.n(0)} пречи на ${x.a(1)}, а ${x.n(2)} не може да излезе`,
    kicked: (x) => `${x.by} напада ${x.a(0)} и тази фигура трябва да загуби ход, за да отиде на ${x.s}`,
    outpost: (x) => `${x.t(0)} стига до ${x.s}, откъдето никоя вражеска пешка не може да прогони тази фигура`,
    gaveBishop: (x) => `${x.n(0)} вече го няма, а с него и двойката офицери`, tookBishop: (x) => `${x.by} взема ${x.a(0)} и другата страна вече няма двойка офицери`,
    openFile: (x) => `${x.n(0)} стига до ${x.s}, на линия без никакви пешки`, seventh: (x) => `${x.n(0)} стига до ${x.s}, дълбоко в чуждия лагер`,
    trade: (x) => `на ${x.s} се разменят фигури с еднаква стойност`, worse: "Позицията след тази размяна е по-лоша, отколкото без нея.", nicer: "Позицията след тази размяна е по-добра, отколкото без нея.",
    behind: "Който има по-малко материал, трябва да избягва размените.", ahead: "Който има повече материал, печели от размените.",
    develop: (x) => `${x.n(0)} напуска началното си поле и влиза в игра на ${x.s}`, again: (x) => `${x.n(0)} ходи отново, а ${x.n(1)} още стои на началното си поле`,
    center: (x) => `${x.n(0)} отива на ${x.s} и се бори за центъра`, kingWalk: (x) => `${x.n(0)} отива на ${x.s}, по-близо до борбата`,
    opposition: (x) => `${x.n(0)} отива на ${x.s} и застава срещу ${x.a(1)} с едно поле помежду им, така че другият цар трябва да отстъпи`,
    behindPawn: (x) => `${x.n(0)} отива на ${x.s}, точно зад ${x.a(1)}. Там е най-доброто място за топ в ендшпила`,
    term: { back_rank: "мат на последния ред", fork: "вилица", pin: "връзване", pinned_defender: "вързан защитник", skewer: "шиш", discovered_attack: "открито нападение", overloaded_defender: "претоварен защитник", passed_pawn: "свободна пешка", isolated_pawn: "изолирана пешка", doubled_pawns: "двойни пешки", backward_pawn: "изостанала пешка", outpost: "опорен пункт", opposition: "опозиция" },
  },
  es: {
    piece: (t, s, _o, l, a) => { const n = name(t, l, a); return `${ES_FEMALE.has(n) ? "la" : "el"} ${n}${s ? ` de ${s}` : ""}`; },
    after: "Tras esta jugada, ", afterLater: "Unas jugadas después de esta, ", better: "Con la jugada mejor, ", betterLater: "Unas jugadas después de la mejor, ",
    mate: (x) => `${x.n(0)} recibe jaque mate en ${x.mateIn} jugadas`, mateNow: (x) => `${x.n(0)} puede recibir jaque mate enseguida`,
    mateUnseen: (x) => `el jaque mate contra ${x.a(0)} se puede forzar, aunque lleva varias jugadas`, betterMates: "La jugada mejor es jaque mate.",
    backRank: (x) => `${x.byT} da jaque mate en ${x.s}, en la última fila: ${x.n(0)} no tiene salida por culpa de sus propios peones`,
    promotion: (x) => `${x.n(0)} llega a ${x.s} y se convierte en ${x.promoted}`,
    canTake: (x) => `${x.by} puede capturar ${x.a(0)}`, takes: (x) => `${x.by} captura ${x.a(0)}`, takesBack: (x) => `${x.by} recaptura en ${x.s}`,
    threatened: (x) => `${x.by} sigue atacando ${x.a(0)}. Esa amenaza ya existía antes de la jugada, y la jugada no la paró`,
    guardGone: (x) => `${x.by} puede capturar ${x.a(0)}, porque ${x.n(1)} defendía ${x.sq(0)} y ya no lo hace`,
    lineOpen: (x) => `${x.by} puede capturar ${x.a(0)}, porque ${x.n(1)} estaba en medio y ya no está allí`,
    costly: (x) => `${x.by} recaptura en ${x.s}, y la captura ha costado más de lo que ganó`,
    fork: (x) => `${x.byT} va a ${x.s} y ataca dos piezas a la vez: ${x.a(0)} y ${x.a(1)}`,
    pin: (x) => `${x.n(0)} no puede apartarse sin peligro: justo detrás está ${x.n(1)}, en la línea que domina ${x.by}`,
    pinnedGuard: (x) => `${x.n(1)} parece defender ${x.a(0)}, pero recapturar dejaría al rey en jaque`,
    skewer: (x) => `${x.byT} va a ${x.s} y ataca ${x.a(0)}, y justo detrás, en la misma línea, está ${x.n(1)}`,
    discovered: (x) => `${x.t(1)} sale de ${x.s} y abre la línea: ahora ${x.by} ataca ${x.a(0)}`,
    guardTaken: (x) => `${x.by} captura ${x.a(1)}, que defendía ${x.a(0)}`,
    twoJobs: (x) => `${x.n(1)} tiene dos tareas, recapturar en ${x.s} y defender ${x.a(0)}, y no puede cumplir las dos`,
    trapped: (x) => `${x.n(0)} no tiene ninguna casilla segura`,
    threat: (x) => `${x.by} amenaza con capturar ${x.a(0)}`, threatOn: (x) => `aparece una amenaza de ganar ${x.a(0)}`, threatMate: "La jugada mejor amenaza jaque mate.",
    comes: (x) => `${x.by} puede ir a ${x.s}, y eso amenaza ${x.a(0)}`, comesMate: (x) => `${x.by} puede ir a ${x.s}, y eso amenaza jaque mate`,
    coverPawn: (x) => `${x.n(0)} está menos protegido, porque el peón ha dejado ${x.s}`, coverKing: (x) => `${x.n(0)} tiene delante menos peones propios que en ${x.s}`,
    coverLost: (x) => `${x.n(0)} pierde la protección del peón de ${x.s}`, dragged: (x) => `${x.n(0)} es arrastrado a ${x.s}, a campo abierto`,
    escape: (x) => `${x.n(0)} consigue una casilla de escape fuera de la última fila, porque ${x.n(1)} avanza. Sin ella, un jaque en la última fila puede ser mortal`,
    noCastle: (x) => `${x.n(0)} ya no puede enrocar`, noCastleLater: (x) => `${x.n(0)} se mueve y ya no puede enrocar`,
    castleNow: (x) => `${x.n(0)} enroca enseguida y sale del centro del tablero`,
    passed: (x) => `un peón llega a ${x.s}, y ningún peón enemigo puede frenarlo en su camino a la última fila`, isolated: (x) => `${x.n(0)} está solo: ningún peón propio de las columnas vecinas puede defenderlo`,
    doubled: (x) => `${x.n(0)} y ${x.n(1)} quedan uno detrás del otro y no pueden defenderse entre sí`, backward: (x) => `${x.n(0)} se queda atrás: ningún otro peón puede defenderlo y un peón enemigo controla la casilla de delante`,
    fewer: (x) => `${x.n(0)} llega a menos casillas que desde ${x.s}`, more: (x) => `${x.n(0)} va a ${x.s} y desde allí llega a más casillas`,
    blocks: (x) => `${x.n(0)} cierra el paso y bloquea ${x.a(1)}`, blocksIn: (x) => `${x.n(0)} bloquea ${x.a(1)}, y ${x.n(2)} no puede salir`,
    kicked: (x) => `${x.by} ataca ${x.a(0)}, y esa pieza tiene que gastar una jugada en ir a ${x.s}`,
    outpost: (x) => `${x.t(0)} llega a ${x.s}, donde ningún peón enemigo puede echar a esa pieza`,
    gaveBishop: (x) => `${x.n(0)} desaparece, y con él la pareja de alfiles`, tookBishop: (x) => `${x.by} captura ${x.a(0)}, y el otro bando ya no tiene la pareja de alfiles`,
    openFile: (x) => `${x.n(0)} llega a ${x.s}, en una columna sin peones`, seventh: (x) => `${x.n(0)} llega a ${x.s}, muy dentro del campo enemigo`,
    trade: (x) => `se cambian piezas del mismo valor en ${x.s}`, worse: "La posición tras ese cambio es peor que sin él.", nicer: "La posición tras ese cambio es mejor que sin él.",
    behind: "Quien tiene menos material debe evitar los cambios.", ahead: "A quien tiene más material le convienen los cambios.",
    develop: (x) => `${x.n(0)} sale de su casilla inicial y entra en juego en ${x.s}`, again: (x) => `${x.n(0)} ha vuelto a moverse, mientras que ${x.n(1)} aún no se ha movido`,
    center: (x) => `${x.n(0)} va a ${x.s} y lucha por el centro`, kingWalk: (x) => `${x.n(0)} va a ${x.s}, más cerca de la acción`,
    opposition: (x) => `${x.n(0)} va a ${x.s} y se planta frente al otro rey en ${x.sq(1)} con una casilla en medio, así que el otro rey tiene que ceder`,
    behindPawn: (x) => `${x.n(0)} va a ${x.s}, justo detrás del peón de ${x.sq(1)}. Es el mejor sitio para una torre en el final`,
    term: { back_rank: "mate del pasillo", fork: "ataque doble", pin: "clavada", pinned_defender: "defensor clavado", skewer: "enfilada", discovered_attack: "ataque a la descubierta", overloaded_defender: "defensor sobrecargado", passed_pawn: "peón pasado", isolated_pawn: "peón aislado", doubled_pawns: "peones doblados", backward_pawn: "peón retrasado", outpost: "puesto avanzado", opposition: "oposición" },
  },
  de: {
    piece: (t, s, o, l, a) => `${deForm(name(t, l, a), o ? "akk" : "nom")}${s ? ` auf ${s}` : ""}`,
    after: "Nach diesem Zug: ", afterLater: "Ein paar Züge nach diesem Zug: ", better: "Mit dem besseren Zug: ", betterLater: "Ein paar Züge nach dem besseren Zug: ",
    mate: (x) => `${x.n(0)} wird in ${x.mateIn} Zügen matt gesetzt`, mateNow: (x) => `${x.n(0)} kann sofort matt gesetzt werden`,
    mateUnseen: (x) => `das Matt gegen ${x.a(0)} lässt sich erzwingen, auch wenn es einige Züge dauert`, betterMates: "Der bessere Zug setzt matt.",
    backRank: (x) => `${x.byT} setzt auf ${x.s} matt, auf der Grundreihe, denn ${x.n(0)} ist von den eigenen Bauern eingesperrt`,
    promotion: (x) => `${x.n(0)} kommt bis ${x.s} durch und verwandelt sich in ${x.promoted}`,
    canTake: (x) => `${x.by} kann ${x.a(0)} schlagen`, takes: (x) => `${x.by} schlägt ${x.a(0)}`, takesBack: (x) => `${x.by} schlägt auf ${x.s} zurück`,
    threatened: (x) => `${x.by} greift ${x.a(0)} weiter an. Diese Drohung gab es schon vor dem Zug, und der Zug hat sie nicht abgewehrt`,
    guardGone: (x) => `${x.by} kann ${x.a(0)} schlagen, denn ${x.n(1)} hat ${x.sq(0)} gedeckt und tut das nicht mehr`,
    lineOpen: (x) => `${x.by} kann ${x.a(0)} schlagen, denn ${x.n(1)} stand dazwischen und ist nun weg`,
    costly: (x) => `${x.by} schlägt auf ${x.s} zurück, und das Schlagen hat mehr gekostet als eingebracht`,
    fork: (x) => `${x.byT} zieht nach ${x.s} und greift zwei Ziele gleichzeitig an: ${x.a(0)} und ${x.a(1)}`,
    pin: (x) => `${x.n(0)} kann dem Angriff nicht gefahrlos ausweichen, denn direkt dahinter steht ${x.n(1)}, und ${x.by} zielt auf dieser Linie`,
    pinnedGuard: (x) => `${x.n(1)} deckt ${x.a(0)} nur scheinbar, denn beim Zurückschlagen stünde der König im Schach`,
    skewer: (x) => `${x.byT} zieht nach ${x.s} und greift ${x.a(0)} an, und direkt dahinter auf derselben Linie steht ${x.n(1)}`,
    discovered: (x) => `${x.t(1)} verlässt ${x.s} und öffnet die Linie, und ${x.by} greift nun ${x.a(0)} an`,
    guardTaken: (x) => `${x.by} schlägt ${x.a(1)}, und damit verliert ${x.n(0)} diese Deckung`,
    twoJobs: (x) => `${x.n(1)} hat zwei Aufgaben, auf ${x.s} zurückzuschlagen und ${x.a(0)} zu decken, und schafft nicht beides`,
    trapped: (x) => `${x.n(0)} hat kein sicheres Feld mehr`,
    threat: (x) => `${x.by} droht, ${x.a(0)} zu schlagen`, threatOn: (x) => `${x.n(0)} ist in Gefahr`, threatMate: "Der bessere Zug droht matt.",
    comes: (x) => `${x.by} kann nach ${x.s} ziehen, und das bedroht ${x.a(0)}`, comesMate: (x) => `${x.by} kann nach ${x.s} ziehen, und dann droht matt`,
    coverPawn: (x) => `${x.n(0)} ist schlechter geschützt, weil der Bauer ${x.s} verlassen hat`, coverKing: (x) => `${x.n(0)} hat weniger eigene Bauern vor sich als auf ${x.s}`,
    coverLost: (x) => `${x.n(0)} verliert den Schutz des Bauern auf ${x.s}`, dragged: (x) => `${x.n(0)} wird nach ${x.s} ins Freie gezogen`,
    escape: (x) => `${x.n(0)} bekommt ein Fluchtfeld weg von der Grundreihe, weil ${x.n(1)} vorrückt. Ohne Fluchtfeld kann ein Schach auf der Grundreihe tödlich sein`,
    noCastle: (x) => `${x.n(0)} kann nicht mehr rochieren`, noCastleLater: (x) => `${x.n(0)} zieht und kann nicht mehr rochieren`,
    castleNow: (x) => `${x.n(0)} rochiert sofort und verlässt die Brettmitte`,
    passed: (x) => `ein Bauer kommt nach ${x.s}, und kein gegnerischer Bauer kann ihn auf dem Weg zur letzten Reihe aufhalten`, isolated: (x) => `${x.n(0)} steht allein: Auf den Nachbarlinien gibt es keinen eigenen Bauern zum Decken`,
    doubled: (x) => `${x.n(0)} und ${x.n(1)} stehen hintereinander und können sich nicht gegenseitig decken`, backward: (x) => `${x.n(0)} bleibt zurück: Kein anderer Bauer kann hier decken, und das Feld davor wird von einem gegnerischen Bauern bewacht`,
    fewer: (x) => `${x.n(0)} erreicht weniger Felder als von ${x.s} aus`, more: (x) => `${x.n(0)} zieht nach ${x.s} und erreicht von dort mehr Felder`,
    blocks: (x) => `${x.n(0)} blockiert ${x.a(1)}`, blocksIn: (x) => `${x.n(0)} blockiert ${x.a(1)}, und ${x.n(2)} kommt nicht heraus`,
    kicked: (x) => `${x.by} greift ${x.a(0)} an, und diese Figur muss einen Zug aufwenden, um nach ${x.s} zu gehen`,
    outpost: (x) => `${x.t(0)} kommt nach ${x.s}, wo kein gegnerischer Bauer diese Figur vertreiben kann`,
    gaveBishop: (x) => `${x.n(0)} ist weg und damit auch das Läuferpaar`, tookBishop: (x) => `${x.by} schlägt ${x.a(0)}, und die andere Seite hat kein Läuferpaar mehr`,
    openFile: (x) => `${x.n(0)} kommt nach ${x.s}, auf eine Linie ganz ohne Bauern`, seventh: (x) => `${x.n(0)} kommt nach ${x.s}, tief ins gegnerische Lager`,
    trade: (x) => `auf ${x.s} werden gleichwertige Figuren getauscht`, worse: "Die Stellung nach diesem Tausch ist schlechter als ohne ihn.", nicer: "Die Stellung nach diesem Tausch ist besser als ohne ihn.",
    behind: "Wer weniger Material hat, sollte Tausch vermeiden.", ahead: "Wer mehr Material hat, profitiert vom Tausch.",
    develop: (x) => `${x.n(0)} verlässt das Ausgangsfeld und kommt auf ${x.s} ins Spiel`, again: (x) => `${x.n(0)} hat erneut gezogen, während ${x.n(1)} noch gar nicht gezogen hat`,
    center: (x) => `${x.n(0)} zieht nach ${x.s} und kämpft um das Zentrum`, kingWalk: (x) => `${x.n(0)} zieht nach ${x.s}, näher ans Geschehen`,
    opposition: (x) => `${x.n(0)} zieht nach ${x.s} und steht dem anderen König auf ${x.sq(1)} mit einem Feld Abstand gegenüber, sodass der andere König ausweichen muss`,
    behindPawn: (x) => `${x.n(0)} zieht nach ${x.s}, direkt hinter den Bauern auf ${x.sq(1)}. Das ist im Endspiel der beste Platz für einen Turm`,
    term: { back_rank: "Grundreihenmatt", fork: "Gabel", pin: "Fesselung", pinned_defender: "gefesselter Verteidiger", skewer: "Spieß", discovered_attack: "Abzugsangriff", overloaded_defender: "überlasteter Verteidiger", passed_pawn: "Freibauer", isolated_pawn: "isolierter Bauer", doubled_pawns: "Doppelbauer", backward_pawn: "rückständiger Bauer", outpost: "Vorposten", opposition: "Opposition" },
  },
  ru: {
    piece: (t, s, o, l, a) => { const n = name(t, l, a); return `${o ? ruForm(n, "acc") : n}${s ? ` на ${s}` : ""}`; },
    after: "После этого хода ", afterLater: "Через несколько ходов после этого ", better: "При лучшем ходе ", betterLater: "Через несколько ходов после лучшего хода ",
    mate: (x) => `${x.n(0)} получает мат за ${x.mateIn} ${ruPlural(x.mateIn, "ход", "хода", "ходов")}`, mateNow: (x) => `${x.n(0)} может сразу получить мат`,
    mateUnseen: (x) => `мат неизбежен, хотя и не сразу: в опасности ${x.n(0)}`, betterMates: "Лучший ход ставит мат.",
    backRank: (x) => `${x.byT} ставит мат на ${x.s}, на последней горизонтали: ${x.n(0)} заперт собственными пешками`,
    promotion: (x) => `${x.n(0)} проходит на ${x.s} и превращается в ${x.promoted}`,
    canTake: (x) => `${x.by} может взять ${x.a(0)}`, takes: (x) => `${x.by} берёт ${x.a(0)}`, takesBack: (x) => `${x.by} бьёт в ответ на ${x.s}`,
    threatened: (x) => `${x.by} по-прежнему нападает на ${x.a(0)}. Угроза была и до этого хода, а ход её не отразил`,
    guardGone: (x) => `${x.by} может взять ${x.a(0)}: раньше поле ${x.sq(0)} защищалось с поля ${x.sq(1)}, а теперь нет`,
    lineOpen: (x) => `${x.by} может взять ${x.a(0)}: поле ${x.sq(1)} освободилось, и линия открылась`,
    costly: (x) => `${x.by} бьёт в ответ на ${x.s}, и взятие стоило больше, чем принесло`,
    fork: (x) => `${x.byT} идёт на ${x.s} и нападает сразу на две цели: на ${x.a(0)} и на ${x.a(1)}`,
    pin: (x) => `${x.n(0)} не может спокойно уйти из-под удара: прямо сзади стоит ${x.n(1)}, а на этой линии действует ${x.by}`,
    pinnedGuard: (x) => `${x.n(1)} только с виду защищает ${x.a(0)}: взятие в ответ оставило бы короля под шахом`,
    skewer: (x) => `${x.byT} идёт на ${x.s} и нападает на ${x.a(0)}, а прямо сзади на той же линии стоит ${x.n(1)}`,
    discovered: (x) => `${x.t(1)} уходит с ${x.s} и открывает линию: теперь ${x.by} нападает на ${x.a(0)}`,
    guardTaken: (x) => `${x.by} берёт ${x.a(1)}, и ${x.n(0)} теряет эту защиту`,
    twoJobs: (x) => `две задачи сразу не выполнить: ${x.n(1)} и бьёт в ответ на ${x.s}, и защищает ${x.a(0)}`,
    trapped: (x) => `${x.n(0)} в ловушке: ни одного безопасного поля нет`,
    threat: (x) => `${x.by} грозит взять ${x.a(0)}`, threatOn: (x) => `в опасности ${x.n(0)}`, threatMate: "Лучший ход угрожает матом.",
    comes: (x) => `${x.by} может пойти на ${x.s}, и тогда в опасности ${x.n(0)}`, comesMate: (x) => `${x.by} может пойти на ${x.s}, и это грозит матом`,
    coverPawn: (x) => `${x.n(0)} хуже защищён, потому что пешка ушла с ${x.s}`, coverKing: (x) => `перед королём меньше своих пешек, чем было на ${x.s}`,
    coverLost: (x) => `${x.n(0)} теряет прикрытие пешки на ${x.s}`, dragged: (x) => `${x.n(0)} вынужден выйти на открытое место, на ${x.s}`,
    escape: (x) => `${x.n(0)} получает выход с последней горизонтали, потому что ${x.n(1)} идёт вперёд. Без выхода шах по последней горизонтали бывает смертельным`,
    noCastle: (x) => `${x.n(0)} больше не может рокироваться`, noCastleLater: (x) => `${x.n(0)} делает ход и больше не может рокироваться`,
    castleNow: (x) => `${x.n(0)} сразу рокируется и уходит из середины доски`,
    passed: (x) => `пешка попадает на ${x.s}, и ни одна чужая пешка не остановит её на пути к последней горизонтали`, isolated: (x) => `${x.n(0)} остаётся одна: на соседних вертикалях нет своей пешки для защиты`,
    doubled: (x) => `${x.n(0)} и ${x.n(1)} стоят друг за другом и не могут защищать друг друга`, backward: (x) => `${x.n(0)} отстаёт: другие пешки не могут её защитить, а поле впереди держит чужая пешка`,
    fewer: (x) => `${x.n(0)} достаёт до меньшего числа полей, чем с ${x.s}`, more: (x) => `${x.n(0)} идёт на ${x.s} и оттуда достаёт до большего числа полей`,
    blocks: (x) => `${x.n(0)} загораживает ${x.a(1)}`, blocksIn: (x) => `${x.n(0)} загораживает ${x.a(1)}, и ${x.n(2)} не может выйти`,
    kicked: (x) => `${x.by} нападает на ${x.a(0)}, и этой фигуре приходится тратить ход, чтобы уйти на ${x.s}`,
    outpost: (x) => `${x.t(0)} попадает на ${x.s}, откуда эту фигуру не прогонит ни одна чужая пешка`,
    gaveBishop: (x) => `${x.n(0)} исчезает с доски, а с ним и пара слонов`, tookBishop: (x) => `${x.by} берёт ${x.a(0)}, и у другой стороны больше нет пары слонов`,
    openFile: (x) => `${x.n(0)} попадает на ${x.s}, на вертикаль без пешек`, seventh: (x) => `${x.n(0)} попадает на ${x.s}, глубоко в чужой лагерь`,
    trade: (x) => `на ${x.s} размениваются фигуры равной ценности`, worse: "Позиция после этого размена хуже, чем без него.", nicer: "Позиция после этого размена лучше, чем без него.",
    behind: "Тому, у кого меньше фигур, разменов лучше избегать.", ahead: "Тому, у кого больше фигур, размены выгодны.",
    develop: (x) => `${x.n(0)} уходит с начального поля и вступает в игру на ${x.s}`, again: (x) => `${x.n(0)} ходит повторно, а ${x.n(1)} ещё стоит на начальном поле`,
    center: (x) => `${x.n(0)} идёт на ${x.s} и борется за центр`, kingWalk: (x) => `${x.n(0)} идёт на ${x.s}, ближе к борьбе`,
    opposition: (x) => `${x.n(0)} идёт на ${x.s} и встаёт напротив другого короля на ${x.sq(1)} через одно поле, так что другому королю придётся уступить`,
    behindPawn: (x) => `${x.n(0)} идёт на ${x.s}, прямо за пешку на ${x.sq(1)}. В эндшпиле это лучшее место для ладьи`,
    term: { back_rank: "мат на последней горизонтали", fork: "вилка", pin: "связка", pinned_defender: "связанный защитник", skewer: "линейный удар", discovered_attack: "вскрытое нападение", overloaded_defender: "перегруженный защитник", passed_pawn: "проходная пешка", isolated_pawn: "изолированная пешка", doubled_pawns: "сдвоенные пешки", backward_pawn: "отсталая пешка", outpost: "форпост", opposition: "оппозиция" },
  },
  fr: {
    piece: (t, s, _o, l, a) => { const n = name(t, l, a); return `${FR_FEMALE.has(n) ? "la" : "le"} ${n}${s ? ` en ${s}` : ""}`; },
    after: "Après ce coup, ", afterLater: "Quelques coups après celui-ci, ", better: "Avec le meilleur coup, ", betterLater: "Quelques coups après le meilleur coup, ",
    mate: (x) => `${x.n(0)} est maté en ${x.mateIn} coups`, mateNow: (x) => `${x.n(0)} peut être maté tout de suite`,
    mateUnseen: (x) => `le mat contre ${x.a(0)} peut être forcé, même s'il prend plusieurs coups`, betterMates: "Le meilleur coup donne échec et mat.",
    backRank: (x) => `${x.byT} donne échec et mat en ${x.s}, sur la dernière rangée : ${x.n(0)} est enfermé par ses propres pions`,
    promotion: (x) => `${x.n(0)} arrive en ${x.s} et se transforme en ${x.promoted}`,
    canTake: (x) => `${x.by} peut prendre ${x.a(0)}`, takes: (x) => `${x.by} prend ${x.a(0)}`, takesBack: (x) => `${x.by} reprend en ${x.s}`,
    threatened: (x) => `${x.by} attaque toujours ${x.a(0)}. La menace existait déjà avant ce coup, et ce coup ne l'a pas parée`,
    guardGone: (x) => `${x.by} peut prendre ${x.a(0)}, car ${x.n(1)} défendait ${x.sq(0)} et ne le fait plus`,
    lineOpen: (x) => `${x.by} peut prendre ${x.a(0)}, car ${x.n(1)} se trouvait entre les deux et n'y est plus`,
    costly: (x) => `${x.by} reprend en ${x.s}, et la prise a coûté plus qu'elle n'a rapporté`,
    fork: (x) => `${x.byT} va en ${x.s} et attaque deux cibles à la fois : ${x.a(0)} et ${x.a(1)}`,
    pin: (x) => `${x.n(0)} ne peut pas s'écarter sans danger, car ${x.n(1)} se trouve juste derrière, sur la ligne que contrôle ${x.by}`,
    pinnedGuard: (x) => `${x.n(1)} semble défendre ${x.a(0)}, mais reprendre laisserait le roi en échec`,
    skewer: (x) => `${x.byT} va en ${x.s} et attaque ${x.a(0)}, avec ${x.a(1)} juste derrière sur la même ligne`,
    discovered: (x) => `${x.t(1)} quitte ${x.s} et ouvre la ligne : ${x.by} attaque maintenant ${x.a(0)}`,
    guardTaken: (x) => `${x.by} prend ${x.a(1)}, qui défendait ${x.a(0)}`,
    twoJobs: (x) => `${x.n(1)} a deux tâches, reprendre en ${x.s} et défendre ${x.a(0)}, et ne peut pas faire les deux`,
    trapped: (x) => `${x.n(0)} n'a plus aucune case sûre`,
    threat: (x) => `${x.by} menace de prendre ${x.a(0)}`, threatOn: (x) => `il y a une menace de gagner ${x.a(0)}`, threatMate: "Le meilleur coup menace échec et mat.",
    comes: (x) => `${x.by} peut aller en ${x.s}, ce qui menace ${x.a(0)}`, comesMate: (x) => `${x.by} peut aller en ${x.s}, avec une menace de mat`,
    coverPawn: (x) => `${x.n(0)} est moins protégé, car le pion a quitté ${x.s}`, coverKing: (x) => `${x.n(0)} a devant lui moins de pions de son camp qu'en ${x.s}`,
    coverLost: (x) => `${x.n(0)} perd la protection du pion en ${x.s}`, dragged: (x) => `${x.n(0)} est attiré en ${x.s}, à découvert`,
    escape: (x) => `${x.n(0)} obtient une case de fuite hors de la dernière rangée, car ${x.n(1)} avance. Sans elle, un échec sur la dernière rangée peut être mortel`,
    noCastle: (x) => `${x.n(0)} ne peut plus roquer`, noCastleLater: (x) => `${x.n(0)} bouge et ne peut plus roquer`,
    castleNow: (x) => `${x.n(0)} roque tout de suite et quitte le milieu de l'échiquier`,
    passed: (x) => `un pion arrive en ${x.s}, et aucun pion adverse ne peut l'arrêter sur le chemin de la dernière rangée`, isolated: (x) => `${x.n(0)} est seul : aucun pion de son camp sur les colonnes voisines ne peut le défendre`,
    doubled: (x) => `${x.n(0)} et ${x.n(1)} se suivent sur la même colonne et ne peuvent pas se défendre l'un l'autre`, backward: (x) => `${x.n(0)} reste en arrière : aucun autre pion ne peut le défendre et un pion adverse contrôle la case devant lui`,
    fewer: (x) => `${x.n(0)} atteint moins de cases que depuis ${x.s}`, more: (x) => `${x.n(0)} va en ${x.s} et atteint plus de cases depuis là`,
    blocks: (x) => `${x.n(0)} bloque ${x.a(1)}`, blocksIn: (x) => `${x.n(0)} bloque ${x.a(1)}, et ${x.n(2)} ne peut pas sortir`,
    kicked: (x) => `${x.by} attaque ${x.a(0)}, et cette pièce doit perdre un coup pour aller en ${x.s}`,
    outpost: (x) => `${x.t(0)} arrive en ${x.s}, d'où aucun pion adverse ne peut chasser cette pièce`,
    gaveBishop: (x) => `${x.n(0)} disparaît, et avec lui la paire de fous`, tookBishop: (x) => `${x.by} prend ${x.a(0)}, et l'autre camp n'a plus la paire de fous`,
    openFile: (x) => `${x.n(0)} arrive en ${x.s}, sur une colonne sans aucun pion`, seventh: (x) => `${x.n(0)} arrive en ${x.s}, au cœur du camp adverse`,
    trade: (x) => `des pièces de même valeur s'échangent en ${x.s}`, worse: "La position après cet échange est moins bonne que sans lui.", nicer: "La position après cet échange est meilleure que sans lui.",
    behind: "Le camp qui a moins de matériel devrait éviter les échanges.", ahead: "Le camp qui a plus de matériel profite des échanges.",
    develop: (x) => `${x.n(0)} quitte sa case de départ et entre en jeu en ${x.s}`, again: (x) => `${x.n(0)} a encore bougé, alors que ${x.n(1)} n'a pas encore bougé du tout`,
    center: (x) => `${x.n(0)} va en ${x.s} et lutte pour le centre`, kingWalk: (x) => `${x.n(0)} va en ${x.s}, plus près de l'action`,
    opposition: (x) => `${x.n(0)} va en ${x.s} et fait face à l'autre roi en ${x.sq(1)} avec une case entre eux, si bien que l'autre roi doit céder`,
    behindPawn: (x) => `${x.n(0)} va en ${x.s}, juste derrière ${x.a(1)}. C'est la meilleure place pour une tour en finale`,
    term: { back_rank: "mat du couloir", fork: "fourchette", pin: "clouage", pinned_defender: "défenseur cloué", skewer: "enfilade", discovered_attack: "attaque à la découverte", overloaded_defender: "défenseur surchargé", passed_pawn: "pion passé", isolated_pawn: "pion isolé", doubled_pawns: "pions doublés", backward_pawn: "pion arriéré", outpost: "avant-poste", opposition: "opposition" },
  },
  uk: {
    piece: (t, s, o, l, a) => { const n = name(t, l, a); return `${o ? ukForm(n, "acc") : n}${s ? ` на ${s}` : ""}`; },
    after: "Після цього ходу ", afterLater: "Через кілька ходів після цього ", better: "За кращого ходу ", betterLater: "Через кілька ходів після кращого ходу ",
    mate: (x) => `${x.n(0)} отримує мат за ${x.mateIn} ${ukPlural(x.mateIn, "хід", "ходи", "ходів")}`, mateNow: (x) => `${x.n(0)} може одразу отримати мат`,
    mateUnseen: (x) => `мат неминучий, хоч і не одразу: у небезпеці ${x.n(0)}`, betterMates: "Кращий хід ставить мат.",
    backRank: (x) => `${x.byT} ставить мат на ${x.s}, на останній горизонталі: ${x.n(0)} замкнений власними пішаками`,
    promotion: (x) => `${x.n(0)} проходить на ${x.s} і перетворюється на ${x.promoted}`,
    canTake: (x) => `${x.by} може взяти ${x.a(0)}`, takes: (x) => `${x.by} бере ${x.a(0)}`, takesBack: (x) => `${x.by} б’є у відповідь на ${x.s}`,
    threatened: (x) => `${x.by} і далі нападає на ${x.a(0)}. Загроза була й до цього ходу, а хід її не відбив`,
    guardGone: (x) => `${x.by} може взяти ${x.a(0)}: раніше поле ${x.sq(0)} захищалося з поля ${x.sq(1)}, а тепер ні`,
    lineOpen: (x) => `${x.by} може взяти ${x.a(0)}: поле ${x.sq(1)} звільнилося, і лінія відкрилася`,
    costly: (x) => `${x.by} б’є у відповідь на ${x.s}, і взяття коштувало більше, ніж принесло`,
    fork: (x) => `${x.byT} іде на ${x.s} і нападає одразу на дві цілі: на ${x.a(0)} і на ${x.a(1)}`,
    pin: (x) => `${x.n(0)} не може спокійно відійти з-під удару: просто позаду стоїть ${x.n(1)}, а на цій лінії діє ${x.by}`,
    pinnedGuard: (x) => `${x.n(1)} лише на вигляд захищає ${x.a(0)}: взяття у відповідь залишило б короля під шахом`,
    skewer: (x) => `${x.byT} іде на ${x.s} і нападає на ${x.a(0)}, а просто позаду на тій самій лінії стоїть ${x.n(1)}`,
    discovered: (x) => `${x.t(1)} іде з ${x.s} і відкриває лінію: тепер ${x.by} нападає на ${x.a(0)}`,
    guardTaken: (x) => `${x.by} бере ${x.a(1)}, і ${x.n(0)} втрачає цей захист`,
    twoJobs: (x) => `два завдання одразу не виконати: ${x.n(1)} і б’є у відповідь на ${x.s}, і захищає ${x.a(0)}`,
    trapped: (x) => `${x.n(0)} у пастці: жодного безпечного поля немає`,
    threat: (x) => `${x.by} загрожує взяти ${x.a(0)}`, threatOn: (x) => `у небезпеці ${x.n(0)}`, threatMate: "Кращий хід загрожує матом.",
    comes: (x) => `${x.by} може піти на ${x.s}, і тоді в небезпеці ${x.n(0)}`, comesMate: (x) => `${x.by} може піти на ${x.s}, і це загрожує матом`,
    coverPawn: (x) => `${x.n(0)} гірше захищений, бо пішак пішов з ${x.s}`, coverKing: (x) => `перед королем менше своїх пішаків, ніж було на ${x.s}`,
    coverLost: (x) => `${x.n(0)} втрачає прикриття пішака на ${x.s}`, dragged: (x) => `${x.n(0)} змушений вийти на відкрите місце, на ${x.s}`,
    escape: (x) => `${x.n(0)} отримує вихід з останньої горизонталі, бо ${x.n(1)} іде вперед. Без виходу шах по останній горизонталі буває смертельним`,
    noCastle: (x) => `${x.n(0)} більше не може рокіруватися`, noCastleLater: (x) => `${x.n(0)} робить хід і більше не може рокіруватися`,
    castleNow: (x) => `${x.n(0)} одразу рокірується і йде із середини дошки`,
    passed: (x) => `пішак потрапляє на ${x.s}, і жоден чужий пішак не зупинить його на шляху до останньої горизонталі`, isolated: (x) => `${x.n(0)} лишається сам: на сусідніх вертикалях немає свого пішака для захисту`,
    doubled: (x) => `${x.n(0)} і ${x.n(1)} стоять один за одним і не можуть захищати один одного`, backward: (x) => `${x.n(0)} відстає: інші пішаки не можуть його захистити, а поле попереду тримає чужий пішак`,
    fewer: (x) => `${x.n(0)} дістає до меншої кількості полів, ніж з ${x.s}`, more: (x) => `${x.n(0)} іде на ${x.s} і звідти дістає до більшої кількості полів`,
    blocks: (x) => `${x.n(0)} загороджує ${x.a(1)}`, blocksIn: (x) => `${x.n(0)} загороджує ${x.a(1)}, і ${x.n(2)} не може вийти`,
    kicked: (x) => `${x.by} нападає на ${x.a(0)}, і цій фігурі доводиться витрачати хід, щоб піти на ${x.s}`,
    outpost: (x) => `${x.t(0)} потрапляє на ${x.s}, звідки цю фігуру не прожене жоден чужий пішак`,
    gaveBishop: (x) => `${x.n(0)} зникає з дошки, а з ним і пара слонів`, tookBishop: (x) => `${x.by} бере ${x.a(0)}, і інша сторона більше не має пари слонів`,
    openFile: (x) => `${x.n(0)} потрапляє на ${x.s}, на вертикаль без пішаків`, seventh: (x) => `${x.n(0)} потрапляє на ${x.s}, глибоко в чужий табір`,
    trade: (x) => `на ${x.s} розмінюються фігури однакової вартості`, worse: "Позиція після цього розміну гірша, ніж без нього.", nicer: "Позиція після цього розміну краща, ніж без нього.",
    behind: "Тому, хто має менше фігур, розмінів краще уникати.", ahead: "Тому, хто має більше фігур, розміни вигідні.",
    develop: (x) => `${x.n(0)} іде з початкового поля і вступає в гру на ${x.s}`, again: (x) => `${x.n(0)} ходить повторно, а ${x.n(1)} ще стоїть на початковому полі`,
    center: (x) => `${x.n(0)} іде на ${x.s} і бореться за центр`, kingWalk: (x) => `${x.n(0)} іде на ${x.s}, ближче до боротьби`,
    opposition: (x) => `${x.n(0)} іде на ${x.s} і стає навпроти іншого короля на ${x.sq(1)} через одне поле, тож інший король мусить поступитися`,
    behindPawn: (x) => `${x.n(0)} іде на ${x.s}, просто за пішака на ${x.sq(1)}. В ендшпілі це найкраще місце для тури`,
    term: { back_rank: "мат на останній горизонталі", fork: "вилка", pin: "зв’язка", pinned_defender: "зв’язаний захисник", skewer: "лінійний удар", discovered_attack: "відкритий напад", overloaded_defender: "перевантажений захисник", passed_pawn: "прохідний пішак", isolated_pawn: "ізольований пішак", doubled_pawns: "здвоєні пішаки", backward_pawn: "відсталий пішак", outpost: "форпост", opposition: "опозиція" },
  },
  ar: {
    piece: (t, s, _o, l, a) => `ال${name(t, l, a)}${s ? ` على ${s}` : ""}`,
    after: "بعد هذه النقلة: ", afterLater: "بعد هذه النقلة بعدة نقلات: ", better: "مع النقلة الأفضل: ", betterLater: "بعد النقلة الأفضل بعدة نقلات: ",
    mate: (x) => `كش مات ضد ${x.n(0)}، وعدد النقلات اللازمة ${x.mateIn}`, mateNow: (x) => `يمكن تنفيذ كش مات فورًا ضد ${x.n(0)}`,
    mateUnseen: (x) => `يمكن فرض كش مات ضد ${x.n(0)}، وإن احتاج إلى عدة نقلات`, betterMates: "النقلة الأفضل هي كش مات.",
    backRank: (x) => `كش مات على ${x.s} في الصف الأخير بواسطة ${x.byT}، و${x.n(0)} محاصر ببيادقه`,
    promotion: (x) => `يصل ${x.n(0)} إلى ${x.s} ويترقى إلى ${x.promoted}`,
    canTake: (x) => `يمكن أخذ ${x.a(0)} بواسطة ${x.by}`, takes: (x) => `يتم أخذ ${x.a(0)} بواسطة ${x.by}`, takesBack: (x) => `يتم الاسترداد على ${x.s} بواسطة ${x.by}`,
    threatened: (x) => `لا يزال هجوم ${x.by} على ${x.a(0)} قائمًا. كان هذا التهديد موجودًا قبل النقلة ولم توقفه النقلة`,
    guardGone: (x) => `يمكن أخذ ${x.a(0)} بواسطة ${x.by}، لأن القطعة التي كانت على ${x.sq(1)} لم تعد تحمي ${x.sq(0)}`,
    lineOpen: (x) => `يمكن أخذ ${x.a(0)} بواسطة ${x.by}، لأن القطعة التي كانت على ${x.sq(1)} فتحت الطريق`,
    costly: (x) => `يتم الاسترداد على ${x.s} بواسطة ${x.by}، وقد كلّف الأخذ أكثر مما كسب`,
    fork: (x) => `هجوم على قطعتين في وقت واحد من ${x.s} بواسطة ${x.byT}: ${x.a(0)} و${x.a(1)}`,
    pin: (x) => `لا يمكن إبعاد ${x.a(0)} بأمان عن خط ${x.by}، لأن ${x.n(1)} خلف هذه القطعة مباشرة`,
    pinnedGuard: (x) => `يبدو أن ${x.a(0)} محمي بواسطة ${x.n(1)}، لكن الاسترداد سيترك الملك في كش`,
    skewer: (x) => `هجوم من ${x.s} بواسطة ${x.byT} على ${x.a(0)}، وخلف هذه القطعة مباشرة على الخط نفسه ${x.n(1)}`,
    discovered: (x) => `عند مغادرة ${x.t(1)} من ${x.s} ينفتح الخط لهجوم ${x.by} على ${x.a(0)}`,
    guardTaken: (x) => `يتم أخذ ${x.a(1)} بواسطة ${x.by}، وكانت تلك القطعة تحمي ${x.a(0)}`,
    twoJobs: (x) => `على قطعة واحدة مهمتان، الاسترداد على ${x.s} وحماية ${x.a(0)}، ولا يمكنها القيام بهما معًا: ${x.n(1)}`,
    trapped: (x) => `لا يوجد أي مربع آمن متاح للقطعة: ${x.n(0)}`,
    threat: (x) => `يظهر تهديد بأخذ ${x.a(0)} بواسطة ${x.by}`, threatOn: (x) => `يظهر تهديد بكسب ${x.a(0)}`, threatMate: "النقلة الأفضل تهدد بكش مات.",
    comes: (x) => `يمكن نقل ${x.by} إلى ${x.s}، وهذا يهدد ${x.a(0)}`, comesMate: (x) => `يمكن نقل ${x.by} إلى ${x.s}، وهذا يهدد بكش مات`,
    coverPawn: (x) => `أصبحت حماية ${x.n(0)} أضعف، لأن البيدق غادر ${x.s}`, coverKing: (x) => `أمام ${x.n(0)} بيادق صديقة أقل مما كان على ${x.s}`,
    coverLost: (x) => `يفقد ${x.n(0)} حماية البيدق على ${x.s}`, dragged: (x) => `يُجبر ${x.n(0)} على الخروج إلى ${x.s} في مكان مكشوف`,
    escape: (x) => `يحصل ${x.n(0)} على مربع للهروب من الصف الأخير، لأن ${x.n(1)} يتقدم. من دون هذا المربع قد يكون الكش على الصف الأخير قاتلًا`,
    noCastle: (x) => `لم يعد بإمكان ${x.n(0)} التبييت`, noCastleLater: (x) => `يتحرك ${x.n(0)} ولا يعود بإمكانه التبييت`,
    castleNow: (x) => `يقوم ${x.n(0)} بالتبييت فورًا ويغادر وسط الرقعة`,
    passed: (x) => `يصل بيدق إلى ${x.s}، ولا يستطيع أي بيدق من الطرف الآخر إيقافه في طريقه إلى الصف الأخير`, isolated: (x) => `${x.n(0)} وحيد: لا يوجد بيدق صديق على العمودين المجاورين لحمايته`,
    doubled: (x) => `يقف ${x.n(0)} و${x.n(1)} أحدهما خلف الآخر ولا يستطيعان حماية بعضهما`, backward: (x) => `${x.n(0)} متأخر: لا يستطيع بيدق آخر حمايته، والمربع أمامه يسيطر عليه بيدق من الطرف الآخر`,
    fewer: (x) => `عدد المربعات المتاحة أقل مما كان ممكنًا من ${x.s}: ${x.n(0)}`, more: (x) => `عند نقل ${x.a(0)} إلى ${x.s} يزداد عدد المربعات المتاحة`,
    blocks: (x) => `طريق ${x.a(1)} مسدود، والسبب ${x.n(0)}`, blocksIn: (x) => `طريق ${x.a(1)} مسدود، والسبب ${x.n(0)}، ولا مخرج أمام ${x.n(2)}`,
    kicked: (x) => `هجوم من ${x.by} على ${x.a(0)}، ويلزم إنفاق نقلة للذهاب إلى ${x.s}`,
    outpost: (x) => `وصول ${x.t(0)} إلى ${x.s}، حيث لا يستطيع أي بيدق من الطرف الآخر طرد هذه القطعة`,
    gaveBishop: (x) => `يختفي ${x.n(0)}، ومعه زوج الفيلين`, tookBishop: (x) => `يتم أخذ ${x.a(0)} بواسطة ${x.by}، ولا يبقى للطرف الآخر زوج الفيلين`,
    openFile: (x) => `يصل ${x.n(0)} إلى ${x.s}، على عمود خالٍ من البيادق`, seventh: (x) => `يصل ${x.n(0)} إلى ${x.s}، في عمق معسكر الطرف الآخر`,
    trade: (x) => `يتم تبادل قطعتين متساويتي القيمة على ${x.s}`, worse: "الوضعية بعد هذا التبادل أسوأ مما كانت ستكون بدونه.", nicer: "الوضعية بعد هذا التبادل أفضل مما كانت ستكون بدونه.",
    behind: "من يملك قطعًا أقل ينبغي أن يتجنب التبادل.", ahead: "من يملك قطعًا أكثر يستفيد من التبادل.",
    develop: (x) => `يغادر ${x.n(0)} مربعه الابتدائي ويدخل اللعب على ${x.s}`, again: (x) => `نقلة أخرى للقطعة نفسها (${x.n(0)})، بينما لا تزال قطعة أخرى في مربعها الابتدائي (${x.n(1)})`,
    center: (x) => `ينتقل ${x.n(0)} إلى ${x.s} وينافس على وسط الرقعة`, kingWalk: (x) => `ينتقل ${x.n(0)} إلى ${x.s}، أقرب إلى المعركة`,
    opposition: (x) => `ينتقل ${x.n(0)} إلى ${x.s} ويواجه الملك الآخر على ${x.sq(1)} وبينهما مربع واحد، فيضطر الملك الآخر إلى التراجع`,
    behindPawn: (x) => `ينتقل ${x.n(0)} إلى ${x.s}، خلف ${x.a(1)} مباشرة. هذا أفضل مكان للرخ في نهاية اللعب`,
    term: { back_rank: "مات الصف الأخير", fork: "شوكة", pin: "تسمير", pinned_defender: "مدافع مسمّر", skewer: "سيخ", discovered_attack: "هجوم مكشوف", overloaded_defender: "مدافع مثقل", passed_pawn: "بيدق حر", isolated_pawn: "بيدق معزول", doubled_pawns: "بيادق مزدوجة", backward_pawn: "بيدق متأخر", outpost: "نقطة متقدمة", opposition: "المواجهة" },
  },
  fa: {
    piece: (t, s, o, l, a) => `${name(t, l, a)}${s ? ` در ${s}` : ""}${o ? " را" : ""}`,
    after: "بعد از این حرکت، ", afterLater: "چند حرکت بعد از این حرکت، ", better: "با حرکت بهتر، ", betterLater: "چند حرکت بعد از حرکت بهتر، ",
    mate: (x) => `${x.n(0)} در ${x.mateIn} حرکت مات می‌شود`, mateNow: (x) => `${x.n(0)} می‌تواند فوراً مات شود`,
    mateUnseen: (x) => `می‌شود ${x.a(0)} به‌زور مات کرد، هرچند چند حرکت طول می‌کشد`, betterMates: "حرکت بهتر مات است.",
    backRank: (x) => `${x.byT} در ${x.s} در ردیف آخر مات می‌کند: ${x.n(0)} پشت سربازهای خودی گیر افتاده است`,
    promotion: (x) => `${x.n(0)} به ${x.s} می‌رسد و به ${x.promoted} تبدیل می‌شود`,
    canTake: (x) => `${x.by} می‌تواند ${x.a(0)} بگیرد`, takes: (x) => `${x.by} می‌تواند ${x.a(0)} بگیرد`, takesBack: (x) => `${x.by} در ${x.s} پس می‌گیرد`,
    threatened: (x) => `${x.n(0)} هنوز زیر حملهٔ ${x.by} است. این تهدید قبل از حرکت هم بود و حرکت جلویش را نگرفت`,
    guardGone: (x) => `${x.by} می‌تواند ${x.a(0)} بگیرد، چون ${x.n(1)} از ${x.sq(0)} دفاع می‌کرد و دیگر نمی‌کند`,
    lineOpen: (x) => `${x.by} می‌تواند ${x.a(0)} بگیرد، چون ${x.n(1)} سر راه بود و دیگر آنجا نیست`,
    costly: (x) => `${x.by} در ${x.s} پس می‌گیرد و این گرفتن بیشتر از سودش خرج داشت`,
    fork: (x) => `${x.byT} به ${x.s} می‌رود و هم‌زمان به دو مهره حمله می‌کند: ${x.n(0)} و ${x.n(1)}`,
    pin: (x) => `${x.n(0)} نمی‌تواند با خیال راحت از خط ${x.by} کنار برود، چون ${x.n(1)} درست پشت آن است`,
    pinnedGuard: (x) => `${x.n(1)} به‌ظاهر از ${x.n(0)} دفاع می‌کند، اما پس گرفتن شاه را در کیش می‌گذارد`,
    skewer: (x) => `${x.byT} به ${x.s} می‌رود و به ${x.n(0)} حمله می‌کند، و درست پشت آن روی همان خط ${x.n(1)} است`,
    discovered: (x) => `${x.t(1)} از ${x.s} می‌رود و خط را باز می‌کند: حالا ${x.by} به ${x.n(0)} حمله می‌کند`,
    guardTaken: (x) => `${x.by} می‌تواند ${x.a(1)} بگیرد، و آن مهره از ${x.n(0)} دفاع می‌کرد`,
    twoJobs: (x) => `${x.n(1)} دو وظیفه دارد، پس گرفتن در ${x.s} و دفاع از ${x.n(0)}، و نمی‌تواند هر دو را انجام دهد`,
    trapped: (x) => `${x.n(0)} هیچ خانهٔ امنی ندارد`,
    threat: (x) => `${x.by} تهدید می‌کند که ${x.a(0)} بگیرد`, threatOn: (x) => `${x.n(0)} در خطر است`, threatMate: "حرکت بهتر تهدید به مات می‌کند.",
    comes: (x) => `${x.by} می‌تواند به ${x.s} برود و این ${x.a(0)} تهدید می‌کند`, comesMate: (x) => `${x.by} می‌تواند به ${x.s} برود و این تهدید به مات است`,
    coverPawn: (x) => `پناه ${x.n(0)} کمتر شده، چون سرباز از ${x.s} رفته است`, coverKing: (x) => `جلوی ${x.n(0)} سربازهای خودی کمتری هست تا در ${x.s}`,
    coverLost: (x) => `${x.n(0)} پناه سرباز ${x.s} را از دست می‌دهد`, dragged: (x) => `${x.n(0)} مجبور می‌شود به ${x.s} در فضای باز بیاید`,
    escape: (x) => `${x.n(0)} یک خانهٔ فرار از ردیف آخر پیدا می‌کند، چون ${x.n(1)} جلو می‌رود. بدون آن، کیش در ردیف آخر می‌تواند کشنده باشد`,
    noCastle: (x) => `${x.n(0)} دیگر نمی‌تواند قلعه برود`, noCastleLater: (x) => `${x.n(0)} حرکت می‌کند و دیگر نمی‌تواند قلعه برود`,
    castleNow: (x) => `${x.n(0)} همان لحظه قلعه می‌رود و از وسط صفحه دور می‌شود`,
    passed: (x) => `یک سرباز به ${x.s} می‌رسد و هیچ سرباز طرف مقابل نمی‌تواند جلویش را تا ردیف آخر بگیرد`, isolated: (x) => `${x.n(0)} تنهاست: در ستون‌های کناری هیچ سرباز خودی برای دفاع از آن نیست`,
    doubled: (x) => `${x.n(0)} و ${x.n(1)} پشت سر هم‌اند و نمی‌توانند از هم دفاع کنند`, backward: (x) => `${x.n(0)} عقب می‌ماند: هیچ سرباز دیگری نمی‌تواند از آن دفاع کند و خانهٔ جلویش زیر نظر سرباز طرف مقابل است`,
    fewer: (x) => `${x.n(0)} به خانه‌های کمتری می‌رسد تا از ${x.s}`, more: (x) => `${x.n(0)} به ${x.s} می‌رود و از آنجا به خانه‌های بیشتری می‌رسد`,
    blocks: (x) => `${x.n(0)} راه ${x.n(1)} را می‌بندد`, blocksIn: (x) => `${x.n(0)} راه ${x.n(1)} را می‌بندد و ${x.n(2)} نمی‌تواند بیرون بیاید`,
    kicked: (x) => `${x.by} به ${x.n(0)} حمله می‌کند و آن مهره باید یک حرکت خرج کند تا به ${x.s} برود`,
    outpost: (x) => `${x.t(0)} به ${x.s} می‌رسد، جایی که هیچ سرباز طرف مقابل نمی‌تواند آن را بیرون کند`,
    gaveBishop: (x) => `${x.n(0)} از دست می‌رود و با آن جفت فیل هم`, tookBishop: (x) => `${x.by} می‌تواند ${x.a(0)} بگیرد و طرف مقابل دیگر جفت فیل ندارد`,
    openFile: (x) => `${x.n(0)} به ${x.s} می‌رسد، در ستونی بدون هیچ سربازی`, seventh: (x) => `${x.n(0)} به ${x.s} می‌رسد، در عمق اردوی طرف مقابل`,
    trade: (x) => `مهره‌های هم‌ارزش در ${x.s} تعویض می‌شوند`, worse: "موقعیت بعد از این تعویض بدتر از وقتی است که انجام نشود.", nicer: "موقعیت بعد از این تعویض بهتر از وقتی است که انجام نشود.",
    behind: "کسی که مهرهٔ کمتری دارد باید از تعویض دوری کند.", ahead: "کسی که مهرهٔ بیشتری دارد از تعویض سود می‌برد.",
    develop: (x) => `${x.n(0)} از خانهٔ اول بیرون می‌آید و در ${x.s} وارد بازی می‌شود`, again: (x) => `${x.n(0)} دوباره حرکت کرده، در حالی که ${x.n(1)} هنوز هیچ حرکتی نکرده است`,
    center: (x) => `${x.n(0)} به ${x.s} می‌رود و برای مرکز می‌جنگد`, kingWalk: (x) => `${x.n(0)} به ${x.s} می‌رود، نزدیک‌تر به میدان نبرد`,
    opposition: (x) => `${x.n(0)} به ${x.s} می‌رود و با یک خانه فاصله روبه‌روی شاه دیگر در ${x.sq(1)} می‌ایستد، پس شاه دیگر باید راه بدهد`,
    behindPawn: (x) => `${x.n(0)} به ${x.s} می‌رود، درست پشت ${x.n(1)}. این بهترین جای رخ در آخر بازی است`,
    term: { back_rank: "مات ردیف آخر", fork: "چنگال", pin: "آچمز", pinned_defender: "مدافع آچمز", skewer: "سیخ", discovered_attack: "حملهٔ برخاسته", overloaded_defender: "مدافع پرکار", passed_pawn: "سرباز رونده", isolated_pawn: "سرباز ایزوله", doubled_pawns: "سربازهای دوبله", backward_pawn: "سرباز عقب‌مانده", outpost: "پایگاه", opposition: "اپوزیسیون" },
  },
};

/** The sentence for a reason, without who wins what. */
function sentence(r: Reason, { W, V, x }: Pick<Voice, "W" | "V" | "x">): { body: string; extra?: string } | { whole: string } {
  const missed = r.role === "missed";
  switch (r.code) {
    case "mate":
      if (r.mateIn === undefined) return { body: W.mateUnseen(x) };
      if (r.mateIn === 1) return missed ? { whole: W.betterMates } : { body: W.mateNow(x) };
      return { body: W.mate(x) };
    case "back_rank": return { body: W.backRank(x) };
    case "promotion": return { body: W.promotion(x) };
    case "hanging_piece": return { body: missed ? W.takes(x) : W.canTake(x) };
    case "missed_recapture": return { body: W.takesBack(x) };
    case "ignored_threat": return { body: W.threatened(x) };
    case "removes_defender": return { body: W.guardGone(x) };
    case "opens_line": return { body: W.lineOpen(x) };
    case "bad_capture": return { body: W.costly(x) };
    case "fork": return { body: W.fork(x) };
    case "pin": return { body: W.pin(x) };
    case "pinned_defender": return { body: W.pinnedGuard(x) };
    case "skewer": return { body: W.skewer(x) };
    case "discovered_attack": return { body: W.discovered(x) };
    case "defender_taken": return { body: W.guardTaken(x) };
    case "overloaded_defender": return { body: r.forced ? V.lured(x) : W.twoJobs(x) };
    case "trapped_piece": return { body: W.trapped(x) };
    case "material":
    case "pawn": return { body: "" };
    case "missed_threat": return x.has(0) ? { body: x.by ? W.threat(x) : W.threatOn(x) } : { whole: W.threatMate };
    case "allows_threat": return { body: x.has(0) ? W.comes(x) : W.comesMate(x) };
    case "king_exposed": return { body: r.at !== undefined ? W.coverLost(x) : x.has(1) ? W.coverPawn(x) : W.coverKing(x) };
    case "king_dragged_out": return { body: W.dragged(x) };
    case "escape_square": return { body: W.escape(x) };
    case "lost_castling": return { body: r.at !== undefined ? W.noCastleLater(x) : W.noCastle(x) };
    case "king_in_center": return { body: W.castleNow(x) };
    case "passed_pawn": return { body: W.passed(x) };
    case "isolated_pawn": return { body: W.isolated(x) };
    case "doubled_pawns": return { body: W.doubled(x) };
    case "backward_pawn": return { body: W.backward(x) };
    case "passive_piece": return { body: missed ? W.more(x) : W.fewer(x) };
    case "blocked_piece": return { body: x.has(2) ? W.blocksIn(x) : W.blocks(x) };
    case "driven_back": return { body: W.kicked(x) };
    case "outpost": return { body: W.outpost(x) };
    case "bishop_pair": return { body: missed ? W.tookBishop(x) : W.gaveBishop(x) };
    case "open_file": return { body: W.openFile(x) };
    case "seventh_rank": return { body: W.seventh(x) };
    case "bad_trade": return { body: W.trade(x), extra: r.uneven ? W.behind : W.worse };
    case "missed_trade": return { body: W.trade(x), extra: r.uneven ? W.ahead : W.nicer };
    case "undeveloped": return { body: W.develop(x) };
    case "lost_tempo": return { body: W.again(x) };
    case "center": return { body: W.center(x) };
    case "king_activity": return { body: W.kingWalk(x) };
    case "opposition": return { body: W.opposition(x) };
    case "rook_behind_pawn": return { body: W.behindPawn(x) };
  }
}

const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

/** Everything a sentence about this reason needs, in one language. */
function voice(r: Reason, lang: Language, aud: Audience, view: ReasonView) {
  const W = WORDS[lang] ?? WORDS.en;
  const T = storyText(lang);
  const say = (p: PieceRef | undefined, square: boolean, object: boolean) =>
    (p ? W.piece(p.type, square ? p.square : null, object, lang, aud) : "");
  const ctx = (pieces: PieceRef[], by: PieceRef | undefined, s: Square | ""): Ctx => ({
    n: (i) => say(pieces[i], true, false), a: (i) => say(pieces[i], true, true),
    t: (i) => say(pieces[i], false, false), ta: (i) => say(pieces[i], false, true),
    by: say(by, true, false), byT: say(by, false, false),
    s,
    sq: (i) => pieces[i]?.square ?? "", has: (i) => pieces[i] !== undefined,
    mateIn: r.mateIn ?? 0, promoted: r.code === "promotion" && pieces[1] ? pieceInList(pieces[1].type, lang, aud) : "",
  });
  const sideOf = (c: Color) => (view === "color" ? (c === "w" ? "white" as const : "black" as const) : (c === r.mover) === (view === "you") ? "you" as const : "opponent" as const);
  const winner: Color = (r.role === "missed") === (r.mover === "w") ? "w" : "b";
  const loser: Color = winner === "w" ? "b" : "w";
  // "The queen takes the rook. Then you win a rook" says it twice.
  const named = ["hanging_piece", "missed_recapture", "ignored_threat", "removes_defender", "opens_line"].includes(r.code) ? r.pieces[0]
    : r.how ? r.how.falls?.target ?? (r.how.hit ? undefined : r.how.takes) : undefined;
  // A piece that is taken back has not won what it took: then the end is news.
  const back = !!r.how?.takes && !!r.line[1]?.includes(`x${r.how.to}`);
  const told = !back && r.won?.length === 1 && !r.paid?.length && r.won[0] === named?.type;
  // A new queen is the whole story; the pawns that fell on the way only confuse.
  const count = r.won?.length ? winsText(r.won, r.paid ?? [], sideOf(winner), sideOf(loser), lang, aud) : "";
  const result = !told && r.code !== "promotion" ? count : "";
  const term = (aud === "intermediate" || aud === "advanced") && W.term[r.code] ? ` (${W.term[r.code]})` : "";
  return { W, T, V: TAILS[lang] ?? TAILS.en, ctx, x: ctx(r.pieces, r.by, r.squares[0] ?? ""), result, count, term, up: (s: string) => (lang === "de" ? cap(s) : s) };
}
type Voice = ReturnType<typeof voice>;

/** "A few moves later, the bishop on f4 takes the pawn on e5. In the end …" */
function ending(r: Reason, { W, T, V, ctx, result, up }: Voice): string[] {
  const falls = r.how?.falls;
  const said = falls ? W.takes(ctx([falls.target], falls.by, falls.target.square)) : "";
  // The very next move is not "a few moves later".
  return [said && ((r.at ?? 0) > 2 && !falls!.next ? cap(`${V.later}${up(said)}.`) : T.then(said)), result ? V.end(result) : ""];
}

/** How a line that wins material begins, as the body of a sentence. */
function opening(how: NonNullable<Reason["how"]>, { W, V, ctx }: Voice): string {
  const first = how.takes ? W.takes(ctx([how.takes], how.by, how.to))
    : how.check ? V.checks(ctx([], how.by, how.to).by, how.to)
      : how.hit?.by.square === how.to ? W.comes(ctx([how.hit.target], how.by, how.to)) : V.goes(ctx([], how.by, how.to).by, how.to);
  // Next to a capture or a check, a threat to a mere pawn is a detail.
  // After a check that takes nothing it is all there is to say.
  const big = how.hit && (how.hit.target.type !== "p" || (!how.takes && (!how.check || !how.falls)));
  const more = big && (how.takes || how.check || how.hit!.by.square !== how.to);
  return more ? `${first}${V.and}${W.threat(ctx([how.hit!.target], how.hit!.by, how.hit!.target.square))}` : first;
}

/** A reason as one or two plain sentences. `view` says whose move it was. */
export function reasonText(r: Reason, lang: Language, aud: Audience, view: ReasonView = "you"): string {
  const v = voice(r, lang, aud, view);
  const { W, T, x, result, up } = v;
  if (r.how) {
    const head = r.role === "allowed" ? W.after : W.better;
    return [cap(`${head}${up(opening(r.how, v))}.`), ...ending(r, v)].filter(Boolean).join(" ");
  }
  const said = sentence(r, v);
  if ("whole" in said) return said.whole;
  const later = (r.at ?? 0) >= 2;
  const head = r.role === "allowed" ? (later ? W.afterLater : W.after) : later ? W.betterLater : W.better;
  if (!said.body) return result ? cap(`${head}${up(result)}.`) : "";
  return [cap(`${head}${up(said.body)}${v.term}.`), said.extra, result && T.then(result)].filter(Boolean).join(" ");
}

/** What the better move itself does, as the rest of the sentence that names
 *  it. Null when the reason is about another piece or a later move. */
function tail(r: Reason, { V, x }: Voice, castles: boolean): string | null {
  const to = r.line[0] ?? "";
  const itself = !!x.s && to.includes(x.s);
  switch (r.code) {
    case "mate": return r.mateIn === undefined ? V.forces : r.mateIn === 1 ? V.isMate : V.mates(x);
    case "back_rank": return r.mateIn === 1 ? V.isMate : V.mates(x);
    case "fork": return V.fork(x);
    case "skewer": return V.skewer(x);
    case "discovered_attack": return V.opens(x);
    case "missed_threat": return !x.has(0) ? V.threatMate : r.by?.square === r.squares[0] ? V.hits(x) : null;
    case "passive_piece": return itself ? V.more : null;
    case "open_file": return itself ? V.file : null;
    case "seventh_rank": return itself ? V.seventh : null;
    case "outpost": return itself ? V.outpost : null;
    case "undeveloped": return itself ? V.develop : null;
    case "center": return itself ? V.center : null;
    case "king_activity": return itself ? V.kingWalk : null;
    case "opposition": return itself ? V.opposition(x) : null;
    case "rook_behind_pawn": return itself ? V.behindPawn(x) : null;
    case "bishop_pair": return to.includes("x") ? V.bishops : null;
    case "king_in_center": return castles ? V.castles : null;
    case "driven_back": return r.by && to.includes(r.by.square) ? V.kicks(x) : null;
    case "escape_square": return V.escape(x);
    case "passed_pawn": return itself && !/^[KQRBN]/.test(to) ? V.passed : null;
    default: return null;
  }
}

/** What a move does, joined to the move: "and stops …", "which stops …".
 *  Spanish "y" is "e" in front of another i. */
function joined(takes: boolean, tail: string, lang: Language): string {
  const V = TAILS[lang] ?? TAILS.en;
  const joint = takes ? V.capture : V.quiet;
  return `${lang === "es" && joint === " y " && /^h?i(?!e)/i.test(tail) ? " e " : joint}${tail}`;
}

/** A better move without a proved reason behind it: the move, and at most the
 *  one thing it does that the name of the move does not already say. */
export function moveWithMerit(move: string, m: MoveMotifs | null, at: { from: string; hits: (s: Square) => boolean } | null, lang: Language, aud: Audience): string {
  if (!m || m.mate) return move;
  const V = TAILS[lang] ?? TAILS.en;
  const W = WORDS[lang] ?? WORDS.en;
  const about = (pieces: PieceRef[]): TailCtx => ({
    n: (i) => W.piece(pieces[i]!.type, pieces[i]!.square, false, lang, aud), a: (i) => W.piece(pieces[i]!.type, pieces[i]!.square, true, lang, aud),
    sq: (i) => pieces[i]?.square ?? "", by: "", s: "", mateIn: 0,
  });
  const saved = m.saves[0];
  // `threatens` also lists pieces another piece now attacks, on a line this move opened.
  const target = m.threatens.find((p) => at?.hits(p.square));
  const merit = m.stopsMate ? V.stopsMate
    : (m.captureNet ?? 0) > 0 ? null
      : m.fork.length >= 2 ? V.fork(about(m.fork))
        : m.threatensMate ? V.threatMate
          : saved ? (saved.square === at?.from ? V.flees : V.saves(about([saved])))
            : target ? V.hits(about([target]))
              : m.castles ? V.castles
                : m.develops && !m.captured ? V.develop : null;
  return merit ? `${move}${joined(!!m.captured, merit, lang)}` : move;
}

/** What a move does, as the rest of the sentence that names it. */
function meritTail(m: Merit, lang: Language, aud: Audience): string {
  const V = TAILS[lang] ?? TAILS.en;
  const W = WORDS[lang] ?? WORDS.en;
  const at = (i: number) => m.pieces[i];
  const x: TailCtx = {
    n: (i) => W.piece(at(i)!.type, at(i)!.square, false, lang, aud), a: (i) => W.piece(at(i)!.type, at(i)!.square, true, lang, aud),
    sq: (i) => at(i)?.square ?? "", by: "", s: m.squares[0] ?? "", mateIn: 0,
  };
  switch (m.kind) {
    case "walks": return V.kingWalk;
    case "develops": return V.develop;
    case "clears": return V.clears(m.squares[0]![0]!);
    default: {
      const say = V[m.kind];
      return typeof say === "string" ? say : (say as (x: TailCtx) => string)(x);
    }
  }
}

/** A move with what it does: "the pawn to h3, which attacks the bishop on g4."
 *  A second thing gets its own short sentence. */
export function moveWithMerits(move: string, takes: boolean, merits: Merit[], lang: Language, aud: Audience): string {
  const V = TAILS[lang] ?? TAILS.en;
  const [first, second] = merits;
  if (!first) return move;
  return `${move}${joined(takes, meritTail(first, lang, aud), lang)}${second ? `. ${V.also(meritTail(second, lang, aud)).slice(0, -1)}` : ""}`;
}

/** "A few moves later, the pawn on h2 goes to h4 and helps to attack the king on g8." */
export function stormText(s: { pawn: PieceRef; to: Square; king: PieceRef }, lang: Language, aud: Audience): string {
  const V = TAILS[lang] ?? TAILS.en;
  const pawn = (WORDS[lang] ?? WORDS.en).piece("p", s.pawn.square, false, lang, aud);
  return `${V.later}${V.goes(lang === "de" ? cap(pawn) : pawn, s.to)}${joined(true, meritTail({ kind: "storms", pieces: [s.king], squares: [], weight: 0 }, lang, aud), lang)}.`;
}

/** The capture in `line` that takes a `type` from the side to move second, when
 *  both pieces already stand there: "A few moves later, the rook on f8 takes the pawn on f3." */
export function fallText(fen: string, line: string[], type: PieceSymbol, lang: Language, aud: Audience): string | null {
  const start = new Board(fen);
  const plies = playLine(fen, line, 12);
  const i = plies.findIndex((p, j) => {
    if (j % 2 || p.captured !== type || !p.capturedOn || (plies[j + 1]?.capturedOn === p.to)) return false;
    const [by, victim] = [start.get(p.from), start.get(p.capturedOn)];
    return by?.type === p.piece && by.color === p.color && victim?.type === type && victim.color !== p.color
      && !plies.slice(0, j).some((q) => q.from === p.from || q.to === p.from || q.to === p.capturedOn || q.from === p.capturedOn);
  });
  if (i < 0) return null;
  const p = plies[i]!;
  const W = WORDS[lang] ?? WORDS.en;
  const say = (t: PieceSymbol, s: Square, o: boolean) => W.piece(t, s, o, lang, aud);
  const x = { by: say(p.piece, p.from, false), n: () => say(type, p.capturedOn!, false), a: () => say(type, p.capturedOn!, true) } as unknown as Ctx;
  const body = W.takes(x);
  return i < 2 ? storyText(lang).after(body) : `${(TAILS[lang] ?? TAILS.en).later}${lang === "de" ? cap(body) : body}.`;
}

/** The capture that sets two lines from the same position apart: `line` ends
 *  up ahead of `other` because of it. "A few moves later, the queen on g4 takes
 *  the pawn on e4." `by` is 0 for the side to move in `fen`, 1 for the other. */
export function soonText(fen: string, line: string[], other: string[], by: 0 | 1, lang: Language, aud: Audience): string | null {
  const plies = playLine(fen, line, 16);
  const rest = playLine(fen, other, 16);
  if (!plies.length || !rest.length) return null;
  const sign = (plies[0]!.color === "w" ? 1 : -1) * (by ? -1 : 1);
  const theirs = rest.slice(1, 12).filter((p) => p.settled).map((p) => sign * p.lead);
  if (theirs.length < 2) return null;
  const most = Math.max(...theirs);
  const i = plies.findIndex((p, j) => {
    if (j < 1 || j > 8 || j % 2 !== by || !p.captured || !p.capturedOn || plies[j + 1]?.capturedOn === p.to || plies[j - 1]!.capturedOn === p.capturedOn) return false;
    const mine = plies.slice(j, j + 8).filter((q) => q.settled).map((q) => sign * q.lead);
    return mine.length > 1 && Math.min(...mine) - most >= 1;
  });
  if (i < 0) return null;
  const p = plies[i]!;
  const W = WORDS[lang] ?? WORDS.en;
  const say = (t: PieceSymbol, s: Square, o: boolean) => W.piece(t, s, o, lang, aud);
  const x = { by: say(p.piece, p.from, false), n: () => say(p.captured!, p.capturedOn!, false), a: () => say(p.captured!, p.capturedOn!, true) } as unknown as Ctx;
  const body = W.takes(x);
  return i < 2 ? storyText(lang).after(body) : `${(TAILS[lang] ?? TAILS.en).later}${lang === "de" ? cap(body) : body}.`;
}

export function takenBody(f: Fall, lang: Language, aud: Audience): string {
  const W = WORDS[lang] ?? WORDS.en;
  const say = (p: PieceRef, o: boolean) => W.piece(p.type, p.square, o, lang, aud);
  return W.takes({ by: say(f.by, false), n: () => say(f.victim, false), a: () => say(f.victim, true) } as unknown as Ctx);
}

/** How a reason ends, when it says who has won what. */
export function countOf(r: Reason, lang: Language, aud: Audience, view: ReasonView): string[] {
  const v = voice(r, lang, aud, view);
  return v.result ? [v.V.end(v.result), v.T.then(v.result)] : [];
}

/** The capture itself: "Then the knight on e6 takes the rook on f8." `soon`
 *  when it follows at once on what was said before, `first` when nothing was. */
export function takenText(f: Fall, soon: boolean, lang: Language, aud: Audience, first = false): string {
  const body = takenBody(f, lang, aud);
  if (first) return `${(WORDS[lang] ?? WORDS.en).afterLater}${lang === "de" ? cap(body) : body}.`;
  return soon ? storyText(lang).then(body) : `${(TAILS[lang] ?? TAILS.en).later}${lang === "de" ? cap(body) : body}.`;
}

/** "In the end you win a rook, and in return the opponent wins a knight." */
export function balanceText(b: Balance, mover: Color, lang: Language, aud: Audience, view: ReasonView): string | null {
  if (!b.won) return null;
  const sideOf = (c: Color) => (view === "color" ? (c === "w" ? "white" as const : "black" as const) : (c === mover) === (view === "you") ? "you" as const : "opponent" as const);
  const other: Color = b.winner === "w" ? "b" : "w";
  return (TAILS[lang] ?? TAILS.en).end(winsText(b.won, b.paid ?? [], sideOf(b.winner), sideOf(other), lang, aud));
}

/** One more thing the move that was just named does. */
export const alsoText = (m: Merit, lang: Language, aud: Audience): string => (TAILS[lang] ?? TAILS.en).also(meritTail(m, lang, aud));

/** The better move and why it is better, in one go: "Better: the pawn to f5,
 *  which attacks the knight on g4." `move` is the move in words. */
export function betterText(r: Reason, move: string, lang: Language, aud: Audience, view: ReasonView = "you"): string {
  const v = voice(r, lang, aud, view);
  const { W, T, V, x, ctx, result, up, term } = v;
  const san = r.line[0] ?? "";
  const takes = san.includes("x");
  const now = (r.at ?? 0) < 2;
  const lead = `${V.better} ${move}`;
  const join = (t: string) => `${lead}${joined(takes, t, lang)}${term}.`;
  const done = (...parts: string[]) => parts.filter(Boolean).join(" ");
  if (r.how) {
    const { hit } = r.how;
    const target = hit && ctx([hit.target], hit.by, hit.target.square);
    const first = target && hit.by.square === r.how.to ? join(V.hits(target)) : `${lead}.`;
    return done(first, target && hit.by.square !== r.how.to ? T.then(W.threat(target)) : "", ...ending(r, v));
  }
  // The move has just been named as a capture; saying it again adds nothing.
  if (r.code === "hanging_piece" || r.code === "missed_recapture") {
    // Taken back, it is no gift: then the count is what matters.
    const again = !!x.s && !!r.line[1]?.includes(`x${x.s}`);
    if (!result && again && r.won?.length) return done(`${lead}.`, T.then(v.count));
    return done(!result && r.won?.length && !r.paid?.length && r.code === "hanging_piece" ? join(V.free) : `${lead}.`, result && T.then(result));
  }
  if (r.code === "defender_taken" && now) return done(`${lead}.`, V.guarded(x), result && T.then(result));
  const own = now ? tail(r, v, san.startsWith("O-O")) : r.code === "mate" || r.code === "back_rank" ? tail(r, v, false) : null;
  if (own) return done(join(own), result && T.then(result));
  const said = sentence(r, v);
  const body = "whole" in said ? said.whole : now ? T.then(`${said.body}${term}`) : cap(`${V.later}${up(said.body)}${term}.`);
  const weak = r.code === "isolated_pawn" || r.code === "doubled_pawns" || r.code === "backward_pawn";
  return done(`${lead}.`, body, weak ? V.theirs : "", "extra" in said ? said.extra ?? "" : "", result && T.then(result));
}

/** For a mistake without a proved cause: what the opponent does about it, which
 *  the board shows, rather than "there is no one thing to point at". */
export const answerText = (move: string, lang: Language): string => `${(TAILS[lang] ?? TAILS.en).answer} ${move}.`;

/** The rule of thumb for a passed pawn outside the endgame. */
export const runnerTip = (lang: Language): string => (TAILS[lang] ?? TAILS.en).runner;
