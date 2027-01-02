import { describe, expect, it } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Chess } from 'chess.js';
import { LANGUAGES, type Language } from '../src/types.js';

// Who wins what, and through which capture: whenever material tells the two
// moves apart the text has to say so. Lines are from Stockfish 16, cut short;
// the positions are from public games.

process.env.DB_PATH = join(mkdtempSync(join(tmpdir(), 'patzer-balance-')), 'coach.db');
const { balanceOf, harvest, lineReasons, meritsOfBoth } = await import('../src/coach/reasons.js');
const coaching = await import('../src/coach/coaching.js');

const moves = (s: string): string[] => s.split(' ');
interface Case { fen: string; san: string; reply: string; best: string; cp: [number, number]; cls: string }

const FORCED: Case = { // Rf8+ and Rf3+ win the queen for a rook and a bishop
  fen: 'r5k1/pppq2p1/7p/3pP3/3P2b1/2PQ4/P4K2/R3R3 w - - 0 29', san: 'Rg1', cls: 'mistake', cp: [-60, -207],
  reply: 'Rf8+ Kg3 Rf3+ Qxf3 Bxf3 Kxf3 Qc6 Rac1 h5 Rce1 Qxc3+ Re3 Qxd4 e6 Qf6+ Ke2', best: 'Kg1 Bf5 e6 Bxe6 Re5 Rf8 Rf1 Rxf1+ Qxf1 Qe8 a4 Qf7 Qe2 Bf5 a5',
};
const QUEEN: Case = {
  fen: '5k2/p3rq1p/8/5N1p/b1PQ4/5P2/KB6/8 w - - 15 39', san: 'Qh8+', cls: 'mistake', cp: [528, 303],
  reply: 'Qg8 Qf6+ Qf7 Nxe7 h4 Qxh4 Qxf3 Qf6+ Qxf6 Bxf6 Bd1 Nc6 Kf7 Bh4 Ke6 Ka3', best: 'Nd6 Bb3+ Ka3 Bxc4 Nxf7 Bxf7 Qh8+ Bg8 Bc3 h4 Qf6+ Ke8 Qc6+ Kf8 Qd6 Bf7',
};
const SAME: Case = { // both moves win a pawn
  fen: '1r6/1pR1nkpp/p3N3/4Pp2/5P2/1P4P1/1P5P/6K1 w - - 6 30', san: 'Ng5+', cls: 'inaccuracy', cp: [455, 317],
  reply: 'Ke8 Nxh7 Kd8 Rc3 Ke8 Kf1 Rd8 Ke1 Rd4 Ng5 Rb4 Rd3', best: 'Nxg7 Kf8 Ne6+ Ke8 Kg2 b6 Kh3 h6 Ra7 Kf7 Nd4 Ke8',
};
const PAWNS: Case = {
  fen: '3k4/pp6/2b4n/3ppp2/8/N1P4P/PP4P1/3R2K1 w - - 1 25', san: 'Nc2', cls: 'inaccuracy', cp: [442, 309],
  reply: 'Ke7 Nb4 Ke6 g3 Nf7 h4 Nd6 h5 Nc4 Nxc6 bxc6 b4 Nb2 Rb1 Na4 b5', best: 'Nc4 e4 Ne3 Ke7 Nxd5+ Bxd5 Rxd5 Ke6 Rb5 f4 Rb4 Ke5 Rxb7 Nf5 Rb8 Kf6',
};
const EVEN: Case = { // a bishop for a knight on f3
  fen: 'rn5r/pbppkppp/1p6/2P5/8/2N1BN2/PPP3PP/2KR1B1n b - - 3 11', san: 'Bxf3', cls: 'inaccuracy', cp: [-172, -296],
  reply: 'gxf3 Re8 f4 Kf8 Bg1 Nc6 Bg2 Re6 Nb5 Nf2 Bxf2 Rae8 Rxd7', best: 'Re8 Bb5 Kd8 Kd2 Na6 cxb6 axb6 Rxh1 Nc5 a4 Ba6 Nd4 Bxb5 axb5 f6',
};

const balance = (c: Case) => balanceOf({ fen: c.fen, played: [c.san, ...moves(c.reply)], best: moves(c.best), cpBefore: c.cp[0], cpAfter: c.cp[1] });
const uci = (fen: string, line: string[]) => { const g = new Chess(fen); return line.map((s) => { const m = g.move(s); return m.from + m.to + (m.promotion ?? ''); }); };

