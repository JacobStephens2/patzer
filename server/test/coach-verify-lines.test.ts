import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CASES, LANGUAGES, answerFor, linesOf, plant, type Audience, type Case } from './fixtures/coach-verify-plant.js';

// The coach's own lines in nine languages: all of them are shown, on both
// sides of the board, and an error planted in one is not.

const dir = mkdtempSync(join(tmpdir(), 'patzer-verify-lines-'));
process.env.DB_PATH = join(dir, 'verify.db');

let coach: Parameters<typeof answerFor>[0];
let engine: ReturnType<typeof linesOf> = {};
let restoreEngine: () => void;
let TAILS: typeof import('../src/coach/reasons-tails.js')['TAILS'];
beforeAll(async () => {
  ({ TAILS } = await import('../src/coach/reasons-tails.js'));
  coach = {
    coaching: await import('../src/coach/coaching.js'),
    scripts: await import('../src/coach/verify-script.js'),
    verify: await import('../src/coach/verify.js'),
  };
  const prev = coach.coaching.setCoachEngine(async (fen, n) => engine[fen]?.slice(0, n) ?? null);
  restoreEngine = () => coach.coaching.setCoachEngine(prev);
});
afterAll(() => { restoreEngine(); rmSync(dir, { recursive: true, force: true }); });

const audience = (i: number): Audience => (i % 5 === 4 ? 'kid' : 'intermediate');

// Every language gets its own share of the cases, and all of them together get
// every case; a fixed seed keeps the choice the same from run to run.
const sample = (lang: number, count: number): [number, Case][] => {
  let seed = 20261231 + lang;
  const next = () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t ^= t + Math.imul(t ^ (t >>> 7), 61 | t); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const rest = [...CASES.entries()].filter(([i]) => i % LANGUAGES.length !== lang);
  const picked = [...CASES.entries()].filter(([i]) => i % LANGUAGES.length === lang);
  while (picked.length < count) picked.push(...rest.splice(Math.floor(next() * rest.length), 1));
  return picked;
};

const ANSWERED: Case = {
  id: 'answered', fen: 'r1bq1rk1/1pp1bpp1/2np1n1p/p3p3/P1B1P3/2NPBN1P/1PP2PP1/R2QK2R w KQ - 2 9', san: 'Qd2', best_san: 'g4', classification: 'inaccuracy',
  mover_cp_before: 65, mover_cp_after: -20, previous: null,
  best_pv: ['g4', 'Nh7', 'Qe2', 'Ng5', 'O-O-O', 'Be6', 'Rdg1', 'Bxc4', 'dxc4', 'Nxf3', 'Qxf3', 'Nd4', 'Qg2', 'Ne6', 'h4', 'Bxh4'],
  reply_pv: ['Be6', 'O-O', 'd5', 'exd5', 'Nxd5', 'Bxh6', 'Nxc3', 'Bxe6', 'fxe6', 'bxc3', 'gxh6', 'Qxh6', 'Qe8', 'Rfe1'],
};

describe.each(LANGUAGES.map((lang, i) => ({ lang, i })))('the answer in $lang', ({ lang, i: n }) => {
  it("shows REASONS' own wording, all of it, and the check passes every line", async () => {
    for (const [i, c] of sample(n, 11)) {
      engine = linesOf(c);
      const { answer, script, ledger } = await answerFor(coach, c, lang, audience(i));
      expect(coach.verify.plainText(script.map((l) => l.text)), c.id).toBe(coach.coaching.fallbackText(answer.facts, lang));
      const own = coach.verify.rewriteLines(script.map((l, k) => `${k + 1}. ${l.text}`).join('\n'), script, ledger, lang)!;
      expect(own.dropped, `${c.id} ${lang}`).toEqual([]);
      expect(own.kept).toBe(script.length);
    }
  }, 60_000);

  it("keeps them all about the opponent's move too", async () => {
    const lost = coach.coaching.phrases(lang).alreadyLost;
    for (const [i, c] of sample(n, 6)) {
      engine = linesOf(c);
      const { answer, script } = await answerFor(coach, c, lang, audience(i), false);
      const shown = script.map((l) => l.text).join(' ');
      // "The position was already losing" would be taken for the player's own.
      expect(shown).not.toContain(lost);
      for (const line of answer.facts.why as string[]) if (line !== lost) expect(shown, `${c.id} ${lang}`).toContain(line);
    }
  }, 60_000);

  // A small model told "The best answer to this move" as what
  // the player should have done, in four of forty explanations (#27).
  it("does not take the opponent's best answer for the move that was better", async () => {
    engine = linesOf(ANSWERED);
    const { script, ledger } = await answerFor(coach, ANSWERED, lang, 'intermediate');
    const { answer, better } = TAILS[lang];
    const swap = (text: string) => (text.startsWith(answer) ? text.replace(answer, better) : text.startsWith(better) ? text.replace(better, answer) : text);
    const turned = script.map((l) => l.text).filter((text) => swap(text) !== text);
    expect(turned.length).toBe(2);
    for (const text of turned) {
      const r = coach.verify.rewriteLines(script.map((l, k) => `${k + 1}. ${l.text === text ? swap(text) : l.text}`).join('\n'), script, ledger, lang)!;
      expect(r.text, text).toBe(script.map((l) => l.text).join(' '));
      expect(r.dropped).toHaveLength(1);
      // In prose without numbers too.
      expect(coach.verify.keepProved(swap(text), ledger, lang, { said: script.map((l) => l.text) }).text, text).toBeNull();
    }
  });

  it('does not show a planted error, whatever its kind', async () => {
    const ALL = ['evaluation', 'hangs', 'idea', 'language', 'mate', 'pin', 'praise', 'square'];
    const kinds = new Set<string>();
    // Six cases, and more until every kind of error has had its turn.
    for (const [k, [i, c]] of sample(n, CASES.length).entries()) {
      if (k >= 6 && kinds.size === ALL.length) break;
      engine = linesOf(c);
      const planted = await plant(coach, c, lang, audience(i));
      expect(planted.filter((p) => !p.caught), `${c.id} ${lang}`).toEqual([]);
      for (const p of planted) kinds.add(p.kind);
    }
    expect([...kinds].sort()).toEqual(ALL);
  }, 60_000);
});
