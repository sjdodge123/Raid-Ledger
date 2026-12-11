/**
 * VoiceRoster.test.tsx
 *
 * Tests for the VoiceRoster component (ROK-530, renamed from AdHocRoster).
 * Verifies the component renders correctly for both ad-hoc and planned events.
 * Note: AdHocRoster is now a re-export of VoiceRoster for backwards compatibility.
 */
import { describe, it, expect } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { ServerGuestRoster, VoiceRoster } from './VoiceRoster';
import type { AdHocParticipantDto } from '@raid-ledger/contract';
import { API_BASE_URL } from '../../lib/config';

function createParticipant(
  overrides: Partial<AdHocParticipantDto> = {},
): AdHocParticipantDto {
  return {
    id: 'uuid-1',
    eventId: 42,
    userId: 1,
    discordUserId: 'discord-123',
    discordUsername: 'TestPlayer',
    discordAvatarHash: null,
    joinedAt: '2026-03-01T18:00:00Z',
    leftAt: null,
    totalDurationSeconds: null,
    sessionCount: 1,
    ...overrides,
  };
}

describe('VoiceRoster — Empty state', () => {
  // ── Empty state ─────────────────────────────────────────────────────────────

  it('renders heading', () => {
    render(<VoiceRoster participants={[]} />);

    expect(screen.getByText('Voice Channel Roster')).toBeInTheDocument();
  });

  it('shows empty state when no participants', () => {
    render(<VoiceRoster participants={[]} />);

    expect(screen.getByText('No participants yet')).toBeInTheDocument();
  });

  it('does not show "In Channel" or "Left" sections when roster is empty', () => {
    render(<VoiceRoster participants={[]} />);

    expect(screen.queryByText(/In Channel/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Left/)).not.toBeInTheDocument();
  });

  // ── Active/total count display ─────────────────────────────────────────────

  it('shows active/total count summary', () => {
    const participants = [
      createParticipant({ id: 'p1', discordUsername: 'Player1' }),
      createParticipant({ id: 'p2', discordUsername: 'Player2', leftAt: '2026-03-01T18:30:00Z', totalDurationSeconds: 1800 }),
    ];

    render(<VoiceRoster participants={participants} />);

    expect(screen.getByText('1 active / 2 total')).toBeInTheDocument();
  });

  it('shows 0 active / 0 total for empty roster', () => {
    render(<VoiceRoster participants={[]} />);

    expect(screen.getByText('0 active / 0 total')).toBeInTheDocument();
  });

  // ── Active vs left sections ───────────────────────────────────────────────

  it('renders active and left participants in separate sections', () => {
    const active = createParticipant({ id: 'p-active', discordUsername: 'ActivePlayer' });
    const left = createParticipant({
      id: 'p-left',
      discordUsername: 'LeftPlayer',
      leftAt: '2026-03-01T18:30:00Z',
      totalDurationSeconds: 1800,
    });

    render(<VoiceRoster participants={[active, left]} />);

    expect(screen.getByText('ActivePlayer')).toBeInTheDocument();
    expect(screen.getByText('LeftPlayer')).toBeInTheDocument();
    expect(screen.getByText(/In Channel \(1\)/)).toBeInTheDocument();
    expect(screen.getByText(/Left \(1\)/)).toBeInTheDocument();
  });

  it('does not show "In Channel" section when all participants have left', () => {
    const left = createParticipant({
      leftAt: '2026-03-01T18:30:00Z',
      totalDurationSeconds: 1800,
    });

    render(<VoiceRoster participants={[left]} />);

    expect(screen.queryByText(/In Channel/)).not.toBeInTheDocument();
    expect(screen.getByText(/Left \(1\)/)).toBeInTheDocument();
  });

  it('does not show "Left" section when all participants are still active', () => {
    const active = createParticipant({ leftAt: null });

    render(<VoiceRoster participants={[active]} />);

    expect(screen.getByText(/In Channel \(1\)/)).toBeInTheDocument();
    expect(screen.queryByText(/^Left/)).not.toBeInTheDocument();
  });

  // ── Avatar display ─────────────────────────────────────────────────────────

});

