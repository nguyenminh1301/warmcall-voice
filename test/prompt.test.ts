import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createCallContext } from '../src/agent/call-context.js';
import { buildSystemPrompt } from '../src/agent/prompt.js';
import { openDatabase, type Database } from '../src/db/database.js';
import { seedIfEmpty } from '../src/db/seed.js';
import { findPersonByPhone } from '../src/db/people.js';
import { createCall } from '../src/db/calls.js';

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
});
