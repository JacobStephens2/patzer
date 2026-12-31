import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { AnalysisEngine } from '../src/chess/engine.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Chess, type Square } from 'chess.js';
import { betterText, findReasons, lineReasons, reasonText, type Reason, type ReasonInput } from '../src/coach/reasons.js';
import { carries, lossOf, shareOf } from '../src/coach/reasons-share.js';
import { believable } from '../src/coach/reasons-board.js';
import { candidates, sceneOf } from '../src/coach/reasons-position.js';
import { LANGUAGES } from '../src/types.js';

// A sentence can be true of the board and still miss what cost the game. These
// are real moves where a small remark used to lead while a queen, a rook or a
// new queen decided it. Lines are Stockfish 16 at depth 16.

const dir = mkdtempSync(join(tmpdir(), 'patzer-importance-'));
process.env.DB_PATH = join(dir, 'coach.db');
type Coaching = typeof import('../src/coach/coaching.js');
let coaching: Coaching;
// Loaded only now: the database opens on import, and must not be the real one.
beforeAll(async () => { coaching = await import('../src/coach/coaching.js'); });
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const silent = async (positions: { fen: string }[]) => positions.map(() => null);
const game = (fen: string, san: string, best: string, reply: string, cpBefore: number, cpAfter: number): ReasonInput & { bestPv: string[]; replyPv: string[]; bestSan: string } => {
  const bestPv = best.split(' ');
  return { fen, san, bestSan: bestPv[0]!, bestPv, replyPv: reply.split(' '), cpBefore, cpAfter };
};
const LOOSE_QUEEN = game('r3k2r/2q2ppp/p1pbpn2/3p1b2/3P4/2N1PQ2/PP2BPPP/R1B1K2R w KQkq - 2 12', 'h3',
  'g3 h5 Qg2 e5 h3 Rb8 Bxa6 O-O O-O Qd7 Be2 Rfe8', 'Be4 Nxe4 dxe4 Qxf6 Bb4+ Bd2 Bxd2+ Kxd2 gxf6 Kc2 a5', -159, -565);
const GUARD = game('rnb1r3/1pp2kpp/8/1pb5/2p3n1/2N5/PPP2PPP/R1B1RK2 b - - 5 14', 'Rxe1+',
  'Nxh2+ Kg1 Nf3+ gxf3 Rxe1+ Kh2 Bxf2 Kg2 Bc5 Nd5 Ra6 Be3 Rxe3 Nxe3 Bxe3', 'Kxe1 Bxf2+ Kf1 Bb6 Nd5 Be6 Nxb6 cxb6 Kg1 Na6 h3 Nf6 Kh1 Bd5 Kh2', 1025, 699);
const SKEWER = game('5rk1/3b1pp1/4p2p/8/8/2R5/rPP2PPP/2K4R w - - 0 24', 'Rd3',
  'Re1 Bb5 Re4 Ra1+ Kd2 Rd8+ Ke3 g5 Kf3 Kg7 Rc7 Kg6 Rb4 Be8 h4 Re1', 'Ra1+ Kd2 Rxh1 Rxd7 Rxh2 Ke3 Rxg2 b4 Rg1 c4 Re1+ Kd2 Rb1 Rb7 Rc8 Kc2 Rh1', -438, -555);
const RUNNER = game('8/p4p2/5k1p/2Kp1p2/2p1b3/r1r1R3/8/8 w - - 0 48', 'Rxc3',
  'Re2 Rcb3 Kd6 Ra6+ Kd7 c3 Rh2 Ke5 Ke7 c2 Re2 d4 Kf8 d3 Re1 Rb7', 'Rxc3 Kb5 Ra3 Kc5 Rb3 Kc6 c3 Kd7 c2 Kc8 c1=Q+ Kd8 Rb1 Kd7 Rb8', -1986, -9880);
const SAME_PAWNS = game('8/pp3r2/2pkp3/P5R1/1P1P2P1/1r6/3R2K1/8 w - - 1 42', 'd5',
  'a6 bxa6 Rg8 Rxb4 Rd8+ Kc7 Re8 Rg7 Kg3 a5 Rxe6 a4 Kf3 Rf7+ Kg3 a3 Rc2 Kb7', 'cxd5 Rg8 Rf4 Re2 Rbxb4 Kg3 a6 Re1 Rfd4 Rg6 Re4', -57, -236);
