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
    expect(config.GEMINI_MODEL).toBe('gemini-flash-lite-latest');
    expect(config.OPENROUTER_MODEL).toBeUndefined();
    expect(config.DEEPSEEK_MODEL).toBe('deepseek-chat');
  });

  it('checks on a silent caller after 10 seconds by default and accepts 0 to turn it off', () => {
    expect(loadConfig({}).SILENCE_PROMPT_S).toBe(10);
    expect(loadConfig({ SILENCE_PROMPT_S: '' }).SILENCE_PROMPT_S).toBe(10);
    expect(loadConfig({ SILENCE_PROMPT_S: '0' }).SILENCE_PROMPT_S).toBe(0);
    expect(loadConfig({ SILENCE_PROMPT_S: '15' }).SILENCE_PROMPT_S).toBe(15);
    expect(() => loadConfig({ SILENCE_PROMPT_S: '-1' })).toThrow();
    expect(loadConfig({}).SILENCE_FIRST_PROMPT_S).toBe(20);
    expect(loadConfig({ SILENCE_FIRST_PROMPT_S: '' }).SILENCE_FIRST_PROMPT_S).toBe(20);
    expect(loadConfig({ SILENCE_FIRST_PROMPT_S: '30' }).SILENCE_FIRST_PROMPT_S).toBe(30);
    expect(() => loadConfig({ SILENCE_FIRST_PROMPT_S: '-1' })).toThrow();
  });

  it('keeps outbound calls off by default and applies call-flow defaults', () => {
    const config = loadConfig({});

    expect(config.OUTBOUND_CALLS_ENABLED).toBe(false);
    expect(config.RELAY_SPEECH_MODEL).toBe('nova-3-general');
    expect(config.CALL_WRAP_UP_S).toBe(300);
    expect(config.CALL_MAX_S).toBe(420);
    expect(config.GUEST_CALL_MAX_S).toBe(240);
    expect(config.HANDOFF_DIAL_TIMEOUT_S).toBe(20);
    expect(loadConfig({ OUTBOUND_CALLS_ENABLED: 'true' }).OUTBOUND_CALLS_ENABLED).toBe(true);
    expect(() => loadConfig({ OUTBOUND_CALLS_ENABLED: 'yes' })).toThrow(/OUTBOUND_CALLS_ENABLED/);
  });

  it('treats blank voice settings as unset', () => {
    const config = loadConfig({ RELAY_TTS_PROVIDER: '', RELAY_VOICE: ' ' });

    expect(config.RELAY_TTS_PROVIDER).toBe('Google');
    expect(config.RELAY_VOICE).toBe('en-US-Chirp3-HD-Leda');
  });

  it('rejects an unknown RELAY_TTS_PROVIDER and names the variable', () => {
    expect(() => loadConfig({ RELAY_TTS_PROVIDER: 'Nope' })).toThrow(/RELAY_TTS_PROVIDER/);
  });

  it('applies LLM router defaults', () => {
    const config = loadConfig({});

    expect(config.LLM_HEDGE_MS).toBe(700);
    expect(config.LLM_COOLDOWN_DEFAULT_S).toBe(30);
    expect(config.LLM_TTFT_WINDOW).toBe(20);
    expect(config.GEMINI_RPM).toBe(15);
    expect(config.GEMINI_RPD).toBe(500);
    expect(config.GEMINI_DAILY_RESERVE).toBe(0.15);
    expect(config.OPENROUTER_RPD).toBe(50);
    expect(config.DEEPSEEK_PRICE_INPUT_PER_M_USD).toBe(0.28);
    expect(config.DEEPSEEK_PRICE_OUTPUT_PER_M_USD).toBe(0.42);
    expect(config.DEEPSEEK_DAILY_SPEND_CAP_USD).toBe(0.5);
  });

  it('reads router overrides and rejects a reserve above 1', () => {
    expect(loadConfig({ LLM_HEDGE_MS: '250' }).LLM_HEDGE_MS).toBe(250);
    expect(() => loadConfig({ GEMINI_DAILY_RESERVE: '2' })).toThrow(/GEMINI_DAILY_RESERVE/);
  });

  it('reads the optional balance override as a number and treats blank as unset', () => {
    expect(loadConfig({}).TWILIO_BALANCE_OVERRIDE_USD).toBeUndefined();
    expect(loadConfig({ TWILIO_BALANCE_OVERRIDE_USD: '' }).TWILIO_BALANCE_OVERRIDE_USD).toBeUndefined();
    expect(loadConfig({ TWILIO_BALANCE_OVERRIDE_USD: '3.5' }).TWILIO_BALANCE_OVERRIDE_USD).toBe(3.5);
  });

  it('applies turn-taking defaults and validates their allowed values', () => {
    const config = loadConfig({});
    expect(config.RELAY_TURN_DETECTION).toBe(true);
    expect(config.RELAY_SPEECH_TIMEOUT_MS).toBe(2000);
    expect(config.RELAY_INTERRUPT_SENSITIVITY).toBe('medium');
    expect(config.RELAY_IGNORE_BACKCHANNEL).toBe(true);
    expect(loadConfig({ RELAY_SPEECH_TIMEOUT_MS: '' }).RELAY_SPEECH_TIMEOUT_MS).toBe(2000);
    expect(loadConfig({ RELAY_SPEECH_TIMEOUT_MS: 'auto' }).RELAY_SPEECH_TIMEOUT_MS).toBe('auto');
    expect(loadConfig({ RELAY_SPEECH_TIMEOUT_MS: '1500' }).RELAY_SPEECH_TIMEOUT_MS).toBe(1500);
    expect(loadConfig({ RELAY_TURN_DETECTION: 'false' }).RELAY_TURN_DETECTION).toBe(false);
    expect(() => loadConfig({ RELAY_SPEECH_TIMEOUT_MS: '300' })).toThrow(/RELAY_SPEECH_TIMEOUT_MS/);
    expect(() => loadConfig({ RELAY_SPEECH_TIMEOUT_MS: '9000' })).toThrow(/RELAY_SPEECH_TIMEOUT_MS/);
    expect(() => loadConfig({ RELAY_INTERRUPT_SENSITIVITY: 'max' })).toThrow(/RELAY_INTERRUPT_SENSITIVITY/);
  });
});
