import { describe, expect, it } from 'vitest';
import twilio from 'twilio';
import { isValidTwilioSignature, twilioWebhookUrl } from '../src/twilio/signature.js';

const token = 'test-auth-token';
const url = 'https://example.ngrok.app/twiml/inbound';
const params = { From: '+15551234567', CallSid: 'CA123' };

describe('isValidTwilioSignature', () => {
  const good = twilio.getExpectedTwilioSignature(token, url, params);

  it('accepts a signature computed over the https public URL', () => {
    expect(isValidTwilioSignature(token, good, [url], params)).toBe(true);
  });

  it('rejects a wrong signature', () => {
    expect(isValidTwilioSignature(token, 'bogus', [url], params)).toBe(false);
  });

  it('rejects a missing signature', () => {
    expect(isValidTwilioSignature(token, undefined, [url], params)).toBe(false);
  });

  it('accepts when a later URL in the list matches', () => {
    const urls = ['https://other.example.com/twiml/inbound', url];
    expect(isValidTwilioSignature(token, good, urls, params)).toBe(true);
  });
});

describe('twilioWebhookUrl', () => {
  it('joins the base without trailing slash and the request path and query', () => {
    expect(twilioWebhookUrl('https://x.ngrok.app/', '/twiml/inbound?a=1')).toBe(
      'https://x.ngrok.app/twiml/inbound?a=1',
    );
  });
});
