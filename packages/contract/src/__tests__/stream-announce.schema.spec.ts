/**
 * ROK-2412 — the go-live announcement opt-in request body.
 * Runs under the contract workspace's vitest.
 */
import { describe, it, expect } from 'vitest';
import {
  TWITCH_LINK_NOT_FOUND,
  TWITCH_LINK_NOT_VERIFIED,
  UpdateTwitchAnnounceOptInSchema,
} from '../stream-announce.schema.js';

describe('UpdateTwitchAnnounceOptInSchema', () => {
  it.each([true, false])('accepts announceOptIn: %s', (announceOptIn) => {
    const parsed = UpdateTwitchAnnounceOptInSchema.safeParse({
      announceOptIn,
    });
    expect(parsed.success && parsed.data.announceOptIn).toBe(announceOptIn);
  });

  it.each([
    ['missing field', {}],
    ['string', { announceOptIn: 'yes' }],
    ['null', { announceOptIn: null }],
    ['number', { announceOptIn: 1 }],
    ['unknown key', { announceOptIn: true, extra: 1 }],
  ])('rejects %s', (_label, body) => {
    expect(UpdateTwitchAnnounceOptInSchema.safeParse(body).success).toBe(false);
  });

  it('names the two error codes the route answers with', () => {
    expect(TWITCH_LINK_NOT_FOUND).toBe('TWITCH_LINK_NOT_FOUND');
    expect(TWITCH_LINK_NOT_VERIFIED).toBe('TWITCH_LINK_NOT_VERIFIED');
  });
});
