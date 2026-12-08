/**
 * ROK-2432 — the unbound form while a bind job runs (spec §2.6, AC 10, 17):
 * "Turn on sync" is loading, every control is disabled and a status line
 * names the step; a done job swaps the card to the bound view with no
 * reload; a failed job shows its error in plain words and frees the form; a
 * page opened mid-bind shows the running state; a 409 adopts the carried job.
 */
import { describe, it, expect } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { server } from '../../../test/mocks/server';
import { renderWithProviders } from '../../../test/render-helpers';
import {
    bindJobHandlers, doneBindJob, failedBindJob, forumDiscordBindConflict, forumDiscordBinding, forumDiscordPreflight, runningBindJob,
    type BindCalls, type BindJobOptions,
} from '../../../test/mocks/hub-forum-discord-handlers';
import { HubForumDiscordSection } from './hub-forum-discord-section';

const BASE = 'http://localhost:3000/guilds/9';
const POLL_WAIT = { timeout: 4_000 };

function serve(options: BindJobOptions = {}): BindCalls {
    const bind = bindJobHandlers(BASE, options);
    server.use(
        ...bind.handlers,
        http.get(`${BASE}/forum-discord`, () => HttpResponse.json({ binding: bind.calls.posts.length > 0 ? forumDiscordBinding() : null })),
        http.get(`${BASE}/forum-discord/preflight`, () => HttpResponse.json(forumDiscordPreflight())),
        http.get(`${BASE}/forum-discord/channels`, () => HttpResponse.json({ channels: [] })),
    );
    return bind.calls;
}

async function tickAndTurnOn(): Promise<void> {
    renderWithProviders(<HubForumDiscordSection guildId={9} canManage />);
    await userEvent.click(await screen.findByTestId('hub-forum-discord-ack'));
    await userEvent.click(screen.getByTestId('hub-forum-discord-turn-on'));
}

function expectRunning(copy: string): void {
    expect(screen.getByTestId('hub-forum-discord-bind-progress')).toHaveTextContent(copy);
    expect(screen.getByTestId('hub-forum-discord-turn-on')).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByTestId('hub-forum-discord-ack')).toBeDisabled();
    expect(screen.getByRole('radio', { name: /Shared server forum/ })).toBeDisabled();
    expect(screen.getByRole('radio', { name: /This hub’s own channel/ })).toBeDisabled();
    expect(screen.queryByTestId('hub-forum-discord-bind-error')).not.toBeInTheDocument();
}

describe('Discord forum form — a running bind job', () => {
    it('shows the step while running, then the bound view without a reload', async () => {
        const calls = serve({ after: [runningBindJob('webhook'), doneBindJob()] });
        await tickAndTurnOn();
        await waitFor(() => expectRunning('Waiting for another hub’s setup in this Discord server…'));
        expect(calls.posts).toEqual([{ mode: 'create', target: 'shared', ack: true }]);
        await waitFor(() => expectRunning('Setting up the webhook — Discord can take up to a minute…'), POLL_WAIT);
        expect(await screen.findByTestId('hub-forum-discord-channel-name', {}, POLL_WAIT)).toHaveTextContent('#event-planning');
        expect(screen.queryByTestId('hub-forum-discord-form')).not.toBeInTheDocument();
    });

    it('shows a failed job’s error in plain words and frees the form', async () => {
        serve({ after: [failedBindJob({ code: 'FORUM_DISCORD_WEBHOOK_TIMEOUT', message: 'x' })] });
        await tickAndTurnOn();
        await waitFor(() => expect(screen.getByTestId('hub-forum-discord-bind-progress')).toBeInTheDocument());
        expect(await screen.findByTestId('hub-forum-discord-bind-error', {}, POLL_WAIT))
            .toHaveTextContent('Discord is slow to create the forum webhook right now. Try again in a minute.');
        expect(screen.queryByTestId('hub-forum-discord-bind-progress')).not.toBeInTheDocument();
        expect(screen.getByTestId('hub-forum-discord-ack')).toBeEnabled();
        expect(screen.getByTestId('hub-forum-discord-turn-on')).not.toHaveAttribute('aria-busy', 'true');
    });

    it('shows the running state when the page opens mid-bind', async () => {
        serve({ initial: [runningBindJob('webhook')] });
        renderWithProviders(<HubForumDiscordSection guildId={9} canManage />);
        await waitFor(() => expectRunning('Setting up the webhook — Discord can take up to a minute…'));
    });

    it('adopts the running job a 409 FORUM_DISCORD_BIND_RUNNING carries', async () => {
        const conflict = forumDiscordBindConflict(runningBindJob('tags'));
        serve({ post: () => HttpResponse.json(conflict, { status: 409 }), after: [runningBindJob('tags')] });
        await tickAndTurnOn();
        await waitFor(() => expectRunning('Setting up forum tags…'));
    });
});
