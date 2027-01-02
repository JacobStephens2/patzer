import { expect, it } from 'vitest';
import { Hono } from 'hono';
import { streamSSE } from 'hono/streaming';
import { keepAlive } from '../src/routes/keepAlive.js';

// Answers are checked whole before they are sent, so a slow model leaves the
// connection silent for minutes, and proxies cut silent connections.

it('sends something while the answer is on its way, and nothing after it', async () => {
  const app = new Hono();
  app.get('/', (c) => streamSSE(c, async (stream) => {
    const stop = keepAlive(stream, 10);
    await stream.sleep(65);
    stop();
    await stream.writeSSE({ data: 'the answer' });
    await stream.sleep(40);
    await stream.writeSSE({ event: 'done', data: '' });
  }));
  const text = await (await app.request('/')).text();
  const [before, after] = text.split('data: the answer');
  expect(before!.match(/event: ping/g)!.length).toBeGreaterThan(1);
  expect(after).not.toContain('ping');
});
