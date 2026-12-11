import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';

describe('loadConfig', () => {
  it('defaults when only PORT is missing', () => {
    const config = loadConfig({});

    expect(config.PORT).toBe(3000);
    expect(config.DATABASE_PATH).toBe('./data/warmcall.sqlite');
    expect(config.TWILIO_BUDGET_USD).toBe(20);
    expect(config.GUEST_CALLBACK_DAILY_CAP).toBe(10);
    expect(config.ADMIN_TOKEN).toBeUndefined();
  });

  it('reads PORT as a number', () => {
    expect(loadConfig({ PORT: '8080' }).PORT).toBe(8080);
  });

  it('blank optional values become undefined', () => {
    const config = loadConfig({
      PORT: '',
      ADMIN_TOKEN: '',
      TWILIO_BALANCE_AT_START_USD: '  ',
    });

    expect(config.PORT).toBe(3000);
    expect(config.ADMIN_TOKEN).toBeUndefined();
    expect(config.TWILIO_BALANCE_AT_START_USD).toBeUndefined();
  });

  it('rejects an invalid PORT', () => {
    expect(() => loadConfig({ PORT: 'abc' })).toThrow(
      /Invalid environment configuration:.*PORT/s,
    );
    expect(() => loadConfig({ PORT: '70000' })).toThrow(
      /Invalid environment configuration:.*PORT/s,
    );
  });

  it('error message never contains values', () => {
    let message = '';
    try {
      loadConfig({ PORT: 'abc', ADMIN_TOKEN: 'secret-value-123' });
    } catch (error) {
      message = (error as Error).message;
    }

    expect(message).not.toBe('');
    expect(message).not.toContain('secret-value-123');
  });

  it('rejects a non-URL PUBLIC_BASE_URL', () => {
    expect(() => loadConfig({ PUBLIC_BASE_URL: 'not a url' })).toThrow(
      /PUBLIC_BASE_URL/,
    );
  });

  it('applies voice and LLM defaults', () => {
    const config = loadConfig({});

    expect(config.RELAY_TTS_PROVIDER).toBe('Google');
    expect(config.RELAY_VOICE).toBe('en-US-Chirp3-HD-Leda');
    expect(config.RELAY_TRANSCRIPTION_PROVIDER).toBe('Deepgram');
    expect(config.RELAY_LANGUAGE).toBe('en-US');
    expect(config.LLM_SPIKE_PROVIDER).toBe('google');
    expect(config.GEMINI_MODEL).toBe('gemini-flash-lite-latest');
    expect(config.OPENROUTER_MODEL).toBeUndefined();
    expect(config.DEEPSEEK_MODEL).toBe('deepseek-chat');
  });

  it('treats blank voice settings as unset', () => {
    const config = loadConfig({ RELAY_TTS_PROVIDER: '', RELAY_VOICE: ' ' });

    expect(config.RELAY_TTS_PROVIDER).toBe('Google');
    expect(config.RELAY_VOICE).toBe('en-US-Chirp3-HD-Leda');
  });

  it('rejects an unknown RELAY_TTS_PROVIDER and names the variable', () => {
    expect(() => loadConfig({ RELAY_TTS_PROVIDER: 'Nope' })).toThrow(/RELAY_TTS_PROVIDER/);
  });
});
