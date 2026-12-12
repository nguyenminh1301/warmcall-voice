// Points the Twilio phone number and the TwiML App at a deployed service.
// Usage: npm run point-webhooks -- --base https://your-service.onrender.com [--dry-run]
// Changes live Twilio settings; run it only with the owner's approval.
import { existsSync } from 'node:fs';
import twilio from 'twilio';
import { loadConfig } from '../src/config.js';
import { pointWebhooks, type WebhookClient } from '../src/ops/point-webhooks.js';

if (existsSync('.env')) {
  process.loadEnvFile('.env');
}

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

const baseIndex = process.argv.indexOf('--base');
const base = baseIndex < 0 ? undefined : process.argv[baseIndex + 1];
if (!base) fail('Usage: npm run point-webhooks -- --base https://<host> [--dry-run]');
const dryRun = process.argv.includes('--dry-run');

const config = loadConfig(process.env);
const { TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_PHONE_NUMBER, TWILIO_TWIML_APP_SID } = config;
if (!TWILIO_ACCOUNT_SID || !TWILIO_AUTH_TOKEN || !TWILIO_PHONE_NUMBER || !TWILIO_TWIML_APP_SID) {
  fail('Set TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_PHONE_NUMBER and TWILIO_TWIML_APP_SID first.');
}

const rest = twilio(TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN);
const client: WebhookClient = {
  incomingPhoneNumbers: {
    list: async (filter) =>
      (await rest.incomingPhoneNumbers.list(filter)).map((n) => ({ sid: n.sid, voiceUrl: n.voiceUrl })),
    update: async (sid, fields) => {
      await rest.incomingPhoneNumbers(sid).update(fields);
    },
  },
  applications: {
    get: async (sid) => {
      const app = await rest.applications(sid).fetch();
      return { sid: app.sid, voiceUrl: app.voiceUrl };
    },
    update: async (sid, fields) => {
      await rest.applications(sid).update(fields);
    },
  },
};

try {
  await pointWebhooks({
    client,
    base,
    phoneNumber: TWILIO_PHONE_NUMBER,
    twimlAppSid: TWILIO_TWIML_APP_SID,
    dryRun,
    print: (line) => console.log(line),
  });
} catch (error) {
  fail(error instanceof Error ? error.message : String(error));
}
