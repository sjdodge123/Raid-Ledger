/**
 * ROK-2432 review MINOR-1 (AC 17, unlink half): a DELETE answered 409
 * `FORUM_DISCORD_BIND_RUNNING` seeds the bind job; the Unlink dialog reads
 * it — shows the step, holds Unlink, polls — and frees Unlink once the job
 * ends, dropping the stale 409 text.
 */
import { describe, it, expect } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { server } from '../../../test/mocks/server';
import { renderWithProviders } from '../../../test/render-helpers';
import {
    doneBindJob, forumDiscordBindConflict, forumDiscordBindJob, forumDiscordBinding, runningBindJob,
} from '../../../test/mocks/hub-forum-discord-handlers';
import { HubForumDiscordBound } from './hub-forum-discord-bound';

const BASE = 'http://localhost:3000/guilds/9';
const POLL_WAIT = { timeout: 5_000 };

/** GET bind answers idle until the DELETE, then done; the DELETE is a 409 carrying a running job. */
function serve(): { gets: number; deletes: number } {
    const calls = { gets: 0, deletes: 0 };
    server.use(
        http.get(`${BASE}/forum-discord/bind`, () => {
            calls.gets += 1;
            return HttpResponse.json(calls.deletes > 0 ? doneBindJob() : forumDiscordBindJob());
        }),
        http.delete(`${BASE}/forum-discord`, () => {
            calls.deletes += 1;
            return HttpResponse.json(forumDiscordBindConflict(runningBindJob('posts')), { status: 409 });
        }),
    );
    return calls;
}

describe('Discord forum bound view — Unlink while a bind runs', () => {
    it('a 409 shows the running step and holds Unlink until the job ends', async () => {
        const calls = serve();
        renderWithProviders(<HubForumDiscordBound guildId={9} binding={forumDiscordBinding()} canManage />);
        await userEvent.click(screen.getByTestId('hub-forum-discord-unlink'));
        const confirm = await screen.findByTestId('hub-forum-discord-unlink-confirm');
        await waitFor(() => expect(calls.gets).toBe(1));
        expect(confirm).toBeEnabled();

        await userEvent.click(confirm);
        expect(await screen.findByTestId('hub-forum-discord-bind-progress')).toHaveTextContent('Tagging this hub’s existing posts…');
        expect(screen.getByTestId('hub-forum-discord-unlink-confirm')).toBeDisabled();
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();

        await waitFor(() => expect(screen.getByTestId('hub-forum-discord-unlink-confirm')).toBeEnabled(), POLL_WAIT);
        expect(calls.gets).toBeGreaterThanOrEqual(2);
        expect(screen.queryByTestId('hub-forum-discord-bind-progress')).not.toBeInTheDocument();
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
        expect(calls.deletes).toBe(1);
    });
});
