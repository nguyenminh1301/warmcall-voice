import type { LanguageModel, ModelMessage, ToolSet } from 'ai';

export type TaskClass = 'conversation' | 'postcall' | 'dev';

export interface ProviderEntry {
  id: 'google' | 'deepseek' | 'openrouter';
  modelId: string;
  model: LanguageModel;
  classes: TaskClass[];
  /** Lower is tried first when latency does not decide the order. */
  priority: number;
  /** Overrides `priority` for specific task classes. */
  classPriority?: Partial<Record<TaskClass, number>>;
  /** False for a last-resort provider that should not be tried just because it is unmeasured. */
  explore?: boolean;
  rpm?: number;
  rpd?: number;
  paid: boolean;
  priceInPerM?: number;
  priceOutPerM?: number;
}

export interface RouteRequest {
  callId?: string;
  taskClass: TaskClass;
  instructions: string;
  messages: ModelMessage[];
  tools?: ToolSet;
  maxSteps?: number;
  /** Names of tools after whose step generation stops, so the model cannot speak again. */
  stopAfterTools?: string[];
  signal: AbortSignal;
}

export type RouterEvent =
  | { type: 'text'; text: string }
  | { type: 'meta'; provider: string; model: string; hedged: boolean; continued: boolean }
  | { type: 'response'; messages: ModelMessage[] };

export interface RequestMetric {
  callId?: string;
  taskClass: TaskClass;
  provider: string;
  model: string;
  ttftMs: number | null;
  totalMs: number;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  hedged: boolean;
  fallback: boolean;
  error?: string;
}
