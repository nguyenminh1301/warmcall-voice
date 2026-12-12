import type { Config } from '../config.js';
import type { Database } from '../db/database.js';
import { getMemory } from '../db/people.js';
import type { VoiceChoice } from '../relay/voices.js';

const MAX_HINTS = 50;

export interface ConversationRelayTwimlOptions {
  config: Config;
  host: string;
  welcomeGreeting: string;
  /** Custom parameters delivered to the relay in `setup.customParameters`. */
  params: Record<string, string>;
  voice?: VoiceChoice | undefined;
  /** Speech-to-text hint phrases; sent comma-separated. */
  hints: string[];
  /** Path Twilio requests when the relay session ends. */
  actionPath: '/twiml/after-relay';
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/** Renders `<Response><Connect><ConversationRelay>` TwiML with one `<Parameter>` per param. */
export function conversationRelayTwiml(options: ConversationRelayTwimlOptions): string {
  const { config, host, voice: voiceChoice } = options;
  const ttsProvider = voiceChoice?.ttsProvider ?? config.RELAY_TTS_PROVIDER;
  const voice = voiceChoice ? voiceChoice.voice : config.RELAY_VOICE;

  const attributes: [string, string][] = [
    ['url', `wss://${host}/relay`],
    ['welcomeGreeting', options.welcomeGreeting],
    ['ttsProvider', ttsProvider],
  ];
  if (voice) {
    attributes.push(['voice', voice]);
  }
  attributes.push(['transcriptionProvider', config.RELAY_TRANSCRIPTION_PROVIDER]);
  // The speech model names belong to Deepgram; Google uses different names.
  if (config.RELAY_TRANSCRIPTION_PROVIDER === 'Deepgram') {
    attributes.push(['speechModel', config.RELAY_SPEECH_MODEL]);
  }
  attributes.push(['language', config.RELAY_LANGUAGE], ['interruptible', 'any']);
  attributes.push(['interruptSensitivity', config.RELAY_INTERRUPT_SENSITIVITY]);
  attributes.push(['ignoreBackchannel', String(config.RELAY_IGNORE_BACKCHANNEL)]);
  attributes.push(['turnDetection', String(config.RELAY_TURN_DETECTION)]);
  if (config.RELAY_SPEECH_TIMEOUT_MS !== 'off') {
    attributes.push(['speechTimeout', String(config.RELAY_SPEECH_TIMEOUT_MS)]);
  }
  if (options.hints.length > 0) {
    attributes.push(['hints', options.hints.join(',')]);
  }

  const rendered = attributes.map(([name, value]) => `${name}="${escapeXml(value)}"`).join(' ');
  // ConversationRelay speaks the greeting itself, so the server never sees it as a turn;
  // passing it back as a parameter lets the call runtime record it in the transcript.
  const allParams = { ...options.params, greeting: options.welcomeGreeting };
  const parameters = Object.entries(allParams)
    .map(([name, value]) => `<Parameter name="${escapeXml(name)}" value="${escapeXml(value)}"/>`)
    .join('');
  const action = escapeXml(`https://${host}${options.actionPath}`);

  return (
    '<?xml version="1.0" encoding="UTF-8"?>' +
    `<Response><Connect action="${action}"><ConversationRelay ${rendered}>` +
    `${parameters}</ConversationRelay></Connect></Response>`
  );
}

/** Renders a `<Say>` followed by `<Hangup/>`. */
export function sayAndHangupTwiml(text: string): string {
  return (
    '<?xml version="1.0" encoding="UTF-8"?>' +
    `<Response><Say>${escapeXml(text)}</Say><Hangup/></Response>`
  );
}

export const HANGUP_TWIML = '<?xml version="1.0" encoding="UTF-8"?><Response><Hangup/></Response>';

/**
 * Renders a `<Dial>` that rings the coordinator softphone, then reports back to `actionUrl`.
 * The caller hears a ring tone while waiting. When `whisperUrl` is given, Twilio requests it
 * once the coordinator accepts and plays its TwiML to the coordinator alone before bridging.
 */
export function dialCoordinatorTwiml(timeoutS: number, actionUrl: string, whisperUrl?: string): string {
  const client = whisperUrl
    ? `<Client url="${escapeXml(whisperUrl)}">coordinator</Client>`
    : '<Client>coordinator</Client>';
  return (
    '<?xml version="1.0" encoding="UTF-8"?>' +
    `<Response><Dial timeout="${String(timeoutS)}" ringTone="us" action="${escapeXml(actionUrl)}">` +
    `${client}</Dial></Response>`
  );
}

/**
 * The `<Say>` voice that matches the agent's text-to-speech voice, or undefined when
 * `<Say>` has no equivalent (Twilio then uses its default voice).
 */
export function sayVoiceFor(provider: string, voice: string | undefined): string | undefined {
  if (!voice) return undefined;
  if (provider === 'Google') return `Google.${voice}`;
  if (provider === 'Amazon') return `Polly.${voice}`;
  return undefined;
}

/** Renders the whisper heard by the coordinator only; the call bridges when it finishes. */
export function whisperTwiml(text: string, sayVoice?: string): string {
  const voice = sayVoice ? ` voice="${escapeXml(sayVoice)}"` : '';
  return `<?xml version="1.0" encoding="UTF-8"?><Response><Say${voice}>${escapeXml(text)}</Say></Response>`;
}

/**
 * Speech-to-text hints: resident first and last names, the first word of each
 * medication name, and the product names. Deduplicated, at most 50.
 */
export function buildHints(db: Database): string[] {
  const hints: string[] = [];
  const add = (value: string | undefined): void => {
    const text = value?.trim();
    if (text && !hints.some((existing) => existing.toLowerCase() === text.toLowerCase())) {
      hints.push(text);
    }
  };

  const residents = db
    .prepare<[], { id: number; full_name: string }>(
      "SELECT id, full_name FROM people WHERE type = 'resident' ORDER BY id",
    )
    .all();
  for (const resident of residents) {
    for (const part of resident.full_name.split(/\s+/)) {
      add(part);
    }
    for (const medication of getMemory(db, resident.id)?.profile.medications ?? []) {
      add(medication.name.split(/\s+/)[0]);
    }
  }
  add('Sunrise Care');
  add('Wren');
  return hints.slice(0, MAX_HINTS);
}
