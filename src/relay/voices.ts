/** A text-to-speech voice that the browser call page can request for a test call. */
export type VoiceChoice = {
  id: string;
  ttsProvider: 'Google' | 'Amazon' | 'ElevenLabs';
  voice?: string;
  label: string;
};

export const VOICE_CHOICES: readonly VoiceChoice[] = [
  {
    id: 'Google:en-US-Chirp3-HD-Aoede',
    ttsProvider: 'Google',
    voice: 'en-US-Chirp3-HD-Aoede',
    label: 'Google Chirp3 Aoede',
  },
  {
    id: 'Google:en-US-Chirp3-HD-Leda',
    ttsProvider: 'Google',
    voice: 'en-US-Chirp3-HD-Leda',
    label: 'Google Chirp3 Leda',
  },
  {
    id: 'Google:en-US-Journey-F',
    ttsProvider: 'Google',
    voice: 'en-US-Journey-F',
    label: 'Google Journey F',
  },
  {
    id: 'Amazon:Joanna-Neural',
    ttsProvider: 'Amazon',
    voice: 'Joanna-Neural',
    label: 'Amazon Joanna Neural',
  },
  {
    id: 'Amazon:Ruth-Generative',
    ttsProvider: 'Amazon',
    voice: 'Ruth-Generative',
    label: 'Amazon Ruth Generative',
  },
  {
    id: 'Amazon:Danielle-Generative',
    ttsProvider: 'Amazon',
    voice: 'Danielle-Generative',
    label: 'Amazon Danielle Generative',
  },
  { id: 'ElevenLabs:default', ttsProvider: 'ElevenLabs', label: 'ElevenLabs default' },
  {
    id: 'ElevenLabs:21m00Tcm4TlvDq8ikWAM',
    ttsProvider: 'ElevenLabs',
    voice: '21m00Tcm4TlvDq8ikWAM',
    label: 'ElevenLabs Rachel',
  },
  {
    id: 'ElevenLabs:cgSgspJ2msm6clMCkdW9',
    ttsProvider: 'ElevenLabs',
    voice: 'cgSgspJ2msm6clMCkdW9',
    label: 'ElevenLabs Jessica',
  },
];

/**
 * Looks a voice up by its exact id. Acts as an allowlist: request values only
 * reach TwiML when they match an entry above.
 */
export function findVoice(id: unknown): VoiceChoice | undefined {
  if (typeof id !== 'string') {
    return undefined;
  }
  return VOICE_CHOICES.find((choice) => choice.id === id);
}
