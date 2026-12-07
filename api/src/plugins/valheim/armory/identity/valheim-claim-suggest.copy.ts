/**
 * ROK-1933 L2 — the suggested-claim DM: copy, button ids and dedupe keys.
 *
 * PLACEHOLDER copy from `pending-approval/ROK-1933-claim-drive/mockup.html`
 * (the REC wording); the operator has not ruled Q2 yet, so every string the
 * player reads lives in `CLAIM_SUGGEST_COPY` and nowhere else.
 */
import { escapeMarkdown } from 'discord.js';
import { escapeDmName } from '../../../../notifications/notification-embed.discord-text';
import {
  VALHEIM_CLAIM_BUTTON_IDS,
  VALHEIM_CLAIM_BUTTON_LABELS,
} from '../../../../notifications/notification-embed.valheim-claim.constants';

/** Button custom ids (owned by notifications); the L3 listener routes on these. */
export { VALHEIM_CLAIM_BUTTON_IDS };

/** The DM's player-facing strings (placeholder until Q2 is ruled). */
export const CLAIM_SUGGEST_COPY = {
  title: (name: string): string => `Is ${name} yours?`,
  lead: (name: string, hub: string): string =>
    `${name} is playing on ${hub} right now`,
  reasonName: ', and the name looks like yours.',
  reasonVoice: (hub: string): string =>
    `, while you're in the ${hub} voice channel.`,
  reasonBoth: ", while you're in voice, and the name looks like yours.",
  ask: "If it's your character, claim it to see its gear, skills and chests on Raid Ledger.",
  tip: 'Tip: link Steam once and every character you play is claimed automatically.',
  ...VALHEIM_CLAIM_BUTTON_LABELS,
} as const;

const DAY_SECONDS = 24 * 60 * 60;
/** Per-user throttle (Q5) and per-character throttle TTL. */
export const CLAIM_SUGGEST_THROTTLE_TTL_SECONDS = DAY_SECONDS;

/** The dedupe keys (D8) — `NotificationDedupService` keys, no table. */
export const claimSuggestKeys = {
  /** Permanent: this user was asked about this character. */
  pair: (profileId: number, userId: number): string =>
    `valheim-claim-suggest:${profileId}:${userId}`,
  /** 24h: at most one claim DM per user per day, across characters. */
  user: (userId: number): string => `valheim-claim-suggest-user:${userId}`,
  /** 24h: one candidate asked per character per day; Not me frees it. */
  profile: (profileId: number): string =>
    `valheim-claim-suggest-profile:${profileId}`,
  /** Permanent: the user answered Not me (written by L3). */
  declined: (profileId: number, userId: number): string =>
    `valheim-claim-suggest-declined:${profileId}:${userId}`,
} as const;

/** Which signal picked the candidate — it chooses the reason line. */
export interface ClaimSignal {
  nameMatched: boolean;
  inVoice: boolean;
}

/** The DM inputs the copy needs. */
export interface ClaimSuggestCopyInput extends ClaimSignal {
  characterName: string;
  hubName: string;
}

/** The reason clause for the signal that matched. */
function reasonLine(input: ClaimSuggestCopyInput): string {
  if (input.nameMatched && input.inVoice) return CLAIM_SUGGEST_COPY.reasonBoth;
  if (input.nameMatched) return CLAIM_SUGGEST_COPY.reasonName;
  return CLAIM_SUGGEST_COPY.reasonVoice(input.hubName);
}

/**
 * The DM's title and body.
 *
 * @param input - Character, hub and the matching signal.
 * @returns The notification title and message.
 */
export function buildClaimSuggestText(input: ClaimSuggestCopyInput): {
  title: string;
  message: string;
} {
  const lead = CLAIM_SUGGEST_COPY.lead(input.characterName, input.hubName);
  return {
    title: CLAIM_SUGGEST_COPY.title(input.characterName),
    message: `${lead}${reasonLine(input)} ${CLAIM_SUGGEST_COPY.ask}\n\n${CLAIM_SUGGEST_COPY.tip}`,
  };
}

/** The hub's claim target (D4): the Characters tab. */
export function buildClaimHubUrl(clientUrl: string, guildId: number): string {
  return `${clientUrl}/hubs/${guildId}#characters`;
}

/** The character sheet (the Yes confirmation links it). */
export function buildClaimCharacterUrl(
  clientUrl: string,
  profileId: number,
): string {
  return `${clientUrl}/valheim/characters/${profileId}`;
}

/**
 * A character name inside a masked-link label (ROK-2409): brackets dropped,
 * since an escaped `]` can still close a label, then markdown escaped.
 */
function linkLabelName(name: string): string {
  return escapeMarkdown(name.replace(/[[\]]/g, ''));
}

/**
 * The DM's after-press edits (L3; placeholder until Q2 is ruled). The
 * character name is player text, so it is escaped where it enters (ROK-2409).
 */
export const CLAIM_REPLY_COPY = {
  claimed: (name: string, url: string): string =>
    `Claimed — ${escapeDmName(name)} is yours. [View ${linkLabelName(name)}](${url})`,
  takenByOther: (name: string): string =>
    `Someone already claimed ${escapeDmName(name)}. If that's wrong, ask a hub leader.`,
  alreadyYours: 'You already claimed it.',
  declined: (name: string): string =>
    `Got it — we won't ask you about ${escapeDmName(name)} again.`,
  /** Ephemeral: the clicker is not the user this DM asked. */
  notForYou: "This question wasn't for you, so nothing changed.",
  /** Ephemeral: the Valheim plugin is turned off (ROK-2356). */
  off: 'Valheim is turned off, so nothing changed.',
  /** The character is gone or its hub is hidden. */
  unavailable: "That character isn't available any more.",
  fallbackName: 'that character',
  error: 'Something went wrong. Please try again.',
} as const;

/** A parsed `vclaim:<yes|no>:<profileId>` button press. */
export interface ClaimButtonPress {
  action: 'yes' | 'no';
  profileId: number;
}

/**
 * Parse a claim-DM button id.
 *
 * @param customId - The interaction's custom id.
 * @returns The press, or null when this is not a well-formed claim button.
 */
export function parseClaimButtonId(customId: string): ClaimButtonPress | null {
  const match = /^vclaim:(yes|no):(\d+)$/.exec(customId);
  if (!match) return null;
  const profileId = Number(match[2]);
  if (!Number.isSafeInteger(profileId) || profileId <= 0) return null;
  return { action: match[1] === 'yes' ? 'yes' : 'no', profileId };
}
