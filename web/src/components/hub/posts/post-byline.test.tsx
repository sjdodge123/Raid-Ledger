/** Backlog 4746 / ROK-2328: a banned or deactivated author's byline shows the blocked name and no avatar. */
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { buildHubPost } from '../../../test/factories/hub-posts';
import { BLOCKED_AUTHOR_NAME } from '../forum/forum-byline';
import { PostByline } from './post-byline';

const AVATAR = 'https://cdn.example/rogue.png';

describe('PostByline', () => {
    it('shows a deactivated author as the blocked name, without their name or avatar', () => {
        const post = buildHubPost({ author: { userId: 5, displayName: 'Rogue', avatarUrl: AVATAR, blocked: 'deactivated' } });
        const { container } = render(<PostByline post={post} />);
        expect(screen.getByText(BLOCKED_AUTHOR_NAME)).toBeInTheDocument();
        expect(screen.queryByText('Rogue')).not.toBeInTheDocument();
        expect(container.querySelector(`img[src="${AVATAR}"]`)).toBeNull();
    });

    it('shows an active author by name', () => {
        const post = buildHubPost({ author: { userId: 5, displayName: 'Rogue', avatarUrl: AVATAR } });
        render(<PostByline post={post} />);
        expect(screen.getByText('Rogue')).toBeInTheDocument();
    });
});
