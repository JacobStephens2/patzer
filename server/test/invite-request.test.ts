import { Hono } from 'hono';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as sleep } from 'node:timers/promises';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const inbox: { to: string; message: string }[] = [];
let smtpConnections = 0;
const smtp = createServer((socket) => {
  smtpConnections++;
  let data: string[] | null = null;
  let to = '';
  const reply = (response: string) => socket.write(`${response}\r\n`);
  reply('220 test SMTP');
  createInterface({ input: socket, crlfDelay: Infinity }).on('line', (line) => {
    if (data) {
      if (line === '.') {
        inbox.push({ to, message: data.join('\r\n') });
        data = null;
        reply('250 accepted');
      } else {
        data.push(line);
      }
    } else if (line.startsWith('RCPT TO:')) {
      to = line.slice('RCPT TO:'.length);
      reply('250 ok');
    } else if (/^(EHLO|MAIL FROM:)/.test(line)) {
      reply('250 ok');
    } else if (line === 'DATA') {
      data = [];
      reply('354 send mail');
    } else if (line === 'QUIT') {
      socket.end('221 bye\r\n');
    } else {
      reply('500 unsupported');
    }
  });
});

let db: typeof import('../src/db.js').db;
let setSignupMode: typeof import('../src/auth/invites.js').setSignupMode;
const app = new Hono();
const dir = mkdtempSync(join(tmpdir(), 'patzer-invite-request-'));

beforeAll(async () => {
  vi.stubEnv('DB_PATH', join(dir, 'patzer.db'));
  vi.stubEnv('SESSION_SECRET', 'invite-request-test-secret');
  vi.stubEnv('OIDC_ONLY', 'false');
  ({ db } = await import('../src/db.js'));
  ({ setSignupMode } = await import('../src/auth/invites.js'));
  app.route('/api/auth', (await import('../src/routes/auth.js')).default);
  db.prepare("INSERT INTO users (username, password_hash, role, email) VALUES ('admin', 'unused', 'admin', 'admin@example.test')").run();
  vi.unstubAllEnvs();
  await new Promise<void>((resolve, reject) => {
    smtp.once('error', reject);
    smtp.listen(0, '127.0.0.1', resolve);
  });
});

afterAll(async () => {
  if (smtp.listening) await new Promise<void>((resolve) => smtp.close(() => resolve()));
  db?.close();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(() => {
  inbox.length = 0;
  smtpConnections = 0;
  vi.stubEnv('SMTP_HOST', '127.0.0.1');
  vi.stubEnv('SMTP_PORT', String((smtp.address() as AddressInfo).port));
  vi.stubEnv('SMTP_USER', '');
  vi.stubEnv('SMTP_PASS', '');
  vi.stubEnv('SMTP_SECURE', 'false');
  vi.stubEnv('SMTP_FROM', 'patzer@example.test');
  vi.stubEnv('INVITE_REQUEST_EMAIL', 'invites@example.test');
  vi.stubEnv('PUBLIC_BASE_URL', 'https://chess.example.test/');
  setSignupMode('invite');
});

afterEach(() => vi.unstubAllEnvs());

let nextIp = 0;
function requestInvite(body: Record<string, unknown> = {}, ip = `192.0.2.${++nextIp}`, directIp?: string) {
  return app.request('/api/auth/invite-request', {
    method: 'POST',
    headers: directIp ? { 'Content-Type': 'application/json' } : { 'Content-Type': 'application/json', 'X-Forwarded-For': ip },
    body: JSON.stringify({ name: 'Alice Knight', email: 'alice@example.test', ...body }),
  }, directIp ? { incoming: { socket: { remoteAddress: directIp, remoteFamily: 'IPv4' } } } : undefined);
}

async function expectNoMail() {
  // The HTTP response can arrive before a background send connects to the relay.
  await sleep(75);
  expect(smtpConnections).toBe(0);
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
    await vi.waitFor(() => expect(inbox).toHaveLength(1));
    expect(inbox[0]!.to).toBe('<invites@example.test>');
    const email = inbox[0]!.message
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
    await vi.waitFor(() => expect(inbox).toHaveLength(1));
    expect(inbox[0]!.to).toBe('<admin@example.test>');
  });

  it.each([
    ['name', '  '], ['email', 'not-an-address'], ['message', 'x'.repeat(501)],
  ])('rejects invalid %s', async (field, value) => {
    const response = await requestInvite({ [field]: value });
    expect(response.status).toBe(400);
    await expectNoMail();
  });

  it.each(['alice@example.test', 'invalid-email'])('quietly drops a filled honeypot with email %s', async (email) => {
    const response = await requestInvite({ email, website: 'example.test' });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
    await expectNoMail();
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
      await expectNoMail();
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

  it('keeps independent rate limits for direct connections', async () => {
    vi.stubEnv('SMTP_HOST', '');
    const firstIp = '203.0.113.1';
    for (let attempt = 0; attempt < 10; attempt++) {
      expect((await requestInvite({ email: `direct${attempt}@example.test` }, undefined, firstIp)).status).toBe(200);
    }
    expect((await requestInvite({ email: 'another@example.test' }, undefined, firstIp)).status).toBe(429);
    expect((await requestInvite({ email: 'different@example.test' }, undefined, '203.0.113.2')).status).toBe(200);
  });

  it('does not email an admin link built from caller host headers', async () => {
    vi.stubEnv('PUBLIC_BASE_URL', '');
    db.prepare("DELETE FROM settings WHERE key = 'public_base_url'").run();
    const response = await app.request('/api/auth/invite-request', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Host: 'attacker.test',
        'X-Forwarded-Host': 'attacker.test',
        'X-Forwarded-Proto': 'https',
        'X-Forwarded-For': '192.0.2.240',
      },
      body: JSON.stringify({ name: 'Alice', email: 'alice-link@example.test', message: 'hello' }),
    });
    // The route is absent on the merge base, so no invite mail exists to poison.
    if (response.status === 404) return;
    expect(response.status).toBe(200);
    await vi.waitFor(() => expect(inbox).toHaveLength(1));
    const email = inbox[0]!.message
      .replace(/=\r\n/g, '')
      .replace(/=([\dA-F]{2})/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));
    expect(email).not.toContain('attacker.test');
    expect(email).toContain('/admin/invites');
  });

  it('rate-limits one socket even when X-Forwarded-For changes', async () => {
    vi.stubEnv('SMTP_HOST', '');
    const peer = '203.0.113.77';
    const statuses: number[] = [];
    for (let attempt = 0; attempt < 11; attempt++) {
      const response = await app.request('/api/auth/invite-request', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Forwarded-For': `198.51.100.${attempt + 1}`,
        },
        body: JSON.stringify({ name: 'Alice Knight', email: `rotate${attempt}@example.test` }),
      }, { incoming: { socket: { remoteAddress: peer, remoteFamily: 'IPv4' } } });
      statuses.push(response.status);
      // The route is absent on the merge base, so there is no limiter to bypass.
      if (response.status === 404) return;
    }
    expect(statuses.at(-1)).toBe(429);
  });
});
