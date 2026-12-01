import { hasEventPing, pingExcerpt, stripCode } from './roster-ping.detect';

describe('hasEventPing (ROK-2390 §4.3)', () => {
  it.each([
    ['@event'],
    ['@EVENT'],
    ['@Event! start moved'],
    ['start moved @event'],
    ['line one\n@event line two'],
    ['ping (@event)'],
    ['**@event**'],
    ['_@event_'],
    ['> @event quoted'],
    ['see you there @event.'],
    ['@event, heads up'],
    ['@event: heads up'],
  ])('matches %j', (text) => {
    expect(hasEventPing(text)).toBe(true);
  });

  it.each([
    ['foo@event.com'],
    ['@events'],
    ['@eventual'],
    ['@event.details'],
    ['`@event`'],
    ['```\n@event\n```'],
    ['```ts\nconst a = "@event";\n```'],
    // Codex P2-3: double-backtick spans (CommonMark equal-length runs).
    ['``@event``'],
    ['`` `@event` ``'],
    ['``say `hi` then @event``'],
    // A fence of 4 holding a fence of 3 is one block.
    ['````\n```\n@event\n```\n````'],
    ['~~~ok~~~ ```\nline\n@event\n```'],
    // An escaped token is not a ping (the backslash is no boundary).
    ['\\@event'],
    // A Discord role literally named "event" arrives as a role mention.
    ['<@&123456789012345678>'],
    ['no ping here'],
  ])('does not match %j', (text) => {
    expect(hasEventPing(text)).toBe(false);
  });

  it('still matches a token outside a code span on the same line', () => {
    expect(hasEventPing('`code` then @event')).toBe(true);
    expect(hasEventPing('``code`` then @event')).toBe(true);
  });

  it('an unmatched backtick run is literal, so the token still pings', () => {
    expect(hasEventPing('`` @event `')).toBe(true);
    expect(hasEventPing('```\n@event')).toBe(true);
  });
});

describe('stripCode', () => {
  it('blanks fenced blocks and inline spans, keeps the rest', () => {
    expect(stripCode('a ```x``` b `y` c')).toBe('a   b   c');
    expect(stripCode('a ``x ` y`` b')).toBe('a   b');
  });
});

describe('pingExcerpt', () => {
  it('drops the token with its punctuation and collapses whitespace', () => {
    expect(pingExcerpt('Heads up @event,   start\n\nmoved')).toBe(
      'Heads up start moved',
    );
  });

  it('drops code and every token', () => {
    expect(pingExcerpt('@event see `@event` ```x``` @EVENT!')).toBe('see');
  });

  it('is empty when the body was only the token', () => {
    expect(pingExcerpt('  @event  ')).toBe('');
  });

  it('cuts at max code points with an ellipsis', () => {
    expect(pingExcerpt('abcdefghij', 4)).toBe('abcd…');
  });

  it('never splits an astral emoji', () => {
    expect(pingExcerpt('😀😀😀😀', 2)).toBe('😀😀…');
  });

  it('keeps a body of exactly max code points whole', () => {
    expect(pingExcerpt('a'.repeat(120))).toBe('a'.repeat(120));
    expect(pingExcerpt('a'.repeat(121))).toBe(`${'a'.repeat(120)}…`);
  });
});
