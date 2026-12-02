/**
 * Forms section, part 2 (ROK-1655 PR-1): `FilePicker`, `ColorInput`,
 * `Button brandColor` and the shared `MemberCombobox` (ROK-2095). Split from forms-section.tsx to keep that file small;
 * every example mounts the real primitive.
 *
 * Check both families with the side-by-side toggle: the FilePicker trigger is
 * the secondary Button (tokens), the ColorInput well is `border-edge`, and the
 * brandColor label is picked by contrast on every scheme (ROK-1472, ruling
 * 2026-10-04): white on Discord blurple, `#0f172a` on a light accent.
 */
import { useState, type JSX } from 'react';
import { Button } from '../../components/ui/button';
import { Field } from '../../components/ui/field';
import { FilePicker } from '../../components/ui/file-picker';
import { ColorInput } from '../../components/ui/color-input';
import { MemberCombobox, type MemberOption } from '../../components/shared/member-combobox';
import { StateFrame } from './design-system-bits';

/**
 * Runtime provider data, as the server sends it in `provider.color` — brandColor
 * takes data like this, never a theme or a known brand colour (Discord / Steam
 * use their variants, ROK-2346).
 */
const SERVER_PROVIDER_COLOR = '#24292F';
/** A sample caller-supplied colour for the ColorInput demo — caller data, not a theme value. */
const DEMO_ACCENT = '#10b981';

interface Picks { name: string; count: number }

/** "Picked <name> · <n> picks" — the count moves on every onFiles, so a same-file re-pick shows. */
const picksText = (p: Picks | null): string =>
    (p ? `Picked ${p.name} · ${p.count} pick${p.count === 1 ? '' : 's'}` : 'No file picked');

function FilePickerDemo(): JSX.Element {
    const [picks, setPicks] = useState<Picks | null>(null);
    const onFiles = ([file]: File[]): void => {
        if (file) setPicks((p) => ({ name: file.name, count: (p?.count ?? 0) + 1 }));
    };
    return (
        <StateFrame label="FilePicker — idle / loading" note="A secondary Button opens a hidden native input; onFiles gets File[] and the same file can be picked twice — the pick counter moves each time.">
            <FilePicker accept="image/png,image/jpeg" onFiles={onFiles}>Upload logo</FilePicker>
            <FilePicker onFiles={() => undefined} loading loadingLabel="Uploading…">Upload logo</FilePicker>
            <span className="text-xs text-muted" aria-live="polite">{picksText(picks)}</span>
        </StateFrame>
    );
}

function ColorInputDemo(): JSX.Element {
    const [accent, setAccent] = useState(DEMO_ACCENT);
    return (
        <StateFrame label="ColorInput — well + mono hex" note="Only a complete #rrggbb is reported; any other draft is aria-invalid and reverts on blur.">
            <Field label="Accent" hint="Pick with the well or type a hex." className="w-full">
                <ColorInput label="Accent" value={accent} onChange={setAccent} />
            </Field>
        </StateFrame>
    );
}

function MemberComboboxDemo(): JSX.Element {
    const [member, setMember] = useState<MemberOption | null>(null);
    return (
        <StateFrame label="MemberCombobox — avatar rows in a Field" note="Searches the site's members. The Field draws the label; editing the text after a pick clears it (ROK-2095).">
            <Field label="Leader" hint="Type a username, then pick a row." className="w-full">
                <MemberCombobox value={member} onChange={setMember} />
            </Field>
        </StateFrame>
    );
}

function BrandButtonDemo(): JSX.Element {
    return (
        <>
            <StateFrame label="Button — discord / steam (brand variants)" note="The one Discord and Steam button (ROK-2346): fixed --color-brand-* tokens no scheme remaps, white label on every scheme.">
                <Button variant="discord">Link Discord</Button>
                <Button variant="discord" size="sm">Continue with Discord</Button>
                <Button variant="steam">Link Steam</Button>
            </StateFrame>
            <StateFrame label="Button — brandColor (runtime fill)" note="Server-sent provider data only. The inline fill replaces the variant; the label is white or dark — whichever has the higher contrast on the fill — on every scheme (ROK-1472).">
                <Button brandColor={SERVER_PROVIDER_COLOR}>Continue with GitHub</Button>
                <Button brandColor={DEMO_ACCENT}>Light accent</Button>
            </StateFrame>
        </>
    );
}

/** FilePicker, ColorInput, MemberCombobox and Button brandColor, for the Forms section grid. */
export function PickerStates(): JSX.Element {
    return (
        <>
            <FilePickerDemo />
            <ColorInputDemo />
            <MemberComboboxDemo />
            <BrandButtonDemo />
        </>
    );
}
