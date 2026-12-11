import { streamText, type LanguageModel } from 'ai';
import type { ReplyStreamer } from '../relay/session.js';

/**
 * Creates a reply streamer backed by the AI SDK. The model is resolved on the
 * first request so the server can start without provider keys.
 */
export function createReplyStreamer(getModel: () => LanguageModel): ReplyStreamer {
  return async function* streamReply(history, signal) {
    // The AI SDK takes the system prompt as `instructions` and rejects system
    // messages inside `messages`.
    const instructions = history
      .filter((message) => message.role === 'system')
      .map((message) => message.content)
      .join('\n\n');
    const messages = history.flatMap((message) =>
      message.role === 'system' ? [] : [{ role: message.role, content: message.content }],
    );
    const result = streamText({
      model: getModel(),
      ...(instructions === '' ? {} : { instructions }),
      messages,
      abortSignal: signal,
    });

    // `streamText` reports provider failures as `error` parts instead of
    // rejecting `textStream`, so read the full stream and rethrow them.
    for await (const part of result.fullStream) {
      if (part.type === 'text-delta') {
        yield part.text;
      } else if (part.type === 'error') {
        throw part.error instanceof Error ? part.error : new Error(String(part.error));
      }
    }
  };
}
