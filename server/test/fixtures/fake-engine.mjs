#!/usr/bin/env node
import { Chess } from 'chess.js';

// A stand-in UCI engine for the search-watchdog tests. Stockfish's own
// misbehaviour is rare and nondeterministic; these modes reproduce it on
// demand, without burning twelve cores to do it.
//
//   healthy             — answers `go` with info lines then `bestmove`
//   wedge-honours-stop  — goes silent on `go`, but answers `stop` (what the
//                         real wedged engine looked like: its main thread was
//                         sitting in read() on stdin the whole time)
//   wedge-ignores-stop  — goes silent on `go` and ignores `stop` too
//   chatty-never-lands  — keeps printing info forever, never sends bestmove
//   live-bot-hints      — legal moves for a live game, with a slower timed analysis line
const mode = process.env.FAKE_ENGINE_MODE ?? 'healthy';
let chatter;
let fen;
let fullStrength = false;
let timedAnalysis = false;
const hintLimitMoves = {
  'go movetime 600': 'c2c4',
  'go movetime 1200': 'd2d4',
  'go movetime 2500': 'e2e4',
  'go depth 12 movetime 100': 'c2c4',
  'go depth 18 movetime 5000': 'c2c4',
};

process.stdin.setEncoding('utf8');
let buf = '';
process.stdin.on('data', (chunk) => {
  buf += chunk;
  let i;
  while ((i = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, i).trim();
    buf = buf.slice(i + 1);
    handle(line);
  }
});

function say(s) { process.stdout.write(s + '\n'); }

function handle(line) {
  if (line === 'uci') { say('id name FakeEngine 1'); say('uciok'); return; }
  if (line === 'isready') { say('readyok'); return; }
  if (line === 'quit') {
    if (timedAnalysis && process.env.FAKE_ENGINE_HINT === 'hang') return;
    clearInterval(chatter);
    process.exit(0);
  }
  if (line.startsWith('position fen ')) { fen = line.slice('position fen '.length); return; }
  if (line === 'setoption name Skill Level value 20') { fullStrength = true; return; }
  if (line.startsWith('setoption') || line === 'ucinewgame') return;

  if (line.startsWith('go')) {
    if (mode === 'healthy') {
      say('info depth 1 seldepth 1 multipv 1 score cp 20 pv e2e4');
      say('info depth 14 seldepth 18 multipv 1 score cp 31 pv e2e4 e7e5');
      say('bestmove e2e4');
    } else if (mode === 'live-bot-hints') {
      timedAnalysis = fullStrength && line.startsWith('go movetime ');
      const hintMode = process.env.FAKE_ENGINE_HINT;
      if (timedAnalysis && hintMode === 'hang') return;
      const checkLimit = fullStrength && hintMode === 'duration' && line.includes(' movetime ');
      if (checkLimit && !hintLimitMoves[line]) { say('bestmove (none)'); return; }
      const chess = new Chess(fen);
      const toUci = ({ from, to, promotion }) => from + to + (promotion ?? '');
      const repeatedMove = !fullStrength && process.env.FAKE_ENGINE_BOT === 'repeat'
        ? chess.get('g8')?.type === 'n' ? 'g8f6' : 'f6g8'
        : 'e7e5';
      const preferredMove = chess.turn() === 'w'
        ? (checkLimit ? hintLimitMoves[line] : timedAnalysis && hintMode === 'alternative' ? 'd2d4' : 'e2e4')
        : repeatedMove;
      const moves = chess.moves({ verbose: true }).map(toUci);
      const best = moves.includes(preferredMove) ? preferredMove : moves[0];
      if (best) chess.move(best);
      const replies = chess.moves({ verbose: true }).map(toUci);
      const reply = timedAnalysis && hintMode === 'single'
        ? undefined : replies.includes('e7e5') ? 'e7e5' : replies[0];
      const answer = () => {
        say(`info depth 14 seldepth 18 multipv 1 score cp 0 pv ${[best, reply].filter(Boolean).join(' ')}`);
        say(`bestmove ${best ?? '(none)'}`);
      };
      const delay = timedAnalysis && !checkLimit ? 1_500 : !fullStrength ? Number(process.env.FAKE_ENGINE_BOT_DELAY_MS ?? 0) : 0;
      if (delay) setTimeout(answer, delay);
      else answer();
    } else if (mode === 'chatty-never-lands') {
      chatter = setInterval(() => say('info depth 9 seldepth 9 multipv 1 score cp 12 pv e2e4'), 50);
    }
    // the wedge modes say nothing at all
    return;
  }

  if (line === 'stop') {
    clearInterval(chatter);
    if (mode === 'wedge-honours-stop') {
      say('info depth 7 seldepth 9 multipv 1 score cp 18 pv d2d4');
      say('bestmove d2d4');
    } else if (mode === 'chatty-never-lands') {
      say('bestmove e2e4');
    }
    // wedge-ignores-stop: nothing, like an engine that won't come back
  }
}
