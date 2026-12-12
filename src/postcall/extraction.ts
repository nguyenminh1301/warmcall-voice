import { z } from 'zod';
import type { Memory } from '../db/people.js';
import type { ReplyRouter } from '../llm/router/router.js';
import type { TaskClass } from '../llm/router/types.js';

export const postCallSchema = z.object({
  coordinatorSummary: z.string().min(1).max(600),
  mood: z.number().int().min(1).max(5).nullable(),
  loneliness: z.enum(['low', 'medium', 'high', 'unknown']),
  sleep: z.string(),
  meals: z.string(),
  pain: z
    .object({
      location: z.string(),
      severity: z.number().min(0).max(10).nullable(),
    })
    .nullable(),
  medicationTaken: z.enum(['yes', 'no', 'unknown']),
  socialContact: z.string(),
  notableEvents: z.array(z.string()),
  concerns: z.array(
    z.object({
      level: z.enum(['attention', 'urgent']),
      reason: z.string(),
      quote: z.string(),
    }),
  ),
  rollingSummary: z.string().max(700),
  openItemsAdd: z.array(z.string()),
  openItemsClose: z.array(z.string()),
});

export type PostCall = z.infer<typeof postCallSchema>;

export class ExtractionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ExtractionError';
  }
}

export interface ExtractionDeps {
  router: ReplyRouter;
  taskClass: TaskClass;
  /** Passed to the router for usage metrics and provider stickiness. */
  callId?: number;
}

export interface ExtractionInput {
  transcript: string[];
  person?: { preferredName: string; type: 'resident' | 'guest' };
  memory?: Memory | undefined;
}

const MAX_ATTEMPTS = 3;
const REQUEST_TIMEOUT_MS = 60_000;

const INSTRUCTIONS = `You review the transcript of a friendly check-in phone call between "Wren", a voice agent, and a caller. Write the follow-up record for the care coordinator.

Reply with ONE JSON object and nothing else: no markdown, no code fences, no commentary. Use exactly these fields:
{
  "coordinatorSummary": string, 1 to 600 characters, one plain paragraph about how the call went,
  "mood": integer 1 (low) to 5 (great), or null when the call gives no basis,
  "loneliness": "low" | "medium" | "high" | "unknown",
  "sleep": string, what the caller said about sleep, or "" if not discussed,
  "meals": string, what the caller said about eating, or "" if not discussed,
  "pain": { "location": string, "severity": number 0 to 10 or null } or null when no pain was mentioned,
  "medicationTaken": "yes" | "no" | "unknown",
  "socialContact": string, who the caller saw or spoke with, or "" if not discussed,
  "notableEvents": string[], short factual items worth remembering,
  "concerns": [{ "level": "attention" | "urgent", "reason": string, "quote": string }],
  "rollingSummary": string, at most 700 characters,
  "openItemsAdd": string[],
  "openItemsClose": string[]
}

Rules:
- Use only what the caller said. Do not diagnose and do not guess.
- Set loneliness only from what the caller said in answer to naturally asked questions about company or feeling alone; otherwise "unknown". It is a signal, never a diagnosis.
- Each concern quote must be the caller's exact words from the transcript. Add a concern only for something that deserves the care team's attention. Asking for a person, asking to be transferred, or ending the call is never a concern by itself: transfers and callbacks are tracked separately, so do not raise a concern about them.
- rollingSummary replaces the previous summary: rewrite it to cover the recent calls including this one, in a few short sentences.
- openItemsAdd lists new things to follow up on in a later call. openItemsClose lists previous open items that this call resolved, copied exactly as written in the list you were given.
- A line "(identity answer withheld)" is intentionally hidden; ignore it.`;

function buildPrompt(input: ExtractionInput): string {
  const parts: string[] = [];
  if (input.person) {
    parts.push(`Caller: ${input.person.preferredName} (${input.person.type}).`);
  }
  if (input.memory) {
    parts.push(
      `Previous rolling summary: ${input.memory.rollingSummary || '(none)'}`,
      input.memory.openItems.length > 0
        ? `Previous open items:\n${input.memory.openItems.map((item) => `- ${item}`).join('\n')}`
        : 'Previous open items: (none)',
    );
  }
  parts.push(`Transcript:\n${input.transcript.join('\n')}`);
  return parts.join('\n\n');
}

function stripFences(text: string): string {
  const trimmed = text.trim();
  const fenced = /^```[a-zA-Z]*\s*\n?([\s\S]*?)\n?```$/.exec(trimmed);
  return (fenced?.[1] ?? trimmed).trim();
}

function parseReply(text: string): { value: PostCall } | { errors: string } {
  let json: unknown;
  try {
    json = JSON.parse(stripFences(text));
  } catch {
    // The parser's message can quote the reply, so it is not repeated.
    return { errors: 'The reply was not a single valid JSON object.' };
  }
  const parsed = postCallSchema.safeParse(json);
  if (parsed.success) return { value: parsed.data };
  return {
    errors: parsed.error.issues
      .map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`)
      .join('; '),
  };
}

async function ask(
  deps: ExtractionDeps,
  messages: { role: 'user' | 'assistant'; content: string }[],
): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    let text = '';
    for await (const event of deps.router.stream({
      ...(deps.callId === undefined ? {} : { callId: String(deps.callId) }),
      taskClass: deps.taskClass,
      instructions: INSTRUCTIONS,
      messages,
      signal: controller.signal,
    })) {
      if (event.type === 'text') text += event.text;
    }
    return text;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Asks the model for the structured follow-up of one call. Invalid output is
 * sent back with the validation errors; after three attempts it throws.
 */
export async function extractPostCall(
  deps: ExtractionDeps,
  input: ExtractionInput,
): Promise<PostCall> {
  const messages: { role: 'user' | 'assistant'; content: string }[] = [
    { role: 'user', content: buildPrompt(input) },
  ];
  let lastErrors = '';
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    const reply = await ask(deps, messages);
    const result = parseReply(reply);
    if ('value' in result) return result.value;
    lastErrors = result.errors;
    messages.push(
      { role: 'assistant', content: reply },
      {
        role: 'user',
        content: `That reply was rejected: ${result.errors}\nReply again with ONE corrected JSON object only, no markdown.`,
      },
    );
  }
  throw new ExtractionError(`Post-call output stayed invalid after ${MAX_ATTEMPTS} attempts: ${lastErrors}`);
}
