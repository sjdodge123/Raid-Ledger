/**
 * ROK-1943 D6/D9/D14 — which pins the map draws under a `PinFilter`. Types AND
 * players AND label search AND crossed-out; predicates run on the pin's own
 * fields, so the players-scope character suffix is never searched (D14). A
 * synthetic Death pin is searched by its date label in both scopes.
 */
import type { ValheimMapPin, ValheimReadMapPin, ValheimServerPin } from '@raid-ledger/contract';
import type { PinFilter } from './pin-filter';
import { groupOf } from './pin-type-groups';
import { characterOwnerText, ownerFor } from '../../../components/hub/character-owner-name.helpers';
import { deathPinLabel, pinDisplayLabel } from './pin-types';

/** The fields every pin source shares — enough to filter on. */
export type FilterablePin = Pick<ValheimMapPin, 'type' | 'label' | 'checked'>;

/**
 * True when `pin` passes the type, search and crossed-out filters. Search is a
 * case-insensitive substring of the display label (an unnamed Portal is
 * "Portal"). Exported for the ROK-1946 seam: a new source filters with it.
 */
export function matchesPinFilter(pin: FilterablePin, filter: PinFilter): boolean {
    if (filter.types !== null && !filter.types.has(groupOf(pin.type))) return false;
    if (filter.hideCrossed && pin.checked) return false;
    if (filter.query === '') return true;
    return pinDisplayLabel(pin.label, pin.type).toLowerCase().includes(filter.query.toLowerCase());
}

/** ROK-1931 Q6 = A: a synthetic Death pin (it carries `diedAt`) takes its label from that time. */
export function readPinAsMapPin(pin: ValheimReadMapPin): ValheimMapPin {
    const { diedAt, ...rest } = pin;
    return diedAt === undefined ? rest : { ...rest, label: deathPinLabel(diedAt) };
}

/** Owner labels keyed by `String(characterId)` (ROK-2387; members/staff only, absent otherwise). */
type OwnerNames = Readonly<Record<string, string>> | undefined;

/**
 * D14 / Q3: a players-scope pin is labelled `"<display label> · <character>"`;
 * ROK-2387 adds the owner's Discord name when the API sent it: `… · Thrall (roknua)`.
 */
export function serverPinAsMapPin(pin: ValheimServerPin, owners?: OwnerNames): ValheimMapPin {
    const text = pin.diedAt === undefined ? pinDisplayLabel(pin.label, pin.type) : deathPinLabel(pin.diedAt);
    return {
        type: pin.type,
        label: `${text} · ${characterOwnerText(pin.characterName, ownerFor(owners, pin.characterId))}`,
        x: pin.x,
        z: pin.z,
        checked: pin.checked,
        shared: false,
    };
}

/** What a server pin is searched by: its own label, or a synthetic Death pin's date label. */
function searchable(pin: ValheimServerPin): FilterablePin {
    return pin.diedAt === undefined ? pin : { ...pin, label: deathPinLabel(pin.diedAt) };
}

/**
 * The pins the layer draws: this-character scope filters the map's own pins
 * (cartography copies included — the Layers switch still gates those); any
 * players scope filters the server layer, which is empty until it loads.
 */
export function filterPins(
    own: readonly ValheimReadMapPin[],
    filter: PinFilter,
    server: readonly ValheimServerPin[] | undefined,
    owners?: OwnerNames,
): readonly ValheimMapPin[] {
    if (filter.players === 'character') return own.map(readPinAsMapPin).filter((p) => matchesPinFilter(p, filter));
    return (server ?? []).filter((p) => matchesPinFilter(searchable(p), filter)).map((p) => serverPinAsMapPin(p, owners));
}
