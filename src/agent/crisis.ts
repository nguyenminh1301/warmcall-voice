export type CrisisKind = 'self_harm' | 'medical_emergency';

// "can't" in its spoken and transcribed spellings.
const CANT = "(?:can't|can’t|cant|cannot|can not)";

const SELF_HARM: RegExp[] = [
  /\bkill(?:ing)? myself\b/i,
  /\bend(?:ing)? my (?:own )?life\b/i,
  /\btake my (?:own )?life\b/i,
  /\bsuicid(?:e|al)\b/i,
  /\b(?:don't|don’t|do not|dont) want to (?:live|be alive)(?: anymore| any more)?\b/i,
  /\bhurt(?:ing)? myself\b/i,
  /\bbetter off dead\b/i,
];

const MEDICAL: RegExp[] = [
  /\bchest pains?\b/i,
  new RegExp(`\\b${CANT} breathe\\b`, 'i'),
  /\btrouble breathing\b/i,
  /\bshort of breath\b/i,
  new RegExp(`\\bfell and ${CANT} get up\\b`, 'i'),
  /\bi think i(?:'m|’m| am) having a (?:stroke|heart attack)\b/i,
  /\b(?:he|she|someone|my \w+)(?:'s|’s| is| isn't| is not)? (?:unconscious|not breathing)\b/i,
  /\bbleeding a lot\b/i,
  /\b(?:won't|won’t|will not|wont) stop bleeding\b/i,
];

/** Pattern match on a caller utterance; self-harm takes priority over medical. */
export function detectCrisis(text: string): CrisisKind | null {
  if (SELF_HARM.some((re) => re.test(text))) {
    return 'self_harm';
  }
  if (MEDICAL.some((re) => re.test(text))) {
    return 'medical_emergency';
  }
  return null;
}

export const CRISIS_SCRIPTS: Record<CrisisKind, string> = {
  self_harm:
    "I'm really glad you told me, and I want you to have support right now. You can call or text 988, the Suicide and Crisis Lifeline, any time, day or night. I'm going to connect you with someone from our team now.",
  medical_emergency:
    "That sounds serious. If you might be in danger, please hang up and call 911 right away. I'm also going to connect you with someone from our team now.",
};
