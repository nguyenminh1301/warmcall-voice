import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Fastify from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { registerWebApp } from '../src/routes/web.js';

const INDEX_HTML = '<!doctype html><title>WarmCall test shell</title><div id="root"></div>';
const tempDirs: string[] = [];

function makeDist(): string {
  const dir = mkdtempSync(join(tmpdir(), 'warmcall-web-'));
  tempDirs.push(dir);
  writeFileSync(join(dir, 'index.html'), INDEX_HTML);
  mkdirSync(join(dir, 'assets'));
  writeFileSync(join(dir, 'assets', 'app.js'), 'console.log("app");');
  return dir;
}

function webApp(distDir: string) {
  const app = Fastify();
  app.get('/health', () => ({ status: 'ok' }));
  app.get('/api/people', () => []);
  registerWebApp(app, { distDir });
  app.setNotFoundHandler((_request, reply) => reply.code(404).send({ error: 'not found' }));
  return app;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('web app routes', () => {
  it('serves index.html for browser-routed paths', async () => {
    const app = webApp(makeDist());
    for (const url of ['/', '/app', '/app/residents', '/app/calls/12', '/try', '/try/call/abc']) {
      const response = await app.inject({ method: 'GET', url });
      expect(response.statusCode, url).toBe(200);
      expect(response.headers['content-type']).toContain('text/html');
      expect(response.body).toBe(INDEX_HTML);
    }
    await app.close();
  });

  it('serves built assets', async () => {
    const app = webApp(makeDist());
    const response = await app.inject({ method: 'GET', url: '/assets/app.js' });
    expect(response.statusCode).toBe(200);
    expect(response.body).toContain('console.log');
    await app.close();
  });

  it('keeps unknown API paths as a JSON 404 and leaves /health alone', async () => {
    const app = webApp(makeDist());
    const missing = await app.inject({ method: 'GET', url: '/api/unknown' });
    expect(missing.statusCode).toBe(404);
    expect(missing.headers['content-type']).toContain('application/json');
    const health = await app.inject({ method: 'GET', url: '/health' });
    expect(health.json()).toEqual({ status: 'ok' });
    await app.close();
  });

  it('does not fall back for other unknown paths', async () => {
    const app = webApp(makeDist());
    const response = await app.inject({ method: 'GET', url: '/twiml/unknown' });
    expect(response.statusCode).toBe(404);
    await app.close();
  });

  it('answers 503 text when the web app is not built', async () => {
    const app = webApp(join(tmpdir(), 'warmcall-missing-dist'));
    const response = await app.inject({ method: 'GET', url: '/app/residents' });
    expect(response.statusCode).toBe(503);
    expect(response.headers['content-type']).toContain('text/plain');
    await app.close();
  });

  it('is wired into the full app without disturbing existing routes', async () => {
    const app = buildApp();
    const health = await app.inject({ method: 'GET', url: '/health' });
    expect(health.statusCode).toBe(200);
    const call = await app.inject({ method: 'GET', url: '/call' });
    expect(call.statusCode).not.toBe(503);
    const api = await app.inject({ method: 'GET', url: '/api/unknown' });
    // Unknown API paths are refused before routing, so a visitor learns nothing about which exist.
    expect(api.statusCode).toBe(401);
    expect(api.headers['content-type']).toContain('application/json');
    await app.close();
  });
});
