import {
  pollCloseJobId,
  removePollCloseJob,
} from './event-plans-poll-close-job.helpers';

describe('event plan poll-close job (ROK-2350)', () => {
  it('keys the job by plan id', () => {
    expect(pollCloseJobId('p-1')).toBe('plan-poll-close-p-1');
  });

  it('removes the plan job when one is pending', async () => {
    const remove = jest.fn().mockResolvedValue(undefined);
    const getJob = jest.fn().mockResolvedValue({ remove });
    await removePollCloseJob({ getJob }, 'p-1');
    expect(getJob).toHaveBeenCalledWith('plan-poll-close-p-1');
    expect(remove).toHaveBeenCalledTimes(1);
  });

  it('is a no-op when the plan has no job', async () => {
    const getJob = jest.fn().mockResolvedValue(undefined);
    await expect(removePollCloseJob({ getJob }, 'p-1')).resolves.toBe(
      undefined,
    );
  });
});
