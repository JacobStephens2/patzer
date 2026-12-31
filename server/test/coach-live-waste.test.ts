import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { createServer, type Server, type ServerResponse } from 'node:http';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { getRequestListener } from '@hono/node-server';
import { Hono } from 'hono';
import WebSocket from 'ws';

// The live coach cost money for answers nobody saw: the play socket asked the
// model after every mistake and sent messages the browser never read, and an
// explanation the player had already left kept being written. A model that
// counts its calls, and never finishes one unless told to, sees both.

const dir = mkdtempSync(join(tmpdir(), 'patzer-live-waste-'));
let model: Server;
let app: Server;
let url: string;
let headers: Record<string, string>;
let asked: { response: ServerResponse; closed: Promise<unknown> }[] = [];
let shutdown: () => void;

beforeAll(async () => {
  process.env.DB_PATH = join(dir, 'waste.db');
  process.env.STOCKFISH_PATH = resolve(import.meta.dirname, 'fixtures/fake-engine.mjs');
  process.env.FAKE_ENGINE_MODE = 'every-move-loses';
  model = createServer((req, res) => {
    if (req.method === 'GET') { res.end(JSON.stringify({ data: [{ id: 'fake' }] })); return; }
    req.resume();
    asked.push({ response: res, closed: once(res, 'close') });
  });
  model.listen(0, '127.0.0.1');
  await once(model, 'listening');

  const { attachPlayWebSocket } = await import('../src/ws/play.js');
  const { default: setup } = await import('../src/routes/setup.js');
  const { default: coach } = await import('../src/routes/coach.js');
  const { setCoachEngine } = await import('../src/coach/coaching.js');
  const { db, setSetting } = await import('../src/db.js');
  const { terminateAllActiveEngines } = await import('../src/chess/stockfish.js');
  setCoachEngine(async () => null);
  shutdown = () => { terminateAllActiveEngines(); db.close(); };

  const routes = new Hono();
  routes.route('/', setup);
  routes.route('/coach', coach);
  app = createServer(getRequestListener(routes.fetch));
  attachPlayWebSocket(app);
  app.listen(0, '127.0.0.1');
  await once(app, 'listening');
  url = `http://127.0.0.1:${(app.address() as { port: number }).port}`;
  const response = await fetch(`${url}/init`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'player', password: 'practice-password', display_name: 'Practice Player' }),
  });
  expect(response.status).toBe(200);
  headers = { Cookie: response.headers.get('set-cookie')!.split(';')[0]!, 'Content-Type': 'application/json' };
  setSetting('llm_provider', 'vllm');
  setSetting('vllm_url', `http://127.0.0.1:${(model.address() as { port: number }).port}`);
  setSetting('vllm_model', 'fake');
  db.prepare(`UPDATE profiles SET coach_behavior = 'always_on_pedagogical'`).run();
});

beforeEach(() => { asked = []; });

afterAll(async () => {
  for (const { response } of asked) response.destroy();
  app?.closeAllConnections();
  model?.closeAllConnections();
  app?.close();
  model?.close();
  shutdown?.();
  rmSync(dir, { recursive: true, force: true });
});

it('leaves the live explanation to the browser: a blunder on the play socket asks the model nothing', async () => {
  const ws = new WebSocket(`${url.replace('http:', 'ws:')}/ws/play`, { headers });
  const seen: { type: string; classification?: string }[] = [];
  ws.on('message', (raw) => seen.push(JSON.parse(raw.toString())));
  await once(ws, 'open');
  const until = async (type: string) => {
    while (!seen.some((m) => m.type === type)) await once(ws, 'message');
    return seen.find((m) => m.type === type)!;
  };
  // The fake engine says whoever moves next is better, so any move is a blunder.
  ws.send(JSON.stringify({ type: 'new_game', color: 'white', difficulty: 'kid' }));
  await until('game_started');
  ws.send(JSON.stringify({ type: 'move', uci: 'f2f3' }));
  expect((await until('move_classified')).classification).toMatch(/blunder|mistake/);
  // The old code asked right after sending that message.
  await new Promise((done) => setTimeout(done, 300));
  expect(asked).toHaveLength(0);
  expect(seen.map((m) => m.type)).not.toContain('coach_done');
  ws.close();
}, 10_000);

it('stops the model when the player leaves an explanation before it is written', async () => {
  const leave = new AbortController();
  const request = fetch(`${url}/coach/explain`, {
    method: 'POST', headers, signal: leave.signal,
    body: JSON.stringify({
      fen: 'rnbqkbnr/pppp1ppp/8/4p2Q/4P3/8/PPPP1PPP/RNB1KBNR b KQkq - 1 2', player: 'Black',
      played_san: 'Ke7', best_san: 'Nc6', classification: 'blunder', cp_loss: 1000, user_perspective: true,
    }),
  }).then((r) => r.text()).catch(() => 'left');
  while (!asked.length) await new Promise((done) => setTimeout(done, 20));
  leave.abort();
  await request;
  // The model's side of the connection closes although it never answered.
  await asked[0]!.closed;
  expect(asked).toHaveLength(1);
}, 10_000);
