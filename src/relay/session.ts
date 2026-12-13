import type { ModelMessage, ToolSet } from 'ai';
import { CANNED } from '../agent/canned.js';
import type { CallContext, HandoffReasonCode } from '../agent/call-context.js';
import { CRISIS_SCRIPTS, detectCrisis, type CrisisKind } from '../agent/crisis.js';
import type { ReplyRouter } from '../llm/router/router.js';
import type { RouterEvent, TaskClass } from '../llm/router/types.js';
export { BRIDGE_LINE } from './bridge-line.js';
import { parseIncoming, type OutgoingMessage } from './protocol.js';

/** Starts a timer and returns a function that cancels it. */
export type SetTimer = (run: () => void, ms: number) => () => void;

const defaultSetTimer: SetTimer = (run, ms) => {
  const handle = setTimeout(run, ms);
  return () => clearTimeout(handle);
};

/**
 * How long a spoken line needs before the call may be ended. The relay does not
 * document whether `end` waits for queued speech, so the server waits itself:
 * roughly 65 ms per character plus a short margin, at most 15 seconds.
 */
export function speechDelayMs(text: string): number {
  return Math.min(15000, 600 + 65 * text.length);
}

export type TurnMetric = {
  promptAt: number;
  firstTokenAt?: number;
  lastTokenAt?: number;
  interrupted: boolean;
  failed: boolean;
  provider?: string;
  hedged: boolean;
};

/** One spoken or heard turn, emitted once it is complete, for persistence. */
export interface TurnRecord {
  idx: number;
  role: 'user' | 'assistant';
  text: string;
  spokenText?: string;
  interrupted: boolean;
  provider?: string;
  model?: string;
  ttftMs?: number;
  totalMs?: number;
  hedged: boolean;
  fallback: boolean;
  /** True when the reply ended with a router failure and a canned line was spoken. */
  failed?: boolean;
}

export interface RelaySessionOptions {
  send: (message: OutgoingMessage) => void;
  router: ReplyRouter;
  ctx: CallContext;
  /** 'conversation' for real calls, 'dev' for the text fake. */
  taskClass: TaskClass;
  /** Router stickiness key, `String(ctx.callId)`. */
  callKey: string;
  /** Called before every request, because verification can change the instructions. */
  buildInstructions: () => string;
  tools: ToolSet;
  now?: () => number;
  log?: (event: string, data?: Record<string, unknown>) => void;
  onTurn?: (turn: TurnRecord) => void;
  onCrisis?: (kind: CrisisKind, utterance: string) => void;
  /** Called once when the call is closed after two consecutive failed replies. */
  onAgentFailure?: () => void;
  /** Delay before `end` is sent after the given spoken text; defaults to `speechDelayMs`. */
  endDelayMs?: (spokenText: string) => number;
  /** Timer used for the delayed `end` and the silence checks; replaced in tests. */
  setTimer?: SetTimer;
  /**
   * Seconds of silence after the agent stops speaking before it asks whether the
   * caller is still there; 0 or unset turns the silence checks off.
   */
  silencePromptS?: number;
  /** Seconds to wait for the caller's first reply after the greeting; defaults to `silencePromptS`. */
  silenceFirstPromptS?: number;
}

const FAREWELL = /\b(good-?bye|bye(?:-bye)?|talk (?:to you )?(?:soon|later|tomorrow))\b/i;
const GOODBYE = { type: 'end', reason: 'mutual goodbye' } as const;

/**
 * True when the caller said goodbye and the agent's reply said goodbye too. The
 * model is asked to call `end_call` then, but sometimes only speaks the farewell;
 * ending here keeps the line from staying open in silence.
 */
export function isMutualGoodbye(userText: string, replyText: string): boolean {
  return FAREWELL.test(userText) && FAREWELL.test(replyText);
}

const FILLER_WORDS = new Set(['hm', 'hmm', 'hmmm', 'mm', 'mmm', 'mhm', 'mmhm', 'mmhmm', 'uh', 'uhh', 'um', 'umm', 'er', 'erm', 'ah', 'eh', 'huh', 'uhhuh', 'uhuh']);

/**
 * True when the text holds only hesitation sounds ("hmm", "uh", "um", "uh-huh", "erm"),
 * ignoring case and punctuation. These do not start a reply.
 */
export function isFiller(text: string): boolean {
  const words = text
    .toLowerCase()
    .replace(/[^a-z\s-]/g, ' ')
    .split(/\s+/)
    .filter((word) => word !== '');
  return words.length > 0 && words.every((word) => FILLER_WORDS.has(word.replace(/-/g, '')));
}

