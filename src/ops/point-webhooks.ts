/** The slice of the Twilio REST client this tool uses; tests pass a fake. */
export interface WebhookClient {
  incomingPhoneNumbers: {
    list(filter: { phoneNumber: string }): Promise<{ sid: string; voiceUrl: string | null }[]>;
    update(sid: string, fields: { voiceUrl: string; voiceMethod: 'POST' }): Promise<void>;
  };
  applications: {
    get(sid: string): Promise<{ sid: string; voiceUrl: string | null }>;
    update(sid: string, fields: { voiceUrl: string; voiceMethod: 'POST' }): Promise<void>;
  };
}

export interface PointWebhooksInput {
  client: WebhookClient;
  /** Public https base URL of the deployed service. */
  base: string;
  phoneNumber: string;
  twimlAppSid: string;
  dryRun: boolean;
  print: (line: string) => void;
}

export function inboundUrl(base: string): string {
  const url = new URL(base);
  if (url.protocol !== 'https:') throw new Error('--base must be an https URL');
  return `${url.origin}/twiml/inbound`;
}

/** Points the phone number and the TwiML App at `<base>/twiml/inbound` and prints each change. */
export async function pointWebhooks(input: PointWebhooksInput): Promise<void> {
  const { client, print, dryRun } = input;
  const target = inboundUrl(input.base);
  const prefix = dryRun ? '[dry run] ' : '';
  const fields = { voiceUrl: target, voiceMethod: 'POST' } as const;

  const numbers = await client.incomingPhoneNumbers.list({ phoneNumber: input.phoneNumber });
  const number = numbers[0];
  if (!number) throw new Error('The configured Twilio phone number was not found on this account');
  print(`${prefix}Phone number voice URL: ${number.voiceUrl ?? '(none)'} -> ${target}`);
  if (!dryRun) await client.incomingPhoneNumbers.update(number.sid, fields);

  const app = await client.applications.get(input.twimlAppSid);
  print(`${prefix}TwiML App voice URL: ${app.voiceUrl ?? '(none)'} -> ${target}`);
  if (!dryRun) await client.applications.update(app.sid, fields);

  print(dryRun ? 'Dry run: nothing was changed.' : 'Done.');
}
