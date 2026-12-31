import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { Chess, type Square } from 'chess.js';
import {
  HABIT_KINDS, REASON_CODES, findReasons, habitOf, lineReasons, reasonText, type Reason, type ReasonCode, type ReasonInput,
} from '../src/coach/reasons.js';
import type { EvalLine } from '../src/coach/reasons-engine.js';
import { reasonsFromLines } from '../src/coach/reasons-lines.js';
import { tellStory, winsText } from '../src/coach/story.js';
import { LANGUAGES } from '../src/types.js';

// Why was this a mistake? One real position for every cause the coach knows,
// with the engine's lines and its answers to the what-if questions recorded
// (Stockfish 16, depth 12), so the tests need no engine. The sentences were
// checked against the board by hand: a wrong reason is worse than none.

interface Fixture { input: ReasonInput; evals: Record<string, EvalLine>; reason: Partial<Reason>; text: string }
const FIXTURES = JSON.parse(readFileSync(new URL('./fixtures/coach-reasons.json', import.meta.url), 'utf8')) as Record<ReasonCode, Fixture>;

/** Answers from the recording; null for a position that was not recorded. */
const recorded = (f: Fixture) => async (positions: { fen: string; n: number }[]) =>
  positions.map(({ fen }) => (f.evals[fen] ? [f.evals[fen]!] : null));
const silent = async (positions: { fen: string }[]) => positions.map(() => null);

const reasonFor = async (code: ReasonCode): Promise<Reason> => {
  const r = (await findReasons(FIXTURES[code].input, recorded(FIXTURES[code]))).find((x) => x.code === code);
  if (!r) throw new Error(`no ${code} reason`);
  return r;
};
const evalOf = (cp: number): EvalLine => ({ cp, mate: null, pv: [] });
/** A position from moves, as the input of the detectors. */
const after = (moves: string[], rest: Omit<ReasonInput, 'fen'>): ReasonInput => {
  const c = new Chess();
  for (const m of moves) c.move(m);
  return { fen: c.fen(), ...rest };
};

describe('every cause, on a real position', () => {
  it.each([...REASON_CODES])('%s', async (code) => {
    const f = FIXTURES[code];
    const r = await reasonFor(code);
    expect(r).toMatchObject(f.reason);
    expect(reasonText(r, 'en', 'intermediate')).toBe(f.text);
  });

  it.each([...REASON_CODES])('%s: the pieces are where the reason says', async (code) => {
    const f = FIXTURES[code];
    const r = await reasonFor(code);
    // Replayed with chess.js alone, not with the detectors' own board.
    const board = new Chess(f.input.fen);
    if (r.role === 'allowed') board.move(f.input.san);
    const seen = [new Chess(board.fen())];
    for (const san of r.line) { board.move(san); seen.push(new Chess(board.fen())); }
    for (const p of [...r.pieces, ...(r.by ? [r.by] : [])]) {
      const there = [new Chess(f.input.fen), ...seen].some((b) => b.get(p.square as Square)?.type === p.type);
      expect(there, `${p.type} on ${p.square}`).toBe(true);
    }
  });
});

describe('what is not a reason', () => {
  it('a piece that is only traded is not lost', () => {
    // Exchange variation: bishop for knight, and Nxe5 gets the pawn back by Qd4.
    const input = after(['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6'], {
      san: 'Bxc6', bestSan: 'Ba4', bestPv: ['Ba4', 'Nf6', 'O-O', 'Be7'], replyPv: ['dxc6', 'Nxe5', 'Qd4', 'Nf3', 'Qxe4+', 'Qe2'], cpBefore: 40, cpAfter: 10,
    });
    expect(lineReasons(input)).toEqual([]);
  });

  it('a pawn that falls after either move does not tell them apart', () => {
    const line = ['dxc4', 'e3', 'b5'];
    const input = after(['d4', 'd5', 'c4', 'e6'], { san: 'a3', bestSan: 'h3', bestPv: ['h3', ...line], replyPv: line, cpBefore: 0, cpAfter: -60 });
    expect(lineReasons(input)).toEqual([]);
  });

  it('a pawn the engine does not count as lost is not claimed', () => {
    const input = after(['e4', 'e5'], {
      san: 'f4', bestSan: 'Nf3', bestPv: ['Nf3', 'Nc6', 'Bb5', 'a6', 'Ba4', 'Nf6', 'O-O', 'Be7'],
      replyPv: ['exf4', 'Nf3', 'g5', 'h4', 'g4', 'Ne5', 'd6', 'Nxg4'], cpBefore: 30, cpAfter: 10,
    });
    expect(lineReasons(input)).toEqual([]);
  });

  it('a quiet cause that stays when the turn is passed is dropped', async () => {
    const f = FIXTURES.king_exposed;
    // Passing would have cost just as much, so the king's cover is not why.
    const same = async (p: { fen: string }[]) => p.map(() => [evalOf(-(f.input.cpAfter ?? 0))]);
    expect((await findReasons(f.input, same)).map((r) => r.code)).not.toContain('king_exposed');
  });

  it('a move that mates, or cannot be played, has no reasons', async () => {
    const mate = after(['f3', 'e5', 'g4'], { san: 'Qh4#', bestSan: 'Qh4#' });
    expect(lineReasons(mate)).toEqual([]);
    expect(await findReasons({ ...mate, san: 'Ke4' }, silent)).toEqual([]);
  });
});

