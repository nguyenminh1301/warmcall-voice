import type { EventName } from '../shared/api-types.js';

/**
 * One event on the in-process bus. `full` is the complete payload. Events about a
 * guest carry `redacted` (metadata only, or null when public subscribers get nothing).
 */
export interface BusMessage {
  event: EventName;
  callId: number;
  /** True when the event concerns a guest, whose content is private. */
  guest: boolean;
  /** Key of the browser guest call this event belongs to, if any. */
  viewKey: string | null;
  full: object;
  redacted: object | null;
}

export type BusListener = (message: BusMessage) => void;

/** Who is listening: decides how much of a guest event they may see. */
export interface Audience {
  admin: boolean;
  viewKey: string | null;
}

/** Fan-out of server events to the SSE subscribers of this process. */
export class EventBus {
  private readonly listeners = new Set<BusListener>();

  subscribe(listener: BusListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  publish(message: BusMessage): void {
    for (const listener of [...this.listeners]) {
      try {
        listener(message);
      } catch {
        // One broken subscriber must not stop the others or the call.
      }
    }
  }

  get subscriberCount(): number {
    return this.listeners.size;
  }
}

/** The payload this audience may see, or null when the event is withheld from them. */
export function payloadFor(message: BusMessage, audience: Audience): object | null {
  if (!message.guest || audience.admin) return message.full;
  if (audience.viewKey !== null && audience.viewKey === message.viewKey) return message.full;
  return message.redacted;
}

/** Database-level hooks, so plain insert helpers can publish without knowing the bus. */
export interface DbEventHooks {
  alertInserted(id: number): void;
  toolEventInserted(id: number): void;
}

const buses = new WeakMap<object, EventBus>();
const hooks = new WeakMap<object, DbEventHooks>();

/** Associates a bus (and optional insert hooks) with a database handle. */
export function attachBus(db: object, bus: EventBus, dbHooks?: DbEventHooks): void {
  buses.set(db, bus);
  if (dbHooks) hooks.set(db, dbHooks);
}

export function busOf(db: object): EventBus | undefined {
  return buses.get(db);
}

/** Runs a hook; a failing publisher never breaks the insert that triggered it. */
export function runDbHook(db: object, name: keyof DbEventHooks, id: number): void {
  try {
    hooks.get(db)?.[name](id);
  } catch {
    // Publishing is best effort.
  }
}