/** Punctuation ending a clause, with the whitespace that follows it. */
const CLAUSE_BOUNDARY = /[,.;:?!]\s+/g;
/** Buffered router text is sent at the latest once it reaches this many characters. */
const MAX_BUFFERED_CHARS = 60;

/**
 * True when a relay `error` frame describes a failure the call cannot recover from.
 * Other error frames are logged and counted while the call carries on.
 */
export function isFatalRelayError(description: string): boolean {
  return /fatal|unrecoverable|unauthori[sz]ed|authentication|unsupported|invalid (?:voice|language|configuration)/i.test(
    description,
  );
}

/** Tools that finish the call; the model must not speak after calling them. */
const STOP_AFTER_TOOLS = ['transfer_to_human', 'end_call'];

/** State of the reply currently being streamed. */
interface ActiveReply {
  controller: AbortController;
  metric: TurnMetric;
  /** Everything sent to the caller so far; buffered text is not included. */
  spoken: string;
  /** Router text waiting for a clause boundary before it is sent. */
  pending: string;
  model?: string;
  continued: boolean;
}

/** Per-call conversation state: history, streaming of replies and interruption handling. */
export class RelaySession {
  private readonly opts: RelaySessionOptions;
  private readonly now: () => number;
  private readonly log: (event: string, data?: Record<string, unknown>) => void;
  private readonly messages: ModelMessage[] = [];
  private readonly metrics: TurnMetric[] = [];
  private active: ActiveReply | undefined;
  private sid: string | undefined;
  private nextIdx = 0;
  private consecutiveFailures = 0;
  private lastUserText = '';
  /** Filler heard since the last reply; it is joined to the next prompt. */
  private heldFiller = '';
  private ended = false;
  private closed = false;
  private cancelEnd: (() => void) | undefined;
  private cancelSilence: (() => void) | undefined;
  /** Silence checks the caller has not answered yet. */
  private silenceChecks = 0;
  /** True once any sign of the caller has been heard; until then the longer first wait applies. */
  private callerHeard = false;
  private errorFrames = 0;

  constructor(options: RelaySessionOptions) {
    this.opts = options;
    this.now = options.now ?? Date.now;
    this.log = options.log ?? (() => undefined);
  }

  get history(): readonly ModelMessage[] {
    return this.messages;
  }

  get turns(): readonly TurnMetric[] {
    return this.metrics;
  }

  get callSid(): string | undefined {
    return this.sid;
  }

