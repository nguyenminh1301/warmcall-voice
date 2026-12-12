import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createCallContext } from '../src/agent/call-context.js';
import { buildSystemPrompt } from '../src/agent/prompt.js';
import { openDatabase, type Database } from '../src/db/database.js';
import { seedIfEmpty } from '../src/db/seed.js';
import { findPersonByPhone } from '../src/db/people.js';
import { createCall, insertNote } from '../src/db/calls.js';
import { createGuest, setGuestName } from '../src/db/guests.js';

const PHONE = '+15555550123';
const NOW = new Date('2026-12-12T15:05:00Z');

describe('buildSystemPrompt', () => {
  let db: Database;
  let margaretId: number;

  beforeEach(() => {
    db = openDatabase(':memory:');
    seedIfEmpty(db, { demoResidentPhone: PHONE, now: NOW });
    const person = findPersonByPhone(db, PHONE);
    if (!person) {
      throw new Error('seeded demo resident missing');
    }
    margaretId = person.id;
  });

  afterEach(() => {
    db.close();
  });

  function context(direction: 'outbound' | 'inbound', purpose: 'checkin' | 'inbound' | 'guest') {
    const callId = createCall(db, { personId: margaretId, direction, startedAt: NOW });
    return createCallContext(db, { callId, personId: margaretId, direction, purpose });
  }

  it('includes open items and medications for a verified outbound call', () => {
    const ctx = context('outbound', 'checkin');
    expect(ctx.verified).toBe(true);
    const prompt = buildSystemPrompt(ctx, NOW);
    expect(prompt).toContain('knee');
    expect(prompt).toContain('Lisinopril');
    expect(prompt).toContain('Wren');
  });

  it('withholds memory and asks for verification on an unverified inbound call', () => {
    const ctx = context('inbound', 'inbound');
    expect(ctx.verified).toBe(false);
    const prompt = buildSystemPrompt(ctx, NOW);
    expect(prompt).toContain('Margaret');
    expect(prompt).toContain('verify_identity');
    expect(prompt).toContain('birth year');
    expect(prompt).not.toContain('knee');
    expect(prompt).not.toContain('Lisinopril');
    expect(prompt).not.toContain(ctx.memory?.rollingSummary ?? 'missing summary');
  });

  it('forbids health details after two failed attempts', () => {
    const ctx = context('inbound', 'inbound');
    ctx.verifyFailures = 2;
    const prompt = buildSystemPrompt(ctx, NOW);
    expect(prompt).toContain('Never discuss earlier calls or any health details');
    expect(prompt).not.toContain('Lisinopril');
    expect(prompt).not.toContain('knee');
  });

  it('renders local time in the person timezone', () => {
    const prompt = buildSystemPrompt(context('outbound', 'checkin'), NOW);
    expect(prompt).toContain('Saturday, December 12, 2026, 10:05 AM');
  });

  it('uses New York time and the demo introduction for a guest without a person', () => {
    const callId = createCall(db, { direction: 'browser', startedAt: NOW });
    const ctx = createCallContext(db, { callId, direction: 'browser', purpose: 'guest' });
    const prompt = buildSystemPrompt(ctx, NOW);
    expect(prompt).toContain('fictional data');
    expect(prompt).toContain('demo');
    expect(prompt).toContain('10:05 AM');
  });

  describe('guests', () => {
    function guestContext(
      direction: 'inbound' | 'outbound' | 'browser',
      purpose: 'guest' | 'no_one_available' = 'guest',
      phone: string | null = '+14155550123',
    ) {
      const guest = createGuest(db, { phoneE164: phone, now: NOW });
      const callId = createCall(db, { personId: guest.id, direction, startedAt: NOW });
      return { guest, ctx: createCallContext(db, { callId, personId: guest.id, direction, purpose }) };
    }

    it('introduces the demo, asks for a first name and offers a callback to the calling number', () => {
      const { ctx } = guestContext('inbound');
      expect(ctx.verified).toBe(true);
      const prompt = buildSystemPrompt(ctx, NOW);
      expect(prompt).toContain('fictional data');
      expect(prompt).toContain('first name');
      expect(prompt).toContain('about two minutes');
      expect(prompt).toContain('number they are calling from');
      expect(prompt).toContain('save_guest_details');
      expect(prompt).not.toContain('verify_identity');
      expect(prompt).not.toContain('schedule_call,');
    });

    it('tells a guest calling from a non-US/CA number that callbacks are not available', () => {
      const { ctx } = guestContext('inbound', 'guest', '+447700900123');
      const prompt = buildSystemPrompt(ctx, NOW);
      expect(prompt).toContain('only work for US and Canadian numbers');
      expect(prompt).not.toContain('right away without a phone number');
    });

    it('gives a guest callback the summary and open items written after the first call', () => {
      const { guest } = guestContext('inbound');
      db.prepare(
        "INSERT INTO memory (person_id, profile_json, rolling_summary, open_items_json, updated_at) VALUES (?, '{}', ?, ?, ?)",
      ).run(guest.id, 'Sam is baking for a niece on Saturday.', JSON.stringify(['Ask how the baking went']), NOW.toISOString());
      const callId = createCall(db, { personId: guest.id, direction: 'outbound', startedAt: NOW });
      const ctx = createCallContext(db, { callId, personId: guest.id, direction: 'outbound', purpose: 'guest' });
      const prompt = buildSystemPrompt(ctx, NOW);
      expect(prompt).toContain('baking for a niece');
      expect(prompt).toContain('Ask how the baking went');
    });

    it('asks browser guests for a US or Canada number', () => {
      const { ctx } = guestContext('browser', 'guest', null);
      expect(buildSystemPrompt(ctx, NOW)).toContain('US or Canada phone number');
    });

    it('greets a guest back on an outbound callback using their name and latest notes', () => {
      const { guest, ctx: first } = guestContext('outbound');
      setGuestName(db, guest.id, 'Sam');
      for (let i = 1; i <= 6; i += 1) {
        insertNote(db, { personId: guest.id, text: `note ${i}`, createdAt: new Date(NOW.getTime() + i * 1000) });
      }
      const callId = createCall(db, { personId: guest.id, direction: 'outbound', startedAt: NOW });
      const ctx = createCallContext(db, { callId, personId: guest.id, direction: 'outbound', purpose: 'guest' });
      const prompt = buildSystemPrompt(ctx, NOW);
      expect(first.guestNotes).toEqual([]);
      expect(prompt).toContain('calling a guest back');
      expect(prompt).toContain('guest named Sam');
      expect(prompt).toContain('note 6');
      expect(prompt).toContain('note 2');
      expect(prompt).not.toContain('note 1;');
    });

    it('never shows resident health data to a guest', () => {
      const { ctx } = guestContext('inbound');
      const prompt = buildSystemPrompt(ctx, NOW);
      expect(prompt).not.toContain('Lisinopril');
      expect(prompt).not.toContain('knee');
    });
  });

  it('takes a message when nobody was available and keeps health details out', () => {
    const callId = createCall(db, { personId: margaretId, direction: 'inbound', startedAt: NOW });
    const ctx = createCallContext(db, {
      callId,
      personId: margaretId,
      direction: 'inbound',
      purpose: 'no_one_available',
      handoffReason: 'wants a nurse',
    });
    const prompt = buildSystemPrompt(ctx, NOW);
    expect(prompt).toContain('nobody could pick up');
    expect(prompt).toContain('add_note');
    expect(prompt).toContain('wants a nurse');
    expect(prompt).not.toContain('Lisinopril');
    expect(prompt).toContain('do not apologise again');
  });

  it('asks for short, plain replies and fillers only before slow tools', () => {
    const prompt = buildSystemPrompt(context('outbound', 'checkin'), NOW);
    expect(prompt).toContain('under about 20 words');
    expect(prompt).toContain('No compliments, no exclamations');
    expect(prompt).toContain('Never use a filler before transfer_to_human or end_call');
    expect(prompt).not.toContain('Before using a tool, say a short filler');
  });

  it('adds the wrap-up instruction only once the call is wrapping up', () => {
    const ctx = context('outbound', 'checkin');
    expect(buildSystemPrompt(ctx, NOW)).not.toContain('Time is nearly up');
    ctx.wrappingUp = true;
    const prompt = buildSystemPrompt(ctx, NOW);
    expect(prompt).toContain('Time is nearly up: start wrapping up warmly now, then say goodbye and call end_call.');
  });
});
