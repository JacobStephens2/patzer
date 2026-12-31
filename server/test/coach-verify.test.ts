import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Chess } from 'chess.js';
import type { AnalysisResult, AnalyzedMove, Classification, Language } from '../src/types.js';
import { CASES, FALSE, LANGUAGES, answerFor as answer, linesOf, type Case } from './fixtures/coach-verify-plant.js';

// No sentence about the board reaches a player unless it is proved. The first
// block holds the false sentences that got past the old praise/blame word
// list; the rest goes through each kind of answer. The planted errors in all
// nine languages are in coach-verify-lines.test.ts.

const dir = mkdtempSync(join(tmpdir(), 'patzer-verify-'));
process.env.DB_PATH = join(dir, 'verify.db');

const llm = vi.hoisted(() => ({ replies: [] as string[], prompts: [] as { role: string; content: string }[][], down: false, answers: Infinity }));
vi.mock('../src/coach/llm.js', async (original) => ({
  ...(await original<typeof import('../src/coach/llm.js')>()),
  chatStream: async (messages: { role: string; content: string }[], onText: (t: string) => void) => {
    llm.prompts.push(messages);
    if (llm.down || llm.prompts.length > llm.answers) throw new Error('unreachable');
    onText(llm.replies.shift() ?? '');
  },
}));

let coaching: typeof import('../src/coach/coaching.js');
let explain: typeof import('../src/coach/explain.js');
let review: typeof import('../src/coach/review.js');
let scripts: typeof import('../src/coach/verify-script.js');
let verify: typeof import('../src/coach/verify.js');
let ledgers: typeof import('../src/coach/verify-ledger.js');
let restoreEngine: () => void;

type Line = { cp: number | null; mate: number | null; pv: string[] };
const uci = (fen: string, line: string[]) => {
  const board = new Chess(fen);
  return line.map((san) => { const m = board.move(san); return m.from + m.to + (m.promotion ?? ''); });
};
let engine: Record<string, Line[]> = {};
const answerFor = (c: Case, lang: Language) => {
  engine = linesOf(c);
  return answer({ coaching, scripts, verify }, c, lang);
};

beforeAll(async () => {
  coaching = await import('../src/coach/coaching.js');
  explain = await import('../src/coach/explain.js');
  review = await import('../src/coach/review.js');
  scripts = await import('../src/coach/verify-script.js');
  verify = await import('../src/coach/verify.js');
  ledgers = await import('../src/coach/verify-ledger.js');
  const prev = coaching.setCoachEngine(async (fen, n) => engine[fen]?.slice(0, n) ?? null);
  restoreEngine = () => coaching.setCoachEngine(prev);
});
afterAll(() => { restoreEngine(); rmSync(dir, { recursive: true, force: true }); });
beforeEach(() => { llm.replies = []; llm.prompts = []; llm.down = false; llm.answers = Infinity; });

// 1.e4 e5 2.Qh5 Nc6 3.Bc4 — Black plays Nf6?? and is mated; g6 was right.
const SCHOLAR = 'r1bqkbnr/pppp1ppp/2n5/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR b KQkq - 3 3';
// Few pieces, no queens: Nxe5 wins a pawn, h3 lets it go.
const QUIET = 'r3k3/ppp2ppp/8/4p3/8/5N2/PPP2PPP/R3K3 w - - 0 15';

const blunder = () => ledgers.buildLedger({
  fen: SCHOLAR, player: 'b', playedSan: 'Nf6', bestSan: 'g6', classification: 'blunder',
  playedLine: ['Nf6', 'Qxf7#'], betterLine: ['g6', 'Qf3', 'Nf6', 'Ne2', 'Bg7'], cpBefore: 20, cpAfter: 10000,
});
const quiet = (over: object = {}) => ledgers.buildLedger({
  fen: QUIET, player: 'w', playedSan: 'h3', bestSan: 'Nxe5', classification: 'mistake',
  playedLine: ['h3', 'e4', 'Nd4'], betterLine: ['Nxe5', 'O-O-O'], cpBefore: 120, cpAfter: 0, ...over,
});
const wrong = (text: string, ledger = quiet(), lang: Language = 'en') => verify.checkText(text, ledger, lang).filter((c) => !c.ok).map((c) => c.sentence);