const FASTER_MATE = game('1r4q1/1bR1bk2/pn2p2Q/1p1pP3/1P1P4/P4N2/4NPPP/5RK1 w - - 7 22', 'Ng5+',
  'Qf6+ Ke8 Qxe7#', 'Ke8 Nxe6 Na8 Qh5+ Qf7 Qh8+ Qf8 Nxf8 Nxc7 Ng6+ Kd7 Qxb8 Kc6 Rc1+ Kb6', 9980, 1167);

describe('the share of the loss a reason accounts for', () => {
  const reason = (r: Partial<Reason>): Reason => ({ code: 'passive_piece', role: 'allowed', pieces: [], squares: [], line: [], gain: 0, proof: 'line', mover: 'w', ...r });

  it('is all of it for mate, and what the pieces are worth for material', () => {
    expect(shareOf(reason({ code: 'mate', gain: 100 }), { cpBefore: 50, cpAfter: -10000 })).toBe(1);
    expect(shareOf(reason({ code: 'material', gain: 3 }), { cpBefore: 0, cpAfter: -400 })).toBe(1);
    expect(shareOf(reason({ code: 'pawn', gain: 1 }), { cpBefore: 0, cpAfter: -400 })).toBeCloseTo(0.25);
  });

  it('is small for a quiet remark next to a big loss, whatever the engine measured', () => {
    const passive = reason({ share: 1 });
    expect(carries(passive, { cpBefore: 0, cpAfter: -60 })).toBe(true);
    expect(carries(passive, { cpBefore: 0, cpAfter: -300 })).toBe(false);
  });

  it('goes by the class of the move when the short search saw less', () => {
    expect(lossOf({ cpBefore: -442, cpAfter: -480, atLeast: 200 })).toBe(200);
    expect(carries(reason({}), { cpBefore: -442, cpAfter: -480, atLeast: 200 })).toBe(false);
  });

  it('is unknown without scores, and then nothing is held back', () => {
    expect(shareOf(reason({}), { cpBefore: null, cpAfter: -300 })).toBeNull();
    expect(carries(reason({}), { cpBefore: null, cpAfter: -300 })).toBe(true);
  });
});

