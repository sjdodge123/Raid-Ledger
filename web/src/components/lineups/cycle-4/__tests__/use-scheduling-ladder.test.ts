/**
 * Tests for `useSchedulingLadder` (ROK-1574).
 *
 * The ladder binding used to live inline in `SchedulingComposite`; ROK-1574
 * extracts it so the phone game-time sheet can render the SAME ballot on its
 * step 2 with the SAME handlers. These tests pin the extracted behaviour:
 * the derived gates, the in-flight guard, and the success-only announcement.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import type { ScheduleSlotWithVotesDto, ScheduleVoteStance } from '@raid-ledger/contract';
import type { ToggleScheduleVoteVars } from '../../../../hooks/use-scheduling';
import { buildPoll, ME } from './scheduling-poll-fixtures';
import { at } from '../../../../test/defined';

/**
 * The ladder presses through `mutateAsync` (ROK-1617 follow-up): the clear of
 * the per-slot in-flight guard and the live-region announcement hang off the
 * mutation's own promise, not off mutate-level callbacks a re-`mutate` can
 * orphan. The mock therefore hands back a promise the test settles by hand.
 */
type VoteResult = { voted: boolean; stance: ScheduleVoteStance | null };
let settleVote: (value: VoteResult) => void = () => undefined;
let failVote: (error: Error) => void = () => undefined;

const toggleMutate = vi.fn<(vars: ToggleScheduleVoteVars) => Promise<VoteResult>>(
    () =>
        new Promise<VoteResult>((resolve, reject) => {
            settleVote = resolve;
            failVote = reject;
        }),
);
vi.mock('../../../../hooks/use-scheduling', () => ({
    useToggleScheduleVote: () => ({ mutateAsync: toggleMutate, isPending: false }),
}));

const mockUser = vi.fn<() => { id: number; role: string } | null>(() => ({ id: ME, role: 'user' }));
vi.mock('../../../../hooks/use-auth', () => ({
    useAuth: () => ({ user: mockUser() }),
}));

const { useSchedulingLadder, viewerAsVoter } = await import('../use-scheduling-ladder');

const announceVote = vi.fn();
const requestLock = vi.fn();

/** Render the hook over a poll fixture with the composite's own arguments. */
function renderLadder(
    overrides: Parameters<typeof buildPoll>[0] = {},
    url = '/community-lineup/7/schedule/500',
) {
    const poll = buildPoll(overrides);
    const wrapper = ({ children }: { children: ReactNode }) =>
        createElement(MemoryRouter, { initialEntries: [url] }, children);
    return renderHook(
        () =>
            useSchedulingLadder({
                poll,
                lineupId: 7,
                matchId: 500,
                readOnly: (overrides.pollStatus ?? 'open') !== 'open',
                me: ME,
                lock: { requestLock },
                announcer: { announceVote },
            }),
        { wrapper },
    );
}