describe('what the old word list let through', () => {
  it.each([
    ['an invented pin', 'This was a mistake because your knight on f3 is pinned.'],
    ['an invented mate in three', 'Now the opponent has a mate in three.'],
    ['a queen nobody can win', 'After this move the opponent wins your queen.'],
    ['the wrong evaluation', 'You are still completely winning.'],
    ['numbers', 'You are 1.5 pawns ahead.'],
    ['a piece that is not there', 'Your bishop on d3 has no way out.'],
    ['a move that does not exist', 'Next comes Bxh7.'],
    ['a chess idea without a proof', 'You also lose an important tempo.'],
  ])('%s', (_, text) => expect(wrong(text)).toHaveLength(1));

  it('praise for a mistake, in whichever sentence it comes', () => {
    expect(wrong('This was a mistake. Great development, though!')).toEqual(['Great development, though!']);
    expect(wrong('That was a blunder. Nice idea to attack the queen.', blunder())).toEqual(['Nice idea to attack the queen.']);
  });

  it('the wrong side winning', () => {
    const lost = quiet({ playedSan: 'Nxe5', playedLine: ['Nxe5'], betterLine: ['O-O-O'], bestSan: 'O-O-O', story: null });
    expect(wrong('The opponent takes your pawn on e5.', lost)).toHaveLength(1);
    expect(wrong('You take the pawn on e5.', lost)).toEqual([]);
  });

  it('blame for the best move', () => {
    const best = quiet({ playedSan: 'Nxe5', playedLine: ['Nxe5'], classification: 'best' });
    expect(wrong('You hang your queen.', best)).toHaveLength(1);
    expect(wrong('This was a blunder.', best)).toHaveLength(1);
    expect(wrong('A great move.', best)).toEqual([]);
  });

  it('another language', () => {
    expect(wrong('Das war ein Fehler, und der Gegner gewinnt.')).toHaveLength(1);
    expect(wrong('This was a mistake.', quiet(), 'de')).toHaveLength(1);
    expect(wrong('Ты теряешь слона.', quiet(), 'uk')).toHaveLength(1);
  });

  it('but an honest word about the reply is not praise for the move', () => {
    const fork = quiet({ playedLine: ['h3', 'e4'], reasons: [{ code: 'pawn', role: 'allowed', pieces: [{ type: 'p', square: 'b2' }], squares: ['b2'], line: [], gain: 1, proof: 'line', mover: 'w', won: ['p'] }] });
    expect(wrong("This was a mistake: the opponent's clever reply wins a pawn.", fork)).toEqual([]);
  });

  it('keeps what is true', () => {
    expect(wrong('That was a blunder: it lets the queen take on f7 with checkmate. The pawn to g6 stops that and hits the queen.', blunder())).toEqual([]);
    expect(wrong('Before every move, check the checks your opponent has.')).toEqual([]);
    expect(wrong('With the better move you take the pawn on e5.')).toEqual([]);
  });
});

