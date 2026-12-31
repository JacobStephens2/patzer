import { describe, expect, it } from 'vitest';
import { Chess, type Square } from 'chess.js';
import { Board, playLine } from '../src/coach/reasons-board.js';
import { barred, meritsOf, meritsOfBoth, type Merit } from '../src/coach/reasons-merit.js';
import { alsoText, findReasons, moveWithMerits, soonText, type ReasonInput } from '../src/coach/reasons.js';
import { tellStory } from '../src/coach/story.js';
import { LANGUAGES } from '../src/types.js';

// What the better move does that the played one does not. Lines are from
// Stockfish 16, cut short; the positions are from public games.

const moves = (s: string): string[] => s.split(' ');
const both = (fen: string, san: string, reply: string, best: string) => meritsOfBoth({ fen, san, reply: moves(reply), best: moves(best) });
const kinds = (l: Merit[]) => l.map((m) => m.kind);
const find = (l: Merit[], kind: Merit['kind']) => l.find((m) => m.kind === kind);

describe('what makes an attack work', () => {
  it('shows the second target behind a quiet queen move even when a queen trade follows', () => {
    const fen = 'rnbqk2r/1p2ppb1/p4n1p/3p2p1/3N4/P1P1P1B1/1P3PPP/RN1QKB1R b KQkq - 0 9';
    const { better } = both(fen, 'e6', 'Nd2 O-O Be2 Qb6', 'Qb6 Qb3 Qxb3 Nxb3');
    expect(better[0]).toMatchObject({ kind: 'hits', pieces: [{ type: 'p', square: 'b2' }] });
  });

  it('does not credit the bishop for a discovered rook check', () => {
    const fen = '4k3/8/8/8/8/5B2/7P/3R3K w - - 0 30';
    const { better } = both(fen, 'h3', 'Kf7', 'Bd5 Kd8 Be6+');
    expect(kinds(better)).not.toContain('checkNext');
  });

  it('excludes a mating threat the same reply creates in both lines', () => {
    const fen = 'r1bqk1nr/pppp1ppp/2n5/2b1p3/4P3/2N5/PPPP1PPP/R1BQKBNR w KQkq - 4 4';
    const { answer } = both(fen, 'a3', 'Qh4 g3', 'h3 Qh4 g3');
    expect(kinds(answer)).not.toContain('threatMate');
  });

  it('shows the checking square the queen reaches after a quiet move', () => {
    const fen = 'r1b1k2r/pppp1ppp/2n5/4q1B1/2PN1Pn1/2P5/P3P1PP/R2QKB1R b KQkq - 0 11';
    const { better } = both(fen, 'Qa5', 'Qd2 Nxd4 Qxd4', 'Qe3 Qd3 Qf2+ Kd2');
    expect(find(better, 'checkNext')).toMatchObject({ squares: ['f2'] });
  });

  it('puts the mating threat ahead of the pawn attacked by the queen', () => {
    const fen = 'r5nN/ppp2Qp1/3p3p/1k6/NbB1P3/7b/P2P1PqP/R1B1KR2 b Q - 8 16';
    const { answer } = both(fen, 'Kxa4', 'Qd5 Qxf1+ Bxf1', 'Kc6 Qd5+ Kd7');
    expect(answer[0]?.kind).toBe('threatMate');
  });

  it('names the pin when a second piece attacks a knight pinned to its king', () => {
    const fen = '4k3/4n3/8/8/8/8/8/2B1R1K1 w - - 0 1';
    const { better } = both(fen, 'Kh2', 'Kd7', 'Bg5 Kd7');
    expect(better[0]).toMatchObject({ kind: 'pinned', pieces: [{ square: 'e7' }, { square: 'e8' }] });
  });
});

describe('active endgame pieces', () => {
  it('points out the king supporting its own pawn advance', () => {
    const fen = '8/8/6k1/8/2P5/2K5/8/8 w - - 1 40';
    const { better } = both(fen, 'Kb2', 'Kf5', 'Kd4 Kf5 c5');
    expect(find(better, 'guards')).toMatchObject({ pieces: [{ type: 'p', square: 'c4' }] });
  });

  it('explains which attacked pawn needs the king beside it', () => {
    const fen = '1R6/1P6/3k1ppp/8/4P3/1r4PP/4K3/8 w - - 5 49';
    const { better } = both(fen, 'Kd2', 'Kc6 Rg8 Kxb7 Rxg6 h5 Ke2 Kc7 Rxf6 Rxg3', 'Kf2 h5 h4 Kc7 Rf8 Rb6');
    expect(better[0]).toMatchObject({ kind: 'saves', pieces: [{ type: 'p', square: 'g3' }] });
  });

  it('names the rank a rook cuts off when the other line lets the king through', () => {
    const fen = '6k1/8/2R4P/4p3/1p6/8/8/7K w - - 1 39';
    const { better } = both(fen, 'Re6', 'b3 Rb6 Kh7', 'Rc7 e4 Rb7');
    expect(better[0]).toMatchObject({ kind: 'cuts', pieces: [{ type: 'k', square: 'g8' }], squares: ['h7'] });
  });
});