describe('useSchedulingLadder', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockUser.mockReturnValue({ id: ME, role: 'user' });
    });

    it('returns the SchedulingSlotList props straight off the poll payload', () => {
        const { result } = renderLadder({ myVotedSlotIds: [1] });
        expect(result.current.myVotedSlotIds).toEqual([1]);
        expect(result.current.readOnly).toBe(false);
        expect(result.current.canVote).toBe(true);
        expect(result.current.signedIn).toBe(true);
        expect(result.current.slots.length).toBeGreaterThan(0);
        expect(result.current.onLock).toBe(requestLock);
    });

    it('marks a member viewer as NOT enrol-by-voting, a non-member as enrolling', () => {
        const member = renderLadder();
        expect(member.result.current.enrolByVoting).toBe(false);

        const stranger = renderLadder({ members: [] });
        expect(stranger.result.current.enrolByVoting).toBe(true);
    });

    it('grants canLock to an operator and withholds it from a plain member', () => {
        expect(renderLadder().result.current.canLock).toBe(false);
        mockUser.mockReturnValue({ id: ME, role: 'operator' });
        expect(renderLadder().result.current.canLock).toBe(true);
    });

    it('toggles the vote through the mutation with the viewer attached', () => {
        const { result } = renderLadder();
        const slotId = at(result.current.slots, 0).id;
        act(() => result.current.onToggleVote(slotId));
        expect(toggleMutate).toHaveBeenCalledTimes(1);
        expect(toggleMutate.mock.calls[0]?.[0]).toMatchObject({
            lineupId: 7,
            matchId: 500,
            slotId,
            source: 'web',
        });
        expect(toggleMutate.mock.calls[0]?.[0].viewer).toMatchObject({ userId: ME });
    });

    // ROK-1550: the Discord poll card deep-links `?src=discord`, and every vote
    // cast during that visit carries it — including the "doesn't work" answer.
    it('attributes votes to discord when the visit came from the poll card', () => {
        const { result } = renderLadder({}, '/community-lineup/7/schedule/500?src=discord');
        act(() => result.current.onToggleVote(at(result.current.slots, 0).id));
        act(() => result.current.onToggleNo(at(result.current.slots, 1).id));
        expect(toggleMutate.mock.calls[0]?.[0]).toMatchObject({ source: 'discord', stance: 'yes' });
        expect(toggleMutate.mock.calls[1]?.[0]).toMatchObject({ source: 'discord', stance: 'no' });
    });

    it('maps an unknown ?src value to web rather than forwarding it', () => {
        const { result } = renderLadder({}, '/community-lineup/7/schedule/500?src=bogus');
        act(() => result.current.onToggleVote(at(result.current.slots, 0).id));
        expect(toggleMutate.mock.calls[0]?.[0]).toMatchObject({ source: 'web' });
    });

    it('ignores a second tap on the same slot while the first is in flight', () => {
        const { result } = renderLadder();
        const slotId = at(result.current.slots, 0).id;
        act(() => result.current.onToggleVote(slotId));
        act(() => result.current.onToggleVote(slotId));
        expect(toggleMutate).toHaveBeenCalledTimes(1);
    });

    it('does nothing at all when the viewer may not vote', () => {
        const { result } = renderLadder({ pollStatus: 'closed', canVote: false });
        act(() => result.current.onToggleVote(at(result.current.slots, 0).id));
        expect(toggleMutate).not.toHaveBeenCalled();
    });

    it('announces the slot label on SUCCESS only (a rolled-back vote is silent)', async () => {
        const { result } = renderLadder();
        const slot = result.current.slots[0] as ScheduleSlotWithVotesDto;
        act(() => result.current.onToggleVote(slot.id));
        await act(async () => {
            settleVote({ voted: true, stance: 'yes' });
        });
        expect(announceVote).toHaveBeenCalledWith(expect.any(String), 'yes');

        // A rejected press is rolled back + toasted by the mutation itself and
        // must stay out of the live region.
        announceVote.mockClear();
        act(() => result.current.onToggleVote(slot.id));
        await act(async () => {
            failVote(new Error('nope'));
        });
        expect(announceVote).not.toHaveBeenCalled();
    });

    /**
     * ROK-1617 follow-up: the in-flight entry has to be released on the
     * mutation's own promise. A press that FAILED must leave the slot
     * pressable again — the previous mutate-level `onSettled` was skipped
     * whenever the observer had moved on.
     */
    it('releases the in-flight guard when the press fails, so the next press goes out', async () => {
        const { result } = renderLadder();
        const slotId = at(result.current.slots, 0).id;
        act(() => result.current.onToggleVote(slotId));
        await act(async () => {
            failVote(new Error('nope'));
        });
        act(() => result.current.onToggleVote(slotId));
        expect(toggleMutate).toHaveBeenCalledTimes(2);
    });

    // ROK-1617 review MAJOR: `voted` means "the caller now holds a YES", so a
    // successful NO arrives as `voted:false` and used to be announced as
    // "your vote was removed". The live region must read the STANCE.
    it.each([
        ['no' as const, 'no'],
        [null, null],
    ])('announces the stance %s the server returned, not `voted`', async (stance, expected) => {
        const { result } = renderLadder();
        const slot = result.current.slots[0] as ScheduleSlotWithVotesDto;
        act(() => result.current.onToggleNo(slot.id));

        await act(async () => {
            settleVote({ voted: false, stance });
        });

        expect(announceVote).toHaveBeenCalledWith(expect.any(String), expected);
    });
});

describe('viewerAsVoter — the optimistic viewer voter (ROK-2420)', () => {
    it('forwards discordAvatarUrl + discordLinked from the viewer\'s match member', () => {
        const signed = { discordAvatarUrl: '/discord-avatars/u/99/3?sig=abc', discordLinked: true };
        const members = buildPoll().match.members.map((m) => ({ ...m, ...signed }));
        expect(viewerAsVoter(members, ME)).toMatchObject({ userId: ME, ...signed });
    });

    it('is undefined when the viewer is not a member', () => {
        expect(viewerAsVoter(buildPoll().match.members, 12345)).toBeUndefined();
    });
});