describe('explanations', () => {
  const params = { fen: SCHOLAR, player: 'Black' as const, played_san: 'Nf6', best_san: 'g6', classification: 'blunder' as const, cp_loss: 9000, user_perspective: true };
  const ask = () => explain.coachExplain(params, 1, 'en', 'intermediate');
  beforeEach(() => {
    const after = new Chess(SCHOLAR);
    after.move('Nf6');
    engine = { [SCHOLAR]: [{ cp: 20, mate: null, pv: uci(SCHOLAR, ['g6', 'Qf3', 'Nf6']) }], [after.fen()]: [{ cp: null, mate: 1, pv: ['h5f7'] }] };
  });

  it('replaces the line the model spoiled and keeps the rest', async () => {
    llm.replies = ['1. That was a blunder.\n2. This lets the opponent checkmate at once: the queen takes the pawn on f7.\n3. After that the game is over, and you even lose a rook on a8.'];
    const r = await ask();
    expect(r.source).toBe('llm');
    expect(r.text).toMatch(/^That was a blunder\. This lets the opponent checkmate at once/);
    expect(r.text).not.toMatch(/rook/);
    // Lines the model left out are still there.
    expect(r.text).toMatch(/the pawn to g6/);
    expect(llm.prompts).toHaveLength(1);
  });

  it('still finds the right line when the model loses count', async () => {
    llm.replies = ['1. That was a blunder.\n2. Oh dear.\n3. This lets the opponent checkmate at once: the queen takes the pawn on f7.\n4. The pawn to g6 was better: it stops the checkmate threat.'];
    const r = await ask();
    expect(r.text).toContain('This lets the opponent checkmate at once');
    expect(r.text).toContain('The pawn to g6 was better: it stops the checkmate threat.');
    expect(r.text).not.toContain('Oh dear');
    // Said once, not once by the model and once by the facts.
    expect(r.text.match(/f7/g)).toHaveLength(1);
    expect(r.text.match(/g6/g)).toHaveLength(1);
  });

  it('reads numbers that all stand on one row', async () => {
    llm.replies = ['1. That was a blunder. 2. This lets the opponent checkmate at once: the queen takes the pawn on f7. 3. The pawn to g6 was better: it stops the checkmate threat.'];
    expect((await ask()).text).toMatch(/^That was a blunder\. This lets .* on f7\. The pawn to g6 was better: it stops the checkmate threat\. /);
  });

  it.each([
    'The pawn to g6 was better: it stops the checkmate threat, and your king is exposed.',
    'The pawn to g6 was better: it stops the checkmate threat and opens lines for your pieces.',
    "The pawn to g6 was better, but it doesn't stop the checkmate threat.",
    'The pawn to g6 was better: it stops the checkmate threat and frustrates your rival.',
  ])('shows its own line when the model adds something to it: %s', async (added) => {
    llm.replies = [`1. That was a blunder.\n2. This lets the opponent checkmate at once: the queen takes the pawn on f7.\n3. ${added}`];
    const { text } = await ask();
    expect(text).not.toMatch(/exposed|opens lines|doesn't|frustrates/);
    expect(text).toMatch(/Better: the pawn to g6/);
  });

  it('still gives the reason and the better move when prose loses them with a dropped sentence', async () => {
    llm.replies = ['That was a blunder. This lets the opponent checkmate at once: the queen takes the pawn on f7. The knight to c3 was better.'];
    const { text } = await ask();
    expect(text).not.toMatch(/knight to c3/);
    expect(text).toMatch(/checkmate at once.*Better: the pawn to g6/);
  });

  // Said by a small model about real positions, and once thrown away.
  it.each([
    ['1. That was not the best move, it was a mistake.', /^That was not the best move/],
    ['2. After your move the opponent can checkmate at once: the queen takes the pawn on f7.', /After your move the opponent can checkmate/],
    ["3. It's better to move the pawn to g6, it stops the checkmate threat.", /It's better to move the pawn to g6/],
    ['3. Moving the pawn to g6 would have been a much better idea.', /much better idea/],
  ])('shows a true line in other words: %s', async (row, shown) => {
    llm.replies = [`${row}\n${row.startsWith('1') ? '2' : '1'}. Hm.`];
    expect((await ask()).text).toMatch(shown);
  });

  it.each([
    ['The opponent wins a pawn.', 'You lose a pawn.', true],
    ['The opponent wins a pawn.', 'You win a pawn.', false],
    ['The opponent wins a pawn.', 'The opponent loses a pawn.', false],
    ['The opponent wins a rook, and in return you win a knight.', 'You lose a rook, and the opponent loses a knight.', true],
    ['The opponent wins a rook, and in return you win a knight.', 'You lose a rook and a knight.', false],
    ['The opponent wins a rook, and in return you win a knight.', 'The opponent wins a rook, while you lose a knight.', false],
  ])('knows who wins what: "%s" said as "%s"', (text, said, ok) => {
    const line = { kind: 'why' as const, text, scope: 'played' as const };
    const r = verify.rewriteLines(`1. ${said}`, [line], quiet(), 'en')!;
    expect(r.text).toBe(ok ? said : text);
  });

  it('knows that "from you" is not the winner in Arabic', () => {
    const text = 'هذا ما يحدث بعد ذلك: يكسب الخصم منك بيدق.';
    const r = verify.rewriteLines('1. هذا ما يحدث بعد ذلك: تكسب أنت بيدق.', [{ kind: 'next', text, scope: 'played' }], quiet(), 'ar')!;
    expect(r.text).toBe(text);
  });

  it('never has the rule of thumb rewritten', async () => {
    // Said about a real position: "a pawn will reach the last row" took the rule's place.
    llm.replies = ['1. That was a blunder. That was a blunder.\n2. This lets the opponent checkmate at once: the queen takes the pawn on f7.\n3. The pawn to g6 was better: it stops the checkmate threat.\n4. Later, a pawn will reach the last row.\n5. A pawn will be a queen.'];
    const r = await ask();
    expect(r.text).toMatch(/look at every check the opponent could give next, especially on the squares around your king\.$/);
    expect(r.text).not.toMatch(/last row|be a queen/);
    expect(r.text.match(/blunder/g)).toHaveLength(1);
    expect(llm.prompts[0]!.at(-1)!.content).not.toContain('every check the opponent could give');
  });

  it('gives the model one claim per line', async () => {
    for (const c of CASES) {
      const { script } = await answerFor(c, 'en');
      for (const l of script.filter((x) => x.kind !== 'rule' && x.kind !== 'history')) expect(l.text.trim().split(/[.!?] (?=[A-Z])/), l.text).toHaveLength(1);
    }
  });

  it('names the false sentence when it asks again', async () => {
    llm.replies = ['You lose your queen on d8. The rook on a8 is pinned.', 'That was a blunder: the queen takes on f7 with checkmate.'];
    const r = await ask();
    expect(r).toMatchObject({ source: 'llm_retry', text: 'That was a blunder: the queen takes on f7 with checkmate.' });
    expect(llm.prompts[1]!.at(-1)!.content).toContain('You lose your queen on d8.');
  });

  it('drops one false sentence without asking again', async () => {
    llm.replies = ['That was a blunder: the queen takes on f7 with checkmate. Your knight on f6 is pinned. The pawn to g6 stops that.'];
    const r = await ask();
    expect(r.source).toBe('llm');
    expect(r.text).not.toMatch(/pinned/);
    expect(r.dropped).toHaveLength(1);
  });

  it('answers from the facts when the model never does', async () => {
    llm.replies = ['', ''];
    const r = await ask();
    expect(r.source).toBe('fallback');
    expect(r.text).toMatch(/^A blunder.*checkmate at once.*the pawn to g6/s);
  });

  it('sends the model little: proved lines and no board to misread', async () => {
    llm.replies = ['1. A blunder.'];
    await ask();
    const prompt = llm.prompts[0]!.map((m) => m.content).join('\n');
    expect(prompt).not.toMatch(/your_pieces|opponent_pieces|engine_pv/);
    expect(prompt.length).toBeLessThan(5500);
  });
});

describe('free prose', () => {
  // Real sentences of a small model that read as fine because a word in them was unknown.
  const shown = (text: string, ledger = blunder(), lang: Language = 'en', said: string[] = []) => verify.keepProved(text, ledger, lang, { said }).text;

  it.each<[Language, string]>([
    ['en', 'Consider keeping your king safer by moving the pawn to g6.'],
    ['en', 'The knight on f6 feels rather lonely.'],
    ['en', 'This invites all sorts of trouble around f7.'],
    ['ru', 'Твой ход привел к немедленной угрозе, и сейчас у тебя нет возможности её нейтрализовать.'],
    ['ru', 'Теперь твоя пешка на f7 находится под шахом.'],
    ['de', 'Der Springer auf f6 steht dort etwas unglücklich.'],
  ])('is not shown when it says something of its own (%s): %s', (lang, text) => {
    const verdict = { en: 'That was a blunder.', ru: 'Это был грубый зевок.', de: 'Das war ein Patzer.' }[lang as 'en' | 'ru' | 'de'];
    expect(shown(`${verdict} ${text}`, blunder(), lang)).toBe(verdict);
  });

  it('is shown when it is general advice or says a proved move again', () => {
    for (const text of ['Before every move, check the checks your opponent has.', 'Develop your pieces.', 'The queen takes the pawn on f7 with checkmate.', 'The pawn to g6 stops that and attacks the queen.']) {
      expect(shown(text)).toBe(text);
    }
  });

  it('nobody takes a king, but castling takes it out of the middle', () => {
    const castle = quiet({ fen: QUIET.replace('w - -', 'w Q -'), bestSan: 'O-O-O', betterLine: ['O-O-O'] });
    const check = (text: string) => verify.checkText(text, castle, 'en', { scope: 'better', fixedScope: true })[0]!.ok;
    expect(check('Better: long castles, which takes the king out of the middle of the board.')).toBe(true);
    expect(wrong('The knight takes the king.', castle)).toHaveLength(1);
  });

  it('knows whose pawn falls en passant', () => {
    const fen = '4k3/8/8/3Pp3/8/8/8/4K3 w - e6 0 20';
    const ledger = ledgers.buildLedger({ fen, player: 'w', playedSan: 'Kd2', bestSan: 'dxe6', classification: 'mistake', playedLine: ['Kd2'], betterLine: ['dxe6'] });
    expect(verify.checkText('Better: the pawn takes the pawn on e6.', ledger, 'en', { scope: 'better', fixedScope: true })[0]!.ok).toBe(true);
  });
});

describe('follow-ups', () => {
  const params = { fen: SCHOLAR, player: 'Black' as const, played_san: 'Nf6', best_san: 'g6', classification: 'blunder' as const, cp_loss: 9000, user_perspective: true };
  const ask = (reply: string, text = 'Why is that bad?') => {
    const after = new Chess(SCHOLAR);
    after.move('Nf6');
    engine = { [SCHOLAR]: [{ cp: 20, mate: null, pv: uci(SCHOLAR, ['g6', 'Qf3', 'Nf6']) }], [after.fen()]: [{ cp: null, mate: 1, pv: ['h5f7'] }] };
    llm.replies = [reply, reply];
    return explain.coachFollowup(params, [{ role: 'user', text }], 1, 'en', 'intermediate', new AbortController().signal);
  };

  it('are answered with the lines the model picks, and only those', async () => {
    const text = await ask('1. It lets the opponent checkmate at once: the queen takes the pawn on f7.');
    expect(text).toBe('It lets the opponent checkmate at once: the queen takes the pawn on f7.');
  });

  it('show the proved line when the model spoils the one it picked', async () => {
    const text = await ask('1. It lets the opponent win your queen on d8.');
    expect(text).toMatch(/^This move lets the opponent checkmate at once/);
    expect(text).not.toMatch(/d8/);
  });

  it('may explain chess in general in their own words', async () => {
    expect(await ask('A fork is when one piece attacks two pieces at once.', 'What is a fork?')).toBe('A fork is when one piece attacks two pieces at once.');
  });

  it('do not show prose about a piece with a word nobody checked', async () => {
    const text = await ask('The queen takes the pawn on f7, which leaves the king paralysed.');
    expect(text).not.toMatch(/paralysed/);
    expect(text).toMatch(/checkmate at once/);
  });

  it('fall back to the facts when nothing said is proved', async () => {
    const text = await ask('Your rook on a8 is pinned, and your queen on d8 is trapped.');
    expect(text).toMatch(/checkmate at once/);
    expect(text).not.toMatch(/pinned|trapped/);
  });
});

describe('hints', () => {
  const hint = async (reply: string) => {
    engine = { [SCHOLAR]: [{ cp: 20, mate: null, pv: uci(SCHOLAR, ['g6', 'Qf3', 'Nf6']) }] };
    llm.replies = [reply, reply];
    const chunks: string[] = [];
    const r = await explain.coachHint(SCHOLAR, [], 1, 'en', 'intermediate', (t) => { chunks.push(t); });
    return { ...r, chunks };
  };

  it('arrive in one piece, after the check', async () => {
    const r = await hint('1. The opponent threatens checkmate on the next move.\nWhich square near your king is weak?');
    expect(r.chunks).toHaveLength(1);
    expect(r.source).toBe('llm');
  });

  it.each([
    ['in notation', 'Play g6, or Qe7.'],
    ['in words', 'Move your pawn to g6.'],
    ['as a capture', 'Take the pawn on e4 with your knight.'],
  ])('never give the move away %s', async (_, reply) => {
    const r = await hint(reply);
    expect(r.source).toBe('fallback');
    expect(r.chunks[0]).toMatch(/threatens checkmate/);
    expect(r.chunks[0]).not.toMatch(/g6|Qe7/);
  });

  it.each(LANGUAGES)('are never an empty bubble: no engine, no history, nothing to point at (%s)', async (lang) => {
    engine = {};
    for (const aud of ['kid', 'intermediate'] as const) {
      const chunks: string[] = [];
      // Everybody is developed and safe, and the king has castled.
      await explain.coachHint('r4rk1/ppp2ppp/8/8/8/8/PPP2PPP/R4RK1 w - - 0 15', [], 1, lang, aud, (t) => { chunks.push(t); });
      expect(chunks.join('').length).toBeGreaterThan(20);
    }
  });

  it('a retry that times out still leaves the proved lines', async () => {
    llm.answers = 1;
    const r = await hint('Play g6, or Qe7.');
    expect(r.source).toBe('fallback');
    expect(r.chunks[0]).toMatch(/threatens checkmate/);
  });

  it('no answer at all is still reported as an error', async () => {
    llm.down = true;
    await expect(hint('')).rejects.toThrow('unreachable');
  });

  it('never say something false', async () => {
    const r = await hint('Your queen on d8 is pinned. The opponent has mate in three.');
    expect(r.chunks[0]).not.toMatch(/pinned|three/);
  });
});

describe('Game Review', () => {
  const SAN = ['e4', 'e5', 'Qh5', 'Nc6', 'Bc4', 'Nf6', 'Qxf7#'];
  const CLS: Classification[] = ['book', 'book', 'inaccuracy', 'book', 'good', 'blunder', 'best'];
  const analysis = (): AnalysisResult => {
    const board = new Chess();
    const moves: AnalyzedMove[] = SAN.map((san, i) => {
      const fen_before = board.fen();
      const m = board.move(san);
      const best = i === 5 ? 'g6' : i === 2 ? 'Nf3' : san;
      return {
        ply: i + 1, san, uci: m.from + m.to, fen_before, fen_after: board.fen(), eval_before_cp: i > 5 ? 10000 : 20, eval_after_cp: i >= 5 ? 10000 : 20,
        mate_before: null, mate_after: null, best_move_uci: null, best_move_san: best, best_pv: [best], centipawn_loss: 0, classification: CLS[i]!,
      };
    });
    const m = moves[5]!;
    const half = { accuracy_white: 90, accuracy_black: 40, acpl_white: 5, acpl_black: 300 };
    return {
      depth: 16, moves, accuracy_white: 90, accuracy_black: 40, estimated_elo_white: null, estimated_elo_black: null, performance_white: null, performance_black: null,
      opening_eco: 'C20', opening_name: "King's Pawn Game: Wayward Queen Attack", phase_split: { opening: { from_ply: 1, to_ply: 7, ...half }, middlegame: null, endgame: null },
      key_moments: [{ ply: 6, side: 'black', san: m.san, fen_before: m.fen_before, classification: 'blunder', cp_loss: 9000, win_pct_delta: 50, best_san: 'g6', best_pv: ['g6'] }],
    };
  };
  const pgn = '[Result "1-0"]\n\n1. e4 e5 2. Qh5 Nc6 3. Bc4 Nf6 4. Qxf7# 1-0';
  const build = (language: Language, userColor: 'white' | 'black') => review.buildGameReview({ pgn, analysis: analysis(), language, audience: 'intermediate', userColor });
  const all = (r: Awaited<ReturnType<typeof build>>) => [r.summary, r.skill_assessment, r.opening!.prose, r.phases.opening!.prose, ...r.key_moments.map((k) => `${k.title} ${k.prose}`)].join(' ');

  it.each(LANGUAGES)('shows nothing a model invents (%s)', async (lang) => {
    engine = {};
    llm.down = true;
    const facts = await build(lang, 'black');
    expect(facts.degraded).toBe(true);
    llm.down = false;
    const F = FALSE[lang];
    const lies = [F.pin, F.mate3, F.queen, F.tempo].map((l, i) => `${i + 1}. ${l}`).join('\n');
    llm.replies = Array.from({ length: 12 }, () => lies);
    const r = await build(lang, 'black');
    expect(all(r)).toBe(all(facts));
    // The model answered, so asking again on every visit would be a waste.
    expect(r.degraded).toBeUndefined();
  });

  it('takes the warmer wording when it says the same', async () => {
    engine = {};
    llm.replies = Array.from({ length: 6 }, () => '1. You won!\n2. The game turned on move 3 (the opponent), when the knight jumped from g8 to f6, and that was a blunder.');
    const r = await build('en', 'white');
    expect(r.summary).toMatch(/^You won! The game turned on move 3 \(the opponent\), when the knight jumped/);
  });

  it('asks the model less than before: no board and one short prompt per part', async () => {
    engine = {};
    await build('en', 'black');
    expect(llm.prompts.length).toBeLessThanOrEqual(3);
    for (const p of llm.prompts) expect(p.map((m) => m.content).join('').length).toBeLessThan(5500);
  });
});
