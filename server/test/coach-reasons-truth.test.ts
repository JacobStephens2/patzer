import { describe, expect, it } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Chess, type Color, type PieceSymbol } from 'chess.js';
import { LANGUAGES, type Language } from '../src/types.js';

// Statements the Coach made without a model that were not true, found by
// readers on public games (#27). Each position keeps its two Stockfish lines.

process.env.DB_PATH = join(mkdtempSync(join(tmpdir(), 'patzer-truth-')), 'coach.db');
const { lineReasons, balanceOf } = await import('../src/coach/reasons.js');
const { meritsOf } = await import('../src/coach/reasons-merit.js');
const { candidates, sceneOf } = await import('../src/coach/reasons-position.js');
const { playLine } = await import('../src/coach/reasons-board.js');
const { tellStory, winsText } = await import('../src/coach/story.js');
const { TAILS } = await import('../src/coach/reasons-tails.js');
const coaching = await import('../src/coach/coaching.js');

interface Case { fen: string; san: string; reply: string; best: string; cp: [number, number]; cls: string; replyOn?: string; bestOn?: string }
const CASES = {
  'y194-15': {
    fen: 'r1bqkb1r/pp3pp1/2n1pn1p/3p2B1/2PN4/2N3P1/PP2PP1P/R2QKB1R w KQkq - 0 8', san: 'cxd5', cls: 'blunder', cp: [-24, -285],
    reply: 'Nxd4 Bxf6 Qxf6 Bg2 e5 O-O Qa6 e3 Nf5 Rc1 Be7 d6 Bxd6',
    best: 'Be3 Ne5 cxd5 Nxd5 Nf3 Nxf3+ exf3 Nxe3 Bb5+ Ke7 fxe3 Qxd1+ Rxd1 g5 h3 Bg7 Ke2 a6 Bd3',
  },
  'y52-36': {
    fen: 'r6r/1N2kppp/2n1pn2/p1q5/1p3B2/1Pp1P3/4BPPP/R2Q1RK1 b - - 0 18', san: 'Qb6', cls: 'mistake', cp: [-346, -639],
    reply: 'Qd6+ Ke8 Nxa5 Ne4 Qxc6+ Qxc6 Nxc6 Rc8 Bb5 c2 Nxb4+ Ke7 Nc6+ Rxc6 Bxc6 Nc3 Ra7+ Kf6 Bf3 Nd5 Bg3 Rc8 Rc1',
    best: 'Qd5 Bd6+ Kd7 Bf3 Qxd1 Rfxd1 Rhc8 Bg3+ Nd5 e4 c2 exd5 cxd1=R+ Rxd1 exd5 Rxd5+ Ke7 Bd6+ Kf6',
  },
  'y153-14': {
    fen: 'r2qk2r/ppp2ppp/2npbn2/2b1p3/1P2P3/2NP1N2/P1P1BPPP/R1BQ1RK1 b kq - 0 7', san: 'Bb6', cls: 'miss', cp: [167, 30],
    reply: 'a3 a6 Na4 Ba7 Be3 b5 Nb2 Bxe3 fxe3 O-O Qc1 a5 c3 h6 d4',
    best: 'Bxb4 Bb2 O-O d4 Bxc3 Bxc3 Nxe4 Bb2 exd4 Nxd4 Bd7 Bd3 Nc5 Bxh7+ Kxh7 Nxc6 Bxc6',
  },
  'y65-47': {
    fen: 'r4r1k/1pp5/p2pqn1N/6p1/2PQP2p/PP6/2P2P2/2KR3R w - - 1 24', san: 'f3', cls: 'miss', cp: [260, 48],
    reply: 'Qe5 Qxe5 dxe5 Rhg1 Kh7 Nf5 Rg8 c5 Rae8 b4 Re6 Rg2 b6 Rdg1 bxc5 bxc5',
    best: 'f4 Qxe4 fxg5 Qxd4 Rxd4 Nd7 Nf5 Rxf5 Rdxh4+ Kg7 Rh7+ Kg6 Rxd7 Rc5 Rhh7 b5 Rdg7+ Kf5 Rxc7',
  },
  'y121-31': {
    fen: '5rk1/p1p2ppp/3p4/4q3/2pp2nb/1P1P3N/P1P2PPP/RN1K3R w - - 2 16', san: 'Rf1', cls: 'inaccuracy', cp: [-710, -818],
    reply: 'Re8 Kc1 cxd3 cxd3 Qf5 Nd2 Qxd3 Nf4 Qc3+ Kb1 Qxd2 Rc1',
    best: 'Nd2 cxd3 cxd3 Bxf2 Nxf2 Nxf2+ Kc2 Qe2 Raf1 Nxd3 Rd1 Nb4+ Kc1 Nxa2+ Kb1 d5',
  },
  'y89-25': {
    fen: 'r1bq1rk1/1pp3pp/p2b4/3np1N1/N2nPp2/3P4/PPPB1PPP/R2QK2R w KQ - 0 13', san: 'Qh5', cls: 'inaccuracy', cp: [-503, -709],
    reply: 'Nxc2+ Kf1 Nf6 Qd1 Nxa1 Nc3 Bc5 Be1 Qd6 Nf3 Be6',
    best: 'Nxh7 Kxh7 exd5 Qg5 Nc3 Qxg2 Qh5+ Kg8 O-O-O Qh3 Qxh3 Bxh3 Ne4 Be7',
  },
  'y26-47': {
    fen: '4rrk1/1p4p1/p1n4p/3p1pq1/1P6/P4P2/1B1b1N1P/3R1K2 w - - 4 24', san: 'Bd4', cls: 'inaccuracy', cp: [-1126, -9900],
    reply: 'Nxd4 h4 Qf4 Kg2 Qxf3+ Kg1 Be3 Rd2 Bxd2 Nd3 Re1+ Kh2 Re2+ Kg1',
    best: 'a4 Qf4 b5 Qxf3 Rxd2 Re6 bxc6 Rfe8 Rd1 Re2',
  },
  'y178-38': {
    fen: '4rBk1/p2q1pbp/bn4p1/2pP4/4N3/5N2/PP3PPP/1R1QR1K1 b - - 0 19', san: 'Bxf8', cls: 'inaccuracy', cp: [-507, -765],
    reply: 'Nf6+ Kg7 Nxe8+ Kh8 d6 Qf5 Qb3 Kg8 Rbd1 c4 Qc3 Bb7 Nf6+ Qxf6 Qxf6 Nd7 Qd8 Bxf3 gxf3',
    best: 'Rxf8 Nxc5 Qc8 Nxa6 Qxa6 Qb3 Nc4 h3 Nxb2 d6 Qxd6 Re2 Nd3',
  },
  'y87-26': {
    fen: 'r2qk1nr/3np1b1/2p2pbp/pp4p1/2pPP2P/P1N2NP1/1P1B1PB1/R2QR1K1 b kq - 0 13', san: 'e6', cls: 'inaccuracy', cp: [-111, -207],
    reply: 'e5 Bf5 exf6 Ngxf6 hxg5 Ng4 gxh6 Bxh6 Ne4 Ndf6 Nc5 Qd6 a4 b4 Rc1 Nxf2 Kxf2 O-O-O',
    best: 'e5 d5 Ne7 dxc6 Nc5 Be3 Nd3 Nxb5 Nxc6 Qc2 Nxe1 Qxc4 Qd7 Rxe1 Bf7 Qc5 Bf8 Qc2 Rc8 Qa4',
  },
  'y186-49': {
    fen: '2r3k1/2r2pp1/ppP1p1bp/4R3/P7/6P1/5PBP/2R3K1 w - - 1 25', san: 'a5', cls: 'mistake', cp: [-10, -150],
    reply: 'b5 f4 Kf8 g4 Rd8 h4 Bd3 f5 Ke7 fxe6 fxe6 Rce1 Bc4 g5',
    best: 'Re3 Kf8 f4 Rb8 Bf3 h5 h3 b5 axb5 axb5 Rb3 Ke7 Rc5 b4',
  },
  'y47-18': {
    fen: 'r1bqk2r/pp1n1p1p/2p1pp1b/8/2B5/5N2/PPPPQPPP/R1B1R1K1 b kq - 5 9', san: 'Nc5', cls: 'inaccuracy', cp: [-136, -227],
    reply: 'd4 Bxc1 Raxc1 Nd7 Qe3 Qe7 Bd3 Nb6 c4 Bd7 b3 O-O-O a4 Kb8 Rb1 Bc8 Bf1 h5 h3',
    best: 'Nf8 d4 Bxc1 Raxc1 Ng6 Qe3 Qa5 Qh6 Bd7 Bd3 O-O-O Qg7 f5 g3',
  },
  'z117-38': {
    fen: 'r3k2r/p1p2p2/2nN1n2/3p1q2/3P1pp1/2P2P2/PP4B1/R1BQ1RK1 b kq - 1 19', san: 'Kd7', cls: 'blunder', cp: [-98, -938],
    reply: 'Nxf5 gxf3 Qxf3 Rag8 Bxf4 Rxg2+ Kxg2 Rg8+ Kh2 Ng4+ Kh3',
    best: 'cxd6 fxg4 Qg6 Rxf4 Ne7 Qe2 Rb8 b3 Kd7 Bd2 Ne4 Bxe4 dxe4 Qxe4 Qxe4 Rxe4 f5 Rf4 fxg4',
  },
  'z285-35': {
    fen: '2kr3r/ppp2p2/2nbpqp1/8/2P4p/P2P1BP1/1P3P1N/R1BQ1RK1 w - - 0 18', san: 'gxh4', cls: 'miss', cp: [196, -855],
    reply: 'Bxh2+ Kg2 Qxh4 Bh6 Rxh6 Bg4 f5 Qf3 fxg4 Qe3 g5 Rh1 Nd4 Rae1 Nf3 Kf1 Qh3+ Ke2 Nd4+ Kd1',
    best: 'c5 hxg3 Ng4 Qh4 cxd6 f5 fxg3 Qxg3+ Bg2 Qh4 Bf4 g5 dxc7 Rd4 Qb3 gxf4 Qxe6+ Kxc7 Qxf5',
  },
  'z3-43': {
    fen: '2k1r2r/p5p1/2nb1np1/1p1p1p2/2pP1P2/1PP1B1P1/P1BN1K1P/R4R2 w - - 1 22', san: 'Rh1', cls: 'mistake', cp: [-317, -624],
    reply: 'Ng4+ Kg1 Rxe3 bxc4 Rxc3 h3 Ne3 Rc1 Nxc2',
    best: 'Bd1 b4 cxb4 Bxb4 Nb1 Rxh2+ Kg1 Rh3 Bf2 Ne4 bxc4 Nxf2 Kxf2',
  },
  'z162-15': {
    fen: 'rnbqkb1r/pp4pp/4p3/2p1Pp2/4pP2/1PN5/P1PP2PP/R1BQK1NR w KQkq f6 0 8', san: 'Bb2', cls: 'mistake', cp: [93, -92],
    reply: 'Nc6 d3 exd3 Qxd3 Qxd3 cxd3 b6 Nb5 Kd7 O-O-O Ba6 a4 Nb4 Nf3 Bb7 d4 Bd5 dxc5 Bxc5',
    best: 'exf6 Qxf6 Qe2 Qxf4 Nxe4 Be7 Nf3 O-O Bb2 b6 O-O Qg4',
  },
  'z202-45': {
    fen: 'r5k1/2p2pp1/b1q4p/4r3/ppP5/P5P1/B4P1P/R2Q1K1R w - - 1 23', san: 'Rc1', cls: 'inaccuracy', cp: [-635, -9990],
    reply: 'Qxh1#',
    best: 'f3 b3 Bxb3 axb3 Kg2 Bxc4 Rc1 b2 Rc2 Rae8 Rxb2 g5 Rc2 g4 h4 Re2+ Rxe2',
  },
  'z61-95': {
    fen: '8/8/p3p3/1p1p1k2/3n1P1K/6P1/1P6/3B1b2 w - - 0 48', san: 'g4+', cls: 'inaccuracy', cp: [-593, -710],
    reply: 'Kxf4 g5 Nf5+ Kh5 d4 Bg4 d3 Bxf5 exf5 Kg6 d2 Kh6 Bc4 Kg6 d1=R Kh6 Rh1+ Kg6 Rg1',
    best: 'Bh5 Be2 Be8 Bg4 Bg6+ Kxg6 Kxg4 b4 Kh3 Kf5 Kh2 Kg4 Kg2 Nf5 Kf2 Nxg3',
  },
  'z265-59': {
    fen: '6r1/P2kbN1p/1r6/2pp4/3P4/5p2/1P3P1P/R6K w - - 1 30', san: 'dxc5', cls: 'mistake', cp: [-264, -467],
    reply: 'Rxb2 Ne5+ Kc7 h4 Ra8 Ra6 Kb7 Rh6 Rb4 Nxf3 Bxc5 Rxh7+ Kb6 Ne5 Kb5 Rb7+ Ka6 Rd7 Bxa7 Rxd5',
    best: 'a8=R Rxa8 Ne5+ Ke6 Rxa8 Rxb2 Nxf3 Rxf2 Ra3 c4 Re3+ Kd6 Kg1 Ra2 Kf1 Bf6 Ke1 Ra8 Ke2 h5 Ke1',
  },
  'z43-50': {
    fen: '8/p4pp1/1Q4kp/7b/8/2N2P2/PPPP2PP/R1B1R1K1 b - - 0 25', san: 'Kh7', cls: 'inaccuracy', cp: [-1664, -1954],
    reply: 'Qxa7 Kg6 Re7 Kh7 Qd7 Bg6 Re8 f6 Re7 Bf7 a4 g5',
    best: 'axb6 g4 Bxg4 fxg4 f5 gxf5+ Kxf5 d4 Kg6 Re7 h5 d5 h4 d6',
  },
  'z74-46': {
    fen: 'r4r2/pp1n1p1k/3bp2P/np1pN3/3P1PQ1/P3P3/3BK3/R6q b - - 2 23', san: 'Qxa1', cls: 'miss', cp: [789, -9990],
    reply: 'Qg7#',
    best: 'Qh2+ Kd3 Bxe5 fxe5 Rg8 Qf3 Nc4 Qxf7+ Kh8 Qxg8+ Rxg8 Ra2 Rg2',
  },
  'z264-26': {
    fen: 'r4rk1/ppp1qppb/2np1n1p/4p2P/2B1P1PB/3P1P2/PPPQ4/R3K1NR b KQ - 2 13', san: 'a6', cls: 'mistake', cp: [-146, -288],
    reply: 'g5 hxg5 Qxg5 d5 h6 Bg6 Bb3 Rfe8 hxg7 Kxg7 O-O-O Nh5 Qd2 Qb4 Bxd5',
    best: 'Nd4 a3 Rfd8 g5 hxg5 Bxg5 d5 Ba2 Ne6 Bxf6 Qxf6 Bxd5 Rxd5 exd5',
  },
  'z130-42': {
    fen: '1qrrnn1k/pb2bQpp/1p2p1N1/6P1/2PP1P2/P2B4/1B1N3P/2R2RK1 b - - 2 21', san: 'Nxg6', cls: 'blunder', cp: [110, -121],
    reply: 'Bxg6 Rc7 Bd3 Bxa3 Qh5 Nf6 gxf6 gxf6 Bxa3 Rg7+ Kf2 Qxf4+ Nf3 Bxf3 Qxf3 Qxd4+ Ke2 Rg2+ Ke1 Qxd3 Qxf6+ Rg7',
    best: 'hxg6 Qxe7 Nd6 d5 Rd7 Bxg7+ Kg8 Bxf8 Rxe7 Bxe7',
  },
  'z275-51': {
    fen: '2k5/1pp5/p6p/3p1p1P/3P4/2P1P3/PP2QPrq/2K2R2 w - - 0 26', san: 'b4', cls: 'mistake', cp: [96, -15],
    reply: 'Qh3 Kc2 Rh2 a4 Qg2 Kb3 Kb8 Re1 Qe4 Qc2',
    best: 'Qf3 Rg5 Qxd5 Qxh5 Kd2 Qg6 Qe5 Kb8 Qe7 Qg8 b3 a5',
  },
  'z22-41': {
    fen: 'r4k1r/pp4p1/5p1p/q3pN2/Pb6/8/1PQ2PPP/3R2K1 w - - 2 21', san: 'Rd7', cls: 'mistake', cp: [-246, -446],
    reply: 'Rd8 Rxd8+ Qxd8 h3 g6 Nh4 g5 Ng6+ Kg7 Nxh8 Kxh8 a5 Bf8 Qb3 Qd7 h4',
    best: 'Nh4 Rd8 Ng6+ Kg8 Rxd8+ Qxd8 h4 Qe8 h5 Qe6 Qe4 Bf8 Qxb7 f5 Qxa7 Qd6 g3 Qd1+ Kg2 Qd5+ Kg1 Kh7 Qb8',
  },
  'z40-23': {
    fen: 'rn2k1nr/pp3pp1/2p2q1p/b1P5/6b1/P1NBBN2/1P3PPP/R2QK2R w KQkq - 1 12', san: 'b4', cls: 'blunder', cp: [143, -270],
    reply: 'Qxc3+ Kf1 Bxf3 gxf3 Bc7 Rc1 Qf6 Rc4 Nd7 Re4+ Ne7 Qe2 Be5 f4 Bc3 Qc2 O-O-O Rxe7 Qxe7',
    best: 'O-O Bxf3 gxf3 Bxc3 bxc3 Nd7 Bd4 Qg5+ Kh1 O-O-O Rg1 Qd5 Be4 Qh5 Bxg7 Nxc5',
  },
  'y189-19': {
    fen: 'r2q1rk1/pppbppbp/6p1/1B1pn2n/3P4/4PN1P/PPPN1PPB/R2Q1RK1 w - - 3 10', san: 'Bxd7', cls: 'mistake', cp: [203, 67],
    reply: 'Nxf3+ Nxf3 Qxd7 c4 dxc4 Rc1 Qd5 Qc2 b5 b3 cxb3 Qxb3 Qxb3 axb3 Nf6 Rxc7 a5 Rxe7',
    best: 'dxe5 Bxb5 g4 Bxf1 Qxf1 Nf6 exf6 Bxf6 Qb5 b6 a4 Bg7 Kg2',
  },
  'v28-29': {
    fen: 'r1bqr1k1/ppp4p/2np1pP1/4p3/3PPbn1/2N5/PPPQB1P1/2KR3R w - - 0 15', san: 'gxh7+', cls: 'inaccuracy', cp: [-621, -779],
    reply: 'Kh8 d5 Bxd2+ Rxd2 Nd4 Bxg4 Bxg4 Nd1 Ne2+ Kb1 f5 Nf2 Qg5 Rd3 fxe4 Nxe4 Qg6',
    best: 'Qxf4 exf4 Rxh7 Ne3 Rdh1 f5 Bb5 Qf6 Bxc6 bxc6 R1h6',
  },
  'v200-44': {
    fen: 'r1b1kr2/ppq2p1p/2p1p3/3pP1bB/1P6/2PQ4/P5PP/R4R1K b q - 5 22', san: 'h6', cls: 'inaccuracy', cp: [388, 245],
    reply: 'Qg3 Kd7 h4 Be7 Bxf7 Qd8 Bxe6+ Kc7 Bf7 a5 b5 cxb5',
    best: 'Kd8 Rae1 f5 exf6 Bxf6 b5 cxb5 Qxb5 Qd6',
  },
  'v21-28': {
    fen: 'r1bq1rk1/1p3pp1/1bnp3p/p3p3/P1B5/2PPBN1P/1P1Q1PP1/R4RK1 b - - 3 14', san: 'Be6', cls: 'inaccuracy', cp: [54, -16],
    reply: 'Bxb6 Qxb6 Bxe6 fxe6 Rae1 Rf6 Re4 Raf8 Rfe1 Qd8 R1e2 Qe7 d4 d5 Rxe5 Nxe5 Nxe5',
    best: 'Bc7 Bxh6 gxh6 Qxh6 d5 Bxd5 Qd6 Qg5+ Kh7 Be4+ f5',
  },
  'v157-63': {
    fen: 'r3r1k1/pQ5p/4b1p1/8/8/4qB2/PP3nP1/R4R1K w - - 2 32', san: 'Kg1', cls: 'mistake', cp: [-500, -9940],
    reply: 'Ng4+ Rf2 Qxf2+ Kh1 Qh4+ Kg1 Qh2+ Kf1 Bc4+ Be2 Qh1#',
    best: 'Kh2 Qf4+ Kg1 Ng4 Bxg4 Qd4+ Kh1 Qxg4 Rad1 Rac8 Rde1 Rcd8 Qe4 Qg5 Qf4 Qxf4 Rxf4 Bf7 Ref1',
  },
  'v271-60': {
    fen: '4k1r1/p2n4/3Qp1q1/B1P2p1p/3Pp1p1/4P1P1/P4P1P/R3K2R b KQ - 1 30', san: 'Rg7', cls: 'inaccuracy', cp: [-639, -947],
    reply: 'c6 Nb6 c7 Rxc7 Qxc7 Nd5 Qb8+ Kf7 Rb1 Kg7 Rb7+ Qf7 Qxa7',
    best: 'e5 Rb1 exd4 exd4 Qxd6 cxd6 Kf7 O-O Rb8 Rxb8 Nxb8 Rb1 Nd7',
  },
  'v93-11': {
    fen: 'r1bqkbnr/pp3ppp/2n5/2P1p3/2p1P3/2N5/PP3PPP/R1BQKBNR w KQkq - 0 6', san: 'Bxc4', cls: 'mistake', cp: [122, 0],
    reply: 'Qxd1+ Kxd1 Bxc5 Nf3 Nf6 Be3 Bxe3 fxe3 Ke7 Ke2 Rd8 Rhd1 Be6 Bxe6 fxe6 Rxd8 Rxd8 a3 Rc8 Rg1',
    best: 'Qxd8+ Kxd8 Bxc4 Bxc5 Bxf7 Nf6 Nf3 Bg4 Be3 Bxe3 fxe3 Ke7 Bb3 Rhc8 O-O',
  },
  'u180-34': {
    fen: 'r5rk/pppq1p2/3pb2p/2b1p3/4B2B/3P2PP/PPP1QP2/1K1R2R1 b - - 0 17', san: 'c6', cls: 'blunder', cp: [-26, -1369],
    reply: 'Bf6+ Rg7 Qh5 Bxa2+ Kc1 Qxh3 Qxh3 h5 Qxh5+ Kg8 Qh6 Kf8 Bf5 Be6 Qxg7+ Ke8 Qg8+ Kd7 Qxf7+ Kc8 Bxe6+ Kb8 Qg8+ Kc7 Qxa8 Kb6 Bd8+ Kb5 Qxb7+ Bb6',
    best: 'f5 Bf3 Raf8 g4 fxg4 Bxg4 Rf4 Bxe6 Qxe6 Rxg8+ Kxg8 Bg3 Rf6 Rf1 c6',
  },
  'u16-64': {
    fen: '4kbnr/1p6/7p/r3Np1P/2N2K2/8/1P6/4R3 b k - 2 32', san: 'b5', cls: 'miss', cp: [445, -157],
    reply: 'Ng6+ Ne7 Nxa5 Rh7 Nc6 Rf7 b3 b4 Kf3 f4 Re4 Rg7 Nd4 Rf7',
    best: 'Rd5 Ne3 Rd4+ Kf3 Ne7 Ng6 Rh7 Nxf5 Rd8 Ngxe7 Bxe7 Re6 Rf7 Ke4',
  },
  'v99-23': {
    fen: 'r2q1rk1/ppp2pp1/2n1p1p1/3n4/3P1B2/P1P1P3/5PPP/R2QKB1R w KQ - 0 12', san: 'Qc2', cls: 'inaccuracy', cp: [2, -89],
    reply: 'Nxf4 exf4 Qd5 Rb1 Ne7 Rb5 Qc6 h4 Nd5 h5 Nxf4 hxg6 fxg6 Kd1',
    best: 'Bg3 Nxc3 Qb3 Ne4 Qxb7 Nxg3 hxg3 Na5 Qb4 c6 Be2 Rb8 Qa4 Rb2 Bd3 c5 O-O cxd4 exd4 Nb3 Rab1 Rxb1 Rxb1 Nxd4 Qxa7 Nc6 Qa6 Qd5',
    replyOn: 'Nxg2 Rg1 Nf4',
  },
  'v127-52': {
    fen: '5k2/5ppp/2n1b3/1ppp2N1/8/rP1P3P/P4KP1/R4B2 b - - 3 26', san: 'Bf5', cls: 'mistake', cp: [462, 238],
    reply: 'Rc1 c4 bxc4 dxc4 dxc4 b4 c5 Rxa2+ Ke3 b3 Ne4 Bg6 Bb5 b2 Rb1 Nb4 c6',
    best: 'Nd4 Be2 h6 Nxe6+ fxe6 Bd1 Ke7 Ke3 Kd6 h4',
    bestOn: 'Nf5+ Kd2 Nxh4 d4 cxd4 g3 Nf5 g4 Ne3',
  },
  'v129-44': {
    fen: 'r2r2k1/2q2pp1/4p1np/bP2P3/2pp3P/2P3B1/1Q3PP1/RN2R1K1 b - - 1 22', san: 'd3', cls: 'mistake', cp: [268, 141],
    reply: 'Nd2 Ne7 Ra3 Nf5 Kh2 Bb6 Rxa8 Rxa8 Ra1 Rc8 Qb4 g5 h5 Nxg3 fxg3 Qxe5',
    best: 'Ne7 Rc1 Bxc3 Nxc3 dxc3 Qxc3 Nd5 b6 Nxb6 Rxa8 Rxa8 Bf4 Qc6 Qg3 Kh8',
    bestOn: 'Bxh6 gxh6 Qf4 Kg8 Rc3 Nd5 Rg3+ Kf8 Qxh6+ Ke7 Qg5+ Kd7 Qg7',
  },
  'w13-63': {
    fen: '2r2rk1/5pp1/b3p2p/1N1pP3/1p3P2/pP2R1P1/P1P4P/1K4R1 w - - 1 32', san: 'Nd6', cls: 'mistake', cp: [76, -67],
    reply: 'Rc6 f5 d4 Re4 d3 Rxb4 Rxc2 Ra4 Rb2+ Ka1 Re2 Rd1 d2 Rd4 exf5 R1xd2 Re1+ Rd1 Rxe5 Ra4',
    best: 'Nd4 Rc7 Kc1 Rfc8 Kd2 g5 fxg5 hxg5 Rf3 Re8 h4',
  },
  'w146-28': {
    fen: 'r3k2r/pb3pp1/3bp2p/3pN3/3P1B2/6P1/PP3P1P/RN3RK1 b kq - 5 14', san: 'O-O-O', cls: 'inaccuracy', cp: [-416, -584],
    reply: 'Nxf7 Bxf4 gxf4 Rhf8 Nxd8 Kxd8 Nc3 Rxf4 h3 Ba6 Rfe1 Rxd4',
    best: 'O-O Nd7 Bxf4 Nxf8 Bd6 Nd7 Rc8 Nc5 Rxc5 dxc5',
  },
} satisfies Record<string, Case>;
type Id = keyof typeof CASES;

