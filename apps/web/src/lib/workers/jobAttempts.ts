import type { Job } from 'bullmq';

/**
 * Whether BullMQ will give up if the attempt currently being processed fails.
 *
 * Inside a processor `attemptsMade` counts only earlier attempts, so the current
 * one is added here. Do not use this in 'failed' listeners, where BullMQ has
 * already incremented the counter.
 */
export function isFinalJobAttempt(job: {
  attemptsMade: number;
  opts?: Pick<Job['opts'], 'attempts'>;
}): boolean {
  return job.attemptsMade + 1 >= (job.opts?.attempts ?? 1);
}
