// Text stand-in for Twilio ConversationRelay: connects to /relay, signs the
// upgrade like Twilio does, and lets you type caller lines on stdin.
//
// Usage: npm run fake-relay -- [--url ws://localhost:3000/relay] [--person <id>]
//   [--purpose checkin|inbound|guest] [--direction text|inbound|outbound]
// Commands: any line is sent as a caller prompt; /interrupt interrupts the
// reply being received; /quit closes the connection.
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { createInterface } from 'node:readline';
import twilio from 'twilio';
import WebSocket from 'ws';

if (existsSync('.env')) {
  process.loadEnvFile('.env');
}

const authToken = process.env.TWILIO_AUTH_TOKEN?.trim();
const baseUrl = process.env.PUBLIC_BASE_URL?.trim();
if (!authToken || !baseUrl) {
  console.error('TWILIO_AUTH_TOKEN and PUBLIC_BASE_URL must be set (in the environment or .env).');
  process.exit(1);
}

const urlFlag = process.argv.indexOf('--url');
const url =
  (urlFlag >= 0 ? process.argv[urlFlag + 1] : undefined) ??
  `ws://localhost:${process.env.PORT?.trim() || 3000}/relay`;

function flag(name: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

// `channel: text` keeps the session on free models whatever direction it simulates.
const customParameters: Record<string, string> = {
  channel: 'text',
  direction: flag('direction') ?? 'text',
};
const personId = flag('person');
if (personId !== undefined) customParameters.personId = personId;
const purpose = flag('purpose');
if (purpose !== undefined) customParameters.purpose = purpose;

const signedUrl = `${baseUrl.replace(/\/+$/, '').replace(/^https?:\/\//, 'wss://')}/relay`;
const signature = twilio.getExpectedTwilioSignature(authToken, signedUrl, {});

const suffix = randomBytes(6).toString('hex');
const socket = new WebSocket(url, { headers: { 'X-Twilio-Signature': signature } });

let promptSentAt = 0;
let firstTokenAt: number | undefined;
let currentReply = '';
let replyStartedAt = 0;

function send(message: Record<string, unknown>): void {
  socket.send(JSON.stringify(message));
}

socket.on('open', () => {
  send({
    type: 'setup',
    sessionId: `fake-${suffix}`,
    callSid: `TEXT-${suffix}`,
    customParameters,
  });
  console.log('connected; type a line to speak, /interrupt or /quit');
  // Read caller lines only once the socket is open, so piped input is not sent early.
  readCallerLines();
});

socket.on('message', (data) => {
  const raw = Array.isArray(data) ? Buffer.concat(data) : Buffer.from(data as ArrayBuffer);
  const message = JSON.parse(raw.toString('utf8')) as {
    type?: string;
    token?: string;
    last?: boolean;
    handoffData?: string;
  };
  if (message.type === 'end') {
    console.log(
      `\n[call ended]${message.handoffData === undefined ? '' : ` ${message.handoffData}`}`,
    );
    return;
  }
  if (message.type !== 'text') return;
  const now = Date.now();
  if (message.token) {
    firstTokenAt ??= now;
    if (currentReply === '') replyStartedAt = now;
    currentReply += message.token;
    process.stdout.write(message.token);
  }
  if (message.last) {
    const ttft = firstTokenAt === undefined ? 'n/a' : `${firstTokenAt - promptSentAt} ms`;
    console.log(`\n[ttft ${ttft}, total ${now - promptSentAt} ms]`);
    currentReply = '';
    firstTokenAt = undefined;
  }
});

socket.on('unexpected-response', (_request, response) => {
  console.error(`upgrade refused with HTTP ${response.statusCode}`);
  process.exit(1);
});
socket.on('error', (error) => {
  console.error(`connection error: ${error.message}`);
});
socket.on('close', () => {
  process.exit(0);
});

function readCallerLines(): void {
  const lines = createInterface({ input: process.stdin });
  lines.on('line', (line) => {
    const text = line.trim();
    if (text === '') return;
    if (text === '/quit') {
      socket.close();
    } else if (text === '/interrupt') {
      send({
        type: 'interrupt',
        utteranceUntilInterrupt: currentReply,
        durationUntilInterruptMs: replyStartedAt === 0 ? 0 : Date.now() - replyStartedAt,
      });
      currentReply = '';
      console.log('\n[interrupted]');
    } else {
      currentReply = '';
      firstTokenAt = undefined;
      promptSentAt = Date.now();
      send({ type: 'prompt', voicePrompt: text, lang: 'en-US', last: true });
    }
  });
  lines.on('close', () => {
    socket.close();
  });
}
