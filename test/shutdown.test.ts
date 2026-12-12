import { describe, expect, it, vi } from 'vitest';
import { createShutdown } from '../src/shutdown.js';

function parts(overrides: Partial<Parameters<typeof createShutdown>[0]> = {}) {
  const order: string[] = [];
  return {
    order,
    parts: {
      stops: [() => order.push('scheduler'), () => order.push('worker')],
      closeApp: () => {
        order.push('app');
        return Promise.resolve();
      },
      closeDatabase: () => order.push('database'),
      log: { info: vi.fn(), error: vi.fn() },
      ...overrides,
    },
  };
}

describe('createShutdown', () => {
  it('stops timers, then closes the server, then the database', async () => {
    const { order, parts: p } = parts();
    expect(await createShutdown(p)('SIGTERM')).toBe(0);
    expect(order).toEqual(['scheduler', 'worker', 'app', 'database']);
  });

  it('runs once when signalled twice', async () => {
    const { order, parts: p } = parts();
    const shutdown = createShutdown(p);
    await Promise.all([shutdown('SIGTERM'), shutdown('SIGINT')]);
    expect(order.filter((step) => step === 'database')).toHaveLength(1);
  });

  it('still closes the database and returns 1 when closing the server fails', async () => {
    const { order, parts: p } = parts({ closeApp: () => Promise.reject(new Error('stuck')) });
    expect(await createShutdown(p)('SIGINT')).toBe(1);
    expect(order).toContain('database');
  });
});
