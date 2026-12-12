import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';

const ADMIN_TOKEN = 'admin-secret-value';

describe('admin session', () => {
  let app: FastifyInstance;

  afterEach(async () => {
    await app.close();
  });

  function start(env: Record<string, string> = {}): void {
    app = buildApp({ config: loadConfig({ ADMIN_TOKEN, ...env }) });
  }

  const signIn = (token: string) =>
    app.inject({ method: 'POST', url: '/api/admin/session', payload: { token } });

  function cookieOf(response: { headers: Record<string, unknown> }): string {
    const header = response.headers['set-cookie'];
    return (Array.isArray(header) ? header[0] : header) as string;
  }

  it('sets an HttpOnly SameSite=Strict cookie that lasts 12 hours', async () => {
    start();
    const response = await signIn(ADMIN_TOKEN);
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ admin: true });
    const cookie = cookieOf(response);
    expect(cookie).toMatch(/^wc_admin=[^;]+; Path=\/; HttpOnly; SameSite=Strict; Max-Age=43200$/);
  });

  it('adds Secure when the public URL is https', async () => {
    start({ PUBLIC_BASE_URL: 'https://example.ngrok.app' });
    expect(cookieOf(await signIn(ADMIN_TOKEN))).toContain('; Secure');
  });

  it('rejects a wrong token and a missing ADMIN_TOKEN', async () => {
    start();
    expect((await signIn('wrong-token-value!')).statusCode).toBe(401);
    expect((await signIn('')).statusCode).toBe(401);
    await app.close();
    start({ ADMIN_TOKEN: '' });
    expect((await signIn('')).statusCode).toBe(401);
  });

  it('accepts the cookie on admin routes and reports the session', async () => {
    start();
    const cookie = cookieOf(await signIn(ADMIN_TOKEN)).split(';')[0] as string;
    expect((await app.inject({ method: 'GET', url: '/api/settings' })).statusCode).toBe(401);
    const settings = await app.inject({ method: 'GET', url: '/api/settings', headers: { cookie } });
    expect(settings.statusCode).toBe(200);
    expect(JSON.stringify(settings.json())).not.toContain(ADMIN_TOKEN);
    const session = await app.inject({ method: 'GET', url: '/api/admin/session', headers: { cookie } });
    expect(session.json()).toEqual({ admin: true });
    const anonymous = await app.inject({ method: 'GET', url: '/api/admin/session' });
    expect(anonymous.json()).toEqual({ admin: false });
  });

  it('still accepts the bearer header', async () => {
    start();
    const response = await app.inject({
      method: 'GET',
      url: '/api/settings',
      headers: { authorization: `Bearer ${ADMIN_TOKEN}` },
    });
    expect(response.statusCode).toBe(200);
  });

  it('rejects a forged or tampered cookie', async () => {
    start();
    const cookie = cookieOf(await signIn(ADMIN_TOKEN)).split(';')[0] as string;
    const tampered = `${cookie.slice(0, -2)}xx`;
    const forged = 'wc_admin=abc.def';
    for (const value of [tampered, forged]) {
      const response = await app.inject({ method: 'GET', url: '/api/settings', headers: { cookie: value } });
      expect(response.statusCode).toBe(401);
    }
  });

  it('signs out: the cookie is cleared and no longer works', async () => {
    start();
    const cookie = cookieOf(await signIn(ADMIN_TOKEN)).split(';')[0] as string;
    const out = await app.inject({ method: 'DELETE', url: '/api/admin/session', headers: { cookie } });
    expect(cookieOf(out)).toContain('Max-Age=0');
    const after = await app.inject({ method: 'GET', url: '/api/settings', headers: { cookie } });
    expect(after.statusCode).toBe(401);
  });

  it('limits repeated failed sign-ins', async () => {
    start();
    for (let i = 0; i < 10; i += 1) await signIn('wrong-token-value!');
    expect((await signIn(ADMIN_TOKEN)).statusCode).toBe(429);
  });
});
