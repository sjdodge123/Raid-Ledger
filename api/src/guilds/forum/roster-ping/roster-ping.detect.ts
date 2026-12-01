/**
 * ROK-2390 — spotting `@event` in a reply body (pure).
 *
 * Code is stripped first so a fenced block or an inline span never pings.
 * A token needs a boundary on both sides: `foo@event.com`, `@events`,
 * `@eventual` and an escaped `\@event` do not match; `(@event)`,
 * `**@event**`, `@event!` and a sentence-final `@event.` do. A raw role
 * mention `<@&id>` never matches here; the Discord listener rewrites a
 * mention of the provisioned empty `event` role to `@event` first (ROK-2393).
 */

/**
 * A code span or fenced block (CommonMark): an opening backtick run closed
 * by the next run of EXACTLY the same length, so ``a `@event` b`` and a
 * ```` fence holding ``` lines are one span, not empty single-tick pairs.
 * An unmatched run stays literal text.
 */
const CODE_SPAN = /(?<!`)(`+)(?!`)[\s\S]*?(?<!`)\1(?!`)/g;
const PING_SOURCE = '(^|[\\s(>*_~])@event(?=$|[\\s,!?:;)*_~]|\\.(?!\\w))';
const PING = new RegExp(PING_SOURCE, 'i');
/** A token plus the punctuation right after it ("@event, start moved" → "start moved"). */
const PING_STRIP = new RegExp(PING_SOURCE + '[,!?:;.]*', 'gi');

/** Default excerpt length (code points) for the bell message. */
export const PING_EXCERPT_MAX = 120;

/** The text with fenced blocks and inline code spans replaced by a space. */
export function stripCode(text: string): string {
  return text.replace(CODE_SPAN, ' ');
}

/** True when the text (outside code) holds an `@event` token. */
export function hasEventPing(text: string): boolean {
  return PING.test(stripCode(text));
}

/**
 * The bell excerpt: code and `@event` tokens removed, whitespace collapsed,
 * cut at `max` code points (never inside an emoji) with a trailing `…`.
 */
export function pingExcerpt(text: string, max = PING_EXCERPT_MAX): string {
  const flat = stripCode(text)
    .replace(PING_STRIP, '$1')
    .replace(/\s+/g, ' ')
    .trim();
  const chars = Array.from(flat);
  if (chars.length <= max) return flat;
  return `${chars.slice(0, max).join('').trimEnd()}…`;
}
