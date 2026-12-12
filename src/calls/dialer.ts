import twilio from 'twilio';
import type { Config } from '../config.js';

export interface PlaceCallInput {
  to: string;
  scheduledCallId: number;
  timeLimitS: number;
}

/** Places an outbound call for a scheduled call. Tests inject a fake. */
export interface Dialer {
  placeCall(input: PlaceCallInput): Promise<{ sid: string }>;
}

/** Dialer backed by the Twilio REST API; the call connects to `/twiml/outbound`. */
export function createTwilioDialer(config: Config): Dialer {
  const { TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_PHONE_NUMBER, PUBLIC_BASE_URL } = config;
  if (!TWILIO_ACCOUNT_SID || !TWILIO_AUTH_TOKEN || !TWILIO_PHONE_NUMBER || !PUBLIC_BASE_URL) {
    throw new Error(
      'Outbound calls need TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_PHONE_NUMBER and PUBLIC_BASE_URL',
    );
  }
  const client = twilio(TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN);
  const base = PUBLIC_BASE_URL.replace(/\/+$/, '');
  return {
    async placeCall({ to, scheduledCallId, timeLimitS }) {
      const call = await client.calls.create({
        to,
        from: TWILIO_PHONE_NUMBER,
        url: `${base}/twiml/outbound?scheduledCallId=${scheduledCallId}`,
        method: 'POST',
        statusCallback: `${base}/twilio/status?scheduledCallId=${scheduledCallId}`,
        statusCallbackEvent: ['initiated', 'ringing', 'answered', 'completed'],
        statusCallbackMethod: 'POST',
        // Wait for the greeting to finish so a voicemail is told apart before the agent speaks.
        machineDetection: 'DetectMessageEnd',
        asyncAmd: 'false',
        timeLimit: timeLimitS,
        timeout: 30,
      });
      return { sid: call.sid };
    },
  };
}
