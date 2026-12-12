import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';
import { openDatabase } from '../src/db/database.js';
import { seedIfEmpty } from '../src/db/seed.js';
import { buildHints, conversationRelayTwiml } from '../src/twilio/conversation-relay-twiml.js';

const config = loadConfig({});

describe('conversationRelayTwiml', () => {
  it('renders the relay element, action, speech attributes and one Parameter per entry', () => {
    const xml = conversationRelayTwiml({
      config,
      host: 'example.test',
      welcomeGreeting: 'Hello there',
      params: { direction: 'inbound', personId: '3' },
      hints: ['Margaret', 'Sunrise Care'],
      actionPath: '/twiml/after-relay',
    });

    expect(xml).toContain('<Connect action="https://example.test/twiml/after-relay">');
    expect(xml).toContain('<ConversationRelay url="wss://example.test/relay"');
    expect(xml).toContain('welcomeGreeting="Hello there"');
    expect(xml).toContain('transcriptionProvider="Deepgram"');
    expect(xml).toContain('speechModel="nova-3-general"');
    expect(xml).toContain('interruptible="any"');
    expect(xml).toContain('hints="Margaret,Sunrise Care"');
    expect(xml).toContain('<Parameter name="direction" value="inbound"/>');
    expect(xml).toContain('<Parameter name="personId" value="3"/>');
  });

  it('escapes the greeting, parameters and hints', () => {
    const xml = conversationRelayTwiml({
      config,
      host: 'example.test',
      welcomeGreeting: 'Tom & "Jerry" <b>',
      params: { handoffReason: 'a"b<c' },
      hints: ['O\'Neil'],
      actionPath: '/twiml/after-relay',
    });

    expect(xml).toContain('welcomeGreeting="Tom &amp; &quot;Jerry&quot; &lt;b&gt;"');
    expect(xml).toContain('value="a&quot;b&lt;c"');
    expect(xml).toContain('hints="O&apos;Neil"');
    expect(xml).not.toContain('<b>');
  });

  it('emits the turn-taking attributes and passes the greeting as a parameter', () => {
    const xml = conversationRelayTwiml({
      config,
      host: 'example.test',
      welcomeGreeting: "Hi, it's Wren",
      params: {},
      hints: [],
      actionPath: '/twiml/after-relay',
    });

    expect(xml).toContain('interruptSensitivity="medium"');
    expect(xml).toContain('ignoreBackchannel="true"');
    expect(xml).toContain('turnDetection="true"');
    expect(xml).toContain('speechTimeout="2000"');
    expect(xml).toContain('<Parameter name="greeting" value="Hi, it&apos;s Wren"/>');
  });

  it('follows the turn-taking configuration and can omit the speech timeout', () => {
    const xml = conversationRelayTwiml({
      config: loadConfig({
        RELAY_TURN_DETECTION: 'false',
        RELAY_SPEECH_TIMEOUT_MS: 'off',
        RELAY_INTERRUPT_SENSITIVITY: 'low',
        RELAY_IGNORE_BACKCHANNEL: 'false',
      }),
      host: 'example.test',
      welcomeGreeting: 'Hi',
      params: {},
      hints: [],
      actionPath: '/twiml/after-relay',
    });

    expect(xml).toContain('turnDetection="false"');
    expect(xml).toContain('interruptSensitivity="low"');
    expect(xml).toContain('ignoreBackchannel="false"');
    expect(xml).not.toContain('speechTimeout');
  });

  it('omits the speech model for a Google transcription provider and empty hints', () => {
    const xml = conversationRelayTwiml({
      config: loadConfig({ RELAY_TRANSCRIPTION_PROVIDER: 'Google' }),
      host: 'example.test',
      welcomeGreeting: 'Hi',
      params: {},
      hints: [],
      actionPath: '/twiml/after-relay',
    });

    expect(xml).not.toContain('speechModel');
    expect(xml).not.toContain('hints=');
  });
});

describe('buildHints', () => {
  it('lists resident names, first words of medications and product names without duplicates', () => {
    const db = openDatabase(':memory:');
    seedIfEmpty(db, { now: new Date() });
    const hints = buildHints(db);

    expect(hints).toContain('Margaret');
    expect(hints).toContain('Ellis');
    expect(hints).toContain('Lisinopril');
    expect(hints).not.toContain('Lisinopril 10 mg');
    expect(hints).toContain('Sunrise Care');
    expect(hints).toContain('Wren');
    expect(new Set(hints.map((hint) => hint.toLowerCase())).size).toBe(hints.length);
    expect(hints.length).toBeLessThanOrEqual(50);
  });

  it('caps the list at 50 entries', () => {
    const db = openDatabase(':memory:');
    const insert = db.prepare(
      `INSERT INTO people (type, full_name, preferred_name, timezone, default_call_time, created_at)
       VALUES ('resident', ?, 'x', 'America/New_York', '10:00', '2026-01-01T00:00:00.000Z')`,
    );
    for (let i = 0; i < 60; i += 1) {
      insert.run(`First${String(i)} Last${String(i)}`);
    }
    expect(buildHints(db)).toHaveLength(50);
  });
});
