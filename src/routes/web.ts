import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import fastifyStatic from '@fastify/static';
import type { FastifyInstance, FastifyReply } from 'fastify';

export interface WebAppOptions {
  /** Directory holding the built web app (`index.html` and `assets/`). */
  distDir: string;
}

/** Paths that receive the single-page app shell; every other unknown path keeps its normal 404. */
const SPA_PATHS = ['/', '/app', '/app/*', '/try', '/try/*'];

/**
 * Serves the built dashboard and Try-it page. Static assets are served from `distDir`, and the
 * browser-routed paths fall back to `index.html`. Without a build the fallback answers 503 so
 * tests and a plain `npm run dev` server still start.
 */
export function registerWebApp(app: FastifyInstance, options: WebAppOptions): void {
  const distDir = resolve(options.distDir);
  const indexPath = join(distDir, 'index.html');

  if (existsSync(distDir)) {
    void app.register(fastifyStatic, {
      root: distDir,
      index: false,
      wildcard: false,
      // Hashed build assets never change; the HTML shell must always be revalidated.
      setHeaders: (response, path) => {
        response.header(
          'cache-control',
          path.startsWith(join(distDir, 'assets')) ? 'public, max-age=31536000, immutable' : 'no-cache',
        );
      },
    });
  }

  const serveIndex = async (_request: unknown, reply: FastifyReply) => {
    if (!existsSync(indexPath)) {
      return reply.code(503).type('text/plain').send('Web app is not built. Run npm run build.');
    }
    const html = await readFile(indexPath, 'utf8');
    return reply.header('cache-control', 'no-cache').type('text/html; charset=utf-8').send(html);
  };

  for (const path of SPA_PATHS) {
    app.get(path, serveIndex);
  }
}
