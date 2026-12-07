/**
 * ROK-2410 — the Players card's name link stretched over the whole card (the
 * §4.2 StretchedAction idea as the link's own `::after`, `STRETCHED_LINK`), so
 * the card stays one link while a LIVE badge link sits beside it, raised —
 * never nested inside it. The focus ring is drawn on the overlay, around the
 * card. The card frame must be `relative`.
 */
import { STRETCHED_LINK } from '../hub/character-link';

export const PLAYER_CARD_LINK =
    `${STRETCHED_LINK} after:rounded-lg focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-success/80`;
