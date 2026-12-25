import { describe, expect, it } from 'vitest';
import { ChatModerator } from './moderation.js';
import { FakeLlmClient } from '../ai/fake.js';

describe('chat moderation', () => {
  const mod = new ChatModerator(new FakeLlmClient(), 'fake-fast');

  it('allows normal cricket banter', async () => {
    expect((await mod.moderate('What a shot! Four runs!')).allowed).toBe(true);
    expect((await mod.moderate('Bowler needs to pitch it up')).allowed).toBe(true);
  });

  it('blocks English and Hinglish abuse locally including leetspeak/repeats', async () => {
    expect((await mod.moderate('you are a fuuuucking idiot')).allowed).toBe(false);
    expect((await mod.moderate('i will kill you')).allowed).toBe(false);
    expect((await mod.moderate('total chutiya shot')).allowed).toBe(false);
    expect((await mod.moderate('f@ck this match')).allowed).toBe(false);
  });
});