describe('what decides the game leads', () => {
  const lead = async (input: ReasonInput) => (await findReasons(input, silent))[0]!;

  it('names the queen that falls, not the pawn missed on the way', async () => {
    const r = await lead(LOOSE_QUEEN);
    expect(reasonText(r, 'en', 'beginner')).toBe(
      'After this move, the bishop on f5 can go to e4, and that threatens the queen on f3. In the end the opponent wins a queen, and in return you win a bishop.');
    // The bishop really attacks the queen from e4.
    const c = new Chess(LOOSE_QUEEN.fen);
    c.move('h3'); c.move('Be4');
    expect(c.attackers('f3' as Square, 'b')).toContain('e4');
  });

  it('names a skewer behind a check', async () => {
    expect(await lead(SKEWER)).toMatchObject({ code: 'skewer', role: 'allowed', won: ['r', 'p', 'p'], paid: ['b'] });
  });

  it('finds it as well when the scores have gone flat', async () => {
    // Close to lost, four pawns of material move the score by hardly one.
    expect(await lead({ ...SKEWER, cpBefore: -500, cpAfter: -558 })).toMatchObject({ code: 'skewer' });
  });

  it('says that a pawn promotes, not that a pawn falls', async () => {
    const r = await lead(RUNNER);
    expect(r).toMatchObject({ code: 'promotion', role: 'allowed' });
    expect(reasonText(r, 'en', 'beginner')).toContain('the pawn on c4 gets through to c1 and turns into a queen');
  });

  it('says why a check wins a rook, in every language', async () => {
    const r = await lead(GUARD);
    expect(r).toMatchObject({ code: 'overloaded_defender', role: 'missed', forced: true });
    expect(betterText(r, 'the knight takes the pawn on h2', 'en', 'beginner')).toContain(
      'the knight on g4 goes to h2 with check, and the king on f1 has to stop guarding the rook on e1');
    for (const lang of LANGUAGES) for (const square of ['h2', 'f1', 'e1']) expect(betterText(r, 'Nxh2+', lang, 'beginner')).toContain(square);
    // Once the king has stepped away, nothing guards e1.
    const c = new Chess(GUARD.fen);
    c.move('Nxh2+'); c.move('Kg1');
    expect(c.attackers('e1' as Square, 'w')).toEqual([]);
  });

  it('does not charge the move with pawns that fall after the best one too', () => {
    const [r] = lineReasons(SAME_PAWNS);
    expect(r).toMatchObject({ role: 'allowed', pieces: [{ type: 'p', square: 'd5' }] });
    expect(r!.won).toBeUndefined();
    expect(reasonText(r!, 'en', 'beginner')).toBe('After this move, the pawn on c6 can take the pawn on d5.');
  });

  it('does not make a mate out of captures the engine never played', () => {
    // The stored line stops while a queen hangs; finishing it by hand is not proof of mate.
    const input = game('2rr2k1/p4pp1/1p2pn1p/1P6/3P1q2/P1pQ1P2/B4PK1/R4R2 w - - 0 24', 'Rfd1',
      'Qe3 Rxd4 Rad1 Qxe3 fxe3 Ra4', 'Qg5+ Kh1 c2 Re1 Nh5 Qf1 Rxd4 Qg2 Qh4+ Qh2', -592, -731);
    expect(lineReasons(input).map((r) => r.code)).not.toContain('mate');
  });

  it('drops a quiet remark rather than let it stand for a blunder', async () => {
    const input = game('r4Bk1/1pp2pp1/p2p3p/4p3/2P1Pn2/2NP1B1q/PP3P2/R2Q1RK1 b - - 0 16', 'Rxf8',
      'Re8 Ne2 Re6 Ng3 Rg6 c5 Kxf8 cxd6 cxd6 Qc2 h5 Qc7', 'Nd5 Re8 Nxf4 exf4 Bg2 Qh4 Qf3 Re6 Qh3 Qxh3 Bxh3 Rg6+', -442, -526);
    expect(await findReasons({ ...input, atLeast: 200 }, silent)).toEqual([]);
  });
});

describe('what sounds like a cause and is none', () => {
  // Found by reading sixty unseen games against the board.
  it.each([
    ['a king move nobody forced, moves later', 'lost_castling', game('r4rk1/2p2ppp/p1p1q3/1p1nP3/3P4/P2Q3P/1BP2PP1/R3K2R w KQ - 0 17', 'c4',
      'O-O f6 Rae1 f5 f4 Nb6 Rf3 a5 Kh2 Qa2 Qb3+ Qxb3 cxb3', 'bxc4 Qxc4 Qg6 Kf1 Nf4 g3 Rab8 gxf4 Rxb2 Re1 Qf5 Rh2 Rd2 Qxc6 Rxd4', 8, -137)],
    ['a pawn move that is played to chase a bishop', 'escape_square', game('r2qk2r/ppp2p1p/2p2n2/2b1p1p1/4P1b1/2N2N2/PPPP1PPP/R1BQR1K1 w kq - 0 8', 'b3',
      'h3 Bxf3 Qxf3 Rg8 Qf5 Qe7 Ne2 Nd7 c3 O-O-O b4 Bd6 d3 c5 b5', 'Bh5 Ne2 Bxf3 gxf3 Nh5 Bb2 Qf6 Bxe5 Bxf2+ Kxf2 Qxe5 Kg1 O-O-O d4 Qg7 Qd3', 34, -123)],
    ['a pawn that can still be taken when it gets there', 'passed_pawn', game('r1b2rk1/p1q1n1pp/1p2pp2/8/2PP4/1P3N1P/2QB1PP1/R3R1K1 w - - 1 21', 'Bb4',
      'Qe4 Bd7 d5 e5 Bb4 Qd8 Nh4 g5 Nf3 a5 Ba3 Re8', 'Re8 Qe4 Nc6 Ba3 Bb7 Qg4 Qf7 Re3 Rad8 Rae1 h5 Qh4 Ba8 Bb2 Ne7 Rxe6 Bxf3 gxf3 Nf5 Rxe8+ Rxe8 Rxe8+ Qxe8 Qe4', 142, 85)],
  ] as const)('%s', (_what, code, input) => {
    expect(candidates(sceneOf(input)!).map((c) => c.reason.code)).not.toContain(code);
  });

  it('a rook and a knight more with a score of three pawns', () => {
    expect(believable(300, 0, 8)).toBe(false);
    expect(believable(300, 0, 3)).toBe(true);
  });
});

