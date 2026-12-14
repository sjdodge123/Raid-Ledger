const EN_DASH = '–'; // –

/**
 * A wall-clock time in the community's timezone, e.g. `6:00 PM`.
 *
 * Plain text on purpose: Discord does NOT render `<t:…>` markdown inside an
 * embed FOOTER (it does in a description), so a footer built from timestamp
 * tokens ships the literal `<t:1788372000:t>` to every reader. The start time
 * still gets native, per-reader localisation — via `setTimestamp`, which
 * Discord renders after the footer text.
 */
export function clockTime(iso: string, timezone?: string | null): string {
  return new Date(iso).toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
    ...(timezone ? { timeZone: timezone } : {}),
  });
}

/** `6:00–8:45 PM` — the shared meridiem is written once. */
export function clockRangeBetween(
  startIso: string,
  endIso: string,
  timezone?: string | null,
): string {
  const start = clockTime(startIso, timezone);
  const end = clockTime(endIso, timezone);
  const [startClock, startMeridiem] = start.split(' ');
  const trimmed = end.endsWith(` ${startMeridiem}`) ? startClock : start;
  return `${trimmed}${EN_DASH}${end}`;
}
