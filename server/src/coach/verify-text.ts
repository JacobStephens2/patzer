import type { Language } from "../types.js";
import { LEXICON, STOPWORDS } from "./verify-lexicon.js";

// Turns a coach sentence in any of the nine languages into a row of tokens the
// checker can reason about: pieces, sides, squares, chess verbs, numbers.
// Language-specific spelling (cases, attached particles, joiners) ends here.

export interface Token {
  /** The normalised word(s). */
  w: string;
  /** Concept from the lexicon, "SQ", "SAN", "NUM", "SEP", or null for a plain word. */
  c: string | null;
  flags: string[];
  /** "SQ": the square; "SAN": the move as written; "NUM": the number. */
  v?: string;
}

const LATIN: Language[] = ["en", "es", "de", "fr"];
const CYRILLIC: Language[] = ["ru", "uk", "bg"];
const ARABIC: Language[] = ["ar", "fa"];
const scriptOf = (lang: Language) => (LATIN.includes(lang) ? LATIN : CYRILLIC.includes(lang) ? CYRILLIC : ARABIC);

export function normalise(text: string, lang: Language): string {
  let t = text.normalize("NFC").toLowerCase()
    .replace(/[’‘ʼ`´]/g, "'").replace(/[\u00a0\u202f]/g, " ").replace(/[\u200d-\u200f\u202a-\u202e\u2066-\u2069]/g, "")
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660)).replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x6f0));
  if (lang === "es") t = t.replace(/(?<!\p{L})tú(?!\p{L})/gu, "tuu");
  t = t.replace(/ß/g, "ss").replace(/œ/g, "oe").replace(/[à-ÿ]/g, (c) => c.normalize("NFD").replace(/\p{M}/gu, ""));
  if (lang === "ru" || lang === "bg") t = t.replace(/ё/g, "е");
  if (lang === "uk") t = t.replace(/(?<=\p{L})'(?=\p{L})/gu, "");
  // A square typed with look-alike Cyrillic letters: "с6", "е4".
  if (CYRILLIC.includes(lang)) t = t.replace(/(?<![\p{L}\p{N}])([асе])([1-8])(?![\p{L}\p{N}])/gu, (_, f: string, r: string) => ({ а: "a", с: "c", е: "e" })[f]! + r);
  if (lang === "ar" || lang === "fa") {
    t = t.replace(/ه\u0654|ۀ/g, "هی").replace(/[\u064b-\u0655\u0670\u0640]/g, "").replace(/[أإآٱ]/g, "ا").replace(/ة/g, "ه").replace(/ؤ/g, "و");
    if (lang === "ar") t = t.replace(/ى|ی|ئ/g, "ي").replace(/ک/g, "ك").replace(/\u200c/g, "");
    else {
      t = t.replace(/[يىئ]/g, "ی").replace(/ك/g, "ک").replace(/\u200c/g, "")
        // "می برد", "بی دفاع", "مهره ها": one word, however it was typed.
        .replace(/(?<!\p{L})(ن?می|بی|هم(?=\s+(?:زمان|چنین|چنان)))\s+(?=\p{L})/gu, "$1").replace(/\s+(ها|های|هایی|هایت|هایش|ام|ات|اش)(?!\p{L})/gu, "$1");
    }
  }
  return t;
}

/** Sentences as shown, punctuation kept. German writes "im 12. Zug". */
export function splitSentences(text: string, lang: Language): string[] {
  const out: string[] = [];
  for (const part of text.trim().split(/\n+|(?<=[.!?…؟][»”"')\]]*)\s+/u)) {
    const last = out[out.length - 1];
    if (last && lang === "de" && /(?<![\p{L}\p{N}])\d{1,3}\.$/u.test(last)) out[out.length - 1] = `${last} ${part}`;
    else if (part.trim()) out.push(part.trim());
  }
  return out;
}

// ─── Lexicon index ──────────────────────────────────────────────────────────

interface Pattern { words: string[]; concept: string; flags: string[] }
interface Index { exact: Map<string, Pattern[]>; prefix: Pattern[] }

const PIECES = ["K", "Q", "R", "B", "N", "P"];
const isNoun = (concept: string) => PIECES.includes(concept) || concept === "PIECE";

function wordsOf(text: string, lang: Language, star = ""): string[] {
  const t = lang === "fr" ? text.replace(/(?<=(?:^|[^\p{L}])(?:l|d|n|s|c|j|m|t|qu|lorsqu|puisqu|jusqu))'/gu, "' ") : text;
  return t.match(new RegExp(`[\\p{L}\\p{N}${star}][\\p{L}\\p{M}\\p{N}'${star}-]*`, "gu")) ?? [];
}

const indexes = new Map<Language, Index>();

function indexFor(lang: Language): Index {
  const known = indexes.get(lang);
  if (known) return known;
  const index: Index = { exact: new Map(), prefix: [] };
  for (const [key, forms] of Object.entries(LEXICON[lang])) {
    const isJargon = key.startsWith("J.");
    const [concept, ...flags] = isJargon ? [key] : key.split(".");
    for (const form of forms.split(" ")) {
      const words = wordsOf(normalise(form.replace(/_/g, " "), lang), lang, "*");
      const p: Pattern = { words, concept: concept!, flags };
      const first = words[0]!;
      if (first.endsWith("*")) index.prefix.push(p);
      else index.exact.set(first, [...(index.exact.get(first) ?? []), p]);
    }
  }
  indexes.set(lang, index);
  return index;
}

const wordFits = (pattern: string, word: string | undefined) =>
  word !== undefined && (pattern.endsWith("*") ? word.startsWith(pattern.slice(0, -1)) : word === pattern);

/** The longest entry starting at word i. A participle ("captured") wins over
 *  the plain verb, because the checker decides from its neighbours. */
function lookup(index: Index, words: string[], i: number): Pattern | null {
  let best: Pattern | null = null;
  const better = (p: Pattern) => !best || p.words.length > best.words.length
    || (p.words.length === best.words.length && p.flags.includes("p") && p.concept === best.concept);
  for (const p of index.exact.get(words[i]!) ?? []) if (better(p) && p.words.every((w, k) => wordFits(w, words[i + k]))) best = p;
  for (const p of index.prefix) if ((!best || p.words.length > best.words.length) && p.words.every((w, k) => wordFits(w, words[i + k]))) best = p;
  return best;
}

/** Arabic glues "and/so", "with", "to" and "the" to the word, and "your" to its
 *  end; Persian glues plural and possessive endings. Take them off and look
 *  again, keeping what they said. */
function lookupInflected(index: Index, words: string[], i: number, lang: Language): Pattern | null {
  const direct = lookup(index, words, i);
  if (direct || !ARABIC.includes(lang)) return direct;
  const word = words[i]!;
  const tryWord = (w: string, extra: string[], nounOnly: boolean): Pattern | null => {
    if (w.length < 2) return null;
    const p = lookup(index, [...words.slice(0, i), w, ...words.slice(i + 1)], i);
    return p && (!nounOnly || isNoun(p.concept)) ? { ...p, flags: [...p.flags, ...extra] } : null;
  };
  if (lang === "ar") {
    const m = /^([وف])?(بال|لل|كال|ال|ب|ل)?(.+)$/u.exec(word)!;
    const joined = m[1] ? ["and"] : [];
    const ins = m[2]?.startsWith("ب") ? ["ins"] : [];
    const stem = m[3]!;
    return tryWord((m[2] ?? "") + stem, joined, false) ?? tryWord(stem, [...joined, ...ins], false)
      ?? (stem.endsWith("تك") ? tryWord(`${stem.slice(0, -2)}ه`, [...joined, ...ins, "poss2"], true) : null)
      ?? (stem.endsWith("ك") ? tryWord(stem.slice(0, -1), [...joined, ...ins, "poss2"], true) : null)
      ?? (stem.endsWith("ته") ? tryWord(`${stem.slice(0, -2)}ه`, [...joined, ...ins], true) : null)
      // "will win": the future is one letter in front of the verb.
      ?? (/^س[يتن]/u.test(stem) ? tryWord(stem.slice(1), joined, false) : null)
      // "a tempo" as an object ends in an extra alef.
      ?? (stem.endsWith("ا") ? tryWord(stem.slice(0, -1), [...joined, ...ins], false) : null)
      ?? (/(ه|ها)$/u.test(stem) ? tryWord(stem.replace(/(ها|ه)$/u, ""), [...joined, ...ins], true) : null);
  }
  for (const [ending, extra] of [["هایت", ["pl", "poss2"]], ["هایش", ["pl"]], ["هایی", ["pl"]], ["های", ["pl"]], ["ها", ["pl"]], ["یت", ["poss2"]], ["ات", ["poss2"]], ["اش", []], ["ت", ["poss2"]], ["ش", []], ["یی", []], ["ی", []], ["اند", []]] as const) {
    if (!word.endsWith(ending)) continue;
    const p = tryWord(word.slice(0, -ending.length), [...extra], extra.includes("poss2" as never));
    if (p) return p;
  }
  return null;
}

/** Whether a verb form itself says "you" ("ganas", "schlägst", "берёшь"). */
const SECOND_PERSON: Partial<Record<Language, RegExp>> = {
  es: /(?:[ae]s|[ai]ste|[aei]rias|[aei]ras|abas|ias)$/, de: /st$/, fr: /ez$/, bg: /ш$/, ru: /шь$/, uk: /[єеиї]ш$/, fa: /^(?:ن?می.*|ب.*|.*(?:رد|دید|داد|باخت|گرفت|زد))ی$/,
};
const VERBS = new Set(["TAKE", "RETAKE", "WIN", "LOSE", "TRADE", "CHECK", "MATE", "ATTACK", "DEFEND", "THREAT", "CASTLE", "DEVELOP", "MOVE", "CAN", "SAVE", "STOP", "SAC", "HANG", "PROMOTE"]);

const SAN = /(?<![\p{L}\p{N}])(?:[O0]-[O0](?:-[O0])?|[KQRBN][a-h1-8]?[a-h1-8]?x?[a-h][1-8]|[a-h]x[a-h][1-8]|[a-h][1-8]=[QRBN])(?:=[QRBN])?[+#]?(?![\p{L}\p{N}])/gu;
/** Notation with letters of another language ("Sf3", "Кf3"): not checkable. */
const FOREIGN_SAN = /(?<![\p{L}\p{N}])\p{Lu}x?[a-h][1-8](?![\p{L}\p{N}])/gu;

/** The verdict in its own words, taken as proved: it comes from the engine. */
const VERDICT_MARK = "qverdict";

/** `names` are proper names that are not chess claims, such as the opening's. */
export function tokenize(sentence: string, lang: Language, names: string[] = [], verdict = ""): Token[] {
  let raw = sentence.replace(/[*_#`]+(?=\S)|(?<=\S)[*_`]+/gu, "");
  for (const name of names) if (name) raw = raw.split(name).join(" ");
  if (verdict) {
    const at = raw.toLowerCase().indexOf(verdict.toLowerCase());
    if (at >= 0) raw = `${raw.slice(0, at)} ${VERDICT_MARK} ${raw.slice(at + verdict.length)}`;
  }
  const sans: string[] = [];
  const mark = (s: string) => { sans.push(s); return ` qsan${sans.length - 1} `; };
  // "a rook (×2)": the count belongs to the piece in front.
  raw = raw.replace(/\(×\s?(\d+)\)/gu, " qx$1 ");
  raw = raw.replace(SAN, mark).replace(FOREIGN_SAN, (s) => mark(`?${s}`));
  const text = normalise(raw, lang).replace(/(?<![\p{L}\p{N}])([a-h][1-8])[-–](?=\p{L})/gu, "$1 ");
  const index = indexFor(lang);
  const tokens: Token[] = [];
  for (const chunk of text.split(/([,;:()،؛"«»„“”—–]|\s-\s|[.!?…؟])/u)) {
    if (chunk === undefined) continue;
    if (/^(?:[,;:()،؛"«»„“”—–.!?…؟]|\s-\s)$/u.test(chunk)) { tokens.push({ w: chunk.trim(), c: "SEP", flags: [] }); continue; }
    let words = wordsOf(chunk, lang);
    // English "opponent's", "White's": an owner, unless it is "it's".
    const owner = new Set<number>();
    if (lang === "en") words = words.map((w, i) => {
      if (!/'s$|s'$/.test(w) || /^(it|that|here|there|what|let|who|he|she|how|where|engine)'s$/.test(w)) return w;
      owner.add(i);
      return w.replace(/'s$/, "").replace(/s'$/, "s");
    });
    for (let i = 0; i < words.length;) {
      const w = words[i]!;
      const san = /^qsan(\d+)$/.exec(w);
      if (san) { tokens.push({ w, c: "SAN", flags: [], v: sans[Number(san[1])]! }); i++; continue; }
      const times = /^qx(\d+)$/.exec(w);
      if (times) { tokens.push({ w, c: "TIMES", flags: [], v: times[1]! }); i++; continue; }
      if (/^[a-h][1-8]$/.test(w)) { tokens.push({ w, c: "SQ", flags: [], v: w }); i++; continue; }
      const num = /^(\d+)(?:[.,]\d+)?(?:-?\p{L}{0,3})?$/u.exec(w);
      if (num) { tokens.push({ w, c: "NUM", flags: [], v: num[1]! }); i++; continue; }
      const p = lookupInflected(index, words, i, lang);
      if (!p) { tokens.push({ w, c: null, flags: owner.has(i) ? ["poss"] : [] }); i++; continue; }
      const text = words.slice(i, i + p.words.length).join(" ");
      const flags = [...p.flags];
      if (owner.has(i + p.words.length - 1)) flags.push("poss");
      if (VERBS.has(p.concept) && SECOND_PERSON[lang]?.test(words[i]!) && !/^(las|los|tus|sus|unas|unos)$/.test(words[i - 1] ?? "")) flags.push("you");
      const n = /^NUM(\d)$/.exec(p.concept);
      tokens.push(n ? { w: text, c: "NUM", flags: ["word"], v: n[1]! } : { w: text, c: p.concept, flags });
      i += p.words.length;
    }
  }
  return tokens;
}

// ─── Is it in the right language? ───────────────────────────────────────────

const stop = Object.fromEntries((Object.keys(STOPWORDS) as Language[]).map((l) => [l, new Set(normalise(STOPWORDS[l], l).split(" "))])) as Record<Language, Set<string>>;
/** Letters that only one of the languages sharing a script uses. */
const NOT_IN: Partial<Record<Language, RegExp>> = { ru: /[іїєґ]/u, uk: /[ыэъё]/u, bg: /[ыэёіїєґ]/u, ar: /[پچژگ]/u, fa: /[ةيك]/u };

/** Null when the text is in `lang`, else what gave it away. */
export function wrongLanguage(text: string, lang: Language, names: string[] = []): string | null {
  let t = text;
  for (const name of [...names, "Patzer", "Stockfish"]) if (name) t = t.split(name).join(" ");
  t = t.replace(SAN, " ").replace(/(?<!\p{L})[a-h][1-8]?(?![\p{L}\p{N}])/gu, " ");
  const count = (re: RegExp) => (t.match(re) ?? []).length;
  const mine = scriptOf(lang);
  const latinWords = count(/\p{Script=Latin}{2,}/gu);
  const cyrillic = count(/\p{Script=Cyrillic}{2,}/gu);
  const arabic = count(/\p{Script=Arabic}{2,}/gu);
  const other = count(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Greek}\p{Script=Hebrew}\p{Script=Devanagari}\p{Script=Thai}]/gu);
  if (other) return "script";
  if (mine === LATIN ? cyrillic + arabic : mine === CYRILLIC ? latinWords + arabic : latinWords + cyrillic) return "script";
  if (NOT_IN[lang]?.test(t.toLowerCase())) return "letters";
  const hits = (l: Language) => {
    const words = wordsOf(normalise(t, l), l);
    const index = indexFor(l);
    let little = 0;
    let known = 0;
    for (let i = 0; i < words.length; i++) {
      if (stop[l].has(words[i]!)) little++;
      else if (lookup(index, words, i)) known++;
    }
    return little + known / 2;
  };
  const own = hits(lang);
  for (const l of mine) if (l !== lang && hits(l) > own * 1.25 + 0.5) return l;
  return null;
}
