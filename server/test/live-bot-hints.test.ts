import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';
import { createServer, type Server } from 'node:http';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { getRequestListener } from '@hono/node-server';
import WebSocket from 'ws';

const dir = mkdtempSync(join(tmpdir(), 'patzer-live-hints-'));
let server: Server;
let url: string;
let cookie: string;
let stopEngines: () => void;
let closeDb: () => void;
const sockets = new Set<WebSocket>();

beforeAll(async () => {
  process.env.DB_PATH = join(dir, 'live.db');
  process.env.STOCKFISH_PATH = resolve(import.meta.dirname, 'fixtures/fake-engine.mjs');
  process.env.FAKE_ENGINE_MODE = 'live-bot-hints';
  const { attachPlayWebSocket } = await import('../src/ws/play.js');
  const { default: setup } = await import('../src/routes/setup.js');
  const { db } = await import('../src/db.js');
  const { terminateAllActiveEngines } = await import('../src/chess/stockfish.js');
  stopEngines = terminateAllActiveEngines;
  closeDb = () => db.close();
  server = createServer(getRequestListener(setup.fetch));
  attachPlayWebSocket(server);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Expected a TCP server');
  url = `http://127.0.0.1:${address.port}`;
  const response = await fetch(`${url}/init`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'player', password: 'practice-password', display_name: 'Practice Player' }),
  });
  expect(response.status).toBe(200);
  cookie = response.headers.get('set-cookie')!.split(';')[0]!;
});

afterEach(async () => {
  await Promise.all([...sockets].map(async (ws) => {
    if (ws.readyState === WebSocket.CLOSED) return;
    const closed = once(ws, 'close');
    ws.terminate();
    await closed;
  }));
  sockets.clear();
  vi.unstubAllEnvs();
});

afterAll(async () => {
  if (server?.listening) await new Promise<void>((done) => server.close(() => done()));
  stopEngines?.();
  closeDb?.();
  rmSync(dir, { recursive: true, force: true });
});

async function connect() {
  const ws = new WebSocket(`${url.replace('http:', 'ws:')}/ws/play`, { headers: { Cookie: cookie } });
  sockets.add(ws);
  const messages: Array<{ type: string } & Record<string, unknown>> = [];
  ws.on('message', (raw) => messages.push(JSON.parse(raw.toString())));
  const client = {
    send(type: string, fields: Record<string, unknown> = {}) { ws.send(JSON.stringify({ type, ...fields })); },
    async receive(type: string, timeoutMs = 1_000) {
      const deadline = performance.now() + timeoutMs;
      while (performance.now() < deadline) {
        const message = messages.findIndex((msg) => msg.type === type);
        if (message >= 0) return messages.splice(message, 1)[0]!;
        await sleep(10);
      }
      throw new Error(`Timed out waiting for ${type}. Received ${JSON.stringify(messages)}`);
    },
  };
  await client.receive('hello');
  return client;
}

it('returns a suggested move and its likely reply through the authenticated bot socket', async () => {
  const player = await connect();
  player.send('new_game', { difficulty: 'kid', color: 'white' });
  await player.receive('game_started');

  player.send('request_think_longer', { request_id: 1 });
  expect(await player.receive('think_longer', 2_500)).toMatchObject({
    request_id: 1, best_uci: 'e2e4', best_san: 'e4', reply_san: 'e5',
  });
});

it('keeps quick hints and blunder previews responsive and drops the longer result after a move', async () => {
  const player = await connect();
  player.send('new_game', { difficulty: 'master', color: 'white', time_control: 'blitz' });
  await player.receive('game_started');

  player.send('request_think_longer', { request_id: 1 });
  player.send('request_think_longer', { request_id: 1 });
  player.send('request_think_longer', { request_id: 2 });
  expect(await player.receive('think_longer')).toMatchObject({ request_id: 2, error: 'busy' });
  player.send('request_hint');
  expect(await player.receive('hint')).toMatchObject({ best_uci: 'e2e4' });
  player.send('preview_move', { uci: 'd2d4' });
  expect(await player.receive('preview_result')).toMatchObject({ ok: true, uci: 'd2d4' });
  player.send('move', { uci: 'd2d4' });
  const move = await player.receive('move_made');
  expect(move).toMatchObject({ by: 'user', san: 'd4' });
  expect(move.whiteTimeMs).toBeLessThan(300_000);
  expect(await player.receive('move_made')).toMatchObject({ by: 'engine', san: 'e5' });
  await expect(player.receive('think_longer', 1_600)).rejects.toThrow('Timed out waiting for think_longer');
});

it('rejects analysis without an active bot game and during the bot’s turn', async () => {
  vi.stubEnv('FAKE_ENGINE_BOT_DELAY_MS', '500');
  const player = await connect();
  player.send('request_think_longer', { request_id: 1 });
  expect(await player.receive('think_longer')).toMatchObject({ request_id: 1, error: 'no_game' });

  player.send('new_game', { difficulty: 'stockfish', color: 'black' });
  await player.receive('game_started');
  player.send('request_think_longer', { request_id: 2 });
  expect(await player.receive('think_longer')).toMatchObject({ request_id: 2, error: 'not_your_turn' });
  expect(await player.receive('move_made')).toMatchObject({ by: 'engine', san: 'e4' });
  player.send('request_think_longer', { request_id: 3 });
  expect(await player.receive('think_longer', 2_500)).toMatchObject({ request_id: 3, best_san: 'e5' });
});

it('times out a stalled search and lets the player retry even when the line has no reply', async () => {
  const player = await connect();
  player.send('new_game', { difficulty: 'easy', color: 'white' });
  await player.receive('game_started');

  vi.stubEnv('FAKE_ENGINE_HINT', 'hang');
  player.send('request_think_longer', { request_id: 1 });
  expect(await player.receive('think_longer', 4_300)).toMatchObject({ request_id: 1, error: 'unavailable' });

  vi.stubEnv('FAKE_ENGINE_HINT', 'single');
  player.send('request_think_longer', { request_id: 2 });
  expect(await player.receive('think_longer', 2_500)).toMatchObject({ request_id: 2, best_san: 'e4', reply_san: null });
}, 8_000);

it('discards a result when a new game starts at the same position', async () => {
  const player = await connect();
  player.send('new_game', { difficulty: 'easy', color: 'white' });
  const first = await player.receive('game_started');
  player.send('request_think_longer', { request_id: 1 });
  player.send('new_game', { difficulty: 'hard', color: 'white' });
  expect(await player.receive('game_started')).toMatchObject({ fen: first.fen, difficulty: 'hard' });
  player.send('request_think_longer', { request_id: 2 });
  expect(await player.receive('think_longer', 2_500)).toMatchObject({ request_id: 2, best_san: 'e4' });
});
