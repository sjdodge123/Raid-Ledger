/**
 * The one BullMQ poll-close job each event plan may have (ROK-392), keyed by
 * plan id. Shared by EventPlansService (schedule / cancel) and the demo-data
 * seed (ROK-2350), which must drop a fixed-id plan's job before it deletes or
 * re-seeds that plan, so an old job cannot expire the re-seeded plan.
 */
import type { Queue } from 'bullmq';

/** BullMQ job id of a plan's poll-close job. */
export function pollCloseJobId(planId: string): string {
  return `plan-poll-close-${planId}`;
}

/** Remove the plan's pending poll-close job, if there is one. */
export async function removePollCloseJob(
  queue: Pick<Queue, 'getJob'>,
  planId: string,
): Promise<void> {
  const job = await queue.getJob(pollCloseJobId(planId));
  if (job) await job.remove();
}