describe('VoiceRoster — Guest label', () => {
  it('renders discord avatar image when discordAvatarHash is present', () => {
    const withAvatar = createParticipant({
      discordAvatarHash: 'abc123',
      discordUserId: 'discord-avatar',
    });

    const { container } = render(
      <VoiceRoster participants={[withAvatar]} />,
    );

    const img = container.querySelector('img');
    expect(img).toBeInTheDocument();
    expect(img?.src).toContain('cdn.discordapp.com/avatars/discord-avatar/abc123');
  });

  it('renders fallback initial when no avatar hash', () => {
    const noAvatar = createParticipant({
      discordAvatarHash: null,
      discordUsername: 'NoAvatarUser',
    });

    render(<VoiceRoster participants={[noAvatar]} />);

    expect(screen.getByText('N')).toBeInTheDocument();
  });

  it('uses uppercase first letter of username for fallback avatar', () => {
    const noAvatar = createParticipant({
      discordAvatarHash: null,
      discordUsername: 'zen',
    });

    render(<VoiceRoster participants={[noAvatar]} />);

    expect(screen.getByText('Z')).toBeInTheDocument();
  });

  // ── Guest label ───────────────────────────────────────────────────────────

  it('shows "(guest)" label for participants with no userId (unlinked)', () => {
    const guest = createParticipant({ userId: null, discordUsername: 'GuestUser' });

    render(<VoiceRoster participants={[guest]} />);

    expect(screen.getByText('(guest)')).toBeInTheDocument();
  });

  it('does not show "(guest)" for participants with userId', () => {
    const linked = createParticipant({ userId: 99, discordUsername: 'LinkedUser' });

    render(<VoiceRoster participants={[linked]} />);

    expect(screen.queryByText('(guest)')).not.toBeInTheDocument();
  });

  // ── Join time display ─────────────────────────────────────────────────────

  it('shows join time for participants', () => {
    const p = createParticipant({ joinedAt: '2026-03-01T18:00:00Z' });

    render(<VoiceRoster participants={[p]} />);

    expect(screen.getByText(/joined/)).toBeInTheDocument();
  });

  // ── Duration formatting ───────────────────────────────────────────────────

  it('shows formatted duration for participants with totalDurationSeconds', () => {
    const withDuration = createParticipant({
      leftAt: '2026-03-01T19:30:00Z',
      totalDurationSeconds: 5400, // 1h 30m
    });

    render(<VoiceRoster participants={[withDuration]} />);

    expect(screen.getByText('1h 30m')).toBeInTheDocument();
  });

});

describe('VoiceRoster — Multiple participants', () => {
  it('formats duration less than 1 minute as "<1m"', () => {
    const p = createParticipant({
      leftAt: '2026-03-01T18:00:30Z',
      totalDurationSeconds: 30,
    });

    render(<VoiceRoster participants={[p]} />);

    expect(screen.getByText('<1m')).toBeInTheDocument();
  });

  it('formats zero duration as "<1m"', () => {
    const p = createParticipant({
      leftAt: '2026-03-01T18:00:00Z',
      totalDurationSeconds: 0,
    });

    render(<VoiceRoster participants={[p]} />);

    expect(screen.getByText('<1m')).toBeInTheDocument();
  });

  it('formats duration in whole minutes when under 1 hour', () => {
    const p = createParticipant({
      leftAt: '2026-03-01T18:45:00Z',
      totalDurationSeconds: 2700, // 45m
    });

    render(<VoiceRoster participants={[p]} />);

    expect(screen.getByText('45m')).toBeInTheDocument();
  });

  it('formats exact hour without minutes', () => {
    const p = createParticipant({
      leftAt: '2026-03-01T19:00:00Z',
      totalDurationSeconds: 3600, // 1h
    });

    render(<VoiceRoster participants={[p]} />);

    expect(screen.getByText('1h')).toBeInTheDocument();
  });

  it('does not show duration when totalDurationSeconds is null', () => {
    const p = createParticipant({ totalDurationSeconds: null });

    render(<VoiceRoster participants={[p]} />);

    expect(screen.queryByText(/<1m/)).not.toBeInTheDocument();
    expect(screen.queryByText(/^\d+m$/)).not.toBeInTheDocument();
    expect(screen.queryByText(/^\d+h$/)).not.toBeInTheDocument();
  });

  // ── Multiple participants ─────────────────────────────────────────────────

  it('renders all participants', () => {
    const participants = [
      createParticipant({ id: 'p1', discordUsername: 'Alpha' }),
      createParticipant({ id: 'p2', discordUsername: 'Beta' }),
      createParticipant({ id: 'p3', discordUsername: 'Gamma' }),
    ];

    render(<VoiceRoster participants={participants} />);

    expect(screen.getByText('Alpha')).toBeInTheDocument();
    expect(screen.getByText('Beta')).toBeInTheDocument();
    expect(screen.getByText('Gamma')).toBeInTheDocument();
  });

});

