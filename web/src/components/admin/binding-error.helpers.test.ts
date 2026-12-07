import { describe, it, expect } from 'vitest';
import { http, HttpResponse } from 'msw';
import { classifyBindingTriple } from '@raid-ledger/contract';
import { withErrorBody, withHttpStatus } from '../../lib/api/api-error';
import { fetchApi } from '../../lib/api/fetch-api';
import { server } from '../../test/mocks/server';
import { bindingErrorMessage } from './binding-error.helpers';
import type { BindingChannelOption } from './BindingCreateForm';

const CHANNELS: BindingChannelOption[] = [{ id: 'c-qp', name: 'qp-valheim', channelType: 'text' }];
const API_MESSAGE = 'That game already announces Quick Play in another channel. Remove or edit that binding first.';

function conflict(body: Record<string, unknown>): Error {
    return withErrorBody(withHttpStatus(new Error(API_MESSAGE), 409), { message: API_MESSAGE, ...body });
}

describe('bindingErrorMessage (ROK-1766)', () => {
    it('names the channel that already posts Quick Play for the game', () => {
        expect(bindingErrorMessage(conflict({ code: 'BINDING_QP_GAME_TAKEN', channelId: 'c-qp' }), CHANNELS))
            .toBe('This game already posts Quick Play to #qp-valheim. Remove or edit that binding first.');
    });

    it('falls back to the API message when the channel is not in the list', () => {
        expect(bindingErrorMessage(conflict({ code: 'BINDING_QP_GAME_TAKEN', channelId: 'gone' }), CHANNELS))
            .toBe(API_MESSAGE);
    });

    it('passes any other error through unchanged, and no error as null', () => {
        expect(bindingErrorMessage(conflict({ code: 'SOMETHING_ELSE', channelId: 'c-qp' }), CHANNELS)).toBe(API_MESSAGE);
        expect(bindingErrorMessage(new Error('boom'), CHANNELS)).toBe('boom');
        expect(bindingErrorMessage(null, CHANNELS)).toBeNull();
    });
});

describe('bindingErrorMessage — a refused binding shows its rule sentence once (ROK-2412)', () => {
    const BINDINGS_URL = '*/admin/discord/bindings';

    /** The admin's error, built by the real `fetchApi` from the api's 400 body. */
    async function refusalFromApi(code: string, sentence: string, field = 'gameId'): Promise<Error> {
        server.use(http.post(BINDINGS_URL, () => HttpResponse.json(
            { message: 'Invalid channel binding', code, field, errors: [`${field}: ${sentence}`] },
            { status: 400 },
        )));
        try {
            await fetchApi('/admin/discord/bindings', { method: 'POST', body: '{}' });
        } catch (err) {
            if (err instanceof Error) return err;
        }
        throw new Error('expected fetchApi to reject the 400');
    }

    const occurrences = (text: string, part: string): number => text.split(part).length - 1;

    it('shows the generic message plus the gameId rule sentence exactly once', async () => {
        // ROK-2415: retargeted from the removed stream rule to the Quick Play one.
        const rule = classifyBindingTriple('text', 'quick-play-announcements', null);
        expect(rule?.code).toBe('BINDING_QP_REQUIRES_GAME');
        const sentence = rule?.message ?? '';
        expect(sentence).toMatch(/Quick Play Announcements binding must have a game/);
        const shown = bindingErrorMessage(await refusalFromApi('BINDING_QP_REQUIRES_GAME', sentence), CHANNELS);
        expect(shown).toBe(`Invalid channel binding: gameId: ${sentence}`);
        expect(occurrences(shown ?? '', sentence)).toBe(1);
    });

    it('shows the wrong-channel-type sentence once for a voice channel', async () => {
        // ROK-2415: retargeted from the removed stream purpose to another text-only one.
        const sentence = classifyBindingTriple('voice', 'quick-play-announcements', null)?.message ?? '';
        expect(sentence).toMatch(/voice channel cannot use the 'quick-play-announcements' purpose/);
        const refusal = await refusalFromApi('BINDING_PURPOSE_WRONG_CHANNEL_TYPE', sentence, 'bindingPurpose');
        const shown = bindingErrorMessage(refusal, CHANNELS);
        expect(shown).toBe(`Invalid channel binding: bindingPurpose: ${sentence}`);
        expect(occurrences(shown ?? '', sentence)).toBe(1);
    });
});
