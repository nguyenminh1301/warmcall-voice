import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { VOICE_CHOICES } from '../src/relay/voices.js';

describe('browser call page', () => {
  let app: FastifyInstance;

  afterEach(async () => {
    await app.close();
  });

  function start(): void {
    app = buildApp({ config: loadConfig({}) });
  }

  it('serves the page that loads the local Voice SDK bundle', async () => {
    start();
    const response = await app.inject({ method: 'GET', url: '/call' });
    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toContain('text/html');
    expect(response.body).toContain('twilio-voice.min.js');
  });

  it('lists the nine voices with only id and label', async () => {
    start();
    const response = await app.inject({ method: 'GET', url: '/call/voices' });
    expect(response.statusCode).toBe(200);
    const voices = response.json<{ id: string; label: string }[]>();
    expect(voices.map((voice) => voice.id)).toEqual(VOICE_CHOICES.map((voice) => voice.id));
    expect(voices).toHaveLength(9);
    for (const voice of voices) {
      expect(Object.keys(voice).sort()).toEqual(['id', 'label']);
    }
  });

  it('serves the Voice SDK browser bundle', async () => {
    start();
    const response = await app.inject({ method: 'GET', url: '/vendor/twilio-voice.min.js' });
    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toContain('application/javascript');
    expect(response.body.length).toBeGreaterThan(1000);
  });
});
