import { describe, expect, it, vi } from 'vitest';
import { inboundUrl, pointWebhooks, type WebhookClient } from '../src/ops/point-webhooks.js';

function fakeClient(numbers = [{ sid: 'PN1', voiceUrl: 'https://old.example/voice' }]) {
  const updates: { target: string; sid: string; voiceUrl: string; voiceMethod: string }[] = [];
  const client: WebhookClient = {
    incomingPhoneNumbers: {
      list: () => Promise.resolve(numbers),
      update: (sid, fields) => {
        updates.push({ target: 'number', sid, ...fields });
        return Promise.resolve();
      },
    },
    applications: {
      get: (sid) => Promise.resolve({ sid, voiceUrl: null }),
      update: (sid, fields) => {
        updates.push({ target: 'app', sid, ...fields });
        return Promise.resolve();
      },
    },
  };
  return { client, updates };
}

const input = { base: 'https://warmcall.onrender.com/', phoneNumber: '+15551234567', twimlAppSid: 'AP1' };

describe('pointWebhooks', () => {
  it('points the number and the TwiML App at /twiml/inbound and prints each change', async () => {
    const { client, updates } = fakeClient();
    const print = vi.fn();
    await pointWebhooks({ ...input, client, dryRun: false, print });
    const url = 'https://warmcall.onrender.com/twiml/inbound';
    expect(updates).toEqual([
      { target: 'number', sid: 'PN1', voiceUrl: url, voiceMethod: 'POST' },
      { target: 'app', sid: 'AP1', voiceUrl: url, voiceMethod: 'POST' },
    ]);
    expect(print).toHaveBeenCalledWith(`Phone number voice URL: https://old.example/voice -> ${url}`);
    expect(print).toHaveBeenCalledWith(`TwiML App voice URL: (none) -> ${url}`);
  });

  it('changes nothing in a dry run', async () => {
    const { client, updates } = fakeClient();
    const print = vi.fn();
    await pointWebhooks({ ...input, client, dryRun: true, print });
    expect(updates).toEqual([]);
    expect(print).toHaveBeenCalledWith('Dry run: nothing was changed.');
  });

  it('fails when the phone number is not on the account', async () => {
    const { client } = fakeClient([]);
    await expect(pointWebhooks({ ...input, client, dryRun: false, print: vi.fn() })).rejects.toThrow(/not found/);
  });

  it('requires an https base URL', () => {
    expect(() => inboundUrl('http://example.com')).toThrow(/https/);
    expect(() => inboundUrl('not a url')).toThrow();
  });
});
