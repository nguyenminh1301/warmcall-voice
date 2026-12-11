import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { FastifyInstance } from 'fastify';
import { VOICE_CHOICES } from '../relay/voices.js';

// This file lives in `src/routes` and, once built, in `dist/routes`, so the
// package root is two levels up in both cases.
const packageRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

/** Reads the browser bundle of the Voice SDK from the installed package. */
function readVoiceSdkBundle(): string {
  const require = createRequire(import.meta.url);
  // The package only exports its entry point, so locate the root from it
  // (`<root>/es5/twilio.js`) and read the minified browser build.
  const entry = require.resolve('@twilio/voice-sdk');
  const sdkRoot = dirname(dirname(entry));
  return readFileSync(join(sdkRoot, 'dist', 'twilio.min.js'), 'utf8');
}

/** Serves the browser page used to place test calls and the files it needs. */
export function registerCallPageRoute(app: FastifyInstance): void {
  const page = readFileSync(join(packageRoot, 'public', 'call.html'), 'utf8');
  const sdkBundle = readVoiceSdkBundle();
  const voices = VOICE_CHOICES.map(({ id, label }) => ({ id, label }));

  app.get('/call', (_request, reply) => reply.type('text/html; charset=utf-8').send(page));
  app.get('/call/voices', () => voices);
  app.get('/vendor/twilio-voice.min.js', (_request, reply) =>
    reply.type('application/javascript; charset=utf-8').send(sdkBundle),
  );
}