describe('the engine budget', () => {
  it('asks at most six short questions, and none when a piece or the king falls', async () => {
    for (const code of REASON_CODES) {
      let asked = 0;
      await findReasons(FIXTURES[code].input, async (p) => { asked += p.length; return recorded(FIXTURES[code])(p); });
      expect(asked, code).toBeLessThanOrEqual(6);
      if (code === 'back_rank' || code === 'hanging_piece') expect(asked, code).toBe(0);
    }
  });

  it('keeps what the lines prove when the engine fails or is out of time', async () => {
    for (const code of REASON_CODES) {
      const { input } = FIXTURES[code];
      const proved = reasonsFromLines(input).map((r) => r.code);
      for (const evaluate of [silent, async () => { throw new Error('engine died'); }]) {
        const got = (await findReasons(input, evaluate)).map((r) => r.code);
        if (proved[0]) expect(got, code).toContain(proved[0]);
      }
    }
  }, 30_000);

  it('reads stored lines fast enough for a whole history', () => {
    const inputs = REASON_CODES.map((c) => FIXTURES[c].input);
    for (const i of inputs) lineReasons(i);
    const start = process.cpuUsage().user;
    for (const i of inputs) lineReasons(i);
    // About 3 ms each; the limit leaves room for a slow machine.
    expect((process.cpuUsage().user - start) / 1000 / inputs.length).toBeLessThan(30);
  }, 30_000);
});