const moves = (s: string): string[] => s.split(' ');
const uci = (fen: string, line: string[]) => { const g = new Chess(fen); return line.map((s) => { const m = g.move(s); return m.from + m.to + (m.promotion ?? ''); }); };

/** The whole answer without a model; the engine knows only these two lines. */
async function told(id: Id, lang: Language = 'en'): Promise<string> {
  const c: Case = CASES[id];
  const g = new Chess(c.fen);
  g.move(c.san);
  const known: Record<string, unknown> = {
    [c.fen]: [{ pv: uci(c.fen, moves(c.best)), cp: c.cp[0], mate: null, depth: 16 }],
    [g.fen()]: [{ pv: uci(g.fen(), moves(c.reply)), cp: -c.cp[1], mate: null, depth: 16 }],
  };
  // Asked to play a line on, it goes on with the moves that came next.
  for (const [line, on, cp] of [[[c.san, ...moves(c.reply)], c.replyOn, c.cp[1]], [moves(c.best), c.bestOn, c.cp[0]]] as const) {
    if (!on) continue;
    const end = new Chess(c.fen);
    for (const m of line) end.move(m);
    known[end.fen()] = [{ pv: uci(end.fen(), moves(on!)), cp: end.turn() === c.fen.split(' ')[1] ? cp : -cp, mate: null, depth: 12 }];
  }
  coaching.setCoachEngine(async (fen: string) => (known[fen] ?? null) as never);
  const r = await coaching.explainCoaching({
    fen: c.fen, played_san: c.san, best_san: moves(c.best)[0]!, best_pv: moves(c.best), reply_pv: moves(c.reply), classification: c.cls as never, userId: 1, ownMove: true,
  } as never, lang, 'beginner');
  return coaching.fallbackText(r.facts, lang);
}

