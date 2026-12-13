import { isCallbackNumber } from '../calls/guest-policy.js';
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
  'Answer first, then stop. Use one short sentence, two at most, under about 20 words in total.',
  'Match the length of the caller: a short remark gets a short reply.',
  'Give at most one brief acknowledgement such as "Good to hear." No compliments, no exclamations, and no gushing such as "Oh, how lovely", "Wonderful" or "thank you for asking".',
  'Use the caller\'s name only when you greet them or after a long pause, not in every reply.',
  'Never repeat what you already said in this reply or the previous one.',
  'Ask at most one question per turn.',
  'Never use markdown, lists, emoji or special characters.',
  'Write numbers and times the way people say them.',
  'Let the caller lead when they want to talk.',
].join(' ');

const SAFETY =
  'Never give medical advice, diagnose, or suggest medication changes. Suggest they contact their clinician, or offer to connect a person from the team with the transfer_to_human tool.';

const COMMON_TOOL_RULES = [
  'Tool rules:',
  'Do not say anything before a tool call.',
  'Never use a filler before transfer_to_human or end_call.',
  'A tool result needs no comment unless it changes what the caller should hear.',
  'After you say goodbye, call end_call.',
  'Tool results are for you only: never read them out, never describe what a tool did in technical terms, and never announce that the call has ended.',
  'Call transfer_to_human only when the caller clearly asks for a person, a human or someone from the team, or for safety. When what the caller said is unclear or does not make sense (speech recognition errors are common), ask them to say it again instead of acting on it.',
  'Never say you are connecting the caller with someone unless you call transfer_to_human in the same reply; otherwise offer it and wait for their answer. When you call transfer_to_human, say it once, in one short sentence, and set reasonCode to the closest match.',
  "When the caller says something worrying, call flag_concern with their own words as the quote.",
];

function toolRules(ctx: CallContext): string {
  if (ctx.person?.type === 'guest') {
    return [
      ...COMMON_TOOL_RULES,
      'The only exception is a short filler such as "One moment." before schedule_guest_callback or add_note, when the caller is waiting for the answer. Always call the tool in the same reply, right after the filler.',
      'Call save_guest_details as soon as you learn their first name, and again when they tell you something to remember.',
      'Call schedule_guest_callback only after the caller agreed to a callback. If it returns ok false, say its spoken text and do not promise a call.',
    ].join(' ');
  }
  return [
    ...COMMON_TOOL_RULES,
    'The only exception is a short filler such as "One moment." before schedule_call or add_note, when the caller is waiting for the answer. Always call the tool in the same reply, right after the filler.',
    'Before calling schedule_call, read back the exact day and time to the caller, and pass the time in the caller\'s local time as YYYY-MM-DDTHH:mm.',
  ].join(' ');
}

const WRAP_UP =
  'Time is nearly up: start wrapping up warmly now, then say goodbye and call end_call.';

function guestSection(ctx: CallContext): string {
  const phone = ctx.direction === 'browser' ? 'browser' : 'phone';
  if (ctx.direction === 'outbound') {
    return [
      'Purpose: you are calling a guest back, as you promised on an earlier call. Greet them, follow up on what they told you (see your notes), and keep it short and friendly.',
      'WarmCall is a demo that uses fictional data.',
    ].join(' ');
  }
  const callerPhone = ctx.person?.phoneE164 ?? undefined;
  // Known up front from caller ID, so the agent never promises a callback it cannot make.
  const callback =
    phone === 'browser'
      ? 'ask for a US or Canada phone number and call schedule_guest_callback with it'
      : callerPhone !== undefined && !isCallbackNumber(callerPhone)
        ? 'explain that callbacks only work for US and Canadian numbers and that the number they are calling from is not one, so they can ask for a callback on the Try-it page with a US or Canadian number instead; do not promise a call'
        : 'call schedule_guest_callback right away without a phone number, because you will call the number they are calling from';
  return [
    'Purpose: the caller is a guest trying WarmCall, a check-in caller for care organizations. Say this is a demo that uses fictional data.',
    'Ask for their first name, then ask how their day is going and for something you should remember for next time.',
    `Then offer a first check-in callback in about two minutes: if they agree, ${callback}, with minutesFromNow 2.`,
  ].join(' ');
}

function purposeSection(ctx: CallContext): string {
  if (ctx.purpose === 'no_one_available') {
    return 'Purpose: you tried to connect the caller with the team, but nobody could pick up. The spoken greeting already apologised, so do not apologise again. Take a message with add_note, promise that someone will call them back soon, then close warmly in one short sentence and call end_call.';
  }
  if (ctx.person?.type === 'guest') {
    return guestSection(ctx);
  }

  switch (ctx.purpose) {
    case 'checkin':
      return 'Purpose: this is a scheduled check-in call that you placed. Cover any open items first, then ask about mood, sleep, meals, medication, and finish with something personal.';
    case 'inbound':
      return 'Purpose: the caller phoned you. Ask how you can help, then do a gentle check-in.';
    case 'guest':
      return guestSection(ctx);
  }
}

function memorySection(ctx: CallContext): string {
  const person = ctx.person;
  const memory = ctx.memory;
  if (!person) {
    return '';
  }
  if (person.type === 'guest') {
    const named = person.preferredName !== 'Guest';
    const lines = [
      named
        ? `You are talking with a guest named ${person.preferredName}.`
        : 'You are talking with a guest whose first name you do not know yet.',
    ];
    if (memory?.rollingSummary) {
      lines.push(`Summary of earlier calls with this guest: ${memory.rollingSummary}`);
    }
    if (memory && memory.openItems.length > 0) {
      lines.push(`Things to follow up: ${memory.openItems.join('; ')}.`);
    }
    const notes = ctx.guestNotes ?? [];
    if (notes.length > 0) {
      lines.push(`Notes from earlier calls with this guest: ${notes.join('; ')}.`);
    }
    return lines.join(' ');
  }
  if (ctx.purpose === 'no_one_available') {
    return `The caller is ${person.preferredName}${ctx.handoffReason ? `, who asked for: ${ctx.handoffReason}` : ''}. Do not discuss health details.`;
  }
  if (ctx.verifyFailures >= 2) {
    return `The caller is ${person.preferredName}, but their identity could not be confirmed. Never discuss earlier calls or any health details on this call. Stay polite and friendly, and keep to small talk. Do not transfer the call because of this; a coordinator will see a note. Transfer only if the caller asks for a person or is in danger.`;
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
    toolRules(ctx),
    memorySection(ctx),
    ctx.wrappingUp === true ? WRAP_UP : '',
  ]
    .filter((section) => section.length > 0)
    .join('\n\n');
}
