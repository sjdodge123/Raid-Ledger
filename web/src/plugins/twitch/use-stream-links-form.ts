/** ROK-2410 — state + Save for the Streaming card (drafts, inline errors, busy flag). */
import { useCallback, useState } from 'react';
import type { StreamLinkDto, StreamPlatform } from '@raid-ledger/contract';
import { toast } from '../../lib/toast';
import { useDeleteStreamLink, useUpsertStreamLink } from './use-stream-links';
import {
    applySaveResults, draftsFrom, fieldError, isDirty, planSave,
    type Drafts, type FieldErrors, type SaveOp,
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

export function useStreamLinksForm(links: readonly StreamLinkDto[]) {
    const [saved, setSaved] = useState<Drafts>(() => draftsFrom(links));
    const [drafts, setDrafts] = useState<Drafts>(() => draftsFrom(links));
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
        const plan = planSave(drafts, saved);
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
    return { drafts, errors, saving, dirty: isDirty(drafts, saved), setDraft, validate, save };
}
