import { z } from 'zod';

/**
 * Messages sent by ConversationRelay over the WebSocket. Unknown extra fields
 * are tolerated so provider-side additions do not break parsing.
 */
export const incomingMessageSchema = z.discriminatedUnion('type', [
  z.looseObject({
    type: z.literal('setup'),
    sessionId: z.string().optional(),
    callSid: z.string(),
    from: z.string().optional(),
    to: z.string().optional(),
    direction: z.string().optional(),
    customParameters: z.record(z.string(), z.string()).optional(),
  }),
  z.looseObject({
    type: z.literal('prompt'),
    voicePrompt: z.string(),
    lang: z.string().optional(),
    last: z.boolean(),
  }),
  z.looseObject({
    type: z.literal('interrupt'),
    utteranceUntilInterrupt: z.string(),
    // Twilio may send the duration as a number or a numeric string.
    durationUntilInterruptMs: z.coerce.number().optional(),
  }),
  z.looseObject({ type: z.literal('dtmf'), digit: z.string() }),
  z.looseObject({ type: z.literal('error'), description: z.string() }),
]);

export type IncomingMessage = z.infer<typeof incomingMessageSchema>;

export type OutgoingMessage =
  | { type: 'text'; token: string; last: boolean }
  | { type: 'end'; handoffData?: string };

/** Parses one text frame; returns null for invalid JSON or an unknown shape. */
export function parseIncoming(raw: string): IncomingMessage | null {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return null;
  }
  const result = incomingMessageSchema.safeParse(json);
  return result.success ? result.data : null;
}
