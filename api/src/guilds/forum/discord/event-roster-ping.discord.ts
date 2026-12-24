/**
 * ROK-2390 — the pure + gateway edges of the Discord `@event` listener:
 * which messages are candidates, what the author is told back, and the
 * quiet reply itself (pings nobody, not even the author).
 */
import type { RosterPingOutcome } from '@raid-ledger/contract';
import type { Message } from 'discord.js';
import {
  cooldownReply,
  NOBODY_TEXT,
  POLL_NOBODY_TEXT,
} from '../roster-ping/roster-ping.copy';
import { hasEventPing } from '../roster-ping/roster-ping.detect';
import type { RosterPingSubject } from '../roster-ping/roster-ping.subject';

/** The parts of a message the candidate check reads. */
export interface RosterPingCandidate {
  webhookId: string | null;
  authorId: string;
  content: string;
}

/**
 * Cheap pre-check before any DB/Redis work. Webhook messages (incl. the
 * webhook copy of a web reply) and our own bot never count (§9 risk 1).
 */
export function isRosterPingCandidate(
  m: RosterPingCandidate,
  botUserId: string | null,
): boolean {
  if (m.webhookId !== null) return false;
  if (botUserId !== null && m.authorId === botUserId) return false;
  return hasEventPing(m.content);
}

/** What the Discord author is told; null = say nothing. */
export function rosterReplyText(
  outcome: RosterPingOutcome | null,
  subject: RosterPingSubject,
): string | null {
  if (outcome?.status === 'cooldown') return cooldownReply(outcome.retryInSec);
  if (outcome?.status === 'nobody') {
    return 'matchId' in subject ? POLL_NOBODY_TEXT : NOBODY_TEXT;
  }
  return null;
}

/** A reply to the author's message that pings nobody. */
export async function quietReply(
  m: Pick<Message, 'reply'>,
  content: string,
): Promise<void> {
  await m.reply({
    content,
    allowedMentions: { parse: [], repliedUser: false },
    failIfNotExists: false,
  });
}