/** The whole answer without a model; the engine knows only these two lines. */
async function told(c: Case, lang: Language = 'en'): Promise<string> {
  const g = new Chess(c.fen);
  g.move(c.san);
  const known: Record<string, unknown> = {
    [c.fen]: [{ pv: uci(c.fen, moves(c.best)), cp: c.cp[0], mate: null, depth: 16 }],
    [g.fen()]: [{ pv: uci(g.fen(), moves(c.reply)), cp: -c.cp[1], mate: null, depth: 16 }],
  };
  coaching.setCoachEngine(async (fen: string) => (known[fen] ?? null) as never);
  const r = await coaching.explainCoaching({
    fen: c.fen, played_san: c.san, best_san: moves(c.best)[0]!, best_pv: moves(c.best), reply_pv: moves(c.reply), classification: c.cls as never, userId: 1, ownMove: true,
  } as never, lang, 'beginner');
  return coaching.fallbackText(r.facts, lang);
}

describe('what the two lines really differ by', () => {
  it('does not call a temporary pawn gain final when the line recovers it', () => {
    const result = balance({
      fen: 'r3r1k1/1pb2ppp/p1n1qn2/3pp3/P7/BPNP2P1/2P2PBP/R2QR1K1 b - - 4 17',
      san: 'Qf5', cls: 'miss', cp: [154, -117],
      reply: 'Nxd5 Nxd5 Bxd5 Qd7 c4 Bd6 Bxd6 Qxd6 Qf3 Qc7 Bxc6 bxc6 b4 Rad8 Reb1 h6 b5 cxb5 axb5',
      best: 'Ba5 b4 Nxb4 Ne2 Nc6 c3 d4 Bb2 Rad8 Rf1 dxc3 Bxc3 Bxc3 Nxc3 Nb4 Ne4 Nxe4 Bxe4 f5 Bxb7 e4 Rb1',
    });
    expect(result).toMatchObject({ role: 'allowed', victim: { square: 'd5' } });
  });

  it('finds the queen that falls after the played move, and what is given for it', () => {
    expect(balance(FORCED)).toMatchObject({ role: 'allowed', winner: 'b', by: { type: 'b', square: 'g4' }, victim: { type: 'q', square: 'f3' }, won: ['q', 'p', 'p'] });
    expect(balance(FORCED)!.paid!.sort()).toEqual(['b', 'r']);
  });

  it('names the piece that is won, not the one that is swapped on the same square', () => {
    // Nxd5+ Bxd5 Rxd5: the pawn is the profit, the bishop goes for the knight.
    expect(balance(PAWNS)).toMatchObject({ role: 'missed', victim: { type: 'p', square: 'd5' }, by: { type: 'n' } });
  });

  it('says nothing when both lines win the same, or when the score knows of no difference', () => {
    expect(balance(SAME)).toBeNull();
    expect(balance({ ...FORCED, cp: [-60, -70] })).toBeNull();
  });

  it('does not count a capture at the very end of a line that breaks off', () => {
    expect(balance({ ...SAME, best: `${SAME.best} Rxa6` })).toBeNull();
  });

  it('follows a threat to the capture', () => {
    expect(harvest(QUEEN.fen, moves(QUEEN.best), (s) => s === 'f7')).toMatchObject({ by: { type: 'n', square: 'd6' }, victim: { type: 'q', square: 'f7' }, at: 4 });
    expect(harvest(QUEEN.fen, moves(QUEEN.best), (s) => s === 'e7')).toBeNull();
  });
});

describe('the text says who wins what, and how', () => {
  it('after the played move', async () => {
    const text = await told(FORCED);
    expect(text).toContain('the bishop on g4 takes the queen on f3');
    expect(text).toContain('the opponent wins a queen and 2 pawns, and in return you win a rook and a bishop');
  });

  it('after the better move: not only that the queen is attacked', async () => {
    const text = await told(QUEEN);
    expect(text).toContain('attacks the queen on f7');
    expect(text).toContain('the knight on d6 takes the queen on f7');
  });

  it('the capture comes before the count, and each is said once', async () => {
    const text = await told(PAWNS);
    expect(text.indexOf('takes the pawn on d5')).toBeGreaterThan(0);
    expect(text.indexOf('In the end you win 2 pawns')).toBeGreaterThan(text.indexOf('takes the pawn on d5'));
    expect(text.split('takes the pawn on d5')).toHaveLength(2);
  });

  it('in all nine languages', async () => {
    const all = new Set<string>();
    for (const lang of LANGUAGES) {
      const text = await told(QUEEN, lang);
      expect(text.split('f7').length, lang).toBeGreaterThan(2);
      expect(text, lang).not.toMatch(/undefined|\.\.|null/);
      all.add(text);
    }
    expect(all.size).toBe(LANGUAGES.length);
  });
});

