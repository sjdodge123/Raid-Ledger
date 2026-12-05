/**
 * The toast a `?linked=success|error[&provider=google|twitch][&message=…]`
 * landing shows on Profile (ROK-1630 Discord; ROK-2371 adds Google; ROK-2411
 * adds Twitch channel verification). An absent or unknown `provider` is
 * Discord — the Discord callback never sends one.
 */
export interface LinkResultToast {
    kind: 'success' | 'error';
    text: string;
}

function providerLabel(params: URLSearchParams): string {
    return params.get('provider') === 'google' ? 'Google' : 'Discord';
}

/** ROK-2411: Twitch verifies a stream channel, so its copy is its own; the error text is the server's. */
function twitchResultToast(linked: string | null, message: string | null): LinkResultToast | null {
    if (linked === 'success') return { kind: 'success', text: 'Twitch channel verified' };
    if (linked === 'error') return { kind: 'error', text: message || 'Could not verify your Twitch account' };
    return null;
}

export function linkResultToast(params: URLSearchParams): LinkResultToast | null {
    const linked = params.get('linked');
    if (params.get('provider') === 'twitch') return twitchResultToast(linked, params.get('message'));
    const label = providerLabel(params);
    if (linked === 'success') return { kind: 'success', text: `${label} account linked successfully!` };
    if (linked === 'error') return { kind: 'error', text: params.get('message') || `Failed to link ${label} account` };
    return null;
}
