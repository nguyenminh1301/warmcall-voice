import { parseIncoming, type OutgoingMessage } from './protocol.js';

export type ChatMessage = { role: 'system' | 'user' | 'assistant'; content: string };

export type ReplyStreamer = (
  history: readonly ChatMessage[],
  signal: AbortSignal,
) => AsyncIterable<string>;

export type TurnMetric = {
  promptAt: number;
  firstTokenAt?: number;
  lastTokenAt?: number;
  interrupted: boolean;
  failed: boolean;
};

/** Spoken when the reply stream fails part-way, so the caller is never left waiting. */
export const BRIDGE_LINE = 'Sorry, I lost my train of thought. Could you say that again?';

export interface RelaySessionOptions {
  send: (message: OutgoingMessage) => void;
  streamer: ReplyStreamer;
  systemPrompt: string;
  now?: () => number;
  log?: (event: string, data?: Record<string, unknown>) => void;
}

/** State of the reply currently being streamed. */
interface ActiveReply {
  controller: AbortController;
  metric: TurnMetric;
  /** Assistant message of this reply; created when the first text arrives. */
  message?: ChatMessage;
}

/** Per-call conversation state: history, streaming of replies and interruption handling. */
export class RelaySession {
  private readonly send: (message: OutgoingMessage) => void;
  private readonly streamer: ReplyStreamer;
  private readonly now: () => number;
  private readonly log: (event: string, data?: Record<string, unknown>) => void;
  private readonly messages: ChatMessage[];
  private readonly metrics: TurnMetric[] = [];
  private active: ActiveReply | undefined;
  private sid: string | undefined;

  constructor(options: RelaySessionOptions) {
    this.send = options.send;
    this.streamer = options.streamer;
    this.now = options.now ?? Date.now;
    this.log = options.log ?? (() => undefined);
    this.messages = [{ role: 'system', content: options.systemPrompt }];
  }

  get history(): readonly ChatMessage[] {
    return this.messages;
  }

  get turns(): readonly TurnMetric[] {
    return this.metrics;
  }

  get callSid(): string | undefined {
    return this.sid;
  }

  /** Handles one raw frame; resolves when the work it started (including a reply stream) is done. */
  async handle(raw: string): Promise<void> {
    const message = parseIncoming(raw);
    if (!message) {
      this.log('relay.invalid_message', { length: raw.length });
      return;
    }
    switch (message.type) {
      case 'setup':
        this.sid = message.callSid;
        return;
      case 'prompt':
        if (!message.last) return;
        await this.reply(message.voicePrompt);
        return;
      case 'interrupt':
        this.interrupt(message.utteranceUntilInterrupt);
        return;
      case 'dtmf':
        this.log('relay.dtmf', { digit: message.digit });
        return;
      case 'error':
        this.log('relay.error', { description: message.description });
        return;
    }
  }

  /** Aborts any in-flight reply; call when the socket closes. */
  close(): void {
    this.abortActive();
  }

  private abortActive(): void {
    if (!this.active) return;
    this.active.metric.interrupted = true;
    this.active.controller.abort();
    this.active = undefined;
  }

  private interrupt(heard: string): void {
    const reply = this.active;
    if (reply) {
      // The stream is still running: stop it and keep only what was spoken.
      this.abortActive();
      if (reply.message) reply.message.content = heard;
    } else {
      // The reply already finished streaming; the caller heard only part of it.
      const last = this.messages[this.messages.length - 1];
      if (last?.role === 'assistant') last.content = heard;
      const metric = this.metrics[this.metrics.length - 1];
      if (metric) metric.interrupted = true;
    }
    this.dropEmptyTrailingAssistant();
  }

  private dropEmptyTrailingAssistant(): void {
    const last = this.messages[this.messages.length - 1];
    if (last?.role === 'assistant' && last.content === '') this.messages.pop();
  }

  private async reply(userText: string): Promise<void> {
    this.abortActive();
    this.messages.push({ role: 'user', content: userText });

    const metric: TurnMetric = { promptAt: this.now(), interrupted: false, failed: false };
    this.metrics.push(metric);
    const reply: ActiveReply = { controller: new AbortController(), metric };
    this.active = reply;
    const { signal } = reply.controller;

    const append = (text: string): void => {
      if (!reply.message) {
        reply.message = { role: 'assistant', content: '' };
        this.messages.push(reply.message);
      }
      reply.message.content += text;
    };

    // Resolves when the reply is aborted, so a streamer that ignores the signal cannot block us.
    const aborted = new Promise<'aborted'>((resolve) => {
      signal.addEventListener('abort', () => resolve('aborted'), { once: true });
    });

    // The streamer gets a copy so later pushes cannot change what it received.
    const iterator = this.streamer([...this.messages], signal)[Symbol.asyncIterator]();
    try {
      for (;;) {
        const step = await Promise.race([iterator.next(), aborted]);
        if (step === 'aborted' || signal.aborted) {
          void Promise.resolve(iterator.return?.()).catch(() => undefined);
          return;
        }
        if (step.done) break;
        const token = step.value;
        if (token === '') continue;
        const at = this.now();
        metric.firstTokenAt ??= at;
        metric.lastTokenAt = at;
        append(token);
        this.send({ type: 'text', token, last: false });
      }
      this.send({ type: 'text', token: '', last: true });
      if (this.active === reply) this.active = undefined;
    } catch (error) {
      if (signal.aborted) return;
      metric.failed = true;
      this.log('relay.stream_failed', {
        message: error instanceof Error ? error.message : String(error),
      });
      append(BRIDGE_LINE);
      this.send({ type: 'text', token: BRIDGE_LINE, last: false });
      this.send({ type: 'text', token: '', last: true });
      if (this.active === reply) this.active = undefined;
    }
  }
}
