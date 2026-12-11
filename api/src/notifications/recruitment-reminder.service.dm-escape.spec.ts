/**
 * Backlog L2859: user-chosen event titles and game names render as literal
 * text in the recruitment DM (no markdown, no masked link), while the stored
 * in-app message stays verbatim.
 */
import { RecruitmentReminderService } from './recruitment-reminder.service';
import {
  makeEventRow,
  createRecruitmentReminderTestModule,
  notifiedInputs,
  type RecruitmentReminderTestMocks,
} from './recruitment-reminder.service.spec-helpers';

jest.mock(
  'discord.js',
  () =>
    jest.requireActual('../common/testing/discord-js-mock').discordJsFullMock,
);

describe('RecruitmentReminderService — DM text escaping', () => {
  let service: RecruitmentReminderService;
  let mocks: RecruitmentReminderTestMocks;

  beforeEach(async () => {
    ({ service, mocks } = await createRecruitmentReminderTestModule());
    const event = makeEventRow({
      id: 42,
      title: '**x** [a](https://evil.example)',
      game_name: '__Game__',
      start_time: new Date(Date.now() + 23 * 60 * 60 * 1000).toISOString(),
      max_attendees: 20,
      signup_count: '10',
    });
    mocks.mockDb.execute
      .mockResolvedValueOnce([event])
      .mockResolvedValueOnce([{ id: 5 }])
      .mockResolvedValueOnce([]);
  });

  it('escapes the title and game name in the DM rendering only', async () => {
    await service.checkAndSendReminders();

    const input = notifiedInputs(mocks)[0];
    expect(input?.message).toContain(
      'Spots available for __Game__: **x** [a](https://evil.example) on ',
    );
    expect(input?.payload).toEqual(
      expect.objectContaining({
        discordMessage: expect.stringContaining(
          'Spots available for \\_\\_Game\\_\\_: \\*\\*x\\*\\* \\[a](https://evil.example) on ',
        ) as unknown,
      }),
    );
  });
});