describe('what is lost where the played move captured', () => {
  it.each([
    // Knight takes pawn, queen takes knight.
    ['', ['p']],
    // With a pawn taken back later and hanging at the end, nobody can say.
    [' e5 fxe5 Qb6 Qxb6 axb6 Bd3', undefined],
  ])('is counted against what the move took%s', (rest, paid) => {
    const [r] = lineReasons({
      fen: 'r1bqkb1r/pppppppp/2n5/8/3PN3/8/PPP2PPP/R1BQKBNR b KQkq - 0 4', san: 'Nxd4', bestSan: 'd5', cpBefore: -375, cpAfter: -602,
      replyPv: moves(`Qxd4 d5 Ng3 c6 Be2 f6 f4 h5 h4${rest}`), bestPv: moves('d5 Ng3 h5 Bb5 e5 dxe5 d4 Bxc6+ bxc6 N3e2 Qd5 Nf3 Qa5+ Kf1'),
    });
    expect(r).toMatchObject({ code: 'bad_capture', ...(paid ? { paid, won: ['n'] } : {}) });
    if (!paid) expect(r!.won).toBeUndefined();
  });

  it('an even swap has not cost more than it brought in', () => {
    const codes = lineReasons({ fen: EVEN.fen, san: EVEN.san, bestSan: 'Re8', cpBefore: -172, cpAfter: -296, replyPv: moves(EVEN.reply), bestPv: moves(EVEN.best) }).map((r) => r.code);
    expect(codes).not.toContain('bad_capture');
  });
});

describe('what the better move protects and opens', () => {
  const better = (fen: string, san: string, reply: string, best: string) => meritsOfBoth({ fen, san, reply: moves(reply), best: moves(best) }).better;

  it('names the pawn that falls after the played move', () => {
    const list = better('r4rk1/1ppqppbp/p2p2p1/P2P4/8/2n1BN2/P1Q1BPPP/R4RK1 w - - 0 14', 'Bd4', 'Bxd4 Nxd4 Nxd5 Rfb1 e5 Nf3 c6 Rb3 Qc7 Rab1', 'Bc4 c6 dxc6 Qxc6 Bb3 Qb5 Rae1 Rac8');
    expect(list.find((m) => m.kind === 'guards' || m.kind === 'saves')?.pieces[0]).toEqual({ type: 'p', square: 'd5' });
  });

  it('a check in between does not count as protecting the rook', () => {
    const list = better('rn2k1nr/p1pp1ppp/1p2p3/8/3P3q/1P3B2/P1PQ1R2/RNB1K3 b Qkq - 0 12', 'Qh1+', 'Bxh1 d5 Qg5 Ne7 Qxg7', 'Nc6 Na3 d5 Bb2 Qh6 c4');
    expect(list.find((m) => m.kind === 'saves')?.pieces[0]).toEqual({ type: 'r', square: 'a8' });
  });

  it('a piece that lands on a file, or a pawn lost there, does not open it', () => {
    const knight = better('rr1q2k1/5ppp/2p1p3/P2p4/3PnQ2/1NP5/P4PPP/RR4K1 w - - 3 18', 'f3', 'Nxc3 Rb2 Rxa5 Qd2 Na4', 'Nc5 Nxc3 Rxb8 Qxb8 Qxb8+ Rxb8 Kf1 Ra8 Rc1');
    const rook = better('2r3k1/p1pr1pp1/2R4p/8/PP6/4P2P/5PP1/2R3K1 b - - 0 25', 'f5', 'b5 h5 R1c5 f4 exf4', 'Re8 Rxc7 Rxc7 Rxc7 Re4 Rxa7');
    expect([...knight, ...rook].filter((m) => m.kind === 'clears')).toEqual([]);
  });
});
