/**
 * ROK-2410 — pure save planning for the Streaming card. One Save for the
 * card: a cleared field deletes its link, a changed field upserts it, an
 * unchanged one is skipped. Client validation uses the contract's
 * `normalizeStreamHandle`, so the message matches the api's 400.
 */
import {
    normalizeStreamHandle,
    STREAM_PLATFORMS,
    type StreamLinkDto,
    type StreamPlatform,
} from '@raid-ledger/contract';

export type Drafts = Record<StreamPlatform, string>;
export type FieldErrors = Partial<Record<StreamPlatform, string>>;
export type SaveOp =
    | { platform: StreamPlatform; kind: 'put'; handle: string }
    | { platform: StreamPlatform; kind: 'delete' };

export interface SavePlan { ops: SaveOp[]; errors: FieldErrors; drafts: Drafts }

/** Platforms the card cannot edit (ROK-2411): a verified Twitch link changes only through Unlink. */
export type LockedPlatforms = ReadonlySet<StreamPlatform>;

const NONE_LOCKED: LockedPlatforms = new Set();

export function lockedPlatforms(links: readonly StreamLinkDto[]): LockedPlatforms {
    return new Set(links.filter((l) => l.platform === 'twitch' && l.verified).map((l) => l.platform));
}

export function draftsFrom(links: readonly StreamLinkDto[]): Drafts {
    const drafts: Drafts = { twitch: '', youtube: '', kick: '' };
    for (const link of links) drafts[link.platform] = link.handle;
    return drafts;
}

/** The inline message for one field, or undefined when it is empty or valid. */
export function fieldError(platform: StreamPlatform, value: string): string | undefined {
    if (value.trim() === '') return undefined;
    const result = normalizeStreamHandle(platform, value);
    return result.ok ? undefined : result.message;
}

export function isDirty(drafts: Drafts, saved: Drafts, locked: LockedPlatforms = NONE_LOCKED): boolean {
    return STREAM_PLATFORMS.some((p) => !locked.has(p) && drafts[p].trim() !== saved[p]);
}

/** What one Save sends; `drafts` shows a valid unchanged value in its canonical form. A locked platform is never sent. */
export function planSave(drafts: Drafts, saved: Drafts, locked: LockedPlatforms = NONE_LOCKED): SavePlan {
    const plan: SavePlan = { ops: [], errors: {}, drafts: { ...drafts } };
    for (const platform of STREAM_PLATFORMS) {
        if (locked.has(platform)) continue;
        const value = drafts[platform].trim();
        if (value === '') {
            if (saved[platform] !== '') plan.ops.push({ platform, kind: 'delete' });
            continue;
        }
        const result = normalizeStreamHandle(platform, value);
        if (!result.ok) plan.errors[platform] = result.message;
        else if (result.handle === saved[platform]) plan.drafts[platform] = result.handle;
        else plan.ops.push({ platform, kind: 'put', handle: value });
    }
    return plan;
}

export interface SaveOutcome { drafts: Drafts; saved: Drafts; errors: FieldErrors }

/** Fold the settled requests back: canonical handle on success, the server message on that field on failure. */
export function applySaveResults(
    plan: SavePlan, saved: Drafts, results: readonly PromiseSettledResult<string>[],
): SaveOutcome {
    const out: SaveOutcome = { drafts: { ...plan.drafts }, saved: { ...saved }, errors: {} };
    plan.ops.forEach((op, i) => {
        const result = results[i];
        if (result === undefined) return;
        if (result.status === 'fulfilled') {
            out.drafts[op.platform] = result.value;
            out.saved[op.platform] = result.value;
        } else {
            out.errors[op.platform] = result.reason instanceof Error ? result.reason.message : 'Could not save this link';
        }
    });
    return out;
}
