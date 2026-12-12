import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createTwilioDialer } from '../src/calls/dialer.js';
import { loadConfig } from '../src/config.js';

const create = vi.fn();

vi.mock('twilio', () => ({
  default: () => ({ calls: { create } }),
}));

describe('createTwilioDialer', () => {
  beforeEach(() => {
    create.mockReset();
    create.mockResolvedValue({ sid: 'CA1' });
  });

  const config = loadConfig({
    TWILIO_ACCOUNT_SID: 'ACtest',
    TWILIO_AUTH_TOKEN: 'token',
    TWILIO_PHONE_NUMBER: '+15550000000',
    PUBLIC_BASE_URL: 'https://example.ngrok.app/',
  });

  it('places the call with synchronous answering-machine detection that waits for the greeting to end', async () => {
    const dialer = createTwilioDialer(config);

    await expect(dialer.placeCall({ to: '+14155550100', scheduledCallId: 5, timeLimitS: 420 })).resolves.toEqual({
      sid: 'CA1',
    });

    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        to: '+14155550100',
        from: '+15550000000',
        url: 'https://example.ngrok.app/twiml/outbound?scheduledCallId=5',
        machineDetection: 'DetectMessageEnd',
        asyncAmd: 'false',
        timeLimit: 420,
      }),
    );
  });

  it('needs the Twilio settings', () => {
    expect(() => createTwilioDialer(loadConfig({}))).toThrow(/TWILIO_ACCOUNT_SID/);
  });
});
