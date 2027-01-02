import {
  claimMorePicksRequest,
  getShownMovies,
  loadRecommendationQuizData,
  markMorePicksStatus,
  storeMorePicks,
} from '@/features/recommendation/morePicksPersistence';
import { MORE_PICKS_JOB_NAME, MORE_PICKS_JOB_OPTIONS, morePicksQueue } from '@/lib/jobQueue';
import logger from '@/lib/logger';
import { getTraceCarrier, setActiveTraceAttributes, withTraceSpan } from '@/lib/tracing';

import { runMorePicksPipeline } from './morePicksPipeline';

import type { Locale } from '@/lib/locale';

type ClaimedMorePicksRequest = NonNullable<Awaited<ReturnType<typeof claimMorePicksRequest>>>;

export async function processMorePicksRecommendation(params: {
  recommendationId: string;
  slug: string;
  locale: Locale;
  quizData?: unknown;
  /** False when the queue will retry this work, so a failure is not final yet. */
  isFinalAttempt?: boolean;
}): Promise<void> {
  const {
    recommendationId,
    slug,
    locale,
    quizData: providedQuizData,
    isFinalAttempt = true,
  } = params;

  await withTraceSpan(
    'recommendation.more_picks.process',
    {
      attributes: {
        'recommendation.id': recommendationId,
        'recommendation.slug': slug,
        'recommendation.stage': 'more-picks',
      },
    },
    async () => {
      await markMorePicksStatus(recommendationId, 'processing');

      try {
        const quizData = providedQuizData ?? (await loadRecommendationQuizData(recommendationId));
        if (!quizData) {
          throw new Error('Quiz data not found for recommendation');
        }

        const { excludeIds, excludeTitles } = await getShownMovies(recommendationId);
        setActiveTraceAttributes({ 'recommendation.stage': 'more-picks-search' });
        // Shown films are excluded, so page 1 is safe and may never have been fetched.
        const movies = await runMorePicksPipeline(quizData, excludeIds, 1, locale, excludeTitles);

        await storeMorePicks(recommendationId, movies);
        await markMorePicksStatus(recommendationId, 'completed');

        logger.info(
          { recommendationId, slug, movieCount: movies.length },
          'More-picks processing completed',
        );
      } catch (err) {
        // 'failed' makes the slot claimable again, so publishing it before the
        // retry would let a second job run alongside this one.
        if (!isFinalAttempt) {
          logger.warn(
            { err, recommendationId, slug },
            'More-picks attempt failed; it will be retried',
          );
          throw err;
        }

        const message = err instanceof Error ? err.message : String(err);
        logger.error({ err, recommendationId, slug }, 'More-picks processing failed');
        await markMorePicksStatus(recommendationId, 'failed', message).catch((dbErr) => {
          logger.error({ err: dbErr, recommendationId }, 'Failed to update more_picks_status');
        });
        throw err;
      }
    },
  );
}

export async function startMorePicksRequest(
  claimed: ClaimedMorePicksRequest,
  slug: string,
  locale: Locale,
): Promise<void> {
  const { recommendationId, quizData } = claimed;

  if (morePicksQueue) {
    const queue = morePicksQueue;
    try {
      await withTraceSpan(
        'recommendation.more_picks.enqueue',
        {
          attributes: {
            'messaging.system': 'bullmq',
            'messaging.destination.name': 'more-picks',
            'messaging.operation.name': 'enqueue',
            'recommendation.id': recommendationId,
            'recommendation.slug': slug,
          },
        },
        async (span) => {
          const job = await queue.add(
            MORE_PICKS_JOB_NAME,
            { recommendationId, slug, locale, trace: getTraceCarrier() },
            MORE_PICKS_JOB_OPTIONS,
          );
          span.setAttribute('job.id', String(job.id ?? 'unknown'));
          logger.info({ recommendationId, slug, jobId: job.id }, 'More-picks job enqueued');
        },
      );
      return;
    } catch (err) {
      logger.warn(
        { err, recommendationId, slug },
        'Failed to enqueue more-picks job — falling back to inline processing',
      );
    }
  } else {
    logger.warn({ slug }, 'More-picks queue unavailable — running inline');
  }

  await processMorePicksRecommendation({ recommendationId, slug, locale, quizData }).catch(
    () => undefined,
  );
}