describe('what the better move stops', () => {
  it('names the bishop the queen would defend against the knight jump', () => {
    const fen = 'r3r1k1/pppq1pbp/4bnp1/8/2P5/2NPB3/PP2BPPP/R2Q1RK1 w - - 2 13';
    const { better } = both(fen, 'Rb1', 'Ng4 Bf4 Rad8 Qd2 h6 h3', 'Qd2 a6 d4 Rad8 Rad1');
    expect(better[0]).toMatchObject({ kind: 'guards', pieces: [{ type: 'b', square: 'e3' }] });
  });

  const GAME = 'r2q1rk1/1b2bppp/p1p2n2/3ppP2/4P3/2NB2R1/PPP3PP/R1BQ3K b - - 1 14';

  it('names the move that no longer works', () => {
    const { better } = both(GAME, 'dxe4', 'Bh6 g6 Bxf8', 'Kh8 Qe2 h6 Bd2 Re8');
    expect(find(better, 'bars')).toMatchObject({ pieces: [{ type: 'b', square: 'c1' }], squares: ['h6'] });
    // On h6 the bishop would now simply be taken.
    const c = new Chess(GAME);
    c.move('Kh8'); c.move('Bh6');
    expect(c.moves()).toContain('gxh6');
  });

  it('says nothing when the opponent plays that move all the same', () => {
    const a = playLine(GAME, moves('dxe4 Bh6 g6 Bxf8'), 8);
    const b = playLine(GAME, moves('Kh8 Bh6 gxh6'), 8);
    expect(barred(a, b, [])).toEqual([]);
  });

  it('does not call a check a way to stop something for good', () => {
    // After Bxc6+ the knight cannot go to e7, but only for that one move.
    const check = 'r1b1kbnr/1p3ppp/pqn1p3/1BppP3/P2P4/5N2/1PP2PPP/RNBQK2R w KQkq - 0 7';
    const [a, b] = [playLine(check, moves('Be2 cxd4 O-O Nge7'), 4), playLine(check, moves('Bxc6+ bxc6'), 4)];
    expect([a.length, b[0]!.check]).toEqual([4, true]);
    expect(barred(a, b, [])).toEqual([]);
  });
});