  /** Number of `error` frames the relay has sent during this call. */
  get relayErrors(): number {
    return this.errorFrames;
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
        // The route reads the setup parameters; the session only remembers the call SID for logs.
        this.sid = message.callSid;
        return;
      case 'prompt':
        // Any sign of the caller restarts the silence timer, even a partial prompt.
        this.silenceChecks = 0;
        this.callerHeard = true;
        if (!message.last) {
          this.armSilence('');
          return;
        }
        if (isFiller(message.voicePrompt)) {
          // A hesitation is not a turn: keep it for the next prompt and let any reply continue.
          this.heldFiller = `${this.heldFiller} ${message.voicePrompt.trim()}`.trim();
          this.log('relay.filler_held', { length: message.voicePrompt.length });
          this.armSilence('');
          return;
        }
        this.disarmSilence();
        await this.respond(this.takeFiller(message.voicePrompt), true);
        return;
      case 'interrupt':
        this.silenceChecks = 0;
        this.callerHeard = true;
        this.interrupt(message.utteranceUntilInterrupt);
        this.armSilence('');
        return;
      case 'dtmf':
        this.log('relay.dtmf', { digit: message.digit });
        this.callerHeard = true;
        this.silenceChecks = 0;
        this.disarmSilence();
        await this.respond(`(Caller pressed ${message.digit})`, false);
        return;
      case 'error':
        this.errorFrames += 1;
        this.log('relay.error', { description: message.description, count: this.errorFrames });
        if (isFatalRelayError(message.description)) {
          this.closeAfterFailure('');
        }
        return;
    }
  }

  private takeFiller(text: string): string {
    const joined = this.heldFiller === '' ? text : `${this.heldFiller} ${text}`;
    this.heldFiller = '';
    return joined;
  }

  /**
   * Records a line the relay spoke on its own (the welcome greeting) as the first
   * assistant turn, and tells the model it was said. Empty text is ignored.
   */
  recordGreeting(text: string): void {
    const line = text.trim();
    if (line === '') return;
    this.messages.push({ role: 'assistant', content: line });
    this.emit({ role: 'assistant', text: line, interrupted: false, hedged: false, fallback: false });
    this.armSilence(line);
  }

  /**
   * Aborts any in-flight reply and stops every timer; call when the socket closes.
   * What the caller had already been sent of an unfinished reply is stored as an interrupted turn.
   */
  close(): void {
    this.closed = true;
    this.abortActive();
    this.cancelEnd?.();
    this.cancelEnd = undefined;
    this.disarmSilence();
  }

  private disarmSilence(): void {
    this.cancelSilence?.();
    this.cancelSilence = undefined;
  }

  /** Starts the silence timer, counted from when `spokenText` has been spoken. */
  private armSilence(spokenText: string): void {
    this.disarmSilence();
    const regular = this.opts.silencePromptS ?? 0;
    const seconds = this.callerHeard ? regular : (this.opts.silenceFirstPromptS ?? regular);
    if (regular <= 0 || seconds <= 0 || this.ended || this.closed) return;
    const delay = (spokenText === '' ? 0 : speechDelayMs(spokenText)) + seconds * 1000;
    this.cancelSilence = (this.opts.setTimer ?? defaultSetTimer)(() => this.onSilence(), delay);
  }

  /** Says a fixed line and records it as an assistant turn. */
  private sayFixed(line: string): void {
    this.speak(line);
    this.messages.push({ role: 'assistant', content: line });
    this.emit({ role: 'assistant', text: line, interrupted: false, hedged: false, fallback: false });
  }

  /** Two gentle checks, then a goodbye: the caller has not said anything since the agent spoke. */
  private onSilence(): void {
    this.cancelSilence = undefined;
    if (this.ended || this.closed || this.active) return;
    this.silenceChecks += 1;
    this.log('relay.silence', { checks: this.silenceChecks });
    if (this.silenceChecks > 2) {
      this.sayFixed(CANNED.silenceGoodbye);
      this.endAfterSpeech(CANNED.silenceGoodbye);
      return;
    }
    const line = this.silenceChecks === 1 ? CANNED.stillThere : CANNED.stillThereAgain;
    this.sayFixed(line);
    this.armSilence(line);
  }

  /**
   * Ends the call because the time limit was reached: stops any running reply,
   * says the closing line and ends once it has been spoken. Does nothing when
   * the call is already ending.
   */
  timeUp(): void {
    if (this.ended) return;
    this.abortActive();
    const line = CANNED.timeUp;
    this.speak(line);
    this.messages.push({ role: 'assistant', content: line });
    this.emit({ role: 'assistant', text: line, interrupted: false, hedged: false, fallback: false });
    this.endAfterSpeech(line);
  }

  private emit(turn: Omit<TurnRecord, 'idx'>): void {
    // An empty turn (a reply that only called a tool) is never stored or published.
    if (turn.text.trim() === '') return;
    const record: TurnRecord = { idx: this.nextIdx++, ...turn };
    this.opts.onTurn?.(record);
  }

  /** Stops the active reply and records what was streamed of it. */
  private abortActive(heard?: string): ActiveReply | undefined {
    const reply = this.active;
    if (!reply) return undefined;
    reply.metric.interrupted = true;
    reply.controller.abort();
    this.active = undefined;
    if (reply.spoken !== '') {
      this.emit({
        role: 'assistant',
        text: reply.spoken,
        ...(heard === undefined ? {} : { spokenText: heard }),
        interrupted: true,
        provider: reply.metric.provider,
        model: reply.model,
        ...this.timings(reply.metric),
        hedged: reply.metric.hedged,
        fallback: reply.continued,
      });
    }
    return reply;
  }

  private timings(metric: TurnMetric): { ttftMs?: number; totalMs?: number } {
    return {
      ...(metric.firstTokenAt === undefined ? {} : { ttftMs: metric.firstTokenAt - metric.promptAt }),
      ...(metric.lastTokenAt === undefined ? {} : { totalMs: metric.lastTokenAt - metric.promptAt }),
    };
  }

  private interrupt(heard: string): void {
    if (this.active) {
      // The stream is still running: stop it and keep only what was spoken.
      this.abortActive(heard);
      if (heard !== '') this.messages.push({ role: 'assistant', content: heard });
      return;
    }
    // The reply already finished streaming; the caller heard only part of it.
    const index = this.messages.length - 1;
    const last = this.messages[index];
    if (last?.role === 'assistant') {
      if (typeof last.content === 'string') {
        if (heard === '') this.messages.pop();
        else last.content = heard;
      } else {
        const kept = last.content.filter((part) => part.type !== 'text');
        const content = heard === '' ? kept : [...kept, { type: 'text' as const, text: heard }];
        if (content.length === 0) this.messages.pop();
        else last.content = content;
      }
    }
    const metric = this.metrics[this.metrics.length - 1];
    if (metric) metric.interrupted = true;
  }

  private speak(text: string): void {
    this.opts.send({ type: 'text', token: text, last: false });
    this.opts.send({ type: 'text', token: '', last: true });
  }

  private async respond(userText: string, detectCrises: boolean): Promise<void> {
    if (this.ended || this.closed) return;
    this.abortActive();
    this.messages.push({ role: 'user', content: userText });
    this.opts.ctx.recentCallerTexts = [...(this.opts.ctx.recentCallerTexts ?? []), userText].slice(-2);
    this.emit({ role: 'user', text: userText, interrupted: false, hedged: false, fallback: false });

    const kind = detectCrises ? detectCrisis(userText) : null;
    if (kind !== null) {
      this.handleCrisis(kind, userText);
      return;
    }
    this.lastUserText = userText;
    await this.reply();
  }

  private handleCrisis(kind: CrisisKind, utterance: string): void {
    const script = CRISIS_SCRIPTS[kind];
    this.speak(script);
    this.messages.push({ role: 'assistant', content: script });
    this.emit({ role: 'assistant', text: script, interrupted: false, hedged: false, fallback: false });
    this.opts.onCrisis?.(kind, utterance);
    this.endAfterSpeech(script, { reason: `crisis:${kind}`, reasonCode: 'safety', summary: utterance });
  }

  /** Stops handling the call now and sends `end` once `spokenText` has been spoken. */
  private endAfterSpeech(spokenText: string, handoff?: { reason: string; reasonCode: HandoffReasonCode; summary: string }): void {
    this.ended = true;
    this.disarmSilence();
    const send = (): void => {
      this.cancelEnd = undefined;
      this.opts.send(
        handoff === undefined
          ? { type: 'end' }
          : { type: 'end', handoffData: JSON.stringify(handoff) },
      );
    };
    const delay = (this.opts.endDelayMs ?? speechDelayMs)(spokenText);
    if (delay <= 0) {
      send();
      return;
    }
    this.cancelEnd = (this.opts.setTimer ?? defaultSetTimer)(send, delay);
  }

  private async reply(): Promise<void> {
    const metric: TurnMetric = {
      promptAt: this.now(),
      interrupted: false,
      failed: false,
      hedged: false,
    };
    this.metrics.push(metric);
    const reply: ActiveReply = {
      controller: new AbortController(),
      metric,
      spoken: '',
      pending: '',
      continued: false,
    };
    this.active = reply;
    const { signal } = reply.controller;
    let responseMessages: ModelMessage[] | undefined;

    // Resolves when the reply is aborted, so a router that ignores the signal cannot block us.
    const aborted = new Promise<'aborted'>((resolve) => {
      signal.addEventListener('abort', () => resolve('aborted'), { once: true });
    });

    const events = this.opts.router.stream({
      callId: this.opts.callKey,
      taskClass: this.opts.taskClass,
      instructions: this.opts.buildInstructions(),
      // A copy, so later pushes cannot change what the router received.
      messages: [...this.messages],
      tools: this.opts.tools,
      stopAfterTools: STOP_AFTER_TOOLS,
      signal,
    });
    const iterator = events[Symbol.asyncIterator]();

    try {
      for (;;) {
        const step = await Promise.race([iterator.next(), aborted]);
        if (step === 'aborted' || signal.aborted) {
          void Promise.resolve(iterator.return?.()).catch(() => undefined);
          return;
        }
        if (step.done) break;
        this.onRouterEvent(reply, step.value, (messages) => {
          responseMessages = messages;
        });
      }
    } catch (error) {
      if (signal.aborted) return;
      this.active = undefined;
      this.flushPending(reply);
      metric.failed = true;
      this.log('relay.stream_failed', {
        message: error instanceof Error ? error.message : String(error),
      });
      this.onFailure(reply);
      return;
    }

    this.active = undefined;
    this.consecutiveFailures = 0;
    this.flushPending(reply);
    this.opts.send({ type: 'text', token: '', last: true });
    if (responseMessages !== undefined) {
      this.messages.push(...responseMessages);
    } else if (reply.spoken !== '') {
      this.messages.push({ role: 'assistant', content: reply.spoken });
    }
    this.emit({
      role: 'assistant',
      text: reply.spoken,
      interrupted: false,
      provider: metric.provider,
      model: reply.model,
      ...this.timings(metric),
      hedged: metric.hedged,
      fallback: reply.continued,
    });
    this.applyPendingAction(reply);
  }

  private onRouterEvent(
    reply: ActiveReply,
    event: RouterEvent,
    setResponse: (messages: ModelMessage[]) => void,
  ): void {
    switch (event.type) {
      case 'meta':
        reply.metric.provider = event.provider;
        reply.metric.hedged = event.hedged;
        reply.model = event.model;
        reply.continued = event.continued;
        return;
      case 'text': {
        if (event.text === '') return;
        const at = this.now();
        reply.metric.firstTokenAt ??= at;
        reply.metric.lastTokenAt = at;
        reply.pending += event.text;
        this.sendCompleteClauses(reply);
        return;
      }
      case 'response':
        setResponse(event.messages);
        return;
    }
  }

  /** Sends buffered text up to the last clause boundary, or all of it once it is long enough. */
  private sendCompleteClauses(reply: ActiveReply): void {
    let end = 0;
    for (const match of reply.pending.matchAll(CLAUSE_BOUNDARY)) {
      end = match.index + match[0].length;
    }
    if (end === 0 && reply.pending.length >= MAX_BUFFERED_CHARS) {
      end = reply.pending.length;
    }
    if (end === 0) return;
    this.sendText(reply, reply.pending.slice(0, end));
    reply.pending = reply.pending.slice(end);
    if (reply.pending.length >= MAX_BUFFERED_CHARS) {
      this.flushPending(reply);
    }
  }

  private flushPending(reply: ActiveReply): void {
    if (reply.pending === '') return;
    this.sendText(reply, reply.pending);
    reply.pending = '';
  }

  private sendText(reply: ActiveReply, text: string): void {
    reply.spoken += text;
    this.opts.send({ type: 'text', token: text, last: false });
  }

  private onFailure(reply: ActiveReply): void {
    this.consecutiveFailures += 1;
    const partial = reply.spoken;
    if (this.consecutiveFailures === 1) {
      const line = partial === '' ? CANNED.retry : CANNED.bridge;
      this.speak(line);
      this.messages.push({ role: 'assistant', content: partial + line });
      this.emit({
        role: 'assistant',
        text: partial + line,
        interrupted: false,
        provider: reply.metric.provider,
        model: reply.model,
        hedged: reply.metric.hedged,
        fallback: reply.continued,
        failed: true,
      });
      this.armSilence(line);
      return;
    }
    this.closeAfterFailure(partial);
  }

  /** Says the "I'll let you go" line, raises the agent-failure alert and ends the call. */
  private closeAfterFailure(partial: string): void {
    if (this.ended || this.closed) return;
    this.abortActive();
    const line = CANNED.closeAfterFailures;
    this.speak(line);
    this.messages.push({ role: 'assistant', content: partial + line });
    this.emit({
      role: 'assistant',
      text: partial + line,
      interrupted: false,
      hedged: false,
      fallback: false,
      failed: true,
    });
    this.opts.onAgentFailure?.();
    this.endAfterSpeech(line);
  }

  private applyPendingAction(reply: ActiveReply): void {
    const { ctx } = this.opts;
    let spoken = reply.spoken;
    const action = ctx.pendingAction ?? (isMutualGoodbye(this.lastUserText, spoken) ? GOODBYE : undefined);
    if (action === undefined) {
      this.armSilence(spoken);
      return;
    }
    ctx.pendingAction = undefined;
    if (spoken.trim() === '') {
      // Generation stops after the tool call, so a silent reply would end the call in silence.
      const line = action.type === 'handoff' ? CANNED.handoff : CANNED.goodbye;
      this.speak(line);
      this.messages.push({ role: 'assistant', content: line });
      this.emit({ role: 'assistant', text: line, interrupted: false, hedged: false, fallback: false });
      spoken = line;
    }
    if (action.type === 'handoff') {
      this.endAfterSpeech(spoken, { reason: action.reason, reasonCode: action.reasonCode, summary: action.summary });
    } else {
      this.endAfterSpeech(spoken);
    }
  }
}