describe('the engine budget for an explanation', () => {
  const input = {
    fen: new Chess().fen(), played_san: 'a3', best_san: 'e4', classification: 'inaccuracy' as const, userId: 2, ownMove: false,
  };
  const session = async () => {
    const factory = await import('../src/chess/engine.js');
    const search = vi.fn<AnalysisEngine['evaluateMulti']>(async () => ({
      cp: 20, mate: null, depth: 12, pv: [], bestMoveUci: null, candidates: [{ cp: 20, mate: null, pv: [], multipv: 1 }],
    }));
    const quit = vi.fn(async () => {});
    const create = vi.spyOn(factory, 'createAnalysisEngine').mockReturnValue({
      kind: 'local', start: async () => {}, setOption: async () => {}, newGame: async () => {}, evaluateMulti: search, quit,
    });
    return { create, search, quit };
  };
  const explain = () => coaching.explainCoaching(input, 'en', 'beginner');

  it('reuses positions across batches and closes the engine once', async () => {
    const { create, search, quit } = await session();
    try {
      const c = await explain();
      const queries = search.mock.calls.map(([fen, , n]) => [fen, n].join(' '));
      expect(queries.length).toBeGreaterThan(2);
      expect(new Set(queries).size).toBe(queries.length);
      expect(create).toHaveBeenCalledOnce();
      expect(quit).toHaveBeenCalledOnce();
      expect(c.eval_before_cp).toBe(20);
    } finally {
      create.mockRestore();
    }
  });

  it.each(['expiry', 'rejection'])('keeps completed evaluations and closes the engine on %s', async (end) => {
    const { create, search, quit } = await session();
    vi.useFakeTimers();
    try {
      search.mockImplementationOnce(async () => {
        await new Promise<void>((resolve) => setTimeout(resolve, 5000));
        return { cp: 50, mate: null, depth: 12, pv: [], bestMoveUci: null, candidates: [{ cp: 50, mate: null, pv: [], multipv: 1 }] };
      }).mockImplementationOnce(async () => {
        if (end === 'rejection') throw new Error('engine stopped');
        return new Promise<never>(() => {});
      });
      const pending = explain();
      await vi.advanceTimersByTimeAsync(6000);
      expect(await pending).toMatchObject({ eval_before_cp: 50, eval_after_cp: null });
      expect(search).toHaveBeenCalledTimes(2);
      expect(quit).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
      create.mockRestore();
    }
  });
});

