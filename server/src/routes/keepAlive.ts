import type { SSEStreamingApi } from 'hono/streaming';

/**
 * Keep a quiet answer's connection open. The coach checks a whole answer before
 * it sends any of it, and a slow model can take minutes; a reverse proxy cuts a
 * connection that stays silent (nginx after 60 seconds), and the player would
 * see an error for an answer that was on its way. An event, not an SSE comment:
 * the browser reads a comment as an empty piece of text.
 */
export function keepAlive(stream: SSEStreamingApi, everyMs = 20_000): () => void {
  const timer = setInterval(() => { void stream.writeSSE({ event: 'ping', data: '' }).catch(() => undefined); }, everyMs);
  timer.unref();
  const stop = () => clearInterval(timer);
  stream.onAbort(stop);
  return stop;
}
