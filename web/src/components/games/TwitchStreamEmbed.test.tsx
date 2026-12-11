/** Backlog 3386: the Twitch player iframe sends a trimmed referrer and asks only for what a player needs. */
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { TwitchStreamDto } from '@raid-ledger/contract';
import { TwitchStreamEmbed } from './TwitchStreamEmbed';

const stream: TwitchStreamDto = {
    userName: 'raidcaster',
    title: 'Progression night',
    viewerCount: 42,
    thumbnailUrl: 'https://static-cdn.example/thumb.jpg',
    language: 'en',
};

function player(): HTMLIFrameElement {
    render(<TwitchStreamEmbed streams={[stream]} totalLive={1} />);
    const frame = screen.getByTitle("raidcaster's stream");
    if (!(frame instanceof HTMLIFrameElement)) throw new Error('expected the player iframe');
    return frame;
}

describe('TwitchStreamEmbed player iframe (backlog 3386)', () => {
    it('sends only the origin as referrer to Twitch', () => {
        expect(player().getAttribute('referrerpolicy')).toBe('strict-origin-when-cross-origin');
    });

    it('allows only fullscreen and picture-in-picture', () => {
        expect(player().getAttribute('allow')).toBe('fullscreen; picture-in-picture');
    });

    it('does not delegate autoplay, so the stream cannot start with sound on page load', () => {
        expect(player().getAttribute('allow') ?? '').not.toMatch(/autoplay/);
    });

    it('is not sandboxed, so the player keeps working', () => {
        expect(player().hasAttribute('sandbox')).toBe(false);
    });
});
