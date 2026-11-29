import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';
import { createServer, type Server } from 'node:http';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { getRequestListener } from '@hono/node-server';
import { Hono } from 'hono';
import WebSocket from 'ws';

const dir = mkdtempSync(join(tmpdir(), 'patzer-live-hints-'));
let server: Server;
let url: string;
let cookie: string;
let stopEngines: () => void;
let closeDb: () => void;
const sockets = new Set<WebSocket>();

vi.mock('../src/routes/analyze.js', () => ({
  analyzePgn: vi.fn().mockResolvedValue({}),
  analyzePgnFull: vi.fn(),
  saveAnalysis: vi.fn(),
}));
vi.mock('../src/autoReview.js', () => ({ kickAutoReview: vi.fn() }));

beforeAll(async () => {
  process.env.DB_PATH = join(dir, 'live.db');
  process.env.STOCKFISH_PATH = resolve(import.meta.dirname, 'fixtures/fake-engine.mjs');
  process.env.FAKE_ENGINE_MODE = 'live-bot-hints';
  const { attachPlayWebSocket } = await import('../src/ws/play.js');
  const { default: setup } = await import('../src/routes/setup.js');
  const { default: games } = await import('../src/routes/games.js');
  const { default: settings } = await import('../src/routes/settings.js');
  const { db } = await import('../src/db.js');
  const { terminateAllActiveEngines } = await import('../src/chess/stockfish.js');
  stopEngines = terminateAllActiveEngines;
  closeDb = () => db.close();
  const app = new Hono();
  app.route('/', setup);
  app.route('/games', games);
  app.route('/settings', settings);
  server = createServer(getRequestListener(app.fetch));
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
    async close() {
      const closed = once(ws, 'close');
      ws.close();
      await closed;
    },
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

it('applies the saved Hint mode and reports the depth reached in a Settings test', async () => {
  vi.stubEnv('FAKE_ENGINE_HINT', 'duration');
  const player = await connect();
  player.send('new_game', { difficulty: 'kid', color: 'white' });
  await player.receive('game_started');
  const headers = { Cookie: cookie, 'Content-Type': 'application/json' };
  const profileUrl = `${url}/settings/profile`;
  const settings = await fetch(profileUrl, { headers });
  expect(await settings.json()).toMatchObject({ profile: { hint_mode: 'depth', hint_depth: 12 } });

  const setTime = await fetch(profileUrl, {
    method: 'PATCH', headers, body: JSON.stringify({ hint_mode: 'time', hint_duration_ms: 1_200 }),
  });
  expect(setTime.status).toBe(200);
  player.send('request_hint', { request_id: 1, use_preferences: true });
  expect(await player.receive('hint', 2_500)).toMatchObject({ request_id: 1, best_san: 'd4', reply_san: 'e5' });

  const benchmark = await fetch(`${url}/settings/hint-test`, {
    method: 'POST', headers, body: JSON.stringify({ hint_mode: 'time', hint_duration_ms: 1_200 }),
  });
  expect(benchmark.status).toBe(200);
  expect(await benchmark.json()).toMatchObject({ depth: 14, elapsed_ms: expect.any(Number), line_plies: 2 });
  const invalid = await fetch(`${url}/settings/hint-test`, {
    method: 'POST', headers, body: JSON.stringify({ hint_mode: 'time', hint_duration_ms: 5_001 }),
  });
  expect(invalid.status).toBe(400);

  const setDepth = await fetch(profileUrl, {
    method: 'PATCH', headers, body: JSON.stringify({ hint_mode: 'depth', hint_depth: 18 }),
  });
  expect(setDepth.status).toBe(200);
  player.send('request_hint', { request_id: 2, use_preferences: true });
  expect(await player.receive('hint')).toMatchObject({ request_id: 2, best_san: 'c4' });
  const restored = await fetch(profileUrl, {
    method: 'PATCH', headers, body: JSON.stringify({ hint_depth: 12, hint_duration_ms: 2_500 }),
  });
  expect(restored.status).toBe(200);
  expect(await finishAndReadHints(player)).toEqual({});
}, 8_000);

it('uses the saved Think longer duration for the next search and rejects unsupported values', async () => {
  vi.stubEnv('FAKE_ENGINE_HINT', 'duration');
  const player = await connect();
  player.send('new_game', { difficulty: 'kid', color: 'white' });
  await player.receive('game_started');

  const settingsUrl = `${url}/settings/profile`;
  const saveDuration = (duration: number) => fetch(settingsUrl, {
    method: 'PATCH',
    headers: { Cookie: cookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ think_longer_duration_ms: duration }),
  });

  let profile = await fetch(settingsUrl, { headers: { Cookie: cookie } });
  expect(await profile.json()).toMatchObject({ profile: { think_longer_duration_ms: 2_500 } });
  player.send('request_think_longer', { request_id: 1 });
  expect(await player.receive('think_longer', 2_500)).toMatchObject({ request_id: 1, best_san: 'e4' });

  profile = await saveDuration(1_200);
  expect(profile.status).toBe(200);
  expect(await profile.json()).toMatchObject({ profile: { think_longer_duration_ms: 1_200 } });
  expect((await saveDuration(5_000)).status).toBe(400);

  player.send('request_think_longer', { request_id: 2 });
  expect(await player.receive('think_longer', 2_500)).toMatchObject({ request_id: 2, best_san: 'd4' });
  player.send('request_hint', { request_id: 3 });
  expect(await player.receive('hint')).toMatchObject({ request_id: 3, best_uci: 'e2e4' });

  expect((await saveDuration(2_500)).status).toBe(200);
  expect(await finishAndReadHints(player)).toEqual({});
}, 8_000);

it('budgets for startup and delivery when the bot-game clock is low', async () => {
  vi.stubEnv('FAKE_ENGINE_HINT', 'duration');
  const startedAt = Date.now();
  const clock = vi.spyOn(Date, 'now').mockReturnValue(startedAt);
  try {
    const player = await connect();
    player.send('new_game', { difficulty: 'kid', color: 'white', time_control: 'blitz' });
    await player.receive('game_started');

    clock.mockReturnValue(startedAt + 300_000 - 1_700);
    player.send('request_think_longer', { request_id: 1 });
    expect(await player.receive('think_longer')).toMatchObject({ request_id: 1, best_san: 'c4' });

    clock.mockReturnValue(startedAt + 300_000 - 900);
    player.send('request_hint', { request_id: 2, use_preferences: true });
    expect(await player.receive('hint')).toMatchObject({ request_id: 2, best_san: 'c4' });

    clock.mockReturnValue(startedAt + 300_000 - 90);
    player.send('request_hint', { request_id: 3, use_preferences: true });
    expect(await player.receive('hint')).toMatchObject({ request_id: 3, error: 'unavailable' });
    expect(await finishAndReadHints(player)).toEqual({});
  } finally {
    clock.mockRestore();
  }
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

async function finishAndReadHints(player: Awaited<ReturnType<typeof connect>>) {
  player.send('resign');
  const { game_id } = await player.receive('game_over');
  const response = await fetch(`${url}/games/${game_id}`, { headers: { Cookie: cookie } });
  expect(response.status).toBe(200);
  return ((await response.json()) as { live_hints?: unknown }).live_hints;
}

it('restores a shown quick hint after resume without replacing it with an unseen result', async () => {
  vi.stubEnv('FAKE_ENGINE_HINT', 'alternative');
  const player = await connect();
  player.send('new_game', { difficulty: 'kid', color: 'white' });
  await player.receive('game_started');

  player.send('request_hint', { request_id: 1 });
  const quick = await player.receive('hint');
  expect(quick).toMatchObject({ best_uci: 'e2e4' });
  player.send('hint_shown', { hint_id: quick.hint_id });
  player.send('request_think_longer', { request_id: 2 });
  expect(await player.receive('think_longer', 2_500)).toMatchObject({ best_uci: 'd2d4' });
  await player.close();

  const resumed = await connect();
  resumed.send('resume');
  expect(await resumed.receive('game_started')).toMatchObject({ resumed: true, history: [] });
  resumed.send('move', { uci: 'e2e4' });
  await resumed.receive('move_made');
  await resumed.receive('move_made');
  expect(await finishAndReadHints(resumed)).toEqual({ 1: { uci: 'e2e4', san: 'e4' } });
});

it('saves the latest shown hint by ply when the same position recurs', async () => {
  vi.stubEnv('FAKE_ENGINE_HINT', 'alternative');
  vi.stubEnv('FAKE_ENGINE_BOT', 'repeat');
  const player = await connect();
  player.send('new_game', { difficulty: 'kid', color: 'white' });
  const start = await player.receive('game_started');
  player.send('request_hint', { request_id: 1 });
  const quick = await player.receive('hint');
  player.send('hint_shown', { hint_id: quick.hint_id });

  player.send('move', { uci: 'g1f3' });
  await player.receive('move_made');
  expect(await player.receive('move_made')).toMatchObject({ san: 'Nf6' });
  player.send('move', { uci: 'f3g1' });
  await player.receive('move_made');
  const repeat = await player.receive('move_made');
  expect(String(repeat.fen).split(' ').slice(0, 4)).toEqual(String(start.fen).split(' ').slice(0, 4));

  player.send('request_hint', { request_id: 2 });
  const earlier = await player.receive('hint');
  player.send('hint_shown', { hint_id: earlier.hint_id });
  player.send('request_think_longer', { request_id: 3 });
  const latest = await player.receive('think_longer', 2_500);
  expect(latest).toMatchObject({ best_uci: 'd2d4' });
  player.send('hint_shown', { hint_id: latest.hint_id });
  player.send('move', { uci: 'd2d4' });
  await player.receive('move_made');
  await player.receive('move_made');
  player.send('hint_shown', { hint_id: latest.hint_id });
  expect(await finishAndReadHints(player)).toEqual({
    1: { uci: 'e2e4', san: 'e4' },
    5: { uci: 'd2d4', san: 'd4' },
  });
});

it('keeps a replaced game’s hint and late acknowledgment out of the new game', async () => {
  const old = await connect();
  old.send('new_game', { difficulty: 'kid', color: 'white' });
  await old.receive('game_started');
  old.send('request_hint', { request_id: 1 });
  const shown = await old.receive('hint');
  old.send('hint_shown', { hint_id: shown.hint_id });
  old.send('request_hint', { request_id: 2 });
  const late = await old.receive('hint');

  const fresh = await connect();
  fresh.send('new_game', { difficulty: 'easy', color: 'white' });
  await fresh.receive('game_started');
  old.send('hint_shown', { hint_id: late.hint_id });
  await old.close();
  await fresh.close();

  const resumed = await connect();
  resumed.send('resume');
  expect(await resumed.receive('game_started')).toMatchObject({ resumed: true, difficulty: 'easy' });
  resumed.send('move', { uci: 'e2e4' });
  await resumed.receive('move_made');
  await resumed.receive('move_made');
  expect(await finishAndReadHints(resumed)).toEqual({});
});

it('gives a displaced bot connection a response or closes it', async () => {
  const original = await connect();
  const originalSocket = [...sockets][0]!;
  original.send('new_game', { difficulty: 'kid', color: 'white' });
  await original.receive('game_started');

  const notified = new Promise<boolean>((resolve) => {
    originalSocket.once('close', () => resolve(true));
    originalSocket.once('message', () => resolve(true));
  });

  const resumed = await connect();
  resumed.send('resume');
  expect(await resumed.receive('game_started')).toMatchObject({ resumed: true });

  if (originalSocket.readyState === WebSocket.OPEN) {
    original.send('move', { uci: 'e2e4' });
  }

  expect(await Promise.race([notified, sleep(1000, false)])).toBe(true);
});
