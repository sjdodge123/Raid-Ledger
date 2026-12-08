/**
 * ROK-2418 — a locked-in poll whose linked event was cancelled afterwards
 * (operator ruling 2026-12-07: "Event cancelled", poll greyed out).
 *
 * - author `■ EVENT CANCELLED · <time>` (no time → bare label)
 * - slate `done` bar, not the locked-in emerald
 * - slots without the voting intro, the ROK-2330 web copy, `View poll ↗`
 * - a lock-in whose event is NOT cancelled renders exactly as before (AC6)
 */
import {
  buildSchedulingPollEmbedBody,
  schedulingPollAuthorLine,
} from './discord-embed-scheduling.helpers';
import type { EmbedContext } from './discord-embed.factory';
import type { SchedulingPollEmbedData } from './discord-embed-scheduling.types';

const POLL_URL = 'http://localhost:5173/community-lineup/1/schedule/10';
const SIGNUP_EMERALD = 0x34d399;
const SYSTEM_SLATE = 0x64748b;
const SEP = '·';

/** 2026-04-12T18:00Z — 2:00 PM in New York (EDT). */
const LOCKED_TIME = '2026-04-12T18:00:00.000Z';
const LOCKED_LOCAL = 'Apr 12, 2:00 PM EDT';
const OTHER_TIME = '2026-04-13T18:00:00.000Z';

const context: EmbedContext = {
  communityName: 'Test Guild',
  clientUrl: 'http://localhost:5173',
  timezone: 'America/New_York',
};

function unix(iso: string): number {
  return Math.floor(new Date(iso).getTime() / 1000);
}

function pollData(
  overrides: Partial<SchedulingPollEmbedData> = {},
): SchedulingPollEmbedData {
  return {
    matchId: 10,
    lineupId: 1,
    gameName: 'Elden Ring',
    pollUrl: POLL_URL,
    status: 'locked_in',
    lockedInTime: LOCKED_TIME,
    linkedEventCancelled: true,
    slots: [
      { id: 1, proposedTime: LOCKED_TIME, voteCount: 3, voterNames: ['Ana'] },
      { id: 2, proposedTime: OTHER_TIME, voteCount: 1, voterNames: ['Bo'] },
    ],
    uniqueVoterCount: 4,
    ...overrides,
  };
}

function json(overrides: Partial<SchedulingPollEmbedData> = {}) {
  return buildSchedulingPollEmbedBody(pollData(overrides), context).toJSON();
}

function description(overrides: Partial<SchedulingPollEmbedData> = {}) {
  return json(overrides).description ?? '';
}

describe('scheduling poll embed — locked in, event cancelled (ROK-2418)', () => {
  it('author line names the cancel with the locked-in time (AC1)', () => {
    expect(json().author?.name).toBe(
      `■ EVENT CANCELLED ${SEP} ${LOCKED_LOCAL}`,
    );
  });

  it('author line drops the time when none is known (AC1)', () => {
    const data = pollData({ lockedInTime: null, slots: [] });
    expect(schedulingPollAuthorLine(data, context.timezone)).toBe(
      '■ EVENT CANCELLED',
    );
  });

  it('greys the bar to the slate done colour (AC1)', () => {
    expect(json().color).toBe(SYSTEM_SLATE);
  });

  it('drops the voting intro and the LOCKED IN wording (AC2)', () => {
    const body = description();
    expect(body).not.toContain('Vote for the best time to play!');
    expect(body).not.toContain('Vote now');
    expect(body).not.toContain('LOCKED IN');
  });

  it('says the event was cancelled, with the locked-in time (AC2)', () => {
    expect(description()).toContain(
      `*This poll locked in <t:${unix(LOCKED_TIME)}:f>, but that event was cancelled.*`,
    );
    expect(description()).toContain(
      '*Start a new poll from the game to pick another time.*',
    );
  });

  it('falls back to "a time" when the locked-in time is unknown', () => {
    expect(description({ lockedInTime: null })).toContain(
      '*This poll locked in a time, but that event was cancelled.*',
    );
  });

  it('keeps the title, the poll link and the slot lines (AC3)', () => {
    const embed = json();
    expect(embed.title).toBe('When should we play Elden Ring?');
    expect(embed.url).toBe(POLL_URL);
    const body = description();
    expect(body).toContain(`[View poll ↗](${POLL_URL})`);
    expect(body).toContain(`<t:${unix(LOCKED_TIME)}:f> — **3** votes`);
    expect(body.split('\n').at(-1)).toContain('View poll');
  });
});

describe('scheduling poll embed — locked in, event live (AC6 regression)', () => {
  const live = { linkedEventCancelled: false };

  it('still reads LOCKED IN in emerald', () => {
    const embed = json(live);
    expect(embed.author?.name).toBe(`● LOCKED IN ${SEP} ${LOCKED_LOCAL}`);
    expect(embed.color).toBe(SIGNUP_EMERALD);
  });

  it('still carries the voting intro and no cancelled note', () => {
    const body = description(live);
    expect(body).toContain('Vote for the best time to play!');
    expect(body).not.toContain('but that event was cancelled');
  });

  it('ignores the flag on a poll that is not locked in', () => {
    const embed = json({ status: 'open', linkedEventCancelled: true });
    expect(embed.author?.name).toBe(`▸ POLL OPEN ${SEP} 4 voters`);
    expect(embed.description).not.toContain('but that event was cancelled');
  });
});
