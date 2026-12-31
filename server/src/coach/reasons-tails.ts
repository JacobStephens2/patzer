import type { Square } from "chess.js";
import type { Language } from "../types.js";

// Words for saying the better move and its reason in one breath: "the pawn to
// f5, which attacks the knight on g4". Each tail starts with a verb whose
// subject is the move just named, so no language needs a pronoun that agrees
// with the piece.

export interface TailCtx {
  /** Piece i with its square, as the subject and as the object of a sentence. */
  n: (i: number) => string;
  a: (i: number) => string;
  sq: (i: number) => Square | "";
  /** The piece that does it, with its square. */
  by: string;
  s: Square | "";
  mateIn: number;
}
type Say = (x: TailCtx) => string;

export interface TailWords {
  /** Between the move and the tail: after a quiet move, and after a capture
   *  (where "which" would point at the piece that was taken). */
  quiet: string; capture: string;
  better: string;
  /** In front of the opponent's reply, when no cause could be proved. */
  answer: string;
  /** "A few moves later, …" and "In the end …" */
  later: string; end: (result: string) => string;
  mates: Say; forces: string; isMate: string; threatMate: string;
  fork: Say; hits: Say; skewer: Say; opens: Say; more: string; file: string; seventh: string; outpost: string;
  develop: string; center: string; kingWalk: string; opposition: Say; behindPawn: Say; bishops: string;
  castles: string; saves: Say; flees: string; stopsMate: string; kicks: Say; escape: Say; passed: string;
  /** Whole sentences, for how the winning line starts. */
  guarded: Say;
  /** A check drives the guard of another piece away. */
  lured: Say;
  /** What a move does, from the board: see reasons-merit.ts. */
  contests: Say;
  pinned: Say;
  cuts: Say;
  checkNext: Say;
  bars: Say; cages: Say; pins: Say; guards: Say; presses: Say; offers: Say; heads: Say; clears: (file: string) => string;
  aims: Say; eyes: Say; uncastles: Say; free: string; readies: string; storms: Say; room: Say; chases: Say;
  strips: Say; pulls: Say; runs: string; nears: Say; space: string;
  /** A second thing the same move does, as a sentence. */
  also: (tail: string) => string;
  goes: (by: string, s: string) => string;
  checks: (by: string, s: string) => string;
  and: string;
  /** After a weakness of the other side, so nobody takes it for their own. */
  theirs: string;
  /** The rule for a pawn that runs while there are still many pieces. */
  runner: string;
}

