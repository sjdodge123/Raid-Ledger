import { LinkStartResponseSchema } from '@raid-ledger/contract';
import { API_BASE_URL } from '../config';
import { fetchWithAuth } from './fetch-api';

/** ROK-2411 adds `twitch` (stream-channel verification, the twitch plugin). */
export type LinkProvider = 'discord' | 'steam' | 'google' | 'twitch';

/** POST /auth/{provider}/link/start did not hand back a usable nonce. */
export class LinkStartError extends Error {
    readonly status: number;
    constructor(status: number) {
        super(`Link start failed (HTTP ${status})`);
        Object.setPrototypeOf(this, LinkStartError.prototype);
        this.name = 'LinkStartError';
        this.status = status;
    }
}

/**
 * ROK-1630: mint a single-use, provider-bound nonce and return the GET hop URL
 * it unlocks. Authenticates ONLY through the Bearer header (`fetchWithAuth`,
 * which also refreshes once on a 401), so the session JWT never rides in a
 * URL. `returnTo` is Steam-only and allowlisted server-side.
 *
 * ROK-1366: the response sets the httpOnly `rl_link_<provider>` cookie that
 * binds the nonce to this browser (the GET hop is refused without it). A
 * cross-origin Set-Cookie is only stored for a credentialed request, so this
 * call states `credentials: 'include'` itself rather than relying on the
 * shared transport's default.
 */
export async function startAccountLink(provider: LinkProvider, returnTo?: string): Promise<string> {
    const body = returnTo ? { returnTo } : {};
    const response = await fetchWithAuth(`/auth/${provider}/link/start`, {
        method: 'POST',
        credentials: 'include',
        body: JSON.stringify(body),
    });
    if (!response.ok) throw new LinkStartError(response.status);
    const parsed = LinkStartResponseSchema.safeParse(await response.json().catch(() => null));
    if (!parsed.success) throw new LinkStartError(response.status);
    return `${API_BASE_URL}/auth/${provider}/link?nonce=${encodeURIComponent(parsed.data.nonce)}`;
}
