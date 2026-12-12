import { BRIDGE_LINE } from '../relay/bridge-line.js';

/** Fixed lines spoken without calling the model. */
export const CANNED = {
  retry: 'Sorry, I missed that. Could you say it again?',
  closeAfterFailures:
    "I'm having trouble on my end, so I'll let you go for now. Someone from Sunrise Care will call you back soon. Take care.",
  timeUp:
    'I need to let you go now, but it was lovely talking with you. Take care, and goodbye.',
  /** Spoken when a handoff was requested but the model said nothing in that reply. */
  handoff: "I'm connecting you with someone from the team now.",
  /** Spoken when the call is ending but the model said nothing in that reply. */
  goodbye: 'Take care. Goodbye.',
  bridge: BRIDGE_LINE,
  /** First gentle check after the caller has been silent for a while. */
  stillThere: 'Are you still there?',
  /** Second check, a little softer. */
  stillThereAgain: "I'm still here whenever you're ready.",
  /** Closes the call when both checks went unanswered. */
  silenceGoodbye:
    "I can't hear you, so I'll let you go for now. You can call me any time. Take care, goodbye.",
} as const;