describe('VoiceRoster — part 4', () => {
  it('handles many left participants without errors', () => {
    const participants = Array.from({ length: 10 }, (_, i) =>
      createParticipant({
        id: `p-left-${i}`,
        discordUsername: `Player${i}`,
        leftAt: '2026-03-01T18:30:00Z',
        totalDurationSeconds: 1800,
      }),
    );

    expect(() =>
      render(<VoiceRoster participants={participants} />),
    ).not.toThrow();

    expect(screen.getByText(/Left \(10\)/)).toBeInTheDocument();
  });

});

describe('VoiceRoster — dead avatar (ROK-1714)', () => {
  it('swaps a broken avatar image for the initial', () => {
    const stale = createParticipant({ discordAvatarHash: 'deadhash', discordUserId: 'd1', discordUsername: 'Halfdead' });
    const { container } = render(<VoiceRoster participants={[stale]} />);

    fireEvent.error(container.querySelector('img')!);

    expect(container.querySelector('img'), 'broken img should be replaced').toBeNull();
    expect(screen.queryByText('H'), 'initial fallback should render after the img error').not.toBeNull();
  });
});

function steamOnlyRow(): AdHocParticipantDto {
  return createParticipant({
    userId: null,
    discordUserId: null,
    steamId: '76561198000000001',
    source: 'steam',
    inVoice: false,
    discordUsername: 'Ragnhild',
    discordAvatarHash: 'abc123',
  });
}

describe('VoiceRoster — Steam-only participant (ROK-1800, ROK-1821)', () => {
  it('keeps a steam-only server row out of the voice panel', () => {
    render(<VoiceRoster participants={[steamOnlyRow()]} />);
    expect(screen.queryByText('Ragnhild'), 'steam-only row must not be listed as voice').toBeNull();
    expect(screen.getByText('No participants yet')).toBeInTheDocument();
  });
});

describe('ServerGuestRoster — Steam-only participant (ROK-1800, ROK-1821)', () => {
  it('renders the character name with initials, never a Discord CDN url for a null id', () => {
    const { container } = render(<ServerGuestRoster participants={[steamOnlyRow()]} />);
    expect(screen.getByText(/On the game server \(1\)/)).toBeInTheDocument();
    expect(screen.getByText('Ragnhild')).toBeInTheDocument();
    expect(screen.queryByText('R'), 'initial fallback without a Discord id').not.toBeNull();
    expect(container.querySelector('img'), 'no avatar img without a Discord id').toBeNull();
    expect(container.innerHTML, 'no Discord CDN url for a null id').not.toContain('cdn.discordapp.com');
  });
});

describe('VoiceRoster — signed Discord avatar (ROK-2420)', () => {
  const PROXY = '/discord-avatars/u/1/abc?size=32&sig=x';

  it('renders the signed proxy path when the participant carries discordAvatarUrl', () => {
    const { container } = render(
      <VoiceRoster participants={[createParticipant({ discordAvatarUrl: PROXY, discordAvatarHash: null })]} />,
    );
    expect(container.querySelector('img')?.getAttribute('src')).toBe(`${API_BASE_URL}${PROXY}`);
  });

  it('prefers the proxy path over the id + hash CDN URL', () => {
    const { container } = render(
      <VoiceRoster participants={[createParticipant({ discordAvatarUrl: PROXY, discordAvatarHash: 'h1' })]} />,
    );
    expect(container.querySelector('img')?.getAttribute('src')).toBe(`${API_BASE_URL}${PROXY}`);
  });
});
