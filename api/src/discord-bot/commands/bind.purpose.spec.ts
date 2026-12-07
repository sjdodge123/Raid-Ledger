import { BadRequestException, ConflictException } from '@nestjs/common';
import { quickPlayGameTakenMessage } from '@raid-ledger/contract';
import {
  bindErrorReply,
  explicitPurposeError,
  parsePurposeOption,
  QP_WITH_SERIES_ERROR,
  STREAM_WITH_SERIES_ERROR,
} from './bind.purpose';

type ParseParam = Parameters<typeof parsePurposeOption>[0];

function withPurpose(value: string | null): ParseParam {
  const options = {
    getString: (name: string) => (name === 'purpose' ? value : null),
  };
  return { options } as unknown as ParseParam;
}

describe('parsePurposeOption (ROK-1768)', () => {
  it('returns null when the option is absent', () => {
    expect(parsePurposeOption(withPurpose(null))).toBeNull();
  });

  it.each([
    'game-announcements',
    'quick-play-announcements',
    'stream-announcements',
  ])('returns %s as chosen', (value) => {
    expect(parsePurposeOption(withPurpose(value))).toBe(value);
  });

  it('returns null for a value that is not one of the choices', () => {
    expect(parsePurposeOption(withPurpose('general-lobby'))).toBeNull();
  });
});

describe('explicitPurposeError (ROK-1768)', () => {
  const base = { channelType: 'text' as const, gameId: 7, hasSeries: false };

  it('refuses Quick Play scoped to a series before anything else', () => {
    expect(
      explicitPurposeError({
        ...base,
        purpose: 'quick-play-announcements',
        gameId: null,
        hasSeries: true,
      }),
    ).toBe(QP_WITH_SERIES_ERROR);
  });

  it('refuses Quick Play without a game with the classifier sentence', () => {
    expect(
      explicitPurposeError({
        ...base,
        purpose: 'quick-play-announcements',
        gameId: null,
      }),
    ).toBe('A Quick Play Announcements binding must have a game.');
  });

  it('refuses Quick Play on a voice channel', () => {
    expect(
      explicitPurposeError({
        ...base,
        purpose: 'quick-play-announcements',
        channelType: 'voice',
      }),
    ).toMatch(/Quick Play Announcements/);
  });

  it('accepts Quick Play on a text channel with a game', () => {
    expect(
      explicitPurposeError({ ...base, purpose: 'quick-play-announcements' }),
    ).toBeNull();
  });

  it('accepts Announcements on a text channel, with or without a series', () => {
    expect(
      explicitPurposeError({
        ...base,
        purpose: 'game-announcements',
        gameId: null,
        hasSeries: true,
      }),
    ).toBeNull();
  });
});

describe('explicitPurposeError — Stream Announcements (ROK-2412)', () => {
  const base = {
    purpose: 'stream-announcements' as const,
    channelType: 'text' as const,
    gameId: null,
    hasSeries: false,
  };

  it('accepts a text channel with no game and no series', () => {
    expect(explicitPurposeError(base)).toBeNull();
  });

  it('refuses a series before anything is written', () => {
    expect(explicitPurposeError({ ...base, hasSeries: true })).toBe(
      STREAM_WITH_SERIES_ERROR,
    );
    expect(STREAM_WITH_SERIES_ERROR).toBe(
      'Stream Announcements are not tied to a series — drop the series option.',
    );
  });

  it('refuses a game with the contract BINDING_STREAM_FORBIDS_GAME sentence', () => {
    expect(explicitPurposeError({ ...base, gameId: 7 })).toBe(
      'A Stream Announcements binding cannot have a game. It announces every stream of opted-in players.',
    );
  });

  it('refuses a voice channel with the wrong-channel-type copy', () => {
    expect(explicitPurposeError({ ...base, channelType: 'voice' })).toMatch(
      /cannot use the 'stream-announcements' purpose/,
    );
  });
});

describe('bindErrorReply (ROK-1768)', () => {
  it('names the channel that already posts Quick Play for a 409', () => {
    const err = new ConflictException({
      message: 'taken',
      code: 'BINDING_QP_GAME_TAKEN',
      field: 'gameId',
      channelId: 'CH_A',
    });
    expect(bindErrorReply(err)).toBe(quickPlayGameTakenMessage('<#CH_A>'));
    expect(bindErrorReply(err)).toContain('<#CH_A>');
  });

  it('passes the first guard sentence of a 400 through', () => {
    const err = new BadRequestException({ errors: ['gameId: nope', 'x'] });
    expect(bindErrorReply(err)).toBe('gameId: nope');
  });

  it('returns null for anything else', () => {
    expect(bindErrorReply(new Error('boom'))).toBeNull();
    expect(bindErrorReply(new ConflictException('plain'))).toBeNull();
  });
});

describe('parsePurposeOption — stream-announcements removed (ROK-2415, AC5)', () => {
  it('returns null for the retired stream-announcements value', () => {
    expect(parsePurposeOption(withPurpose('stream-announcements'))).toBeNull();
  });
});
