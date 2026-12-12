/** Helpers for the "Have WarmCall call me" form. */

/** Normalises a US or Canada number to +1XXXXXXXXXX, or returns null when it is not one. */
export function normalizeNanpPhone(input: string): string | null {
  const digits = input.replace(/\D/g, '');
  let national: string;
  if (digits.length === 10) national = digits;
  else if (digits.length === 11 && digits.startsWith('1')) national = digits.slice(1);
  else return null;
  // North American numbers never start an area code or exchange with 0 or 1.
  if (!/^[2-9]\d{2}[2-9]\d{6}$/.test(national)) return null;
  return `+1${national}`;
}

const MESSAGES: { match: RegExp; message: string }[] = [
  { match: /paused|outbound_disabled|disabled/, message: 'Callbacks are paused for today. You can still call the number or use your browser.' },
  { match: /turnstile|captcha|human|verification/, message: 'We could not confirm you are a person. Complete the check above and try again.' },
  { match: /already|duplicate|once|per_number|per_day|cooldown|recent/, message: 'This number already got a call today. Try again tomorrow, or call from your browser.' },
  { match: /opted|opt_out|stop|blocked|do_not/, message: 'This number asked not to be called, so WarmCall will not ring it.' },
  { match: /region|country|not_us|unsupported|geo/, message: 'Callbacks only work for US and Canada numbers right now. You can call from your browser instead.' },
  { match: /cap|limit|rate|too_many|budget/, message: 'WarmCall has reached its call limit for now. Please try again later, or call from your browser.' },
  { match: /invalid|phone|number|format/, message: 'That does not look like a US or Canada phone number. Check it and try again.' },
];

/** Maps the server's reason code for a refused callback to a friendly sentence. */
export function callbackMessage(reason: string | undefined): string {
  const key = (reason ?? '').toLowerCase();
  // Order matters: specific reasons come before the generic phone-format one.
  for (const entry of MESSAGES) if (entry.match.test(key)) return entry.message;
  return 'Wren could not schedule that call. Please try again in a moment, or call from your browser.';
}
