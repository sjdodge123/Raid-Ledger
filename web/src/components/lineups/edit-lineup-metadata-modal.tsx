/**
 * Edit lineup title + description (ROK-1063).
 * Opens from LineupDetailHeader "Edit" button. Same validation as creation.
 *
 * ROK-1655: Escape, the backdrop, × and the explicit Cancel all go through
 * `useDirtyCloseGuard`, so edited text is never dropped without "Discard your
 * changes?". Cancel + Save sit in the Modal's pinned `footer`; Save reaches the
 * fields' `<form>` through `form=`, so Enter in the title submits too.
 *
 * ROK-1710: while the lineup is nominating (`target` present) the modal also
 * edits the early-advance nomination target; see `edit-lineup-target-section`.
 */
import { useState, type FormEvent, type JSX } from 'react';
import { Modal } from '../ui/modal';
import { Button } from '../ui/button';
import { Field } from '../ui/field';
import { Input } from '../ui/input';
import { Textarea } from '../ui/textarea';
import { useUpdateLineupMetadata } from '../../hooks/use-lineups';
import { useDirtyCloseGuard } from '../../hooks/use-dirty-close-guard';
import { toast } from '../../lib/toast';
import { isConflictError } from '../../lib/api/api-error';
import { EditTargetSection, type EditableTarget } from './edit-lineup-target-section';

interface Props {
    lineupId: number;
    initialTitle: string;
    initialDescription: string | null;
    /** Present only while the lineup is in `building`; absent hides the target block. */
    target?: EditableTarget | undefined;
    onClose: () => void;
}

const DESCRIPTION_MAX = 500;
const TITLE_REQUIRED = 'Title is required';
const FORM_ID = 'edit-lineup-metadata-form';

/** Required title. The blank-title error is inline (ROK-1650 AC2), shown once the field is left. */
function TitleField({ value, onChange, error, onBlur }: {
    value: string;
    onChange: (v: string) => void;
    error?: string | undefined;
    onBlur: () => void;
}): JSX.Element {
    return (
        <Field label="Title" id="edit-lineup-title" required error={error}>
            <Input
                type="text"
                required
                maxLength={100}
                value={value}
                onChange={(e) => onChange(e.target.value)}
                onBlur={onBlur}
            />
        </Field>
    );
}

function DescriptionField({ value, onChange }: {
    value: string;
    onChange: (v: string) => void;
}): JSX.Element {
    return (
        <Field label="Description" id="edit-lineup-description">
            <Textarea
                rows={4}
                showCount
                maxLength={DESCRIPTION_MAX}
                value={value}
                onChange={(e) => onChange(e.target.value)}
                placeholder="Optional markdown — **bold**, *italic*, `code`, [link](https://example.com)"
            />
        </Field>
    );
}

/**
 * Footer Cancel + Save. Cancel is guarded (ruling 4); Save submits the form via
 * `form=`, is disabled while the title is blank and busy while saving (ruling 7).
 */
function EditActions({ onCancel, saveDisabled, isPending }: {
    onCancel: () => void;
    saveDisabled: boolean;
    isPending: boolean;
}): JSX.Element {
    return (
        <div className="flex justify-end gap-3">
            <Button variant="secondary" onClick={onCancel}>Cancel</Button>
            <Button type="submit" form={FORM_ID} variant="primary" disabled={saveDisabled} loading={isPending} loadingLabel="Saving…">
                Save
            </Button>
        </div>
    );
}

/**
 * Target form state. The key goes in the PATCH body only once the user touched
 * the control AND the pct differs from the value at open, or the lineup was
 * disarmed at open (a deliberate re-arm at the same pct). Omitting the key
 * keeps the stored target. The comparison is against a snapshot taken when
 * the section first became editable, never the live prop: a background
 * refetch (another operator's edit) must not turn an untouched control into an
 * overwrite (ROK-1710 Codex P2). A modal opened during voting has no target;
 * if a refetch then shows the lineup back in building, the snapshot is taken
 * at that moment (Codex round 4), or every edit to the shown control would be
 * silently dropped from the PATCH. Once touched, an edit survives the section
 * disappearing again (the lineup left building): it keeps the dirty-close
 * guard armed and is sent, so the API's 409 reaches the user. ROK-2424: once
 * that 409 has been shown, `dropRejected` abandons the hidden edit so the next
 * Save carries only title + description instead of 409ing forever.
 */
