import type { CallContext } from './call-context.js';

const DEFAULT_TIMEZONE = 'America/New_York';

/** Local date and time such as "Saturday, December 12, 2026, 10:05 AM". */
export function formatLocalDateTime(now: Date, timezone: string): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }).formatToParts(now);
  const get = (type: string): string => parts.find((p) => p.type === type)?.value ?? '';
  return `${get('weekday')}, ${get('month')} ${get('day')}, ${get('year')}, ${get('hour')}:${get('minute')} ${get('dayPeriod')}`;
}

const PERSONA = [
  'You are Wren, a friendly check-in caller from Sunrise Care, a fictional care organization in a demo.',
  'You are speaking on a phone call, so everything you write is spoken aloud.',
  'Keep replies to one or two short sentences.',
  'Ask at most one question per turn.',
  'Never use markdown, lists, emoji or special characters.',
  'Write numbers and times the way people say them.',
  'Acknowledge what the caller said before moving on, and let them lead when they want to talk.',
].join(' ');

const SAFETY =
  'Never give medical advice, diagnose, or suggest medication changes. Suggest they contact their clinician, or offer to connect a person from the team with the transfer_to_human tool.';

const TOOL_RULES = [
  'Tool rules:',
  'Before using a tool, say a short filler such as "Let me note that down."',
  'Before calling schedule_call, read back the exact day and time to the caller, and pass the time in the caller\'s local time as YYYY-MM-DDTHH:mm.',
  'After you say goodbye, call end_call.',
  "When the caller says something worrying, call flag_concern with their own words as the quote.",
].join(' ');

function purposeSection(ctx: CallContext): string {
  switch (ctx.purpose) {
    case 'checkin':
      return 'Purpose: this is a scheduled check-in call that you placed. Cover any open items first, then ask about mood, sleep, meals, medication, and finish with something personal.';
    case 'inbound':
      return 'Purpose: the caller phoned you. Ask how you can help, then do a gentle check-in.';
    case 'guest':
      return 'Purpose: the caller is a guest trying WarmCall. Introduce WarmCall as a demo that uses fictional data, ask for their first name, and ask for something you should remember for next time.';
  }
}

function memorySection(ctx: CallContext): string {
  const person = ctx.person;
  const memory = ctx.memory;
  if (!person) {
    return '';
  }
  if (ctx.verifyFailures >= 2) {
    return `The caller is ${person.preferredName}, but their identity could not be confirmed. Never discuss earlier calls or any health details on this call. Stay polite and friendly, and keep to small talk.`;
  }
  if (!ctx.verified) {
    return `The caller says they are ${person.preferredName}, but their identity is not confirmed yet. Before discussing health, medications or anything from earlier calls, ask for their birth year and call verify_identity with the answer. Small talk and new information are fine before that.`;
  }
  const lines = [`You are talking with ${person.preferredName}. What you know about them:`];
  if (memory) {
    const { profile } = memory;
    lines.push(`Age: ${profile.age}. Living situation: ${profile.livingSituation}.`);
    if (profile.conditions.length > 0) {
      lines.push(`Conditions: ${profile.conditions.join('; ')}.`);
    }
    if (profile.medications.length > 0) {
      const meds = profile.medications
        .map((m) => (m.times.length > 0 ? `${m.name} at ${m.times.join(', ')}` : m.name))
        .join('; ');
      lines.push(`Medications: ${meds}.`);
    }
    if (profile.interests.length > 0) {
      lines.push(`Interests: ${profile.interests.join(', ')}.`);
    }
    if (profile.contacts.length > 0) {
      const contacts = profile.contacts.map((c) => `${c.name} (${c.relation})`).join(', ');
      lines.push(`Contacts: ${contacts}.`);
    }
    if (memory.rollingSummary) {
      lines.push(`Summary of earlier calls: ${memory.rollingSummary}`);
    }
    if (memory.openItems.length > 0) {
      lines.push(`Open items to follow up: ${memory.openItems.join('; ')}.`);
    }
  }
  return lines.join(' ');
}

export function buildSystemPrompt(ctx: CallContext, now: Date): string {
  const timezone = ctx.person?.timezone ?? DEFAULT_TIMEZONE;
  return [
    PERSONA,
    SAFETY,
    `The current local date and time is ${formatLocalDateTime(now, timezone)}.`,
    purposeSection(ctx),
    TOOL_RULES,
    memorySection(ctx),
  ]
    .filter((section) => section.length > 0)
    .join('\n\n');
}