describe('the explanation around it', () => {
  /** The coach's answer with the scores of a game and an engine that only knows its two positions. */
  const coach = async (g: ReturnType<typeof game>, classification: 'inaccuracy' | 'mistake' | 'blunder' | 'miss', lang: (typeof LANGUAGES)[number] = 'en') => {
    const c = new Chess(g.fen);
    const uci = (fen: string, line: string[]) => { const b = new Chess(fen); return line.map((s) => { const m = b.move(s); return m.from + m.to + (m.promotion ?? ''); }); };
    c.move(g.san);
    const known: Record<string, { cp: number | null; mate: number | null; pv: string[] }[]> = {
      [g.fen]: [{ cp: g.cpBefore!, mate: null, pv: uci(g.fen, g.bestPv) }], [c.fen()]: [{ cp: -g.cpAfter!, mate: null, pv: uci(c.fen(), g.replyPv) }],
    };
    const prev = coaching.setCoachEngine(async (fen: string) => known[fen] ?? null);
    try {
      return (await coaching.explainCoaching({
        fen: g.fen, played_san: g.san, best_san: g.bestSan, best_pv: g.bestPv, reply_pv: g.replyPv, classification, userId: 991, ownMove: true,
      }, lang, 'beginner')).facts;
    } finally {
      coaching.setCoachEngine(prev);
    }
  };

  it('does not credit a developing move with a rook its other bishop could already take', async () => {
    const g = game('rnbq1rk1/ppp4p/6p1/5p2/1P1bp3/P3N1P1/2PBBP1P/R2Q1RK1 b - - 2 15',
      'Bxa1', 'Be6 Rb1 Nc6 Nc4 b5 Na5 Nxa5 bxa5 a6 c3 Bg7 Qc2 Qd5 Rfd1 Qc6 c4 Bxc4 Bxc4+ Qxc4',
      'Bc4+ Rf7 Qxa1 Nd7 Bxf7+ Kxf7 Qa2+ Kg7 Bc3+ Nf6 Rd1 Qe7 Nd5 Be6 Nxe7 Bxa2 Rd7 Kf7 Rxc7', 153, -177);
    const text = JSON.stringify((await coach(g, 'miss')).why);
    expect(text).not.toContain('bishop on d4 threatens to take the rook on a1');
  });

  it('counts the bishop taken later in the same line when giving the final balance', async () => {
    const g = game('r1bq2k1/2p2ppp/p7/1p1nr3/1P1N4/P2P4/B1P2PPP/R2Q1RK1 b - - 0 15', 'c6',
      'Bb7 Qd2 Qf6 Bxd5 Bxd5 c3 Rg5 f3 h6 Rae1 a5 Nxb5 axb4 cxb4',
      'Nxc6 Be6 Nxd8 Rxd8 Qd2 Nf6 c4 Re4 c5 Rdd4 c6 Bxa2', 0, -490);
    const c = await coach(g, 'blunder');
    expect(JSON.stringify(c.why)).not.toContain('a queen and a pawn, and in return you win a knight');
  });

  it('does not teach a trade of equal pieces when a queen and two rooks are taken on d4', async () => {
    const g = game('3r1bk1/p4ppp/1p2q3/8/1P3R1P/P1Q1P1P1/3r1P2/4R1K1 w - - 1 31', 'Rd4',
      'Rc1 g6 Kg2 Qd5+ e4 Qe6 Qc7 Bh6', 'R8xd4 Qxd4 Rxd4 exd4 Qxe1+ Kg2 Qe4+ Kg1 Qxd4 Kf1', -700, -750);
    const c = await coach(g, 'inaccuracy');
    expect(JSON.stringify(c.why)).not.toContain('pieces of equal value');
  });

  it('says that a lost position was already lost', async () => {
    for (const lang of LANGUAGES) expect((await coach(SKEWER, 'inaccuracy', lang)).why).toContain(coaching.phrases(lang).alreadyLost);
    expect((await coach(LOOSE_QUEEN, 'blunder')).why).not.toContain(coaching.phrases('en').alreadyLost);
  });

  it('does not call a slower win a missed win', async () => {
    const f = await coach(FASTER_MATE, 'miss');
    expect(f.verdict).toBe(coaching.phrases('en').stillWinning);
    expect(f.why).toEqual([expect.stringContaining('leads to checkmate in 2 moves')]);
  });

  it('adds no pawn count to a promotion', async () => {
    const f = await coach(RUNNER, 'inaccuracy');
    expect(f.if_played).toBeNull();
    expect(JSON.stringify(f)).not.toContain('wins a pawn');
  });

  it('counts the same loss in both lines against neither', async () => {
    const f = await coach(SAME_PAWNS, 'mistake');
    expect(JSON.stringify(f.why)).toContain('the pawn on c6 can take the pawn on d5');
  });

  it('says when a cause is only a part of it', async () => {
    const f = await coach({ ...SAME_PAWNS, cpAfter: -457 }, 'blunder');
    expect((f.why as string[])[0]).toBe(coaching.phrases('en').partOnly);
  });

  it('has the new sentences in every language', () => {
    for (const key of ['partOnly', 'alreadyLost', 'stillWinning', 'noOneCause'] as const) {
      expect(new Set(LANGUAGES.map((l) => coaching.phrases(l)[key])).size).toBe(LANGUAGES.length);
    }
  });
});