describe('what a line wins', () => {
  // Texts an independent reader found wrong: material was added up in the
  // middle of an exchange, or against what the engine's score says.
  const at = (fen: string, line: string, whiteCp: number) => {
    const c = new Chess(fen);
    return tellStory({ fen, line: line.split(' '), player: c.turn(), whiteCp }, 'en', 'beginner')!;
  };
  it.each([
    ['a new queen that is still there', 'rnb1kb1r/ppp4p/5np1/4q3/4p3/2N1BP2/PPP1B1PP/R2QK1NR b KQkq - 1 10', 'exf3 Bd4 fxg2 Bxe5 gxh1=Q Bb5+ Nc6 Qd4 Bg7', -299],
    ['a queen about to fall', 'r2q1rk1/1pp2ppp/p2p2n1/2bP4/4P3/2NB1P1n/PPPQ3B/2KR3R w - - 0 16', 'Bxd6 Bxd6 e5 Bxe5 Bxg6 fxg6 Rxh3 Bf4', -358],
    ['a queen taken in the last move', '2kr1r2/1p4qp/p1n1Pp1p/2p2Q2/2BpP3/8/PPP3PP/R4RK1 b - - 3 20', 'Ne5 e7+ Kb8 exf8=R Qxf8 Bd5 d3 cxd3 c4 Qxe5+ fxe5', 604],
    ['rooks and pawns still hanging', '4r2r/2p3kp/p1pq1p2/2b5/2Q4B/7P/PPP2PP1/4RRK1 w - - 5 18', 'Bg3 Qd4 Qxa6 Qb4 Rxe8 Rxe8 Qxc6', 417],
    ['a line that ends in the middle of checks', '4r2r/2p3kp/p1pq1p2/2b5/2Q4B/7P/PPP2PP1/4RRK1 w - - 5 18', 'Qg4+ Kh6 Bg3 Rxe1 Bf4+ Qxf4 Qxf4+ Kg7 Qg3+ Kf8 Rxe1', 549],
  ])('says nothing about %s', (_what, fen, line, cp) => {
    const s = at(fen, line, cp);
    expect(s.result).toBe('');
    expect(s.gain).toEqual({ w: 0, b: 0 });
    // The board can still show the moves.
    expect(s.moves.length).toBeGreaterThanOrEqual(6);
  });

  it.each([
    ['r2qkb1r/ppp1n1pb/2np3p/7P/4pN2/1PN5/PBPQ1PP1/2KR1B1R b kq - 1 13', 'Bf5 Qe1 Qd7 Nxe4 O-O-O Nc5 Qe8 Nce6 Rd7 f3 Kb8', 318, 'the opponent wins a pawn'],
    ['r1bq1rk1/4bppp/1npp1n2/p3p3/NP1PP3/3BBN2/PP3PPP/R2Q1RK1 b - - 0 12', 'axb4 Nxb6 Qxb6 dxe5 c5 exf6 Bxf6 e5 dxe5 Nd2', 407, 'the opponent wins a knight, and in return you win 2 pawns'],
    ['r1bq1rk1/4bppp/1npp1n2/p3p3/NP1PP3/3BBN2/PP3PPP/R2Q1RK1 b - - 0 12', 'Ng4 Bd2 axb4 Nxb6 Qxb6 h3 Nf6 dxe5 dxe5 Nxe5 Ba6', 82, 'the pieces are traded evenly'],
    ['4r1k1/p1p1q2n/1p1b2p1/3p1pPp/1P1B1P1P/2PQ2K1/P3NP2/4R3 w - - 0 29', 'c4 Nxg5 cxd5 Ne4+ Kh3 Bxb4 Rg1 Kh7 Qb3 Bc5 Bxc5 Nxc5', -164, 'the opponent wins a pawn'],
  ])('reads on until the exchange is over: %s', (fen, line, cp, result) => {
    const s = at(fen, line, cp);
    expect(s.result).toBe(result);
    // Replayed without the coach's own board: no check, and as many moves as it needs.
    const c = new Chess(fen);
    for (const m of s.moves) c.move(m.san);
    expect(c.inCheck()).toBe(false);
  });

  it('calls a queen for a rook and a knight a trade, in every language', () => {
    const words = LANGUAGES.map((l) => winsText(['q'], ['r', 'n'], 'opponent', 'you', l, 'beginner'));
    expect(words[LANGUAGES.indexOf('en')]).toBe('it is a trade: a queen for a rook and a knight');
    expect(new Set(words).size).toBe(LANGUAGES.length);
    expect(winsText(['q'], ['n'], 'opponent', 'you', 'en', 'beginner')).toBe('the opponent wins a queen, and in return you win a knight');
  });

  it('points only at pieces the player can see', () => {
    // Rxd3 takes a black queen that has just taken on d3: "the rook on d1 takes
    // the queen on d3" would be a riddle.
    const input: ReasonInput = {
      fen: '4r1k1/p1p1q2n/1p1b2p1/3p1pPp/1P1B1P1P/2PQ2K1/P3NP2/4R3 w - - 0 29', san: 'c4', bestSan: 'Be3', cpBefore: 94, cpAfter: -180,
      bestPv: ['Be3', 'Qe4', 'Rd1', 'Qxd3', 'Rxd3', 'Nf8', 'Rxd5'], replyPv: ['Nxg5', 'cxd5', 'Ne4+', 'Kh3', 'Bxb4', 'Rg1', 'Kh7'],
    };
    for (const r of lineReasons(input)) {
      expect(reasonText(r, 'en', 'beginner')).not.toMatch(/takes the queen on d3|rook on d1/);
      if (!r.how?.falls) continue;
      const c = new Chess(input.fen);
      if (r.role === 'allowed') c.move(input.san);
      c.move(r.line[0]!);
      expect(c.get(r.how.falls.target.square)?.type).toBe(r.how.falls.target.type);
    }
  });
});