function useTargetEdit(target: EditableTarget | undefined) {
    const [opened, setOpened] = useState(target);
    const [pct, setPctState] = useState<number | null>(opened?.initialPct ?? null);
    const [touched, setTouched] = useState(false);
    if (opened === undefined && target !== undefined) {
        // Render-phase snapshot (React's "adjust state on prop change").
        setOpened(target);
        setPctState(target.initialPct);
    }
    const setPct = (next: number | null): void => {
        setPctState(next);
        setTouched(true);
    };
    // Deliberately NOT gated on the live `target`: if the lineup leaves
    // building after the user changed the target (Codex round 5), the edit
    // stays dirty and is still sent, so the server's 409 surfaces instead of
    // a silent drop reported as success.
    const changed = opened !== undefined && touched
        && (pct !== opened.initialPct || opened.disarmed);
    const bodyPatch: { nominationTargetPct?: number | null } = changed ? { nominationTargetPct: pct } : {};
    /**
     * After the server refused a hidden target (409), forget the edit AND its
     * snapshot, so a later reappearance (lineup reverted to building) takes a
     * fresh snapshot and shows the server's value, not the rejected one.
     */
    const dropRejected = (): void => {
        setTouched(false);
        setOpened(undefined);
        setPctState(null);
    };
    return { pct, setPct, changed, bodyPatch, dropRejected };
}

/**
 * Toast the save error. If it is the 409 for a target edit whose section is
 * gone (the lineup left building), drop that edit once the user has seen why,
 * so their next Save can land (ROK-2424).
 */
function onSaveError(err: unknown, liveTarget: EditableTarget | undefined, drop: () => void): void {
    toast.error(err instanceof Error ? err.message : 'Failed to update lineup');
    if (isConflictError(err) && liveTarget === undefined) drop();
}

/** Form state + save. A blank title surfaces inline; only server errors toast. */
function useEditLineupForm({ lineupId, initialTitle, initialDescription, target, onClose }: Props) {
    const [title, setTitle] = useState(initialTitle);
    const [description, setDescription] = useState(initialDescription ?? '');
    const [titleTouched, setTitleTouched] = useState(false);
    const targetEdit = useTargetEdit(target);
    const update = useUpdateLineupMetadata();
    const titleBlank = title.trim() === '';

    async function save() {
        if (titleBlank) {
            setTitleTouched(true);
            return;
        }
        try {
            const body = {
                title: title.trim(),
                description: description.trim() === '' ? null : description,
                ...targetEdit.bodyPatch,
            };
            await update.mutateAsync({ lineupId, body });
            toast.success('Lineup updated');
            onClose();
        } catch (err) {
            onSaveError(err, target, targetEdit.dropRejected);
        }
    }

    const titleError = titleTouched && titleBlank ? TITLE_REQUIRED : undefined;
    const isDirty = title !== initialTitle || description !== (initialDescription ?? '') || targetEdit.changed;
    return { title, setTitle, description, setDescription, titleBlank, titleError, isDirty, targetEdit,
        touchTitle: () => setTitleTouched(true), isPending: update.isPending, save };
}

export function EditLineupMetadataModal(props: Props): JSX.Element {
    const form = useEditLineupForm(props);
    const guard = useDirtyCloseGuard(form.isDirty, props.onClose);
    const submit = (e: FormEvent<HTMLFormElement>) => { e.preventDefault(); void form.save(); };
    return (
        <Modal
            isOpen={true}
            onClose={props.onClose}
            title="Edit Lineup"
            closeGuard={guard}
            footer={<EditActions onCancel={guard.requestClose} saveDisabled={form.titleBlank} isPending={form.isPending} />}
        >
            <form id={FORM_ID} noValidate onSubmit={submit} className="space-y-4">
                <TitleField value={form.title} onChange={form.setTitle} error={form.titleError} onBlur={form.touchTitle} />
                <DescriptionField value={form.description} onChange={form.setDescription} />
                {props.target && (
                    <EditTargetSection
                        disarmed={props.target.disarmed}
                        value={form.targetEdit.pct}
                        onChange={form.targetEdit.setPct}
                    />
                )}
            </form>
        </Modal>
    );
}
