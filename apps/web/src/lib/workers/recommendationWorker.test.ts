import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  processor: { current: null as ((job: unknown) => Promise<void>) | null },
  completeRecord: vi.fn(),
  failRecord: vi.fn(),
  markProcessing: vi.fn(),
  recordCompletion: vi.fn(),
  runPipeline: vi.fn(),
}));

vi.mock('bullmq', () => ({
  Worker: function MockWorker(
    this: { on: unknown; waitUntilReady: unknown },
    _queue: string,
    processor: (job: unknown) => Promise<void>,
  ) {
    mocks.processor.current = processor;
    this.on = vi.fn();
    this.waitUntilReady = vi.fn().mockResolvedValue(undefined);
  },
}));
vi.mock('@/features/recommendation/persistence', () => ({
  completeRecommendationRecord: mocks.completeRecord,
  failRecommendationRecord: mocks.failRecord,
  markRecommendationProcessing: mocks.markProcessing,
  markRecommendationStage: vi.fn(),
}));
vi.mock('@/features/recommendation/pipeline', () => ({
  runRecommendationPipeline: mocks.runPipeline,
}));
vi.mock('@/lib/jobQueue', () => ({
  RECOMMENDATION_JOB_OPTIONS: { attempts: 2 },
  RECOMMENDATION_QUEUE_NAME: 'recommendation',
  createBullMQConnection: () => ({}),
}));
vi.mock('@/lib/logger', () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock('@/lib/metrics', () => ({
  recordQueueJobEvent: vi.fn(),
  recordRecommendationCompletion: mocks.recordCompletion,
}));

import { createRecommendationWorker } from './recommendationWorker';

/** `attemptsMade` counts earlier attempts, as BullMQ reports it to a processor. */
function runAttempt(attemptsMade: number) {
  return mocks.processor.current!({
    id: 'job-1',
    name: 'recommend',
    attemptsMade,
    opts: { attempts: 2 },
    data: { recommendationId: 'rec-1', quizData: {}, locale: 'en', sourceStrategy: 'hybrid-fast' },
  });
}

describe('recommendation worker retries', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.failRecord.mockResolvedValue(undefined);
    mocks.completeRecord.mockResolvedValue(4);
    createRecommendationWorker();
  });

  it('never publishes a failure when the retry succeeds', async () => {
    mocks.runPipeline.mockRejectedValueOnce(new Error('OpenAI timeout')).mockResolvedValueOnce({});

    await expect(runAttempt(0)).rejects.toThrow('OpenAI timeout');
    await runAttempt(1);

    expect(mocks.failRecord).not.toHaveBeenCalled();
    expect(mocks.completeRecord).toHaveBeenCalledTimes(1);
    expect(mocks.recordCompletion).toHaveBeenCalledTimes(1);
    expect(mocks.recordCompletion).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'success' }),
    );
  });

  it('publishes the failure after the last attempt', async () => {
    mocks.runPipeline.mockRejectedValue(new Error('OpenAI timeout'));

    await expect(runAttempt(0)).rejects.toThrow('OpenAI timeout');
    expect(mocks.failRecord).not.toHaveBeenCalled();

    await expect(runAttempt(1)).rejects.toThrow('OpenAI timeout');
    expect(mocks.failRecord).toHaveBeenCalledExactlyOnceWith('rec-1', 'OpenAI timeout');
  });
});