describe('how a win starts', () => {
  const text = (input: ReasonInput, role: 'allowed' | 'missed') => lineReasons(input).filter((r) => r.role === role).map((r) => reasonText(r, 'en', 'beginner')).join(' | ');

  it('shows the next capture, not a threat by a piece that is taken back', () => {
    // Qxd8+ Kxd8: the queen on d8 threatens nothing. Nxf7+ is what decides.
    const said = text({
      fen: 'rnbqkb1r/ppp2ppp/5n2/4N3/4P3/8/PPP2PPP/RNBQKB1R b KQkq - 0 5', san: 'Nxe4', bestSan: 'Qxd1+', cpBefore: 10, cpAfter: -483,
      bestPv: ['Qxd1+', 'Kxd1', 'Nxe4', 'Be3', 'f6', 'Nf3', 'Nc6', 'Bd3'], replyPv: ['Qxd8+', 'Kxd8', 'Nxf7+', 'Ke8', 'Nxh8', 'Bb4+', 'Nd2', 'Nd7'],
    }, 'allowed');
    expect(said).toContain('the knight on e5 takes the pawn on f7');
    expect(said).not.toContain('threatens');
  });

  it('says what comes of a check that wins a queen', () => {
    // Both moves take on g2, so "takes back on g2" is not what was missed.
    const input: ReasonInput = {
      fen: '8/5R2/1p6/8/1P6/3K3k/6R1/7q b - - 0 50', san: 'Qxg2', bestSan: 'Kxg2', cpBefore: 410, cpAfter: -609,
      bestPv: ['Kxg2', 'Rg7+', 'Kf3', 'Kc4', 'Qd1', 'Rf7+', 'Ke4', 'Re7+', 'Kf4'], replyPv: ['Rh7+', 'Kg4', 'Rg7+', 'Kf5', 'Rxg2', 'Ke5', 'Rg5+', 'Kd6'],
    };
    expect(text(input, 'missed')).toBe('');
    expect(text(input, 'allowed')).toBe('After this move, the rook on f7 goes to h7 with check. In the end the opponent wins a queen, and in return you win a rook.');
  });

  it('does not leave a piece that is taken back looking lost', () => {
    const said = text({
      fen: '8/pr3k1p/6p1/3R1p2/2N4P/8/P4nPK/8 w - - 0 31', san: 'Nd6+', bestSan: 'Rxf5+', cpBefore: -35, cpAfter: -207,
      bestPv: ['Rxf5+', 'gxf5', 'Nd6+', 'Ke6', 'Nxb7', 'f4', 'Kg1', 'Nd1'], replyPv: ['Ke6', 'Rd2', 'Rb4', 'g3', 'Ne4', 'Nxe4', 'fxe4', 'Rc2'],
    }, 'missed');
    expect(said).toContain('In the end you win a pawn.');
    expect(said).not.toContain('threatens');
  });
});

describe('habits', () => {
  it('puts every cause in a group the season plan knows', async () => {
    for (const code of REASON_CODES) expect(HABIT_KINDS).toContain(habitOf(await reasonFor(code)));
  });

  it('files an old threat under "missed what the opponent wanted"', async () => {
    const fork = await reasonFor('fork');
    expect(habitOf({ ...fork, role: 'allowed', standing: true })).toBe('missed_opponent_threat');
    expect(habitOf({ ...fork, role: 'allowed', standing: false })).toBe('allowed_tactic');
    expect(habitOf({ ...fork, role: 'missed' })).toBe('missed_fork');
    // The first move of the line decides: taking something, or attacking it.
    expect(habitOf(await reasonFor('hanging_piece'))).toBe('missed_capture');
    expect(habitOf(await reasonFor('missed_threat'))).toBe('missed_attack');
    const mate = await reasonFor('mate');
    expect(habitOf({ ...mate, role: 'missed' })).toBe('missed_mate');
    expect(habitOf({ ...mate, role: 'allowed', standing: false })).toBe('allowed_mate');
    // An old mate threat is still a mate that was let through.
    expect(habitOf({ ...mate, role: 'allowed', standing: true })).toBe('allowed_mate');
    // A piece that was attacked and left there asks for other advice.
    expect(habitOf(await reasonFor('ignored_threat'))).toBe('left_attacked');
  });
});

describe('the sentence', () => {
  it('is complete in every language, for every reader and side', async () => {
    for (const code of REASON_CODES) {
      const r = await reasonFor(code);
      for (const lang of LANGUAGES) {
        for (const aud of ['kid', 'beginner', 'intermediate'] as const) {
          for (const view of ['you', 'opponent', 'color'] as const) {
            const text = reasonText(r, lang, aud, view);
            expect(text, `${code} ${lang}`).toMatch(/\.$/);
            expect(text, `${code} ${lang}`).not.toMatch(/undefined|null|NaN|\[object|TODO| {2}| [.,]|\(\)|\.\./);
            // The squares are the proof, so no language may drop one.
            const squares = new Set(reasonText(r, 'en', aud, view).match(/\b[a-h][1-8]\b/g));
            for (const s of squares) expect(text, `${code} ${lang}`).toContain(s);
          }
        }
      }
    }
  });

  it('keeps book terms away from children and beginners', async () => {
    const fork = await reasonFor('fork');
    expect(reasonText(fork, 'en', 'intermediate')).toContain('(fork)');
    for (const aud of ['kid', 'beginner'] as const) expect(reasonText(fork, 'en', aud)).not.toContain('fork');
  });

  it('says who wins, from the side of the reader', async () => {
    const skewer = await reasonFor('skewer');
    expect(reasonText(skewer, 'en', 'beginner', 'you')).toContain('the opponent wins a rook');
    expect(reasonText(skewer, 'en', 'beginner', 'opponent')).toContain('you win a rook');
    expect(reasonText(skewer, 'en', 'beginner', 'color')).toMatch(/(White|Black) wins a rook/);
  });
});
