/**
 * The toast a `?linked=success|error[&provider=google|twitch][&code=…]`
 * landing shows on Profile (ROK-1630 Discord; ROK-2371 adds Google; ROK-2411
 * adds Twitch channel verification). An absent or unknown `provider` is
 * Discord — the Discord callback never sends one. ROK-2448: an error shows
 * the fixed copy for its `code` ({@link linkErrorCopy}), never query text.
 */
import { linkErrorCopy } from '../../lib/link-error-copy';

export interface LinkResultToast {
    kind: 'success' | 'error';
    text: string;
}

function successText(provider: string | null): string {
    // ROK-2411: Twitch verifies a stream channel, so its copy is its own.
    if (provider === 'twitch') return 'Twitch channel verified';
    return `${provider === 'google' ? 'Google' : 'Discord'} account linked successfully!`;
}

export function linkResultToast(params: URLSearchParams): LinkResultToast | null {
    const linked = params.get('linked');
    if (linked === 'success') return { kind: 'success', text: successText(params.get('provider')) };
    if (linked === 'error') return { kind: 'error', text: linkErrorCopy(params.get('code')) };
    return null;
}
