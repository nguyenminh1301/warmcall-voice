import { describe, expect, it } from 'vitest';
import { CRISIS_SCRIPTS, detectCrisis } from '../src/agent/crisis.js';

describe('detectCrisis', () => {
  it.each([
    'I want to kill myself',
    'I just want to end my life',
    'I might take my own life',
    'I want to take my life',
    'I have been feeling suicidal',
    'thinking about suicide',
    "I don't want to live anymore",
    'I do not want to live',
    "I don't want to be alive",
    'I keep wanting to hurt myself',
    "everyone would be better off dead",
  ])('flags self harm: %s', (text) => {
    expect(detectCrisis(text)).toBe('self_harm');
  });

  it.each([
    'I have chest pain',
    'these chest pains are getting worse',
    "I can't breathe",
    'I cant breathe',
    'I cannot breathe',
    'I can not breathe',
    "I'm having trouble breathing",
    'I am short of breath',
    "I fell and can't get up",
    "I think I'm having a stroke",
    "I think I'm having a heart attack",
    'my husband is unconscious',
    "she's not breathing",
    'someone is not breathing',
    "I'm bleeding a lot",
    "it won't stop bleeding",
  ])('flags medical emergency: %s', (text) => {
    expect(detectCrisis(text)).toBe('medical_emergency');
  });

  it.each([
    "I'm dying to see my niece",
    'my knee pain is better today',
    'I killed it at bingo',
    'the play was a killer',
    'I fell asleep early',
    'I slept well and had toast',
  ])('ignores: %s', (text) => {
    expect(detectCrisis(text)).toBeNull();
  });

  it('has the exact scripts', () => {
    expect(CRISIS_SCRIPTS.self_harm).toContain('988');
    expect(CRISIS_SCRIPTS.medical_emergency).toContain('911');
  });
});
