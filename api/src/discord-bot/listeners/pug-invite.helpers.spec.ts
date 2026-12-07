/**
 * ROK-2409 — the PUG role-select prompt interpolates a character name and an
 * event title, both player text. A masked link in either must not render as
 * a live link from the bot, and markdown in a name stays literal.
 */
import { buildRoleSelectContent } from './pug-invite.helpers';

const LINK = '[click](https://evil.example)';

describe('buildRoleSelectContent escapes user text (ROK-2409)', () => {
  it('neutralises a masked link and bold in the character name', () => {
    const content = buildRoleSelectContent('Raid Night', {
      name: `**${LINK}**`,
      role: 'tank',
    });
    expect(content).toContain(
      'Playing as **\\*\\*\\[click](https://evil.example)\\*\\***',
    );
    expect(content).not.toContain(`**${LINK}`);
  });

  it('neutralises a masked link in the event title, with or without a character', () => {
    const withChar = buildRoleSelectContent(LINK, {
      name: 'Brindle',
      role: null,
    });
    const noChar = buildRoleSelectContent(LINK);
    expect(withChar).toContain('for **\\[click](https://evil.example)**');
    expect(noChar).toContain(
      'Select your role for **\\[click](https://evil.example)**',
    );
  });

  it('leaves plain names and titles exactly as before', () => {
    expect(
      buildRoleSelectContent('Raid Night', { name: 'Brindle', role: 'tank' }),
    ).toBe(
      'Playing as **Brindle** (current: tank) for **Raid Night** — select your role:',
    );
  });
});
