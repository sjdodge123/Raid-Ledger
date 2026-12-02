import { readReencryptSecrets } from './reencrypt-secrets.helpers';

const BOTH = {
  REENCRYPT_OLD_SECRET: 'old-key',
  REENCRYPT_NEW_SECRET: 'new-key',
};

describe('readReencryptSecrets (ROK-2341)', () => {
  it('reads both keys from the environment', () => {
    expect(readReencryptSecrets(BOTH, [])).toEqual({
      ok: true,
      oldSecret: 'old-key',
      newSecret: 'new-key',
    });
  });

  it('refuses the retired --old-secret/--new-secret argv flags', () => {
    for (const argv of [
      ['--old-secret', 'a', '--new-secret', 'b'],
      ['--new-secret=b'],
      ['--old-secret=a'],
    ]) {
      const result = readReencryptSecrets(BOTH, argv);
      expect(result).toEqual({
        ok: false,
        error: expect.stringContaining('no longer accepted') as unknown,
      });
    }
  });

  it('requires the old key', () => {
    expect(readReencryptSecrets({ REENCRYPT_NEW_SECRET: 'n' }, [])).toEqual({
      ok: false,
      error: 'REENCRYPT_OLD_SECRET is required',
    });
  });

  it('treats an empty new key as missing', () => {
    expect(
      readReencryptSecrets(
        { REENCRYPT_OLD_SECRET: 'o', REENCRYPT_NEW_SECRET: '' },
        [],
      ),
    ).toEqual({ ok: false, error: 'REENCRYPT_NEW_SECRET is required' });
  });
});
