import { BRIDGE_LINE } from '../relay/bridge-line.js';

/** Fixed lines spoken without calling the model. */
export const CANNED = {
  retry: 'Sorry, I missed that. Could you say it again?',
  closeAfterFailures:
    "I'm having trouble on my end, so I'll let you go for now. Someone from Sunrise Care will call you back soon. Take care.",
  bridge: BRIDGE_LINE,
} as const;