describe('what a move does', () => {
  it('leaves a rook without a safe square', () => {
    const fen = '1r1q1rk1/p1p2ppp/b1pp1n2/4p1B1/2P1P3/8/PrPN1PPP/R2QR1K1 w - - 0 12';
    const line = playLine(fen, moves('Nb3 Bxc4 Qc1 Bxb3 Qxb2'), 8);
    if (!line.length) throw new Error('not a legal line');
    expect(find(meritsOf(line), 'cages')?.pieces[0]).toEqual({ type: 'r', square: 'b2' });
    expect(new Board(line[0]!.after).safeMoves('b2' as Square)).toEqual([]);
  });

  it('is not said when the played move does it too', () => {
    const fen = 'r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3';
    // Both moves bring a new piece into the game.
    expect(kinds(both(fen, 'Nc3', 'Nf6 Bb5', 'Bc4 Nf6 d3').better)).not.toContain('develops');
  });

  it('does not count a piece that is taken back as an attacker', () => {
    const fen = 'r2qkb1r/1p4pp/p1n1pn2/2pp1b2/3P4/2PB1N2/PP3PPP/RNBQ1RK1 w kq - 0 10';
    const line = playLine(fen, moves('Bxf5 exf5 Bg5 Be7 Bxf6 Bxf6 Re1+'), 8);
    expect(kinds(meritsOf(line))).not.toContain('hits');
    // The recapture opens the file the king still stands on.
    expect(find(meritsOf(line), 'clears')?.squares[0]?.[0]).toBe('e');
  });

  it('gets ready to castle when the played move gives that up', () => {
    const fen = 'r2q1rk1/3n1ppp/2b1pn2/p1bp2B1/P7/2N1P1P1/4NP1P/R2QKB1R w KQ - 0 14';
    expect(find(both(fen, 'Rg1', 'h6 Bxf6 Qxf6 Bg2', 'Bg2 h6 Bxf6 Nxf6 O-O').better, 'readies')).toBeTruthy();
    expect(find(both(fen, 'Bh3', 'h6 Bxf6 Nxf6 O-O', 'Bg2 h6 Bxf6 Nxf6 O-O').better, 'readies')).toBeUndefined();
  });

  it('says "e impide" in Spanish, not "y impide"', () => {
    const m: Merit = { kind: 'bars', pieces: [{ type: 'n', square: 'e4' }], squares: ['f2'], weight: 60 };
    expect(moveWithMerits('M', true, [m], 'es', 'beginner')).toMatch(/^M e impide /);
  });

  it('shows the retreat as one reply even when the piece has other safe squares', () => {
    const fen = 'r2qk2r/bpp2ppp/p1np1n2/4p3/1PB1P1b1/P1NP1N2/2P2PPP/R1BQ1RK1 w kq - 1 9';
    const { better } = both(fen, 'Be3', 'Nd4 Rb1', 'h3 Bh5 Bg5');
    const idea = find(better, 'kicks')!;
    expect(moveWithMerits('h3', false, [idea], 'en', 'beginner')).toContain('in this line');
  });

  it('is a whole sentence in every language', () => {
    const pieces: Merit['pieces'] = [{ type: 'n', square: 'g5' }, { type: 'q', square: 'd8' }];
    const all: Merit['kind'][] = ['fork', 'cages', 'kicks', 'hits', 'pins', 'saves', 'flees', 'guards', 'bars', 'pulls', 'strips', 'aims', 'eyes', 'uncastles', 'readies', 'free', 'storms', 'room', 'chases',
      'presses', 'offers', 'castles', 'develops', 'clears', 'heads', 'seventh', 'file', 'outpost', 'nears', 'walks', 'runs', 'center', 'space', 'more', 'contests', 'pinned', 'threatMate', 'cuts', 'checkNext'];
    for (const lang of LANGUAGES) for (const kind of all) {
      const m: Merit = { kind, pieces, squares: ['e6'], weight: 50 };
      for (const text of [moveWithMerits('M', false, [m], lang, 'beginner'), moveWithMerits('M', true, [m], lang, 'beginner'), alsoText(m, lang, 'beginner')]) {
        expect(text, `${lang} ${kind}`).not.toMatch(/undefined|NaN|\[object| {2}/);
        expect(text.length, `${lang} ${kind}`).toBeGreaterThan(8);
      }
    }
  });
});

describe('a pawn that falls a few moves on', () => {
  const fen = '6n1/1p1k1p2/p4Pp1/2pPp1Pp/3qP2P/P4K2/NP3Q2/8 b - - 5 34';
  const best = moves('Qd1+ Kg3 Qg4+ Kh2 Qxe4 Nc3 Qg4 a4 b6 Qg3 Qd4 Kg2 Kd6 Kh3 Kd7');
  const played = moves('Qc4 Nc3 Qd3+ Kg2 Kd6 Qe2 Qd4 Kf3 Qg1 Qf2 Qh1+ Ke3 Qc1+ Kd3 b5');

  it('is told of the line that wins it, and not of the other', () => {
    expect(soonText(fen, best, played, 0, 'en', 'beginner')).toBe('A few moves later, the queen on g4 takes the pawn on e4.');
    expect(soonText(fen, played, best, 0, 'en', 'beginner')).toBeNull();
    for (const lang of LANGUAGES) for (const square of ['g4', 'e4']) expect(soonText(fen, best, played, 0, lang, 'beginner')).toContain(square);
  });
});

describe('reasons that were not true', () => {
  it('does not claim forced mate from a shallow extension of a non-mating evaluation', async () => {
    const input = {
      fen: '1r6/1pp5/p1n2qk1/5rb1/3PQ3/1P4P1/PB3PK1/7R w - - 1 29', san: 'f4', bestSan: 'g4',
      replyPv: moves('Kf7 Rh7+ Kg8 Rh5 Rd8 b4 Ne7 Qe2 Qc6+ d5 Qxd5+ Kf2 Bf6 Bxf6 Rxh5 Qxe7'),
      bestPv: moves('g4 Ne7 f4 Bh4 Ba3 Kf7'), cpBefore: -460, cpAfter: -530,
    };
    const c = new Chess(input.fen);
    for (const m of [input.san, ...input.replyPv]) c.move(m);
    let continued = false;
    const extended = await findReasons(input, async (queries) => queries.map(({ fen }) => {
      if (fen !== c.fen()) return null;
      continued = true;
      return [{ cp: null, mate: 2, pv: ['h5h2', 'f2e3', 'd5d3'] }];
    }));
    expect(continued).toBe(true);
    expect(extended.map((r) => r.code)).not.toContain('mate');
  });

  it('does not call a different recapture a rescue when either move removes the attacker', () => {
    const fen = 'r3kb1r/2p4p/p2pP3/1p2p1q1/1Pn1P1pP/P1N2pP1/2PB1P2/R3K2R w KQkq - 0 21';
    const { better } = both(fen, 'Bxg5', 'c6 a4 d5', 'hxg5 c6 a4 bxa4 Rxa4 Be7');
    expect(kinds(better)).not.toContain('saves');
  });

  it('does not credit an absolutely pinned bishop with a defense it cannot make', () => {
    const fen = 'k3r3/8/8/6p1/3B1P2/8/8/4K3 w - - 0 1';
    const { better } = both(fen, 'Kd1', 'gxf4', 'Be3 Kb7 Kd2');
    const board = new Chess(fen);
    board.move('Be3');
    board.move('gxf4');
    expect(board.moves()).not.toContain('Bxf4');
    expect(kinds(better)).not.toContain('guards');
  });

  it('accounts for a countercapture on a different square before calling a bishop free', () => {
    const fen = '8/p2kp2Q/2p1bp1n/8/1q1PP3/8/1B1P1PPP/4KB1R b K - 0 18';
    const { better } = both(fen, 'Bg8', 'Qxh6 Qxb2', 'Qxb2 Qxh6 Qb1+ Ke2 Bc4+ Kf3 Bxf1 Qe3 f5 h3 Be2+ Kxe2 Qxh1 d5');
    expect(kinds(better)).not.toContain('free');
  });

  it('does not credit the better move with the same rook threat the played move makes', async () => {
    const fen = '7r/1k6/8/8/8/8/6K1/R7 b - - 2 15';
    const input = { fen, san: 'Rh1', bestSan: 'Ra8', bestPv: ['Ra8'], cpBefore: 20, cpAfter: -100 };
    const reasons = await findReasons(input, async (qs) => qs.map(({ fen }) =>
      new Chess(fen).get('a8')?.type === 'r' ? [{ cp: 440, mate: null, pv: ['a8a1'] }] : null));
    expect(reasons.map((r) => r.code)).not.toContain('missed_threat');
  });

  const lead = async (input: ReasonInput) => findReasons(input, async (p) => p.map(() => null));

  it('does not call it an even trade when a pawn went first', async () => {
    const reasons = await lead({
      fen: 'r4rk1/2qbbppp/p2ppn2/1p6/2B1PB2/P1N2N2/1PP2PPP/R2QR1K1 b - - 0 15', san: 'Qxc4', bestSan: 'bxc4',
      bestPv: moves('bxc4 e5 Ne8 exd6 Bxd6 Ne5 Bc6 Bg3 Qb7 Nxc6 Qxc6 Qf3'), replyPv: moves('Bxd6 Bxd6 Qxd6 Qc8 Rad1 Rd8 Ne5 a5'), cpBefore: -17, cpAfter: -176,
    });
    expect(reasons.map((r) => r.code)).not.toContain('bad_trade');
  });

  it('does not call a queen trapped because its king is in check', async () => {
    const reasons = await lead({
      fen: 'r7/5p1k/1p1R3p/pP2pP1r/PqP1Pp2/5P2/5Q2/3R2K1 w - - 3 44', san: 'Qxb6', bestSan: 'Rg6',
      bestPv: moves('Rg6 Qb3 Qe2 fxg6 f6 Kh8'), replyPv: moves('Rg8+ Rg6 Qb3 Rf1 fxg6 f6 Rg5+ Kh2 Qxc4'), cpBefore: -395, cpAfter: -553,
    });
    expect(reasons.map((r) => r.code)).not.toContain('trapped_piece');
  });

  it('knows a rook and a pawn for two pieces when it sees them', () => {
    const story = tellStory({
      fen: 'r1bqk2r/pppp1pp1/2n4p/2b1p3/P1B1P1n1/2PP1N2/1P3PPP/RNBQ1RK1 b kq - 0 7', line: moves('Bxf2+ Rxf2 Nxf2 Kxf2 O-O Be3 d6 Kg1 Kh8 Bf2 f5 a5'), player: 'b', whiteCp: 191,
    }, 'en', 'beginner');
    expect(story).toMatchObject({ uneven: true, result: 'it is a trade: a rook and a pawn for a bishop and a knight' });
  });
});
