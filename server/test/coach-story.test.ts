import { describe, expect, it } from 'vitest';
import { netCaptures, tellStory } from '../src/coach/story.js';
import type { Language } from '../src/types.js';

// Positions from a real game whose review said "your rook was left unprotected
// and the opponent won material" about a plain rook trade.
const TRADE = 'r3rk2/1pq2pp1/p1n2b1p/3p4/2pP2b1/P1P2NN1/1PQ2PPP/RB2R1K1 w - - 7 19';

describe('tellStory', () => {
  it('does not count a knight promotion as a replacement for a lost queen', () => {
    const fen = '7k/1P6/8/8/8/5r2/Q7/6K1 w - - 0 30';
    const story = tellStory({ fen, line: ['b8=N', 'Ra3', 'Nc6', 'Rxa2', 'Kf1'], player: 'w' }, 'en', 'beginner')!;
    expect(story.result).toBe('the opponent wins a queen and a pawn, and in return you win a knight');
    expect(story.gain).toEqual({ w: -7, b: 7 });
  });

  it('calls a rook trade a trade', () => {
    const s = tellStory({ fen: TRADE, line: ['Rxe8+', 'Rxe8', 'Qh7'], player: 'w' }, 'en', 'beginner')!;
    expect(s.result).toBe('the pieces are traded evenly');
    expect(s.gain).toEqual({ w: 0, b: 0 });
    expect(s.moves.map((m) => m.who)).toEqual(['you', 'the opponent', 'you']);
  });

  it('does not stop in the middle of a trade', () => {
    // Cut off after the first capture, nothing certain can be said.
    const cut = tellStory({ fen: TRADE, line: ['Rxe8+'], player: 'w' }, 'en', 'beginner')!;
    expect(cut.result).toBe('');
    expect(cut.gain).toEqual({ w: 0, b: 0 });
    const s = tellStory({ fen: TRADE, line: ['Rxe8+', 'Rxe8', 'Qh7', 'Bxf3'], player: 'w' }, 'en', 'beginner')!;
    expect(s.moves).toHaveLength(3);
  });

  it('says which piece is lost, from either side', () => {
    const fen = '4k3/8/8/3p4/8/4N3/8/4K3 w - - 0 1';
    const line = ['Nc4', 'dxc4', 'Kd2'];
    expect(tellStory({ fen, line, player: 'w' }, 'bg', 'beginner')!.result).toBe('противникът ти взема кон');
    expect(tellStory({ fen, line, player: 'b' }, 'en', 'beginner')!.result).toBe('you win a knight');
    expect(tellStory({ fen, line, player: null }, 'en', 'beginner')!.result).toBe('Black wins a knight');
  });

  it('knows a move that takes back is the second half of a trade', () => {
    const before = '8/kpq3p1/p6p/2Q2Nb1/2pP4/P1P2P2/1P3P1P/4R1K1 b - - 0 30';
    const fen = '8/kp4p1/p6p/2q2Nb1/2pP4/P1P2P2/1P3P1P/4R1K1 w - - 0 31';
    // Nxg7 takes the last loose pawn: only then is it certain who has what.
    const line = ['dxc5', 'Kb8', 'Nxg7'];
    expect(tellStory({ fen, line, player: 'w' }, 'en', 'beginner')!.result).toBe('you win a queen and a pawn');
    expect(tellStory({ fen, line, player: 'w', previous: { fen: before, san: 'Qxc5' } }, 'en', 'beginner')!.result).toBe('you win a pawn');
  });

  it('ends with the checkmate when there is one', () => {
    const fen = 'r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 4';
    const s = tellStory({ fen, line: ['Qxf7#'], player: 'b' }, 'en', 'beginner')!;
    expect(s.result).toBe('the opponent gives checkmate');
    expect(s.gain.b).toBeLessThan(0);
  });

  it('counts a fresh queen that is taken as the pawn it was', () => {
    // The pawn takes the rook on h1, turns into a queen and is taken back.
    const fen = 'rn2k2r/pbpp3p/1p2p3/1P3p2/P1PP1P2/2N1PN2/3KBqp1/R6R w kq - 0 16';
    const s = tellStory({ fen, line: ['d5', 'gxh1=Q', 'Rxh1', 'a5', 'Rh6'], player: 'w' }, 'en', 'beginner')!;
    expect(s.result).toBe('the opponent wins a rook, and in return you win a pawn');
    expect(s.gain.w).toBe(-4);
  });

  it('has words for every language, and says where it leaves the player', () => {
    for (const lang of ['en', 'bg', 'es', 'de', 'ru', 'fr', 'uk', 'ar', 'fa'] as Language[]) {
      const s = tellStory({ fen: TRADE, line: ['Rxe8+', 'Rxe8', 'Qh7'], player: 'w', playerCp: 0 }, lang, 'beginner')!;
      expect(s.result).toContain('; ');
      expect(s.result).not.toMatch(/undefined|null/);
    }
  });
});

describe('netCaptures', () => {
  it('cancels like for like, and a bishop for a knight', () => {
    expect(netCaptures(['r', 'n', 'p'], ['r', 'b'])).toEqual([['p'], []]);
    expect(netCaptures(['r'], ['b', 'p'])).toEqual([['r'], ['b', 'p']]);
  });
});
