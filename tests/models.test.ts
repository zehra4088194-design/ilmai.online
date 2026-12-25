import { describe, expect, it } from 'vitest';
import { isChatCapable, selectableModelDefault } from '@/lib/models';

describe('chat model capability filtering', () => {
  it('excludes OpenRouter batch-only variants from synchronous chat', () => {
    expect(isChatCapable({
      id: 'anthropic/claude-haiku-5.5:batch',
      name: 'Claude Haiku 5.5 (batch)',
      outputModalities: ['text'],
    })).toBe(false);
  });

  it('keeps the standard synchronous Claude Haiku model available', () => {
    expect(isChatCapable({
      id: 'anthropic/claude-haiku-5.5',
      name: 'Claude Haiku 5.5',
      outputModalities: ['text'],
    })).toBe(true);
  });

  it('keeps regular text-only Gemma chat models eligible', () => {
    expect(isChatCapable({
      id: 'google/gemma-4-31b-it:free',
      name: 'Gemma 4 31B (free)',
      outputModalities: ['text'],
    })).toBe(true);
  });
});

describe('authorized default model selection', () => {
  const free = { id: 'allowed', tier: 'free' as const, enabled: true, isDefault: false, isFree: true };
  const elite = { id: 'premium', tier: 'elite' as const, enabled: true, isDefault: true, isFree: false };
  const disabled = { id: 'disabled', tier: 'free' as const, enabled: false, isDefault: true, isFree: true };
  it('does not keep an old paid or disabled selection after a downgrade', () => {
    expect(selectableModelDefault([elite, disabled, free], 'free', false, 'premium')).toBe('allowed');
    expect(selectableModelDefault([elite, disabled, free], 'free', false, 'disabled')).toBe('allowed');
  });
  it('uses a verified preferred model and returns null if no eligible models remain', () => {
    expect(selectableModelDefault([elite, free], 'elite', false, 'premium')).toBe('premium');
    expect(selectableModelDefault([elite, disabled], 'free', false)).toBeNull();
  });
});
