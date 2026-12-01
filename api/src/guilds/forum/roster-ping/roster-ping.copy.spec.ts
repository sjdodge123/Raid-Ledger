import {
  NOBODY_TEXT,
  bellMessage,
  bellTitle,
  cooldownReply,
  eventDiscussionPath,
  pingPrefix,
} from './roster-ping.copy';

describe('roster ping copy (ROK-2390 §5)', () => {
  it('prefixes the Discord mention with the author', () => {
    expect(pingPrefix('Alice')).toBe('📣 **Alice** pinged the roster:');
    // NIT-4: a name with markdown cannot break the bold.
    expect(pingPrefix('a_b*')).toBe('📣 **a\\_b\\*** pinged the roster:');
  });

  it.each([
    [540, '⏳ The roster was pinged 1 min ago. You can ping again in 9 min.'],
    [600, '⏳ The roster was pinged 1 min ago. You can ping again in 10 min.'],
    [241, '⏳ The roster was pinged 5 min ago. You can ping again in 5 min.'],
    [1, '⏳ The roster was pinged 9 min ago. You can ping again in 1 min.'],
  ])('cooldown reply for %i s left', (retryInSec, text) => {
    expect(cooldownReply(retryInSec)).toBe(text);
  });

  it('nobody reply', () => {
    expect(NOBODY_TEXT).toBe('Nobody else is signed up yet.');
  });

  it('bell title and message', () => {
    expect(bellTitle('Alice')).toBe('Alice pinged the roster');
    expect(bellMessage('Raid Night', 'start moved')).toBe(
      'Raid Night: "start moved"',
    );
  });

  it('an empty excerpt points at the discussion', () => {
    expect(bellMessage('Raid Night', '')).toBe(
      'Raid Night: check the event discussion',
    );
  });

  it('links the event page with its discussion open (web DISCUSSION_PARAM)', () => {
    expect(eventDiscussionPath(42)).toBe('/events/42?discussion=1');
  });
});
