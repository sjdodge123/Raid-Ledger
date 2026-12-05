/**
 * ROK-2412 — opt-in decision table: no link → 404 code; on + unverified
 * (either column empty) → 409 code; on + verified, and off in any state →
 * write allowed.
 */
import {
  optInRefusal,
  type OptInLinkState,
} from './stream-announce-optin.helpers';

const verified: OptInLinkState = {
  verifiedAt: new Date('2026-12-01T00:00:00Z'),
  twitchUserId: 'tw-1',
};
const unverified: OptInLinkState = { verifiedAt: null, twitchUserId: null };
const noUserId: OptInLinkState = { ...verified, twitchUserId: null };
const noVerifiedAt: OptInLinkState = { ...verified, verifiedAt: null };

describe('optInRefusal', () => {
  it.each([
    ['no link, on', null, true, 'TWITCH_LINK_NOT_FOUND'],
    ['no link, off', null, false, 'TWITCH_LINK_NOT_FOUND'],
    ['unverified, on', unverified, true, 'TWITCH_LINK_NOT_VERIFIED'],
    ['verifiedAt only, on', noUserId, true, 'TWITCH_LINK_NOT_VERIFIED'],
    ['twitchUserId only, on', noVerifiedAt, true, 'TWITCH_LINK_NOT_VERIFIED'],
    ['verified, on', verified, true, null],
    ['verified, off', verified, false, null],
    ['unverified, off', unverified, false, null],
  ])('%s → %s', (_label, link, want, expected) => {
    expect(optInRefusal(link, want)).toBe(expected);
  });
});
