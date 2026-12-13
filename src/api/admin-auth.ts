import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Config } from '../config.js';

export const ADMIN_COOKIE = 'wc_admin';
/** Admin keys shorter than this trigger a startup warning. */
export const ADMIN_KEY_MIN_LENGTH = 16;
const SESSION_MS = 12 * 60 * 60 * 1000;

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

/** Compares SHA-256 digests so the comparison leaks neither content nor length. */
function digestEqual(a: string, b: string): boolean {
  const left = createHash('sha256').update(a).digest();
  const right = createHash('sha256').update(b).digest();
  return timingSafeEqual(left, right);
}

function readCookie(header: string | undefined, name: string): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index > 0 && part.slice(0, index).trim() === name) return part.slice(index + 1).trim();
  }
  return undefined;
}

/**
 * Admin access: either the `ADMIN_TOKEN` bearer header or a signed session cookie.
 * Sessions live in memory (a restart signs everyone out); the cookie holds a random
 * session id plus its HMAC under a per-process key.
 */
export class AdminAuth {
  private readonly sessions = new Map<string, number>();
  private readonly key = randomBytes(32);

  constructor(
    private readonly config: Pick<Config, 'ADMIN_TOKEN' | 'PUBLIC_BASE_URL'>,
    private readonly now: () => number = Date.now,
  ) {}

  private sign(id: string): string {
    return createHmac('sha256', this.key).update(id).digest('base64url');
  }

  /** True when `given` equals the configured admin token (constant time). */
  checkToken(given: string): boolean {
    const expected = this.config.ADMIN_TOKEN;
    return expected !== undefined && expected !== '' && digestEqual(given, expected);
  }

  /** Starts a session and returns the `Set-Cookie` header value. */
  createSession(): string {
    const at = this.now();
    for (const [id, expiresAt] of this.sessions) {
      if (expiresAt <= at) this.sessions.delete(id);
    }
    const id = randomBytes(24).toString('base64url');
    this.sessions.set(id, at + SESSION_MS);
    return this.cookie(`${id}.${this.sign(id)}`, SESSION_MS / 1000);
  }

  /** Ends the session carried by the request, if any. */
  destroySession(request: FastifyRequest): void {
    const id = this.sessionId(request);
    if (id !== undefined) this.sessions.delete(id);
  }

  /** `Set-Cookie` value that removes the cookie in the browser. */
  clearCookie(): string {
    return this.cookie('', 0);
  }

  private cookie(value: string, maxAgeS: number): string {
    const secure = this.config.PUBLIC_BASE_URL?.startsWith('https://') ? '; Secure' : '';
    return `${ADMIN_COOKIE}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAgeS}${secure}`;
  }

  private sessionId(request: FastifyRequest): string | undefined {
    const value = readCookie(request.headers.cookie, ADMIN_COOKIE);
    if (!value) return undefined;
    const dot = value.lastIndexOf('.');
    if (dot <= 0) return undefined;
    const id = value.slice(0, dot);
    return safeEqual(value.slice(dot + 1), this.sign(id)) ? id : undefined;
  }

  /** True for a valid session cookie or a matching bearer header. */
  isAdmin(request: FastifyRequest): boolean {
    const header = request.headers.authorization;
    if (header?.startsWith('Bearer ') && this.checkToken(header.slice('Bearer '.length))) {
      return true;
    }
    const id = this.sessionId(request);
    if (id === undefined) return false;
    const expiresAt = this.sessions.get(id);
    if (expiresAt === undefined) return false;
    if (expiresAt <= this.now()) {
      this.sessions.delete(id);
      return false;
    }
    return true;
  }

  /** Replies 401 and returns false unless the request is from an admin. */
  require(request: FastifyRequest, reply: FastifyReply): boolean {
    if (this.isAdmin(request)) return true;
    void reply.code(401).send({ error: 'unauthorized' });
    return false;
  }
}
