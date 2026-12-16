import { Hono } from 'hono';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { SendMailOptions } from 'nodemailer';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const { sent, sendMail } = vi.hoisted(() => ({ sent: vi.fn(), sendMail: vi.fn() }));
vi.mock('nodemailer', async (importOriginal) => {
  const { createTransport } = await importOriginal<typeof import('nodemailer')>();
  const transport = createTransport({ streamTransport: true, buffer: true });
  sendMail.mockImplementation(async (mail: SendMailOptions) => {
    const result = await transport.sendMail({ ...mail, textEncoding: 'quoted-printable' });
    sent(result.message.toString());
    return result;
  });
  return { default: { createTransport: () => ({ sendMail }) } };
});

let db: typeof import('../src/db.js').db;
let setSignupMode: typeof import('../src/auth/invites.js').setSignupMode;
const app = new Hono();
const dir = mkdtempSync(join(tmpdir(), 'patzer-invite-request-'));

beforeAll(async () => {
  vi.stubEnv('DB_PATH', join(dir, 'patzer.db'));
  vi.stubEnv('SESSION_SECRET', 'invite-request-test-secret');
  ({ db } = await import('../src/db.js'));
  ({ setSignupMode } = await import('../src/auth/invites.js'));
  app.route('/api/auth', (await import('../src/routes/auth.js')).default);
  db.prepare("INSERT INTO users (username, password_hash, role, email) VALUES ('admin', 'unused', 'admin', 'admin@example.test')").run();
  vi.unstubAllEnvs();
});

afterAll(() => {
  db?.close();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('SMTP_HOST', 'smtp.example.test');
  vi.stubEnv('SMTP_PORT', '587');
  vi.stubEnv('SMTP_FROM', 'patzer@example.test');
  vi.stubEnv('INVITE_REQUEST_EMAIL', 'invites@example.test');
  vi.stubEnv('PUBLIC_BASE_URL', 'https://chess.example.test/');
  setSignupMode('invite');
});

afterEach(() => vi.unstubAllEnvs());

let nextIp = 0;
function requestInvite(body: Record<string, unknown> = {}, ip = `192.0.2.${++nextIp}`) {
  return app.request('/api/auth/invite-request', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': ip },
    body: JSON.stringify({ name: 'Alice Knight', email: 'alice@example.test', ...body }),
  });
}

describe('invite requests', () => {
  it('emails the configured recipient with the reply address and escaped request', async () => {
    const response = await requestInvite({
      name: '  Alice <Chess>  ',
      email: "alice'o@example.test",
      message: 'We played <chess> & talked about "Patzer".',
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
    await vi.waitFor(() => expect(sent).toHaveBeenCalledTimes(1));
    const email = (sent.mock.calls[0]![0] as string)
      .replace(/=\r\n/g, '')
      .replace(/=([\dA-F]{2})/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));
    expect(email).toContain('To: invites@example.test');
    expect(email).toContain("Reply-To: alice'o@example.test");
    expect(email).toContain('Alice &lt;Chess&gt;');
    expect(email).toContain('alice&#39;o@example.test');
    expect(email).toContain('We played &lt;chess&gt; &amp; talked about &quot;Patzer&quot;.');
    expect(email).toContain('href="https://chess.example.test/admin/invites"');
  });

  it('emails administrators when the recipient is unset, including in closed signup mode', async () => {
    vi.stubEnv('INVITE_REQUEST_EMAIL', undefined);
    setSignupMode('closed');

    expect(await (await app.request('/api/auth/config')).json()).toMatchObject({ invite_requests_enabled: true });
    expect(await (await requestInvite()).json()).toEqual({ ok: true });
    await vi.waitFor(() => expect(sent).toHaveBeenCalledTimes(1));
    expect(sent.mock.calls[0]![0]).toContain('To: admin@example.test');
  });

  it.each([
    ['name', '  '], ['email', 'not-an-address'], ['message', 'x'.repeat(501)],
  ])('rejects invalid %s', async (field, value) => {
    const response = await requestInvite({ [field]: value });
    expect(response.status).toBe(400);
    expect(sendMail).not.toHaveBeenCalled();
  });

  it('quietly drops a request with the honeypot filled', async () => {
    const response = await requestInvite({ website: 'https://example.test' });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
    expect(sendMail).not.toHaveBeenCalled();
  });

  it.each(['open signup', 'disabled SMTP', 'no recipient'])('hides invite requests and sends no email with %s', async (condition) => {
    if (condition === 'open signup') setSignupMode('open');
    if (condition === 'disabled SMTP') vi.stubEnv('SMTP_HOST', '');
    if (condition === 'no recipient') {
      vi.stubEnv('INVITE_REQUEST_EMAIL', '');
      db.prepare("UPDATE users SET email = NULL WHERE username = 'admin'").run();
    }
    try {
      expect(await (await app.request('/api/auth/config')).json()).toMatchObject({ invite_requests_enabled: false });
      expect(await (await requestInvite()).json()).toEqual({ ok: true });
      expect(sendMail).not.toHaveBeenCalled();
    } finally {
      if (condition === 'no recipient') {
        db.prepare("UPDATE users SET email = 'admin@example.test' WHERE username = 'admin'").run();
      }
    }
  });

  it.each(['IP', 'email'])('rate-limits repeats by %s', async (by) => {
    vi.stubEnv('SMTP_HOST', '');
    for (let attempt = 0; attempt < 10; attempt++) {
      const email = by === 'IP' ? `visitor${attempt}@example.test` : 'visitor@example.test';
      const ip = by === 'IP' ? '198.51.100.1' : undefined;
      expect((await requestInvite({ email }, ip)).status).toBe(200);
    }
    const response = by === 'IP'
      ? await requestInvite({ email: 'different@example.test' }, '198.51.100.1')
      : await requestInvite({ email: 'VISITOR@example.test' });
    expect(response.status).toBe(429);
    const retryAfter = Number(response.headers.get('Retry-After'));
    expect(retryAfter).toBeGreaterThan(0);
    expect(await response.json()).toEqual({ error: 'rate_limited', retry_after: retryAfter });
  });
});
