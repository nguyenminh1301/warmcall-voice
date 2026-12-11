import { existsSync } from 'node:fs';
import { buildApp } from './app.js';
import { loadConfig } from './config.js';

// A local `.env` is optional: CI and hosted environments provide variables
// directly, so the server must start on defaults when the file is absent.
if (existsSync('.env')) {
  process.loadEnvFile('.env');
}

try {
  const config = loadConfig(process.env);
  const app = buildApp({ logger: true });
  // Bind to all interfaces: the hosting platform routes traffic to $PORT on 0.0.0.0.
  await app.listen({ port: config.PORT, host: '0.0.0.0' });
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}
