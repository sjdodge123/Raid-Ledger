/**
 * ROK-2136 — the "Guild message" editor (the session-note dialog idiom):
 * `Modal max-w-lg` at ≥1024px, `BottomSheet 85vh` below, guarded by
 * `useDirtyCloseGuard`. One dialog edits both fields; Save sends only the
 * edited fields, each with its loaded `updatedAt` verbatim. A 409 (per field, D6) never
 * overwrites: the draft stays and a §4.7 `warning` banner offers "Load their
 * version". Opening refetches; a clean draft rebases on the fresh text.
 * ROK-2458: "Follow this week's events" sits above the MOTD; its settings ride
 * in the same single PUT, and while the draft follows events the MOTD is a
 * locked preview. While saving, the fields sit in a disabled fieldset.
 * Default export for `React.lazy`.
 */
import { useState, type JSX, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { GuildIngameText, IngameTextFieldKey, PutGuildIngameText } from '@raid-ledger/contract';
import { Modal } from '../../../components/ui/modal';
import { BottomSheet } from '../../../components/ui/bottom-sheet';
import { Button } from '../../../components/ui/button';
import { DialogBanner } from '../../../components/ui/dialog-banner';
import { DiscardChangesConfirm, type DiscardCopy } from '../../../components/ui/discard-changes-confirm';
import { useMediaQuery } from '../../../hooks/use-media-query';
import { useDirtyCloseGuard, type DirtyCloseGuard } from '../../../hooks/use-dirty-close-guard';
import { DESKTOP_MQ } from '../../../lib/breakpoints';
import { toast } from '../../../lib/toast';
import { guildIngameTextKey, useGuildIngameText, useSaveGuildIngameText } from '../hooks/use-guild-ingame-text';
import { GuildTextField } from './guild-text-field';
import { MotdEventsSettings, MotdEventsSwitchRow } from './guild-text-motd-events';
import { MOTD_EVENTS_COPY, fieldErrorOf, type MotdEventsDraft } from './guild-text-motd-events.copy';
import {
    baseStamp, conflictTextOf, draftError, draftOf, followsEvents, isDirty, toPutBody, type GuildTextBase,
} from './guild-text.helpers';

export const DIALOG_TITLE = 'Guild message';
export const CONFLICT_COPY = 'Someone else changed this text.';
export const PASTE_HINT = 'In game: Guild → Guild Info → click the Message of the Day / Guild Information box, paste, Accept.';
const LOAD_COPY: DiscardCopy = { title: 'Load their version?', keepLabel: 'Keep editing', discardLabel: 'Load their version' };

interface OverlayProps { guard: DirtyCloseGuard; onClose: () => void; footer: ReactNode; children: ReactNode }

function TextOverlay({ guard, onClose, footer, children }: OverlayProps): JSX.Element {
    const isDesktop = useMediaQuery(DESKTOP_MQ);
    const shared = { isOpen: true, title: DIALOG_TITLE, onClose, closeGuard: guard, footer, children };
    return isDesktop ? <Modal {...shared} maxWidth="max-w-lg" /> : <BottomSheet {...shared} maxHeight="85vh" />;
}

/** Draft + the base it started from + the save mutation; `loadTheirs` rebases on a 409's text. */
function useTextEditor(guildId: number, initial: GuildIngameText) {
    const client = useQueryClient();
    const [base, setBase] = useState<GuildTextBase>(initial);
    const [draft, setDraft] = useState(() => draftOf(initial));
    const save = useSaveGuildIngameText(guildId);
    const loadTheirs = (theirs: GuildTextBase): void => {
        setBase(theirs);
        setDraft(draftOf(theirs));
        save.reset();
        void client.invalidateQueries({ queryKey: guildIngameTextKey(guildId) });
    };
    const dirty = isDirty(draft, base);
    // A clean editor rebases on a fresher text. A dirty one adopts only the fresh event settings and preview
    // (the draft keeps its typed values); its text fields keep their base, so a real concurrent change still 409s.
    const fresh = baseStamp(initial);
    const [seen, setSeen] = useState(fresh);
    if (fresh !== seen) {
        setSeen(fresh);
        if (!dirty) { setBase(initial); setDraft(draftOf(initial)); }
        else setBase((b) => ({ ...b, motdEvents: initial.motdEvents }));
    }
    const setField = (field: IngameTextFieldKey) => (value: string): void => setDraft((d) => ({ ...d, [field]: value }));
    const setEvents = (patch: Partial<MotdEventsDraft>): void =>
        setDraft((d) => (d.events === null ? d : { ...d, events: { ...d.events, ...patch } }));
    return { base, draft, setField, setEvents, save, loadTheirs, dirty, conflict: conflictTextOf(save.error) };
}

type Editor = ReturnType<typeof useTextEditor>;

function DialogFooter({ editor, onCancel, onSave }: { editor: Editor; onCancel: () => void; onSave: () => void }): JSX.Element {
    const blocked = draftError(editor.draft) !== null;
    return (
        <div className="flex w-full flex-wrap items-center justify-end gap-2">
            <Button variant="secondary" data-testid="guild-text-cancel" onClick={onCancel}>Cancel</Button>
            <Button data-testid="guild-text-save" loading={editor.save.isPending} disabled={blocked} onClick={onSave}>Save</Button>
        </div>
    );
}

/** The MOTD slot: the events switch (when the server sent settings), then the preview or today's field. */
function MotdSection({ editor }: { editor: Editor }): JSX.Element {
    const { draft, base, save } = editor;
    const stored = base.motdEvents;
    const motd = <GuildTextField field="motd" value={draft.motd} onChange={editor.setField('motd')} serverError={fieldErrorOf(save.error, 'motd')} />;
    if (draft.events === null || stored === undefined) return motd;
    return (
        <>
            <MotdEventsSwitchRow draft={draft.events} stored={stored} onChange={editor.setEvents} />
            {followsEvents(draft)
                ? <MotdEventsSettings draft={draft.events} stored={stored} openerError={fieldErrorOf(save.error, 'motdEvents')} onChange={editor.setEvents} />
                : motd}
        </>
    );
}

function EditorFields({ editor }: { editor: Editor }): JSX.Element {
    return (
        <fieldset disabled={editor.save.isPending} className="min-w-0">
            <div className="flex flex-col gap-4">
                <MotdSection editor={editor} />
                <GuildTextField field="info" value={editor.draft.info} onChange={editor.setField('info')} />
                <div data-testid="guild-text-paste-hint" className="bg-overlay/30 border border-edge rounded-lg p-4 text-sm text-muted">
                    {PASTE_HINT}
                </div>
            </div>
        </fieldset>
    );
}

/** A 400 the fields show inline (`{ motdEvents: [...] }` / `{ motd: [...] }`). */
function hasFieldError(error: unknown): boolean {
    return fieldErrorOf(error, 'motdEvents') !== null || fieldErrorOf(error, 'motd') !== null;
}

/** A failed save that carried the settings block: the settings toast (§5c) instead of the text banner. */
function isSettingsFailure(body: PutGuildIngameText | undefined, error: unknown): boolean {
    return body?.motdEvents !== undefined && conflictTextOf(error) === null && !hasFieldError(error);
}

/** Save the one PUT; a failed settings save toasts (§5c). */
function saveWith(editor: Editor, onClose: () => void): () => void {
    return () => {
        const body = toPutBody(editor.draft, editor.base);
        editor.save.mutate(body, {
            onSuccess: onClose,
            onError: (error) => { if (isSettingsFailure(body, error)) toast.error(MOTD_EVENTS_COPY.settingsError); },
        });
    };
}

/** The generic text-save banner: not for a conflict, an inline field error or a toasted settings failure. */
function textSaveFailed(editor: Editor): boolean {
    const { error, variables, isError } = editor.save;
    return isError && editor.conflict === null && !hasFieldError(error) && !isSettingsFailure(variables, error);
}

interface EditorProps { guildId: number; data: GuildIngameText; onClose: () => void }

function GuildTextEditor({ guildId, data, onClose }: EditorProps): JSX.Element {
    const editor = useTextEditor(guildId, data);
    const guard = useDirtyCloseGuard(editor.dirty, onClose);
    const [confirmLoad, setConfirmLoad] = useState(false);
    const { conflict } = editor;
    const save = saveWith(editor, onClose);
    const loadNow = (): void => { setConfirmLoad(false); if (conflict !== null) editor.loadTheirs(conflict); };
    const load = (): void => { if (editor.dirty) setConfirmLoad(true); else loadNow(); };
    const failed = textSaveFailed(editor);
    return (
        <TextOverlay guard={guard} onClose={onClose}
            footer={<DialogFooter editor={editor} onCancel={guard.requestClose} onSave={save} />}>
            {conflict !== null && (
                <DialogBanner tone="warning" testId="guild-text-conflict">
                    <span>{CONFLICT_COPY}</span>
                    <Button variant="warning-soft" size="sm" data-testid="guild-text-load-theirs" onClick={load}>Load their version</Button>
                </DialogBanner>
            )}
            {failed && <DialogBanner tone="danger" testId="guild-text-error">Couldn&apos;t save the guild text. Try again.</DialogBanner>}
            <EditorFields editor={editor} />
            <DiscardChangesConfirm isOpen={confirmLoad} onKeep={() => setConfirmLoad(false)} onDiscard={loadNow}
                copy={LOAD_COPY} message="Your unsaved changes will be replaced." />
        </TextOverlay>
    );
}

export interface GuildTextDialogProps { guildId: number; onClose: () => void }

/** Mounted only while open (the dialog store), so every open starts from a fresh draft. */
export default function GuildTextDialog({ guildId, onClose }: GuildTextDialogProps): JSX.Element | null {
    const { data } = useGuildIngameText(guildId, { fresh: true });
    if (data === undefined) return null;
    return <GuildTextEditor guildId={guildId} data={data} onClose={onClose} />;
}
