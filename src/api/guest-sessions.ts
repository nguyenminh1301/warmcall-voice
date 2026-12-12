import { randomBytes } from 'node:crypto';

const SESSION_TTL_MS = 15 * 60 * 1000;
const MAX_SESSIONS = 5000;

export interface GuestSession {
  viewKey: string;
  /** Set for "Talk as the demo resident": the resident the call is placed as. */
  demoPersonId: number | null;
  expiresAt: number;
}

/**
 * Remembers which browser-guest identity got which view key, so the inbound
 * webhook (which only sees `client:guest-…`) can attach it to the call.
 */
export class GuestSessions {
  private readonly sessions = new Map<string, GuestSession>();

  constructor(private readonly now: () => number = Date.now) {}

  issue(demoPersonId: number | null): { identity: string; viewKey: string } {
    const at = this.now();
    if (this.sessions.size >= MAX_SESSIONS) {
      for (const [identity, session] of this.sessions) {
        if (session.expiresAt <= at) this.sessions.delete(identity);
      }
    }
    const viewKey = randomBytes(16).toString('hex');
    const identity = `guest-${viewKey.slice(0, 16)}`;
    this.sessions.set(identity, { viewKey, demoPersonId, expiresAt: at + SESSION_TTL_MS });
    return { identity, viewKey };
  }

  lookup(identity: string): GuestSession | undefined {
    const session = this.sessions.get(identity);
    if (session === undefined) return undefined;
    if (session.expiresAt <= this.now()) {
      this.sessions.delete(identity);
      return undefined;
    }
    return session;
  }
}
