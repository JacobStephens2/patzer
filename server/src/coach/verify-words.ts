import type { Language } from "../types.js";
import { normalise } from "./verify-text.js";

// Words that say nothing about the board. A proved line may be said again with
// these, with its own words and with the chess words the checker reads; any
// other word could carry a claim nobody checked ("your king is exposed", "this
// opens lines for your pieces"), and then the line is shown as it was written.
// A short list costs some warmth, a long one costs the truth: when in doubt,
// leave a word out.

const WORDS: Record<Language, string> = {
  en: `opportunity it's gotten made simply better's sure helps claim claims open opens due thanks kind actually currently about after afterwards again against ahead also always another answer around available away back because been before being board careful chance change choice choose clear clearly
    come comes consider could decision does doing done down each easy easily even ever every exactly extra finally first following forward from gets getting gives going happens have
    here however idea important instead into itself just keep know later leads learn least left like little look looking made make makes making many maybe meant more most much must need needed needs next
    note notice noticeably once only option other over part played player playing position possible quite rather ready really remember right same says second seems should show shows since single situation
    some something soon sorry step still stop such sure take than that their them then there these they thing things think this those three through time times together turn turns under until very want wanted
    watch well were what when where which while whole will with without would your yourself found find result results spot moment sequence unfortunately allow allows allowed lets letting means end ends ending
    better stronger best reply response side enemy piece pieces game already harder difficult small slightly few several`,
  es: `cometido movimiento seria disponible gracias debido actualmente ahora algo algun alguna antes aqui asi aun aunque bastante bien cada como con cual cuando cuenta cuidado deja dejar del desde despues donde durante ella ellos entonces era eran esa ese eso esta estaba estan
    estas este esto estos fue fueron habia habria haber hace hacer hacia hasta hay idea importante intenta jugada jugador jugar luego llega manera mas mejor menos mientras mira mismo momento mucho muy necesitas
    nada nunca opcion otra otras otro otros para parte pasa pero permite permitio podia podrias porque posible posicion proxima puede puedes pues que queda quien realmente recuerda resultado saber segun sera seria siempre
    siguiente sino sobre solo tablero tambien tanto tarde tendria tener tiempo tiene tienes toda todas todavia todo todos turno unas unos usted varias vamos veces verdad algunas pocas final finalmente clara claramente disponible decision`,
  de: `zug nachdem hilft gewesen worden seid ergebnis folge daher ebenfalls dadurch aber alle allem allen aller alles also andere anderen anderes auch auf aufpassen aus beim bereits besser besten besonders bitte brett dabei dafur damit danach dann daran darauf daraus darum dass dein deine deinem deinen deiner dem
    den denk denke denn deren des dessen deshalb dich die dies diese diesem diesen dieser dieses dir doch dort durch eben eher eigentlich ein eine einem einen einer eines einfach einige einmal ende endlich entscheidung erst
    etwas fur ganz genau gerade geworden wurde gibt gleich gut hast hat hatte hattest haben hier idee immer ist jede jedem jeden jeder jedes jetzt kann kannst klar leider letzten machen macht mal mehr meist mit moglich moglichkeit
    muss musst nach nachste nachsten nachstes nicht noch nun nur oder ohne optimal partie position schon sehr sein seine seinen seiner sich sind sogar solche sollte solltest sondern spater stelle stellung uber und uns unter viel
    vielleicht vom von vor vorher wahl war ware waren warst wann warum was weg wegen weil weiter welche welcher wenn wer werden wie wieder will willst wird wirklich wurde wurden wurdest zeit ziehen gezogen zuerst zum zur zwar zwischen deutlich verfugbar`,
  fr: `donne opportunite egalement action cela resultat ensuite actuellement afin ainsi alors apres assez aucun aucune aussi autre autres avait avant avec avez avoir beaucoup bien bon car ceci cela celle celui certaine ces cet cette chaque choix chose clair clairement comme comment contre coup coups
    dans decision depuis derniere des desormais deux devez deviez devant disponible doit donc elle elles encore ensuite entre est etait etaient etes etre etiez eut eviter faire fait faites fallait faut fin finalement fois grace
    ici idee ils important jeu jouer joue joueur jour jusque juste leur leurs lorsque lui maintenant mais malheureusement meilleur meilleure meme mieux moins moment nettement notre nous nouveau option ou par parce partie partir
    pas pensez permet peu peut peuvent plateau plus plusieurs plutot position possible pour pourrait pourriez pouvait pouviez premier prochain prochaine puis quand que quel quelle quelque quelques qui quoi rappelez reponse resultat reste rien
    sans sera serait ses seulement simple sinon situation son sont sous souvent suite sur surtout tard temps toujours tour tous tout toute toutes tres trouver un une utile valait vers veillez votre vos vous vraiment aurait auriez`,
  ru: `позиции поможет очевидно допустил допустила этой результате также поэтому итог действие более больше будет будешь будь будут была были было быть важно вариант ведь весь внимание внимательнее внимательным возможно возможность вопрос вот время всегда всего всех вслед всё второй выбор где далее даже дальше делает
    для доске доска доску другой его если есть ещё здесь игра игре идея или именно иначе итоге каждый каждым какой когда конце которая которое которые который кроме лишь лучше лучший лучшим между меня места могла могло могут может можно можешь
    надо намного него немного несколько неё нибудь никогда нужно один однако одно около опять осторожнее после первый перед пока помни посмотри потом потому почему поэтому правда правильно пример примерно просто против раз решение самый сейчас себе
    сделал сделать себя сначала следующий следующем снова совсем стало стоит стоило стоять такой также твой твоего твоей твоём твою теперь тебе тебя тогда того тоже только точно туда тут уже хотя хорошо чего через чтобы этим этого этой этом этот эту эти чуть позже ходов более сильный доступен доступный`,
  uk: `перемістився перемістилася очевидний найкращим допустив результаті також тому підсумку адже або але більше буде будеш були було бути була важливо варто вибір вже видно виду вони вона воно все всього всіх годі далі дошці дошка дошку добре досить друга другий його кожен кожним коли кращий краще крім куди лише може можеш можна
    можливо можливість момент навіть наступний наступного наступному нього неї немає один однак одна одне ось отже після перед перший поки помітний помітно помітніше потім потрібно правда просто проти раз рішення саме свій своє своєї себе спочатку
    стало така такий також там твій твого твоєї твою твоя твоє тепер тільки тобі тебе тоді того тому точно треба тут тут трохи хоча цей цього цьому цим ця через чому чого щоб щось яка яке який якщо якого зараз завжди знову пізніше кілька ходів результаті доступний сильніший варіант`,
  bg: `осигури резултат също действие ако ама беше бил била било бъде бъдеш ваш важно вариант веднага вече види видиш винаги внимавай внимание внимателен внимателна всеки всичко всички втори вън далеч даже дали две други друг друго дъска дъската едва едно един една ето защо защото
    имаш имаше има има играта избор иначе използвай каза какво както каква какъв като когато което които който която към къде лесно може можеше можеш можеха малко между много момент място нали най накрая наистина нататък никой нещо нито няма няколко
    обаче около още после пак повече повечето помисли помни понякога преди през при против първо пък реши решение само своя своята себе след следващия следващият следващ сега става стане същия същото така такъв там тази това твоя твоята твоят твоето те
    тогава този толкова точно трябва трябваше тук тъй хода хубаво цялата чак чрез ясно беше осезаемо по-добре по-добър по-силен по-късно позиция позицията ситуация налице възможност`,
  ar: `الامور سييا اصبحت واصبحت صعوبه ارتكبت لعبت لعبتها سييا بالفعل وراءها وراءه وراء نتيجه ايضا ابدا اخر اخري اذ اذن اكثر الان الاخري التالي التاليه الذي التي الحاليه الرقعه الذين المره الوضع الوضعيه الي امامك امر ان انت انك انه انها اولا اي ايضا بشكل بعد بعدها بعض بل بها به تحتاج تري تكون تلك تم ثم جدا جيدا حتي حركه حول
    حيث حين خلال دائما ذلك سوف سيكون سيكون شيء ضمن عدد عده عليك علي عن عند عندما عندها غدا فقط في فيها فيه قادمه قبل قد قرار قليل قليلا كان كانت كل كما كنت كيف لاحقا لان لدي لديك لذلك لذا لك لكن لكنها لم لما ليس ماذا متاح متاحه مثل مره مربع مع معها من
    منها مهم نحو نفس نقلتك نقله نقلات هذا هذه هل هنا هناك هو هي واحد واحده وذلك وضع وضعيه وقت وكان ولكن ولكنها وهذا وهذه وهو وهي يجب يكون يمكن يمكنك يؤدي ادي تؤدي كانت_هناك بوضوح نتيجه نقل تحريك تحرك`,
  fa: `نتیجه همچنین قبلا آن آنجا آنها آنوقت آیا اتفاق اثر احتمال ادامه از است اکنون اگر اما امکان انتخاب انتها انجام اند او اول ای این اینجا اینکه با باز باش باشد باشی باید بار بازی بازیکن بعد بعدی بلکه بله بنابراین به بهتر بهترین بود بودند بوده بودی بی بیشتر بین پایان پس پیش
    تا تر تنها تو توانی توجه چرا چند چه چون چیزی حالا حال حتما حتی حرکت حرکتت خواهد خواهی خود خودت خوب خیلی دارد داری داشت داشتی داشته در دقت دیگر را راه روی زمان زیر سپس سر سعی شاید شد شده شود شوی صفحه صورت عمل فقط فکر قبل کار کاملا کامل کدام کردن کرد کرده کردی کم کمی کن کنار کند کنی که
    گاهی گزینه گفت لحظه ما مانند مراقب مرحله مثل مهم موقعیت موقع می نتیجه ندارد نزدیک نظر نکن نه نوبت نیاز نیز نیست هر هم همان همه همین همیشه هنوز هیچ وقتی وضعیت ولی یا یاد یک یکی انتقال جابجایی واضح وجود قوی‌تر`,
};

const SETS = new Map<Language, Set<string>>();

/** Whether a word is one of those. */
export function harmless(word: string, lang: Language): boolean {
  let set = SETS.get(lang);
  if (!set) SETS.set(lang, set = new Set(WORDS[lang].split(/\s+/).map((w) => normalise(w, lang).trim())));
  return set.has(word);
}