const WORTH: Record<PieceSymbol, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
/** What `side` has taken less what it has lost, move by move, with chess.js alone. */
function ledger(fen: string, line: string[], side: Color): number {
  const g = new Chess(fen);
  let sum = 0;
  for (const san of line) { const m = g.move(san); if (m.captured) sum += WORTH[m.captured] * (m.color === side ? 1 : -1); }
  return sum;
}
const worth = (types: PieceSymbol[]) => types.reduce((n, t) => n + WORTH[t], 0);

describe('who wins what is counted to the end of the line', () => {
  it.each<[Id, string, RegExp]>([
    // The c-pawn that White took first falls again with …Bxd6.
    ['y194-15', 'In the end the opponent wins a bishop.', /in return you win a pawn/],
    // The knight from a5 is traded for the rook on c6.
    ['y52-36', 'In the end the opponent wins a rook and 2 pawns.', /wins a knight and 2 pawns/],
    // Black takes three pawns and a knight for two pawns.
    ['y153-14', 'In the end you win a knight and a pawn.', /you win 2 pawns/],
    ['y65-47', 'In the end you win 2 pawns.', /you win a pawn/],
    // …Qxf3+ takes a pawn on the way.
    ['y26-47', 'the opponent wins a rook, a bishop and a pawn.', /a rook and a bishop\./],
  ])('%s', async (id, want, never) => {
    const text = await told(id);
    expect(text).toContain(want);
    expect(text).not.toMatch(never);
  });

  // A deeper search plays the line on, but the player can only follow what is shown.
  it.each<[Id, RegExp]>([
    ['v99-23', /wins 2 pawns|takes the pawn on g2/],
    ['v127-52', /you win 2 pawns/],
    ['v129-44', /you win a knight/],
  ])('says nothing that only happens after the line: %s', async (id, never) => {
    expect(await told(id)).not.toMatch(never);
  });

  it('a capture that only might follow is not counted', async () => {
    // Rc1 leaves the knight on f4 hanging, and the knight on a1 may still get out.
    expect(await told('y121-31')).not.toMatch(/knight \(×2\)|2 knights/);
    expect(await told('y89-25')).not.toMatch(/in return you win a knight/);
  });

  it('agrees with the board for every reason, balance and story of these positions', () => {
    let checked = 0;
    for (const c of Object.values(CASES) as Case[]) {
      const mover = c.fen.split(' ')[1] as Color;
      const foe: Color = mover === 'w' ? 'b' : 'w';
      const [played, best] = [[c.san, ...moves(c.reply)], moves(c.best)];
      const input = { fen: c.fen, san: c.san, bestSan: best[0]!, bestPv: best, replyPv: moves(c.reply), cpBefore: c.cp[0], cpAfter: c.cp[1] };
      const claims = [...lineReasons(input), balanceOf({ fen: c.fen, played, best, cpBefore: c.cp[0], cpAfter: c.cp[1] })];
      for (const r of claims) {
        if (!r?.won) continue;
        const [line, side] = r.role === 'allowed' ? [played, foe] as const : [best, mover] as const;
        // Two plies less when the line breaks off in the middle of an exchange.
        const ends = [0, 1, 2].map((n) => ledger(c.fen, line.slice(0, line.length - n), side));
        expect(ends, `${c.san}: ${winsText(r.won, r.paid ?? [], 'you', 'opponent', 'en', 'beginner')}`).toContain(worth(r.won) - worth(r.paid ?? []));
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(5);
  });

  it('a story does not promise a gain that the rest of the line gives back in part', () => {
    const fen = 'b2k1b1r/p2p1ppp/2n1pn2/1B2N3/8/4P3/PPPPQPPP/R1B2RK1 b - - 3 10';
    const line = moves('Nxe5 d4 Ng6 Qd2 Bd6 Qa5+ Ke7 b3 Bc6 Bxc6 dxc6 Qxa7+ Nd7 Bd2 Rc8 Qb7');
    const result = (n: number) => tellStory({ fen, line: line.slice(0, n), player: 'b' }, 'en', 'beginner')!.result;
    expect(result(6)).toBe('you win a knight');
    // White gets a pawn for it on a7.
    expect(result(16)).toBe('');
  });
});

describe('what a move does on the board', () => {
  it('a file with a pawn on it is not open', async () => {
    // After e5 White's own pawn stands on e5 and Black's on e6.
    for (const lang of LANGUAGES) expect(await told('y87-26', lang), lang).not.toContain(TAILS[lang].clears('e').trim());
  });

  it('a rook that reaches fewer squares is not said to reach more', async () => {
    // From e3 the pawn on g3 is in the way; only the safe squares are more.
    expect(await told('y186-49')).not.toContain('more squares');
  });

  it('a guard has no second job when another piece does it too', async () => {
    // Bc4 guards a2 as well as the rook on a1.
    expect(await told('y47-18')).not.toMatch(/two jobs|overloaded/);
  });
});

describe('what was read wrongly off the board', () => {
  it.each<[Id, string, string | RegExp]>([
    // cxd6 takes the knight that attacks f5; nothing new guards the queen.
    ['z117-38', 'saves the queen on f5', 'protects the queen'],
    // In check from h2 the queen on d1 cannot take back on f3; after Kg2 it can.
    ['z285-35', 'the bishop on d6 takes the knight on h2.', 'threatens to take the bishop on f3'],
    // From e2 and f3 the king still guards e3: it is attacked twice.
    ['z3-43', 'threatens to take the bishop on e3', 'has to stop guarding'],
    // En passant: there is no pawn on f6.
    ['z162-15', 'the pawn takes the pawn on f5', 'the pawn on f6'],
    // Mate in one is no small inaccuracy, however lost the game was.
    ['z202-45', 'The position was already losing before this move', /small inaccuracy|(already losing.*){2}/],
    // The better move is the promotion; it does not come again later.
    ['z265-59', 'promoting to a rook', 'gets through'],
    // Qxa7 is no check: the king goes to g6 because it likes to.
    ['z43-50', 'the queen takes the pawn on a7', 'pulls the king'],
    // Qh2+ puts the mate on g7 off by one move. Bxe5 stops it.
    ['z74-46', 'the queen from h1 to h2 (check)', 'stops the checkmate'],
    // b4 itself took the pawn on b2 away from c3; before, the queen could not take.
    ['z40-23', 'the knight on c3', 'That threat was there before'],
    // Nd2 and Qd1 guard the knight on f3: there it could only be traded.
    ['y189-19', 'the pawn takes the knight on e5', 'saves the knight on f3'],
    // Qxf4 exf4: the queen that attacked g4 is gone.
    ['v28-29', 'the queen takes the bishop on f4', 'the knight on g4 without'],
    // After Bc7 nothing attacks e3. Bxh6 is a sacrifice, not a way out.
    ['v21-28', 'the bishop from b6 to c7', 'without a safe square'],
    // Qg3 is no check: Black's king goes to d7 of its own accord.
    ['v200-44', 'Better: the king from e8 to d8', 'right to castle'],
    // Nxd8 takes back as well, and keeps the right to castle.
    ['v93-11', 'the queen takes the queen on d8 (check)', 'right to castle away from the king on e8'],
    // Qxa8 Rxa8 Bxa8 is two rooks for the queen.
    ['v157-63', 'the king from h1 to h2', 'threatens to win the rook'],
    // The last move takes the pawn on a7 as well, and nothing takes back.
    ['v271-60', 'the queen on d6 takes the rook on c7', 'in return you win a pawn'],
    // After Bf6+ Rg7 the bishop on e6 still attacks h3, and takes there.
    ['u180-34', 'the pawn to f5', 'saves the pawn on h3'],
    // Ng6+ is a discovered check: the rook on e1 attacks the king.
    ['u16-64', 'the rook from a5 to d5', 'the king on e8 and the rook on h8'],
    // The pawn on e5 guards the knight on d6, which stays there to the end.
    ['w13-63', 'the knight from b5 to d4', 'no safe square left'],
    // Castling takes the rook away from h8.
    ['w146-28', 'short castles', 'the rook on h8'],
    // Of the squares next to e1 the knight sees only e2.
    ['z264-26', 'the knight from c6 to d4', 'squares next to the king'],
    // The line breaks off with a queen on g7 still to take.
    ['z130-42', 'Better: the pawn takes the knight on g6', 'In the end'],
  ])('%s', async (id, want, never) => {
    const text = await told(id);
    expect(text).toContain(want);
    if (never instanceof RegExp) expect(text).not.toMatch(never); else expect(text).not.toContain(never);
  });

  it('a piece that nothing attacks is not without a safe square', () => {
    // After g4 Kxf4 nothing of Black's ever touches the bishop on d1.
    const { fen, san, reply } = CASES['z61-95'];
    expect(meritsOf(playLine(fen, [san, ...moves(reply)], 14).slice(1)).map((m) => m.kind)).not.toContain('cages');
  });

  it('a rook that was on the seventh rank already does not get there', () => {
    const { fen, san, reply, best, cp } = CASES['z275-51'];
    const input = { fen, san, bestSan: 'Qf3', bestPv: moves(best), replyPv: moves(reply), cpBefore: cp[0], cpAfter: cp[1] };
    expect(candidates(sceneOf(input)!, true).map((c) => c.reason.code)).not.toContain('seventh_rank');
  });

  it('says what else the better move does with that move, not after a later one', async () => {
    expect(await told('z22-41')).toMatch(/Better: the knight from f5 to h4, which sets up a check from g6.*A few moves later, the queen goes to e4/);
  });
});
