/** ROK-2410 — state + Save for the Streaming card (drafts, inline errors, busy flag). */
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { StreamLinkDto, StreamPlatform } from '@raid-ledger/contract';
import { toast } from '../../lib/toast';
import { useDeleteStreamLink, useUpsertStreamLink } from './use-stream-links';
import {
    applySaveResults, draftsFrom, fieldError, isDirty, lockedPlatforms, planSave,
    type Drafts, type FieldErrors, type LockedPlatforms, type SaveOp,
} from './stream-links-form.helpers';

function useRunOp(): (op: SaveOp) => Promise<string> {
    const upsert = useUpsertStreamLink();
    const remove = useDeleteStreamLink();
    return useCallback(async (op: SaveOp) => {
        if (op.kind === 'delete') {
            await remove.mutateAsync(op.platform);
            return '';
        }
        const link = await upsert.mutateAsync({ platform: op.platform, handle: op.handle });
        return link.handle;
    }, [upsert, remove]);
}

type SetDrafts = (update: (d: Drafts) => Drafts) => void;

/**
 * ROK-2411: a verified Twitch handle is the server's, not the draft's — when
 * it appears or changes (a verify landing, a rename the live poll picked up),
 * adopt it as both saved and draft, so Unlink later hands back an unchanged,
 * editable field instead of a stale or "dirty" one. Returns the locked set.
 */
function useTwitchLock(links: readonly StreamLinkDto[], setSaved: SetDrafts, setDrafts: SetDrafts): LockedPlatforms {
    const verified = links.find((l) => l.platform === 'twitch' && l.verified)?.handle;
    useEffect(() => {
        if (verified === undefined) return;
        setSaved((s) => ({ ...s, twitch: verified }));
        setDrafts((d) => ({ ...d, twitch: verified }));
    }, [verified, setSaved, setDrafts]);
    return useMemo(() => lockedPlatforms(links), [links]);
}

/** Saved + draft values, with a verified Twitch handle adopted and locked (ROK-2411). */
function useDraftState(links: readonly StreamLinkDto[]) {
    const [saved, setSaved] = useState<Drafts>(() => draftsFrom(links));
    const [drafts, setDrafts] = useState<Drafts>(() => draftsFrom(links));
    const locked = useTwitchLock(links, setSaved, setDrafts);
    return { saved, setSaved, drafts, setDrafts, locked };
}

export function useStreamLinksForm(links: readonly StreamLinkDto[]) {
    const { saved, setSaved, drafts, setDrafts, locked } = useDraftState(links);
    const [errors, setErrors] = useState<FieldErrors>({});
    const [saving, setSaving] = useState(false);
    const runOp = useRunOp();

    const setDraft = (platform: StreamPlatform, value: string): void => {
        setDrafts((d) => ({ ...d, [platform]: value }));
        setErrors((e) => { const next = { ...e }; delete next[platform]; return next; });
    };
    const validate = (platform: StreamPlatform): void => {
        const message = fieldError(platform, drafts[platform]);
        if (message !== undefined) setErrors((e) => ({ ...e, [platform]: message }));
    };
    const save = async (): Promise<void> => {
        const plan = planSave(drafts, saved, locked);
        setDrafts(plan.drafts);
        if (Object.keys(plan.errors).length > 0) { setErrors(plan.errors); return; }
        if (plan.ops.length === 0) return;
        setSaving(true);
        const results = await Promise.allSettled(plan.ops.map(runOp));
        const outcome = applySaveResults(plan, saved, results);
        setSaving(false);
        setDrafts(outcome.drafts);
        setSaved(outcome.saved);
        setErrors(outcome.errors);
        if (Object.keys(outcome.errors).length === 0) toast.success('Streaming channels saved');
    };
    return { drafts, errors, saving, dirty: isDirty(drafts, saved, locked), setDraft, validate, save };
}