export const TAILS: Record<Language, TailWords> = {
  en: {
    quiet: ", which ", capture: " and ", answer: "The best answer to this move:", better: "Better:", later: "A few moves later, ", end: (r) => `In the end ${r}.`,
    mates: (x) => `leads to checkmate in ${x.mateIn} moves`, forces: "forces checkmate, though it takes some moves", isMate: "is checkmate", threatMate: "threatens checkmate",
    fork: (x) => `attacks two pieces at once: ${x.a(0)} and ${x.a(1)}`, hits: (x) => `attacks ${x.a(0)}`,
    skewer: (x) => `attacks ${x.a(0)}, with ${x.n(1)} right behind on the same line`, opens: (x) => `opens the line for ${x.by}, so that ${x.n(0)} is attacked`,
    more: "can reach more squares from there", file: "takes a file without any pawns in the way", seventh: "gets deep inside the enemy camp",
    outpost: "cannot be chased away by an enemy pawn", develop: "brings a new piece into the game", center: "fights for the centre",
    kingWalk: "brings the king closer to the action",
    opposition: (x) => `faces ${x.a(1)} with one square in between, so the other king has to give way`,
    behindPawn: (x) => `stands right behind ${x.a(1)}, the best place for a rook in the endgame`, bishops: "leaves the other side without its two bishops",
    saves: (x) => `saves ${x.a(0)}`, flees: "gets it out of danger", stopsMate: "stops the checkmate threat",
    castles: "takes the king out of the middle of the board", kicks: (x) => `attacks ${x.a(0)}, which in this line moves to ${x.s}`,
    escape: (x) => `gives ${x.a(0)} an escape square off the back row. Without one, a check on the back row can be deadly`,
    passed: "cannot be stopped by any enemy pawn on the way to the last row",
    lured: (x) => `${x.by} goes to ${x.s} with check, and ${x.n(1)} has to stop guarding ${x.a(0)}`,
    guarded: (x) => `That piece was guarding ${x.a(0)}.`, goes: (by, s) => `${by} goes to ${s}`, checks: (by, s) => `${by} goes to ${s} with check`, and: ", and then ",
    theirs: "That is a weak spot for the other side.",
    contests: (x) => `controls ${x.s} against ${x.a(0)}`,
    pinned: (x) => `attacks ${x.a(0)}, pinned to ${x.a(1)}`,
    cuts: (x) => `cuts ${x.a(0)} off from ${x.s}`,
    checkNext: (x) => `sets up a check from ${x.s} in this line`,
    bars: (x) => `stops ${x.a(0)} from going to ${x.s}`, cages: (x) => `leaves ${x.a(0)} without a safe square`, pins: (x) => `pins ${x.a(0)}, because ${x.n(1)} stands right behind`,
    guards: (x) => `protects ${x.a(0)}`, presses: (x) => `puts pressure on ${x.a(0)}`, offers: (x) => `offers to trade ${x.a(0)}`, heads: (x) => `heads for ${x.s}`, clears: (f) => `opens the ${f}-file`,
    strips: (x) => `breaks up the pawns in front of ${x.a(0)}`, pulls: (x) => `pulls ${x.a(0)} out to ${x.s}`, runs: "brings a passed pawn closer to the last row", nears: (x) => `brings the king closer to ${x.a(0)}`, space: "takes space",
    also: (t) => `The move also ${t}.`,
    aims: (x) => `threatens to win ${x.a(0)}`, eyes: (x) => `aims at the squares next to ${x.a(0)}`, uncastles: (x) => `takes the right to castle away from ${x.a(0)}`, readies: "gets ready to castle", free: "gives nothing back for it",
    storms: (x) => `helps to attack ${x.a(0)}`, room: (x) => `makes room for ${x.a(0)}`, chases: (x) => `gets ready to attack ${x.a(0)}`,
    runner: "A pawn that no enemy pawn can stop is dangerous. Push yours, and stop theirs early.",
  },
  bg: {
    quiet: " — ", capture: " и ", answer: "Най-добрият отговор на този ход:", better: "По-добре:", later: "Няколко хода по-късно ", end: (r) => `Накрая ${r}.`,
    mates: (x) => `води до мат в ${x.mateIn} хода`, forces: "води до мат, макар и след повече ходове", isMate: "дава мат", threatMate: "заплашва с мат",
    fork: (x) => `напада две цели едновременно: ${x.a(0)} и ${x.a(1)}`, hits: (x) => `напада ${x.a(0)}`,
    skewer: (x) => `напада ${x.a(0)}, а точно отзад на същата линия стои ${x.n(1)}`, opens: (x) => `отваря линията, по която ${x.by} напада ${x.a(0)}`,
    more: "оттам стига до повече полета", file: "застава на линия без пешки по пътя", seventh: "влиза дълбоко в лагера на другата страна",
    outpost: "никоя вражеска пешка не може да прогони тази фигура оттам", develop: "вкарва нова фигура в игра", center: "се бори за центъра",
    kingWalk: "приближава царя до борбата",
    opposition: (x) => `застава срещу ${x.a(1)} с едно поле помежду им, така че другият цар трябва да отстъпи`,
    behindPawn: (x) => `застава точно зад ${x.a(1)}, а там е най-доброто място за топ в ендшпила`, bishops: "оставя другата страна без двойката офицери",
    saves: (x) => `спасява ${x.a(0)}`, flees: "измъква фигурата от опасност", stopsMate: "спира заплахата за мат",
    castles: "извежда царя от средата на дъската", kicks: (x) => `напада ${x.a(0)}, а в този вариант следва отстъпление на ${x.s}`,
    escape: (x) => `отваря изход от последния ред за ${x.a(0)}. Без изход шах на последния ред може да е смъртоносен`,
    passed: "никоя вражеска пешка не може да спре тази пешка по пътя към последния ред",
    lured: (x) => `${x.by} отива на ${x.s} с шах и ${x.n(1)} вече не може да пази ${x.a(0)}`,
    guarded: (x) => `Тази фигура пазеше ${x.a(0)}.`, goes: (by, s) => `${by} отива на ${s}`, checks: (by, s) => `${by} отива на ${s} с шах`, and: " и тогава ",
    theirs: "Това е слабо място за другата страна.",
    contests: (x) => `контролира ${x.s} срещу ${x.a(0)}`,
    pinned: (x) => `атакува ${x.a(0)}, вързан пред ${x.a(1)}`,
    cuts: (x) => `отрязва пътя на ${x.n(0)} към ${x.s}`,
    checkNext: (x) => `подготвя шах от ${x.s} в този вариант`,
    bars: (x) => `не пуска ${x.a(0)} да отиде на ${x.s}`, cages: (x) => `оставя ${x.a(0)} без безопасно поле`, pins: (x) => `връзва ${x.a(0)}, защото точно отзад стои ${x.n(1)}`,
    guards: (x) => `пази ${x.a(0)}`, presses: (x) => `засилва натиска върху ${x.a(0)}`, offers: (x) => `предлага да се размени ${x.n(0)}`, heads: (x) => `подготвя пътя към ${x.s}`, clears: (f) => `отваря линията ${f}`,
    strips: (x) => `разбива пешките пред ${x.a(0)}`, pulls: (x) => `изважда ${x.a(0)} на ${x.s}`, runs: "приближава свободна пешка до последния ред", nears: (x) => `приближава царя до ${x.a(0)}`, space: "печели пространство",
    also: (t) => `Освен това ходът ${t}.`,
    aims: (x) => `заплашва да спечели ${x.a(0)}`, eyes: (x) => `се насочва към полетата около ${x.a(0)}`, uncastles: (x) => `отнема рокадата на ${x.a(0)}`, readies: "подготвя рокадата", free: "не дава нищо в замяна",
    storms: (x) => `помага на атаката срещу ${x.a(0)}`, room: (x) => `прави място за ${x.a(0)}`, chases: (x) => `се готви да нападне ${x.a(0)}`,
    runner: "Пешка, която никоя вражеска пешка не може да спре, е опасна. Придвижвай своята, а чуждата спирай навреме.",
  },
  es: {
    quiet: ", que ", capture: " y ", answer: "La mejor respuesta a esta jugada:", better: "Mejor:", later: "Unas jugadas más tarde, ", end: (r) => `Al final ${r}.`,
    mates: (x) => `lleva a jaque mate en ${x.mateIn} jugadas`, forces: "fuerza el jaque mate, aunque hacen falta varias jugadas", isMate: "es jaque mate", threatMate: "amenaza jaque mate",
    fork: (x) => `ataca dos piezas a la vez: ${x.a(0)} y ${x.a(1)}`, hits: (x) => `ataca ${x.a(0)}`,
    skewer: (x) => `ataca ${x.a(0)}, con ${x.n(1)} justo detrás en la misma línea`, opens: (x) => `abre la línea para que ${x.by} ataque ${x.a(0)}`,
    more: "alcanza más casillas desde allí", file: "ocupa una columna sin peones en medio", seventh: "se mete a fondo en el campo rival",
    outpost: "no puede ser expulsado por ningún peón enemigo", develop: "mete una pieza nueva en juego", center: "lucha por el centro",
    kingWalk: "acerca el rey a la acción",
    opposition: (x) => `se planta frente al rey de ${x.sq(1)} con una casilla en medio, así que el otro rey tiene que ceder`,
    behindPawn: (x) => `queda justo detrás del peón de ${x.sq(1)}, el mejor sitio para una torre en el final`, bishops: "deja al otro bando sin la pareja de alfiles",
    saves: (x) => `salva ${x.a(0)}`, flees: "pone la pieza a salvo", stopsMate: "para la amenaza de jaque mate",
    castles: "saca al rey del centro del tablero", kicks: (x) => `ataca ${x.a(0)}, que en esta línea va a ${x.s}`,
    escape: (x) => `da una casilla de escape a ${x.a(0)} fuera de la última fila. Sin ella, un jaque en la última fila puede ser mortal`,
    passed: "no puede ser frenado por ningún peón enemigo en su camino a la última fila",
    lured: (x) => `${x.by} va a ${x.s} con jaque, y ${x.n(1)} tiene que dejar de defender ${x.a(0)}`,
    guarded: (x) => `Esa pieza defendía ${x.a(0)}.`, goes: (by, s) => `${by} va a ${s}`, checks: (by, s) => `${by} va a ${s} con jaque`, and: ", y entonces ",
    theirs: "Es un punto débil del otro bando.",
    contests: (x) => `controla ${x.s} frente a ${x.a(0)}`,
    pinned: (x) => `ataca ${x.a(0)}, que está bajo una clavada contra ${x.a(1)}`,
    cuts: (x) => `le corta el paso a ${x.n(0)} hacia ${x.s}`,
    checkNext: (x) => `prepara un jaque desde ${x.s} en esta línea`,
    bars: (x) => `impide que ${x.n(0)} llegue a ${x.s}`, cages: (x) => `deja ${x.a(0)} sin casillas seguras`, pins: (x) => `clava ${x.a(0)}, porque justo detrás está ${x.n(1)}`,
    guards: (x) => `defiende ${x.a(0)}`, presses: (x) => `presiona ${x.a(0)}`, offers: (x) => `ofrece el cambio por ${x.a(0)}`, heads: (x) => `pone rumbo a ${x.s}`, clears: (f) => `abre la columna ${f}`,
    strips: (x) => `rompe los peones delante del rey de ${x.sq(0)}`, pulls: (x) => `saca ${x.a(0)} hasta ${x.s}`, runs: "acerca un peón pasado a la última fila", nears: (x) => `acerca el rey al peón de ${x.sq(0)}`, space: "gana espacio",
    also: (t) => `Además, la jugada ${t}.`,
    aims: (x) => `amenaza con ganar ${x.a(0)}`, eyes: (x) => `apunta a las casillas junto al rey de ${x.sq(0)}`, uncastles: (x) => `quita el enroque al rey de ${x.sq(0)}`, readies: "prepara el enroque", free: "no da nada a cambio",
    storms: (x) => `ayuda a atacar al rey de ${x.sq(0)}`, room: (x) => `deja sitio para ${x.a(0)}`, chases: (x) => `se prepara para atacar ${x.a(0)}`,
    runner: "Un peón que ningún peón enemigo puede frenar es peligroso. Avanza el tuyo y frena pronto el del rival.",
  },
  de: {
    quiet: ": Das ", capture: " und ", answer: "Die beste Antwort auf diesen Zug:", better: "Besser:", later: "Ein paar Züge später: ", end: (r) => `Am Ende: ${r}.`,
    mates: (x) => `führt in ${x.mateIn} Zügen zum Matt`, forces: "erzwingt das Matt, auch wenn es einige Züge dauert", isMate: "ist matt", threatMate: "droht matt",
    fork: (x) => `greift zwei Figuren auf einmal an: ${x.a(0)} und ${x.a(1)}`, hits: (x) => `greift ${x.a(0)} an`,
    skewer: (x) => `greift ${x.a(0)} an, und direkt dahinter auf derselben Linie steht ${x.n(1)}`, opens: (x) => `öffnet eine Linie: ${x.by} greift jetzt ${x.a(0)} an`,
    more: "bringt mehr Felder zum Hinziehen", file: "besetzt eine Linie, auf der keine Bauern im Weg stehen", seventh: "dringt tief ins gegnerische Lager ein",
    outpost: "bringt die Figur auf ein Feld, von dem kein gegnerischer Bauer sie vertreiben kann", develop: "bringt eine neue Figur ins Spiel", center: "kämpft um das Zentrum",
    kingWalk: "bringt den König näher ans Geschehen",
    opposition: (x) => `stellt sich dem König auf ${x.sq(1)} mit einem Feld Abstand gegenüber, sodass der andere König ausweichen muss`,
    behindPawn: (x) => `bringt den Turm direkt hinter den Bauern auf ${x.sq(1)}, im Endspiel der beste Platz für einen Turm`, bishops: "nimmt der anderen Seite das Läuferpaar",
    saves: (x) => `rettet ${x.a(0)}`, flees: "bringt die Figur in Sicherheit", stopsMate: "wehrt die Mattdrohung ab",
    castles: "bringt den König aus der Brettmitte", kicks: (x) => `greift ${x.a(0)} an. In dieser Variante zieht die Figur nach ${x.s}`,
    escape: (x) => `schafft ein Fluchtfeld weg von der Grundreihe für ${x.a(0)}. Ohne Fluchtfeld kann ein Schach auf der Grundreihe tödlich sein`,
    passed: "bringt einen Bauern voran, den kein gegnerischer Bauer mehr aufhalten kann",
    lured: (x) => `${x.by} zieht mit Schach nach ${x.s}, und ${x.n(1)} kann ${x.a(0)} nicht mehr decken`,
    guarded: (x) => `Diese Figur hat ${x.a(0)} gedeckt.`, goes: (by, s) => `${by} zieht nach ${s}`, checks: (by, s) => `${by} zieht mit Schach nach ${s}`, and: ", und dann: ",
    theirs: "Das ist eine Schwäche der anderen Seite.",
    contests: (x) => `kontrolliert ${x.s} gegen ${x.a(0)}`,
    pinned: (x) => `greift ${x.a(0)} an, gefesselt vor ${x.a(1)}`,
    cuts: (x) => `hindert ${x.a(0)} daran, ${x.s} zu erreichen`,
    checkNext: (x) => `bereitet in dieser Variante ein Schach von ${x.s} aus vor`,
    bars: (x) => `lässt ${x.a(0)} nicht nach ${x.s}`, cages: (x) => `lässt ${x.a(0)} ohne sicheres Feld`, pins: (x) => `fesselt ${x.a(0)}, denn direkt dahinter steht ${x.n(1)}`,
    guards: (x) => `deckt ${x.a(0)}`, presses: (x) => `macht Druck auf ${x.a(0)}`, offers: (x) => `bietet den Tausch gegen ${x.a(0)} an`, heads: (x) => `nimmt Kurs auf ${x.s}`, clears: (f) => `öffnet die ${f}-Linie`,
    strips: (x) => `reißt die Bauern vor dem König auf ${x.sq(0)} auf`, pulls: (x) => `zieht ${x.a(0)} nach ${x.s} heraus`, runs: "bringt einen Freibauern näher an die letzte Reihe", nears: (x) => `bringt den König näher an ${x.a(0)}`, space: "gewinnt Raum",
    also: (t) => `Außerdem: Der Zug ${t}.`,
    aims: (x) => `droht, ${x.a(0)} zu gewinnen`, eyes: (x) => `zielt auf die Felder neben dem König auf ${x.sq(0)}`, uncastles: (x) => `nimmt dem König auf ${x.sq(0)} die Rochade`, readies: "bereitet die Rochade vor", free: "gibt nichts dafür zurück",
    storms: (x) => `hilft beim Angriff auf ${x.a(0)}`, room: (x) => `macht Platz für ${x.a(0)}`, chases: (x) => `bereitet einen Angriff auf ${x.a(0)} vor`,
    runner: "Ein Bauer, den kein gegnerischer Bauer aufhalten kann, ist gefährlich. Rück deinen vor und halte den des Gegners früh auf.",
  },
  ru: {
    quiet: " — ", capture: " и ", answer: "Лучший ответ на этот ход:", better: "Лучше:", later: "Через несколько ходов ", end: (r) => `В итоге ${r}.`,
    mates: (x) => `ведёт к мату, число ходов до мата: ${x.mateIn}`, forces: "ведёт к мату, хотя и не сразу", isMate: "ставит мат", threatMate: "угрожает матом",
    fork: (x) => `нападает сразу на две фигуры: под ударом ${x.n(0)} и ${x.n(1)}`, hits: (x) => `атакует ${x.a(0)}`,
    skewer: (x) => `атакует ${x.a(0)}, а прямо сзади на той же линии стоит ${x.n(1)}`, opens: (x) => `открывает линию: ${x.by} атакует ${x.a(0)}`,
    more: "получает оттуда больше полей для хода", file: "занимает вертикаль, где не мешают пешки", seventh: "проникает глубоко в лагерь другой стороны",
    outpost: "ни одна чужая пешка не прогонит эту фигуру оттуда", develop: "вводит в игру новую фигуру", center: "борется за центр",
    kingWalk: "приближает короля к борьбе",
    opposition: (x) => `встаёт напротив короля на ${x.sq(1)} через одно поле, так что другому королю придётся уступить`,
    behindPawn: (x) => `встаёт прямо за пешку на ${x.sq(1)}, а в эндшпиле это лучшее место для ладьи`, bishops: "лишает другую сторону пары слонов",
    saves: (x) => `спасает ${x.a(0)}`, flees: "уводит фигуру из-под удара", stopsMate: "отражает угрозу мата",
    castles: "уводит короля из середины доски", kicks: (x) => `атакует ${x.a(0)}, и в этом варианте фигура отходит на ${x.s}`,
    escape: (x) => `открывает выход с последней горизонтали: ${x.n(0)} больше не заперт. Без выхода шах по последней горизонтали бывает смертельным`,
    passed: "ни одна чужая пешка не остановит эту пешку на пути к последней горизонтали",
    lured: (x) => `${x.by} идёт на ${x.s} с шахом, и ${x.n(1)} больше не может защищать ${x.a(0)}`,
    guarded: (x) => `Эта фигура защищала ${x.a(0)}.`, goes: (by, s) => `${by} идёт на ${s}`, checks: (by, s) => `${by} идёт на ${s} с шахом`, and: ", и тогда ",
    theirs: "Это слабое место другой стороны.",
    contests: (x) => `контролирует поле ${x.s} и сдерживает ${x.a(0)}`,
    pinned: (x) => `атакует ${x.a(0)}, прикрывающего ${x.a(1)} от шаха`,
    cuts: (x) => `отрезает ${x.a(0)} от поля ${x.s}`,
    checkNext: (x) => `готовит в этом варианте шах с поля ${x.s}`,
    bars: (x) => `не пускает ${x.a(0)} на поле ${x.s}`, cages: (x) => `не оставляет безопасных полей: под ударом ${x.n(0)}`, pins: (x) => `связывает ${x.a(0)}, потому что прямо сзади стоит ${x.n(1)}`,
    guards: (x) => `защищает ${x.a(0)}`, presses: (x) => `усиливает давление на ${x.a(0)}`, offers: (x) => `предлагает разменять ${x.a(0)}`, heads: (x) => `готовит путь на ${x.s}`, clears: (f) => `открывает вертикаль ${f}`,
    strips: (x) => `разбивает пешки перед королём на ${x.sq(0)}`, pulls: (x) => `вытаскивает ${x.a(0)} на ${x.s}`, runs: "приближает проходную пешку к последней горизонтали", nears: (x) => `приближает короля к пешке на ${x.sq(0)}`, space: "захватывает пространство",
    also: (t) => `Кроме того, ход ${t}.`,
    aims: (x) => `грозит выиграть ${x.a(0)}`, eyes: (x) => `нацеливается на поля рядом с королём на ${x.sq(0)}`, uncastles: (x) => `лишает рокировки короля на ${x.sq(0)}`, readies: "готовит рокировку", free: "ничего не отдаёт взамен",
    storms: (x) => `помогает атаковать ${x.a(0)}`, room: (x) => `открывает дорогу, по которой пойдёт ${x.n(0)}`, chases: (x) => `готовится напасть на ${x.a(0)}`,
    runner: "Пешка, которую не остановит ни одна чужая пешка, опасна. Свою веди вперёд, а чужую останавливай пораньше.",
  },
  fr: {
    quiet: ", qui ", capture: " et ", answer: "La meilleure réponse à ce coup :", better: "Mieux :", later: "Quelques coups plus tard, ", end: (r) => `À la fin, ${r}.`,
    mates: (x) => `mène au mat en ${x.mateIn} coups`, forces: "force le mat, même s'il faut plusieurs coups", isMate: "fait échec et mat", threatMate: "menace échec et mat",
    fork: (x) => `attaque deux pièces à la fois : ${x.a(0)} et ${x.a(1)}`, hits: (x) => `attaque ${x.a(0)}`,
    skewer: (x) => `attaque ${x.a(0)}, avec ${x.n(1)} juste derrière sur la même ligne`, opens: (x) => `ouvre la ligne : ${x.by} attaque maintenant ${x.a(0)}`,
    more: "a accès à plus de cases depuis là", file: "occupe une colonne sans pion sur le chemin", seventh: "pénètre au fond du camp adverse",
    outpost: "ne peut être chassé de là par aucun pion adverse", develop: "met une nouvelle pièce en jeu", center: "lutte pour le centre",
    kingWalk: "rapproche le roi de l'action",
    opposition: (x) => `fait face au roi en ${x.sq(1)} avec une case entre eux, si bien que l'autre roi doit céder`,
    behindPawn: (x) => `se place juste derrière ${x.a(1)}, la meilleure place pour une tour en finale`, bishops: "prive l'autre camp de sa paire de fous",
    saves: (x) => `sauve ${x.a(0)}`, flees: "met la pièce en sécurité", stopsMate: "pare la menace de mat",
    castles: "sort le roi du milieu de l'échiquier", kicks: (x) => `attaque ${x.a(0)}, qui va en ${x.s} dans cette variante`,
    escape: (x) => `ouvre une case de fuite hors de la dernière rangée pour ${x.a(0)}. Sans elle, un échec sur la dernière rangée peut être mortel`,
    passed: "ne peut être arrêté par aucun pion adverse sur le chemin de la dernière rangée",
    lured: (x) => `${x.by} va en ${x.s} avec échec, et ${x.n(1)} doit cesser de défendre ${x.a(0)}`,
    guarded: (x) => `Cette pièce défendait ${x.a(0)}.`, goes: (by, s) => `${by} va en ${s}`, checks: (by, s) => `${by} va en ${s} avec échec`, and: ", et alors ",
    theirs: "C'est un point faible de l'autre camp.",
    contests: (x) => `contrôle ${x.s} face à ${x.a(0)}`,
    pinned: (x) => `attaque ${x.a(0)}, que le clouage empêche de bouger devant ${x.a(1)}`,
    cuts: (x) => `coupe la route de ${x.a(0)} vers ${x.s}`,
    checkNext: (x) => `prépare dans cette variante un échec depuis ${x.s}`,
    bars: (x) => `empêche ${x.a(0)} d'aller en ${x.s}`, cages: (x) => `laisse ${x.a(0)} sans case sûre`, pins: (x) => `cloue ${x.a(0)}, car ${x.n(1)} se trouve juste derrière`,
    guards: (x) => `protège ${x.a(0)}`, presses: (x) => `met la pression sur ${x.a(0)}`, offers: (x) => `propose l'échange contre ${x.a(0)}`, heads: (x) => `prend la direction de ${x.s}`, clears: (f) => `ouvre la colonne ${f}`,
    strips: (x) => `casse les pions devant ${x.a(0)}`, pulls: (x) => `attire ${x.a(0)} en ${x.s}`, runs: "rapproche un pion passé de la dernière rangée", nears: (x) => `rapproche le roi du pion en ${x.sq(0)}`, space: "gagne de l'espace",
    also: (t) => `De plus, ce coup ${t}.`,
    aims: (x) => `menace de gagner ${x.a(0)}`, eyes: (x) => `vise les cases autour du roi en ${x.sq(0)}`, uncastles: (x) => `prive du roque le roi en ${x.sq(0)}`, readies: "prépare le roque", free: "ne rend rien en échange",
    storms: (x) => `aide à attaquer ${x.a(0)}`, room: (x) => `fait de la place pour ${x.a(0)}`, chases: (x) => `se prépare à attaquer ${x.a(0)}`,
    runner: "Un pion qu'aucun pion adverse ne peut arrêter est dangereux. Avancez le vôtre et arrêtez tôt celui de l'adversaire.",
  },
  uk: {
    quiet: " — ", capture: " і ", answer: "Найкраща відповідь на цей хід:", better: "Краще:", later: "Через кілька ходів ", end: (r) => `Зрештою ${r}.`,
    mates: (x) => `веде до мату, кількість ходів до мату: ${x.mateIn}`, forces: "веде до мату, хоч і не одразу", isMate: "ставить мат", threatMate: "загрожує матом",
    fork: (x) => `нападає одразу на дві фігури: під ударом ${x.n(0)} і ${x.n(1)}`, hits: (x) => `атакує ${x.a(0)}`,
    skewer: (x) => `атакує ${x.a(0)}, а просто позаду на тій самій лінії стоїть ${x.n(1)}`, opens: (x) => `відкриває лінію: ${x.by} атакує ${x.a(0)}`,
    more: "отримує звідти більше полів для ходу", file: "займає вертикаль, де не заважають пішаки", seventh: "проникає глибоко в табір іншої сторони",
    outpost: "жоден чужий пішак не прожене цю фігуру звідти", develop: "вводить у гру нову фігуру", center: "бореться за центр",
    kingWalk: "наближає короля до боротьби",
    opposition: (x) => `стає навпроти короля на ${x.sq(1)} через одне поле, тож інший король мусить поступитися`,
    behindPawn: (x) => `стає просто за пішака на ${x.sq(1)}, а в ендшпілі це найкраще місце для тури`, bishops: "позбавляє іншу сторону пари слонів",
    saves: (x) => `рятує ${x.a(0)}`, flees: "виводить фігуру з-під удару", stopsMate: "відбиває загрозу мату",
    castles: "виводить короля із середини дошки", kicks: (x) => `атакує ${x.a(0)}, і в цьому варіанті фігура відходить на ${x.s}`,
    escape: (x) => `відкриває вихід з останньої горизонталі: ${x.n(0)} більше не замкнений. Без виходу шах по останній горизонталі буває смертельним`,
    passed: "жоден чужий пішак не зупинить цього пішака на шляху до останньої горизонталі",
    lured: (x) => `${x.by} іде на ${x.s} з шахом, і ${x.n(1)} більше не може захищати ${x.a(0)}`,
    guarded: (x) => `Ця фігура захищала ${x.a(0)}.`, goes: (by, s) => `${by} іде на ${s}`, checks: (by, s) => `${by} іде на ${s} з шахом`, and: ", і тоді ",
    theirs: "Це слабке місце іншої сторони.",
    contests: (x) => `контролює поле ${x.s} і стримує ${x.a(0)}`,
    pinned: (x) => `атакує ${x.a(0)}, що прикриває ${x.a(1)} від шаху`,
    cuts: (x) => `відрізає ${x.a(0)} від поля ${x.s}`,
    checkNext: (x) => `готує в цьому варіанті шах з поля ${x.s}`,
    bars: (x) => `не пускає ${x.a(0)} на поле ${x.s}`, cages: (x) => `не залишає безпечних полів: під ударом ${x.n(0)}`, pins: (x) => `зв'язує ${x.a(0)}, бо просто позаду стоїть ${x.n(1)}`,
    guards: (x) => `захищає ${x.a(0)}`, presses: (x) => `посилює тиск на ${x.a(0)}`, offers: (x) => `пропонує розміняти ${x.a(0)}`, heads: (x) => `готує шлях на ${x.s}`, clears: (f) => `відкриває вертикаль ${f}`,
    strips: (x) => `розбиває пішаки перед королем на ${x.sq(0)}`, pulls: (x) => `витягує ${x.a(0)} на ${x.s}`, runs: "наближає прохідного пішака до останньої горизонталі", nears: (x) => `наближає короля до пішака на ${x.sq(0)}`, space: "захоплює простір",
    also: (t) => `Крім того, хід ${t}.`,
    aims: (x) => `загрожує виграти ${x.a(0)}`, eyes: (x) => `націлюється на поля поруч із королем на ${x.sq(0)}`, uncastles: (x) => `позбавляє рокіровки короля на ${x.sq(0)}`, readies: "готує рокіровку", free: "нічого не віддає натомість",
    storms: (x) => `допомагає атакувати ${x.a(0)}`, room: (x) => `відкриває шлях, яким піде ${x.n(0)}`, chases: (x) => `готується напасти на ${x.a(0)}`,
    runner: "Пішак, якого не зупинить жоден чужий пішак, небезпечний. Свого веди вперед, а чужого зупиняй завчасно.",
  },
  ar: {
    quiet: "، وهذا ", capture: "، وهذا ", answer: "أفضل رد على هذه النقلة:", better: "الأفضل:", later: "بعد عدة نقلات: ", end: (r) => `في النهاية ${r}.`,
    mates: (x) => `يقود إلى كش مات، وعدد النقلات اللازمة ${x.mateIn}`, forces: "يفرض كش مات، ولو بعد عدة نقلات", isMate: "كش مات", threatMate: "يهدد بكش مات",
    fork: (x) => `يهاجم قطعتين في وقت واحد: ${x.a(0)} و${x.a(1)}`, hits: (x) => `يهاجم ${x.a(0)}`,
    skewer: (x) => `يهاجم ${x.a(0)}، وخلف هذه القطعة مباشرة على الخط نفسه ${x.n(1)}`, opens: (x) => `يفتح الخط لهجوم من ${x.by} على ${x.a(0)}`,
    more: "يتيح الوصول إلى مربعات أكثر", file: "يحتل عمودًا خاليًا من البيادق", seventh: "يدخل عميقًا في معسكر الطرف الآخر",
    outpost: "مكان لا يستطيع أي بيدق من الطرف الآخر طرد القطعة منه", develop: "يُدخل قطعة جديدة في اللعب", center: "ينافس على وسط الرقعة",
    kingWalk: "يقرّب الملك من المعركة",
    opposition: (x) => `يواجه الملك على ${x.sq(1)} وبينهما مربع واحد، فيضطر الملك الآخر إلى التراجع`,
    behindPawn: (x) => `يضع الرخ خلف ${x.a(1)} مباشرة، وهو أفضل مكان للرخ في نهاية اللعب`, bishops: "يحرم الطرف الآخر من زوج الفيلين",
    saves: (x) => `ينقذ ${x.a(0)}`, flees: "يُخرج القطعة من الخطر", stopsMate: "يوقف التهديد بكش مات",
    castles: "يُخرج الملك من وسط الرقعة", kicks: (x) => `يهاجم ${x.a(0)}، وفي هذا الخط تنتقل القطعة إلى ${x.s}`,
    escape: (x) => `يفتح مربعًا للهروب من الصف الأخير أمام ${x.a(0)}. من دون هذا المربع قد يكون الكش على الصف الأخير قاتلًا`,
    passed: "بيدق لا يستطيع أي بيدق من الطرف الآخر إيقافه في طريقه إلى الصف الأخير",
    lured: (x) => `يتم نقل ${x.by} إلى ${x.s} مع كش، وبعدها لا يستطيع ${x.n(1)} حماية ${x.a(0)}`,
    guarded: (x) => `كانت تلك القطعة تحمي ${x.a(0)}.`, goes: (by, s) => `يتم نقل ${by} إلى ${s}`, checks: (by, s) => `يتم نقل ${by} إلى ${s} مع كش`, and: "، وعندها ",
    theirs: "هذه نقطة ضعف لدى الطرف الآخر.",
    contests: (x) => `يسيطر على ${x.s} في وجه ${x.n(0)}`,
    pinned: (x) => `يهاجم ${x.a(0)} المثبّت أمام ${x.n(1)}`,
    cuts: (x) => `يقطع الطريق إلى ${x.s} أمام ${x.n(0)}`,
    checkNext: (x) => `يمهّد في هذا الخط لكش من ${x.s}`,
    bars: (x) => `يمنع ${x.a(0)} من الذهاب إلى ${x.s}`, cages: (x) => `يترك ${x.a(0)} دون مربع آمن`, pins: (x) => `يثبّت ${x.a(0)}، لأن خلف هذه القطعة مباشرة ${x.n(1)}`,
    guards: (x) => `يحمي ${x.a(0)}`, presses: (x) => `يزيد الضغط على ${x.a(0)}`, offers: (x) => `يعرض التبادل مع ${x.a(0)}`, heads: (x) => `يمهّد الطريق إلى ${x.s}`, clears: (f) => `يفتح العمود ${f}`,
    strips: (x) => `يكسر البيادق أمام ${x.a(0)}`, pulls: (x) => `يسحب ${x.a(0)} إلى ${x.s}`, runs: "يقرّب بيدقًا حرًا من الصف الأخير", nears: (x) => `يقرّب الملك من ${x.a(0)}`, space: "يكسب مساحة",
    also: (t) => `وهذا أيضًا ${t}.`,
    aims: (x) => `يهدد بكسب ${x.a(0)}`, eyes: (x) => `يستهدف المربعات المجاورة للملك على ${x.sq(0)}`, uncastles: (x) => `يحرم ${x.a(0)} من التبييت`, readies: "يحضّر للتبييت", free: "لا يعطي شيئًا في المقابل",
    storms: (x) => `يساعد في الهجوم على ${x.a(0)}`, room: (x) => `يفسح المجال أمام ${x.a(0)}`, chases: (x) => `يستعد للهجوم على ${x.a(0)}`,
    runner: "البيدق الذي لا يستطيع أي بيدق من الطرف الآخر إيقافه خطير. ادفع بيدقك، وأوقف بيدق الخصم مبكرًا.",
  },
  fa: {
    quiet: "، که ", capture: " و ", answer: "بهترین پاسخ به این حرکت:", better: "بهتر:", later: "چند حرکت بعد، ", end: (r) => `در پایان ${r}.`,
    mates: (x) => `در ${x.mateIn} حرکت به مات می‌رسد`, forces: "به مات می‌رسد، هرچند چند حرکت طول می‌کشد", isMate: "مات است", threatMate: "تهدید به مات می‌کند",
    fork: (x) => `هم‌زمان به دو مهره حمله می‌کند: ${x.n(0)} و ${x.n(1)}`, hits: (x) => `به ${x.n(0)} حمله می‌کند`,
    skewer: (x) => `به ${x.n(0)} حمله می‌کند و درست پشت آن روی همان خط ${x.n(1)} است`, opens: (x) => `خط را باز می‌کند و ${x.by} به ${x.n(0)} حمله می‌کند`,
    more: "از آنجا به خانه‌های بیشتری می‌رسد", file: "ستونی را می‌گیرد که سربازی سر راهش نیست", seventh: "به عمق اردوی طرف مقابل می‌رسد",
    outpost: "هیچ سرباز طرف مقابل نمی‌تواند از آنجا بیرونش کند", develop: "یک مهرهٔ تازه را وارد بازی می‌کند", center: "برای مرکز می‌جنگد",
    kingWalk: "شاه را به میدان نبرد نزدیک‌تر می‌کند",
    opposition: (x) => `با یک خانه فاصله روبه‌روی شاه در ${x.sq(1)} می‌ایستد، پس شاه دیگر باید راه بدهد`,
    behindPawn: (x) => `درست پشت ${x.n(1)} می‌ایستد، بهترین جای رخ در آخر بازی`, bishops: "جفت فیل را از طرف مقابل می‌گیرد",
    saves: (x) => `${x.a(0)} نجات می‌دهد`, flees: "مهره را از خطر دور می‌کند", stopsMate: "جلوی تهدید مات را می‌گیرد",
    castles: "شاه را از وسط صفحه دور می‌کند", kicks: (x) => `به ${x.n(0)} حمله می‌کند که در این شاخه به ${x.s} می‌رود`,
    escape: (x) => `برای ${x.n(0)} یک خانهٔ فرار از ردیف آخر باز می‌کند. بدون آن، کیش در ردیف آخر می‌تواند کشنده باشد`,
    passed: "هیچ سرباز طرف مقابل نمی‌تواند جلوی این سرباز را تا ردیف آخر بگیرد",
    lured: (x) => `${x.by} با کیش به ${x.s} می‌رود و ${x.n(1)} دیگر نمی‌تواند از ${x.n(0)} دفاع کند`,
    guarded: (x) => `آن مهره از ${x.n(0)} دفاع می‌کرد.`, goes: (by, s) => `${by} به ${s} می‌رود`, checks: (by, s) => `${by} با کیش به ${s} می‌رود`, and: " و بعد ",
    theirs: "این نقطه‌ضعف طرف مقابل است.",
    contests: (x) => `خانهٔ ${x.s} را در برابر ${x.n(0)} کنترل می‌کند`,
    pinned: (x) => `به ${x.n(0)} که در برابر ${x.n(1)} آچمز است حمله می‌کند`,
    cuts: (x) => `راه ${x.n(0)} را به ${x.s} می‌بندد`,
    checkNext: (x) => `در این شاخه زمینهٔ کیش از ${x.s} را فراهم می‌کند`,
    bars: (x) => `نمی‌گذارد ${x.n(0)} به ${x.s} برود`, cages: (x) => `هیچ خانهٔ امنی برای ${x.n(0)} باقی نمی‌گذارد`, pins: (x) => `${x.a(0)} آچمز می‌کند، چون درست پشت آن ${x.n(1)} است`,
    guards: (x) => `از ${x.n(0)} دفاع می‌کند`, presses: (x) => `فشار روی ${x.n(0)} را بیشتر می‌کند`, offers: (x) => `تعویض با ${x.n(0)} را پیشنهاد می‌کند`, heads: (x) => `راه رسیدن به ${x.s} را آماده می‌کند`, clears: (f) => `ستون ${f} را باز می‌کند`,
    strips: (x) => `سربازهای جلوی ${x.n(0)} را به هم می‌زند`, pulls: (x) => `${x.a(0)} به ${x.s} می‌کشاند`, runs: "یک سرباز رونده را به ردیف آخر نزدیک‌تر می‌کند", nears: (x) => `شاه را به ${x.n(0)} نزدیک‌تر می‌کند`, space: "فضا می‌گیرد",
    also: (t) => `این حرکت همچنین ${t}.`,
    aims: (x) => `تهدید می‌کند ${x.a(0)} ببرد`, eyes: (x) => `خانه‌های کنار ${x.n(0)} را نشانه می‌گیرد`, uncastles: (x) => `حق قلعه رفتن را از ${x.n(0)} می‌گیرد`, readies: "برای قلعه رفتن آماده می‌شود", free: "در عوض چیزی پس نمی‌دهد",
    storms: (x) => `به حمله به ${x.n(0)} کمک می‌کند`, room: (x) => `راه را برای ${x.n(0)} باز می‌کند`, chases: (x) => `آمادهٔ حمله به ${x.n(0)} می‌شود`,
    runner: "سربازی که هیچ سرباز حریف نمی‌تواند جلویش را بگیرد خطرناک است. سرباز خودت را جلو ببر و جلوی سرباز حریف را زود بگیر.",
  },
};
