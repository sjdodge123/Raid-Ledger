import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { LiveBadge } from './LiveBadge';

describe('LiveBadge', () => {
  it('renders "LIVE" text', () => {
    render(<LiveBadge />);

    expect(screen.getByText('LIVE')).toBeInTheDocument();
  });

  it('has aria-label for accessibility', () => {
    render(<LiveBadge />);

    expect(screen.getByLabelText('Live event')).toBeInTheDocument();
  });

  it('renders pulse animation dot with nested spans', () => {
    render(<LiveBadge />);

    const badge = screen.getByLabelText('Live event');
    // The pulse dot is a container span with two nested spans (ping + solid dot)
    const dotContainer = badge.querySelector('span > span');
    expect(dotContainer).toBeInTheDocument();
    // Two child spans inside the dot container: the ping layer and the solid dot
    const childSpans = dotContainer?.querySelectorAll('span');
    expect(childSpans?.length).toBe(2);
  });

  it('accepts custom className', () => {
    render(<LiveBadge className="ml-2" />);

    const badge = screen.getByLabelText('Live event');
    expect(badge).toHaveClass('ml-2');
  });

  it('renders without className prop', () => {
    render(<LiveBadge />);

    const badge = screen.getByLabelText('Live event');
    expect(badge).toBeInTheDocument();
  });
});

describe('LiveBadge — external link form (ROK-2410)', () => {
  const LABEL = 'Bramble is live on Twitch. Watch (opens in a new tab)';

  it('with href it is a new-tab link named by label, with the ↗ glyph and a 44px hit overlay', () => {
    render(<LiveBadge href="https://www.twitch.tv/bramble" label={LABEL} className="ml-2" />);
    const link = screen.getByRole('link', { name: LABEL });
    expect(link.tagName).toBe('A');
    expect(link).toHaveAttribute('href', 'https://www.twitch.tv/bramble');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    expect(link).toHaveTextContent('LIVE');
    expect(link.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
    expect(link.className).toContain('before:h-[max(100%,44px)]');
    expect(link).toHaveClass('ml-2', 'relative');
    expect(screen.queryByLabelText('Live event')).not.toBeInTheDocument();
  });

  it('without href it stays the static "Live event" span with no link and no glyph', () => {
    render(<LiveBadge />);
    const badge = screen.getByLabelText('Live event');
    expect(badge.tagName).toBe('SPAN');
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
    expect(badge.querySelector('svg')).toBeNull();
  });
});
