/**
 * Core AI recommendation pipeline.
 *
 * Extracted from route.ts so the same logic can be called both from the
 * legacy POST /api/movie-recommendation route and the new BullMQ worker.
 */

import { getDbClient } from '@/clients/dbClient';
import { enqueueCatalogSeedTMDBMovies } from '@/features/catalogMaintenance/jobs';
import { getUserRecommendationFeedbackMoviePreferences } from '@/lib/db/recommendations';
import logger from '@/lib/logger';
import { getMovieIdentityKey } from '@/lib/movieIdentity';
import { setActiveTraceAttributes } from '@/lib/tracing';

import {
  applyFeedbackToLocalMovies,
  excludeMentionedLocalMovies,
  excludeMentionedTMDBMovies,
  excludeFeedbackTMDBMovies,
  type FeedbackCandidateSignals,
  getFeedbackCandidateSignals,
  getMentionedMovieTitleKeys,
} from './candidateFilters';
import { getCandidateSource, summarizeCandidateSources } from './candidateSources';
import { MAX_RANKED_CANDIDATES, MIN_RESULT_MOVIES } from './config';
import {
  type CandidateConstraints,
  getCandidateConstraints,
  meetsConstraints,
} from './constraints';
import { createEmbedding, refineQueryWithLLM } from './embedding';
import {
  findCandidateByRecommendedTitle,
  resolveGuardedRecommendation,
} from './finalRecommendation';
import { SIMILARITY_THRESHOLD, getTMDBFallbackDecision } from './helpers';
import {
  enhanceSimilarMoviesWithPosters,
  generateMovieDescriptions,
  getMovieInfo,
  getRecommendation,
  getSimilarMovies,
} from './recommendation';
import { resolveRecommendationSourceStrategy } from './sourceStrategyPolicy';
import {
  getTasteSignalsFromFeedbackPreferences,
  getTasteSignalsFromQuiz,
  summarizeTasteSignals,
} from './tasteSignals';
import {
  MAX_TOTAL_MOVIES,
  enrichTMDBMatchesWithDetails,
  fetchTMDBDiscoverMovies,
  parseTMDBReleaseYear,
  scoreAndConvertTMDBMovies,
  seedMoviesInBackground,
} from './tmdb';

import type { TMDBDiscoverMovie } from './tmdb';
import type {
  ApiResponse,
  EnhancedMovieMatch,
  PersonFormData,
  RecommendationExperienceMode,
  RecommendationSourceStrategy,
} from './types';
import type { RecommendationStage } from '@/lib/db/recommendations';
import type { Locale } from '@/lib/locale';

const MOVIE_SEED_ENQUEUE_TIMEOUT_MS = 1500;

type RecommendationPipelineOptions = {
  experienceMode?: RecommendationExperienceMode;
  onStageChange?: (stage: RecommendationStage) => Promise<void> | void;
  sourceStrategy?: RecommendationSourceStrategy;
  /** Use the strongest candidate when the ranking model fails. Leave off while a retry is left. */
  surviveRankingFailure?: boolean;
  userId?: string;
};

type PipelineContext = {
  experienceMode: RecommendationExperienceMode;
  mentionedTitleKeys: Set<string>;
  sourceStrategy: RecommendationSourceStrategy;
  emitStage: (stage: RecommendationStage) => Promise<void>;
};

type PreparedRecommendationInputs = {
  dbMovieCount: number | null;
  feedbackSignals: FeedbackCandidateSignals;
  refinedQueryTags: string | null;
};

type CandidatePool = {
  localSimilarMovies: EnhancedMovieMatch[];
  similarMovies: EnhancedMovieMatch[];
  usedBroaderSearch: boolean;
};

type TMDBExpansionInput = {
  allPeopleData: PersonFormData[];
  emitStage: (stage: RecommendationStage) => Promise<void>;
  embedding: number[];
  feedbackSignals: FeedbackCandidateSignals;
  locale: Locale;
  mentionedTitleKeys: Set<string>;
  similarMovies: EnhancedMovieMatch[];
  sourceStrategy: RecommendationSourceStrategy;
};

type CandidatePoolBuildInput = Omit<TMDBExpansionInput, 'similarMovies'>;

type TMDBExpansionResult = {
  similarMovies: EnhancedMovieMatch[];
  usedBroaderSearch: boolean;
};

type EnrichedRecommendation = {
  guardedRecommendation: ReturnType<typeof resolveGuardedRecommendation>;
  moviesWithDescriptions: Awaited<ReturnType<typeof generateMovieDescriptions>>;
  posterURL?: string;
};

class EnqueueTimeoutError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EnqueueTimeoutError';
  }
}

async function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  timeoutMessage: string,
): Promise<T> {
  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  const wrappedPromise: Promise<{ ok: true; value: T } | { ok: false; error: unknown }> =
    promise.then(
      (value) => ({ ok: true, value }),
      (error: unknown) => ({ ok: false, error }),
    );
  const timeoutPromise = new Promise<{ ok: false; error: EnqueueTimeoutError }>((resolve) => {
    timeoutId = setTimeout(
      () => resolve({ ok: false, error: new EnqueueTimeoutError(timeoutMessage) }),
      timeoutMs,
    );
  });

  try {
    const result = await Promise.race([wrappedPromise, timeoutPromise]);
    if (!result.ok) throw result.error;
    return result.value;
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
  }
}

/**
 * Runs the full AI recommendation pipeline:
 *   Step 0  – prompt-injection check (must be done before calling this)
 *   Step 0  – moderation (must be done before calling this)
 *   Step 0.5 – query enrichment via LLM + parallel DB count
 *   Step 1  – create embedding
 *   Step 2  – local vector search
 *   Step 3  – TMDB hybrid fallback (if needed)
 *   Step 4  – OpenAI movie recommendation
 *   Step 5  – localized poster for main pick
 *   Step 6  – enhance all movies with posters
 *   Step 7  – generate per-movie AI descriptions
 *
 * Returns the full ApiResponse payload.
 */
export async function runRecommendationPipeline(
  allPeopleData: PersonFormData[],
  locale: Locale,
  options: RecommendationPipelineOptions = {},
): Promise<ApiResponse> {
  const context = createPipelineContext(allPeopleData, options);
  const preparedInputs = await prepareRecommendationInputs(
    allPeopleData,
    options.userId,
    context.emitStage,
  );
  const embedding = await createPipelineEmbedding(
    allPeopleData,
    preparedInputs.refinedQueryTags,
    preparedInputs.dbMovieCount,
    context.emitStage,
  );
  const candidatePool = await buildCandidatePool({
    allPeopleData,
    embedding,
    feedbackSignals: preparedInputs.feedbackSignals,
    locale,
    mentionedTitleKeys: context.mentionedTitleKeys,
    sourceStrategy: context.sourceStrategy,
    emitStage: context.emitStage,
  });
  const similarMovies = ensureCandidatePool(candidatePool, {
    feedbackSignals: preparedInputs.feedbackSignals,
    mentionedTitleKeys: context.mentionedTitleKeys,
  });
  const enrichedRecommendation = await rankAndEnrichRecommendation({
    allPeopleData,
    emitStage: context.emitStage,
    feedbackSignals: preparedInputs.feedbackSignals,
    locale,
    similarMovies,
    surviveRankingFailure: options.surviveRankingFailure ?? false,
  });

  return buildPipelineResponse({
    candidatePool,
    dbMovieCount: preparedInputs.dbMovieCount,
    enrichedRecommendation,
    experienceMode: context.experienceMode,
    sourceStrategy: context.sourceStrategy,
  });
}

function createPipelineContext(
  allPeopleData: PersonFormData[],
  options: RecommendationPipelineOptions,
): PipelineContext {
  const sourceStrategy =
    options.sourceStrategy ??
    resolveRecommendationSourceStrategy({
      experienceMode: options.experienceMode,
      people: allPeopleData,
    }).id;
  const experienceMode = options.experienceMode ?? 'normal-match';
  const mentionedTitleKeys = getMentionedMovieTitleKeys(allPeopleData);

  setActiveTraceAttributes({
    'recommendation.experience_mode': experienceMode,
    'recommendation.source_strategy': sourceStrategy,
  });
  logger.info({ experienceMode, sourceStrategy }, 'Recommendation source strategy selected');

  return {
    experienceMode,
    mentionedTitleKeys,
    sourceStrategy,
    emitStage: createStageEmitter(options.onStageChange),
  };
}

function createStageEmitter(onStageChange: RecommendationPipelineOptions['onStageChange']) {
  return async (stage: RecommendationStage): Promise<void> => {
    setActiveTraceAttributes({ 'recommendation.stage': stage });
    try {
      await onStageChange?.(stage);
    } catch (err) {
      logger.warn({ err, stage }, 'Failed to update recommendation stage');
    }
  };
}

async function prepareRecommendationInputs(
  allPeopleData: PersonFormData[],
  userId: string | undefined,
  emitStage: PipelineContext['emitStage'],
): Promise<PreparedRecommendationInputs> {
  await emitStage('preparing');
  const [refinedQueryTags, dbMovieCount, feedbackPreferences] = await Promise.all([
    refineQueryWithLLM(allPeopleData),
    getDbMovieCount(),
    getFeedbackPreferences(userId),
  ]);
  const tasteSignals = [
    ...getTasteSignalsFromQuiz(allPeopleData),
    ...getTasteSignalsFromFeedbackPreferences(feedbackPreferences),
  ];
  const tasteSignalSummary = summarizeTasteSignals(tasteSignals);

  setActiveTraceAttributes({
    'recommendation.taste_signal_count': tasteSignals.length,
  });
  logger.info(
    { tasteSignalCount: tasteSignals.length, tasteSignalSummary },
    'Recommendation taste signals prepared',
  );

  return {
    dbMovieCount,
    feedbackSignals: getFeedbackCandidateSignals(feedbackPreferences),
    refinedQueryTags,
  };
}

async function getDbMovieCount(): Promise<number | null> {
  try {
    const db = getDbClient();
    if (!db.isConfigured()) return null;
    const countRes = await db.from('movies').select('id', { count: 'exact', head: true });
    return countRes.count ?? null;
  } catch {
    return null;
  }
}

async function getFeedbackPreferences(userId: string | undefined) {
  if (!userId) return [];

  try {
    return await getUserRecommendationFeedbackMoviePreferences(userId);
  } catch (err) {
    logger.warn({ err }, 'Failed to load user recommendation feedback preferences');
    return [];
  }
}

async function createPipelineEmbedding(
  allPeopleData: PersonFormData[],
  refinedQueryTags: string | null,
  dbMovieCount: number | null,
  emitStage: PipelineContext['emitStage'],
): Promise<number[]> {
  await emitStage('embedding');
  const embedding = await createEmbedding(allPeopleData, refinedQueryTags ?? undefined);
  logger.info({ dbMovieCount }, 'Embedding created, DB count fetched');
  return embedding;
}

async function buildCandidatePool(input: CandidatePoolBuildInput): Promise<CandidatePool> {
  const constraints = getCandidateConstraints(input.allPeopleData, input.locale);
  const localCandidatePool = await getLocalCandidatePool(input, constraints);
  const expandedPool = await maybeExpandWithTMDB(
    { ...input, similarMovies: localCandidatePool.similarMovies },
    constraints,
  );

  return {
    localSimilarMovies: localCandidatePool.localSimilarMovies,
    similarMovies: expandedPool.similarMovies,
    usedBroaderSearch: expandedPool.usedBroaderSearch,
  };
}

async function getLocalCandidatePool(
  input: CandidatePoolBuildInput,
  constraints: CandidateConstraints,
): Promise<Omit<CandidatePool, 'usedBroaderSearch'>> {
  await input.emitStage('local-search');
  // Kept in the pool for recovery: films that break a softer avoid, but never an excluded genre.
  const localSimilarMovies = (await getSimilarMovies(input.embedding)).filter((movie) =>
    meetsConstraints(movie, { excludedGenreIds: constraints.excludedGenreIds }),
  );

  return {
    localSimilarMovies,
    similarMovies: applyFeedbackToLocalMovies(
      excludeMentionedLocalMovies(
        localSimilarMovies.filter((movie) => meetsConstraints(movie, constraints)),
        input.mentionedTitleKeys,
      ),
      input.feedbackSignals,
    ),
  };
}

async function maybeExpandWithTMDB(
  input: TMDBExpansionInput,
  constraints: CandidateConstraints,
): Promise<TMDBExpansionResult> {
  const localOnly = {
    similarMovies: rankCandidates(input.similarMovies),
    usedBroaderSearch: false,
  };
  const decision = getTMDBFallbackDecision(input.sourceStrategy, input.similarMovies);
  logger.info(
    {
      localCandidates: input.similarMovies.length,
      sourceStrategy: input.sourceStrategy,
      threshold: SIMILARITY_THRESHOLD,
      tmdbFallbackReason: decision.reason,
    },
    decision.shouldAttempt ? 'Asking TMDB for more candidates' : 'Using catalog candidates only',
  );
  if (!decision.shouldAttempt) return localOnly;

  await input.emitStage('tmdb-search');
  const tmdbApiKey = process.env.TMDB_API_KEY;
  if (!tmdbApiKey) {
    logger.warn('TMDB_API_KEY not configured — skipping TMDB fallback');
    return localOnly;
  }

  const tmdbMovies = await fetchNewTMDBMovies(input, tmdbApiKey);
  if (tmdbMovies.length === 0) return localOnly;

  return rankWithTMDBCandidates({ constraints, expansion: input, tmdbApiKey, tmdbMovies });
}

async function fetchNewTMDBMovies(
  input: TMDBExpansionInput,
  tmdbApiKey: string,
): Promise<TMDBDiscoverMovie[]> {
  const discoveredMovies = await fetchTMDBDiscoverMovies(input.allPeopleData, tmdbApiKey);
  const allowedMovies = excludeFeedbackTMDBMovies(
    excludeMentionedTMDBMovies(discoveredMovies, input.mentionedTitleKeys),
    input.feedbackSignals,
  );
  const localKeys = new Set(input.similarMovies.flatMap(getLocalIdentityKeys));
  return allowedMovies.filter(
    (movie) => !getTMDBIdentityKeys(movie).some((key) => localKeys.has(key)),
  );
}

/** A catalog row may not be matched to TMDB yet, so compare by title and year as well as by id. */
function getIdentityKeys(tmdbId: number | null | undefined, title: string, year: number): string[] {
  return [getMovieIdentityKey({ tmdbId }), getMovieIdentityKey({ title, year })].filter(
    (key): key is string => key !== null,
  );
}

function getLocalIdentityKeys(movie: EnhancedMovieMatch): string[] {
  return getIdentityKeys(movie.tmdbId, movie.name, movie.year);
}

function getTMDBIdentityKeys(movie: TMDBDiscoverMovie): string[] {
  return getIdentityKeys(movie.id, movie.title, parseTMDBReleaseYear(movie.release_date));
}

/**
 * Scores every TMDB candidate before cutting the list, so a film gets in because it matches the
 * answers and not because TMDB returned it first.
 */
async function rankWithTMDBCandidates(input: {
  constraints: CandidateConstraints;
  expansion: TMDBExpansionInput;
  tmdbApiKey: string;
  tmdbMovies: TMDBDiscoverMovie[];
}): Promise<TMDBExpansionResult> {
  const { embedding, feedbackSignals, locale, similarMovies: localMovies } = input.expansion;
  const { embeddings, matches } = await scoreAndConvertTMDBMovies(input.tmdbMovies, embedding);
  const allowedMatches = matches.filter((movie) => meetsConstraints(movie, input.constraints));
  const shortlist = rankCandidates([
    ...localMovies,
    ...applyFeedbackToLocalMovies(allowedMatches, feedbackSignals),
  ]);
  const enrichedShortlist = await enrichTMDBMatchesWithDetails(shortlist, input.tmdbApiKey, locale);
  // Runtime is only known after enrichment, so avoids are checked once more here.
  const similarMovies = rankCandidates(
    enrichedShortlist.filter((movie) => meetsConstraints(movie, input.constraints)),
  );
  const tmdbCount = similarMovies.filter((movie) => movie.id < 0).length;

  logger.info(
    {
      finalCount: similarMovies.length,
      localCount: localMovies.length,
      tmdbConsidered: matches.length,
      tmdbCount,
    },
    'Ranked catalog and TMDB candidates together',
  );
  await queueTMDBCatalogSeedJobs(
    similarMovies.flatMap(
      (movie) => input.tmdbMovies.find((candidate) => candidate.id === -movie.id) ?? [],
    ),
    new Set(),
    embeddings,
  );

  return { similarMovies, usedBroaderSearch: tmdbCount > 0 };
}

/** Prefers a shorter list of good matches over one padded with weak ones. */
function rankCandidates(movies: EnhancedMovieMatch[]): EnhancedMovieMatch[] {
  const strongMovies = movies.filter((movie) => movie.similarity >= SIMILARITY_THRESHOLD);
  return (strongMovies.length >= MIN_RESULT_MOVIES ? strongMovies : movies)
    .toSorted((a, b) => b.similarity - a.similarity)
    .slice(0, MAX_RANKED_CANDIDATES);
}

async function queueTMDBCatalogSeedJobs(
  tmdbMovies: Awaited<ReturnType<typeof fetchTMDBDiscoverMovies>>,
  localKeys: Set<string>,
  embeddings: Awaited<ReturnType<typeof scoreAndConvertTMDBMovies>>['embeddings'],
): Promise<void> {
  try {
    const queuedMovies = await withTimeout(
      enqueueCatalogSeedTMDBMovies({
        movies: tmdbMovies,
        source: 'recommendation_jit',
        localKeys: Array.from(localKeys),
        embeddings,
      }),
      MOVIE_SEED_ENQUEUE_TIMEOUT_MS,
      'Catalog seed enqueue timed out',
    );
    handleCatalogSeedQueueResult(queuedMovies, tmdbMovies, localKeys, embeddings);
  } catch (error) {
    handleCatalogSeedQueueError(error, tmdbMovies, localKeys, embeddings);
  }
}

function handleCatalogSeedQueueResult(
  queuedMovies: number,
  tmdbMovies: Awaited<ReturnType<typeof fetchTMDBDiscoverMovies>>,
  localKeys: Set<string>,
  embeddings: Awaited<ReturnType<typeof scoreAndConvertTMDBMovies>>['embeddings'],
): void {
  if (queuedMovies > 0) {
    logger.info({ queuedMovies }, 'Queued catalog maintenance seed jobs');
    return;
  }

  logger.warn(
    'Catalog maintenance queue unavailable — falling back to fire-and-forget TMDB seeding',
  );
  seedMoviesInBackground(tmdbMovies, localKeys, embeddings);
}

function handleCatalogSeedQueueError(
  error: unknown,
  tmdbMovies: Awaited<ReturnType<typeof fetchTMDBDiscoverMovies>>,
  localKeys: Set<string>,
  embeddings: Awaited<ReturnType<typeof scoreAndConvertTMDBMovies>>['embeddings'],
): void {
  if (error instanceof EnqueueTimeoutError) {
    logger.warn(
      { err: error, queuedMovies: tmdbMovies.length },
      'Timed out while enqueueing catalog seed jobs; skipping fallback since enqueue status is uncertain',
    );
    return;
  }

  logger.warn(
    { err: error },
    'Failed to enqueue catalog seed jobs — falling back to fire-and-forget seeding',
  );
  seedMoviesInBackground(tmdbMovies, localKeys, embeddings);
}

function ensureCandidatePool(
  candidatePool: CandidatePool,
  input: {
    feedbackSignals: FeedbackCandidateSignals;
    mentionedTitleKeys: Set<string>;
  },
): EnhancedMovieMatch[] {
  const recoveredMovies = recoverCandidatePool(candidatePool, input);

  if (recoveredMovies.length > 0) {
    return recoveredMovies;
  }

  logger.warn(
    {
      mentionedTitleCount: input.mentionedTitleKeys.size,
      feedbackExcludedMovieCount: input.feedbackSignals.excludedMovieKeys.size,
      feedbackExcludedTitleCount: input.feedbackSignals.excludedTitleKeys.size,
    },
    'No recommendation candidates remain after avoids and user memory filters',
  );
  throw new Error('No similar movies found after applying recommendation history filters.');
}

/**
 * Last resort when nothing is left: give up runtime and subtitle avoids first, then the films the
 * user mentioned. Excluded genres and movie memory always hold.
 */
function recoverCandidatePool(
  candidatePool: CandidatePool,
  {
    feedbackSignals,
    mentionedTitleKeys,
  }: { feedbackSignals: FeedbackCandidateSignals; mentionedTitleKeys: Set<string> },
): EnhancedMovieMatch[] {
  if (candidatePool.similarMovies.length > 0) {
    return candidatePool.similarMovies;
  }

  const rememberedMovies = applyFeedbackToLocalMovies(
    candidatePool.localSimilarMovies,
    feedbackSignals,
  );
  const unmentionedMovies = excludeMentionedLocalMovies(rememberedMovies, mentionedTitleKeys);
  const feedbackPreservedFallbackMovies = rankCandidates(
    unmentionedMovies.length > 0 ? unmentionedMovies : rememberedMovies,
  );
  if (feedbackPreservedFallbackMovies.length > 0) {
    logger.warn(
      {
        feedbackExcludedTitleCount: feedbackSignals.excludedTitleKeys.size,
        feedbackDownrankTitleCount: feedbackSignals.downrankTitleKeys.size,
        fallbackCount: feedbackPreservedFallbackMovies.length,
      },
      'No candidates left; relaxing softer avoids and mentioned titles while keeping genre avoids and feedback filters',
    );
  }

  return feedbackPreservedFallbackMovies;
}

async function rankAndEnrichRecommendation(input: {
  allPeopleData: PersonFormData[];
  emitStage: PipelineContext['emitStage'];
  feedbackSignals: FeedbackCandidateSignals;
  locale: Locale;
  similarMovies: EnhancedMovieMatch[];
  surviveRankingFailure: boolean;
}): Promise<EnrichedRecommendation> {
  await input.emitStage('ai-ranking');
  const responseMessage = await getRecommendation(
    input.similarMovies,
    input.allPeopleData,
    input.locale,
  ).catch((err: unknown) => {
    if (!input.surviveRankingFailure) throw err;
    // The candidates are already ranked, so a model outage should not lose the whole result.
    logger.warn({ err }, 'AI ranking failed; using the strongest candidate');
    return null;
  });
  const guardedRecommendation = resolveGuardedRecommendation(
    responseMessage,
    input.similarMovies,
    input.locale,
  );
  const shownMovies = getShownMovies(input.similarMovies, guardedRecommendation.movie);
  logGuardedRecommendation(guardedRecommendation, input.similarMovies, input.feedbackSignals);

  await input.emitStage('posters');
  const { posterURL } = await getMovieInfo(
    guardedRecommendation.title,
    input.locale,
    guardedRecommendation.movie.year,
    getGuardedMovieTMDBId(guardedRecommendation.movie),
  );

  logger.info('Enhancing similar movies with posters');
  const enhancedSimilarMovies = await enhanceSimilarMoviesWithPosters(shownMovies, input.locale);

  await input.emitStage('descriptions');
  logger.info('Generating personalized AI descriptions for each movie');
  const moviesWithDescriptions = await generateMovieDescriptions(
    enhancedSimilarMovies,
    input.allPeopleData,
    input.locale,
  );

  return {
    guardedRecommendation,
    moviesWithDescriptions,
    posterURL,
  };
}

/** The strongest candidates, always including the one the model picked from the longer list. */
function getShownMovies(
  rankedMovies: EnhancedMovieMatch[],
  mainMovie: EnhancedMovieMatch,
): EnhancedMovieMatch[] {
  const strongest = rankedMovies.slice(0, MAX_TOTAL_MOVIES);
  return strongest.includes(mainMovie) ? strongest : [...strongest.slice(0, -1), mainMovie];
}

function logGuardedRecommendation(
  guardedRecommendation: ReturnType<typeof resolveGuardedRecommendation>,
  similarMovies: EnhancedMovieMatch[],
  feedbackSignals: FeedbackCandidateSignals,
): void {
  if (!guardedRecommendation.replacedOutOfSetTitle) {
    logger.info(
      { recommendedTitle: guardedRecommendation.title },
      'OpenAI recommendation received',
    );
    return;
  }

  logger.warn(
    {
      requestedTitle: guardedRecommendation.requestedTitle,
      fallbackTitle: guardedRecommendation.title,
      candidateCount: similarMovies.length,
      feedbackExcludedMovieCount: feedbackSignals.excludedMovieKeys.size,
      feedbackExcludedTitleCount: feedbackSignals.excludedTitleKeys.size,
    },
    'OpenAI returned a movie outside filtered candidates; using strongest remaining candidate',
  );
}

function getGuardedMovieTMDBId(movie: EnhancedMovieMatch): number | undefined {
  return movie.tmdbId ?? (Number(movie.id) < 0 ? Math.abs(Number(movie.id)) : undefined);
}

function buildPipelineResponse(input: {
  candidatePool: CandidatePool;
  dbMovieCount: number | null;
  enrichedRecommendation: EnrichedRecommendation;
  experienceMode: RecommendationExperienceMode;
  sourceStrategy: RecommendationSourceStrategy;
}): ApiResponse {
  const { guardedRecommendation, moviesWithDescriptions, posterURL } = input.enrichedRecommendation;
  const recommendedMovie =
    moviesWithDescriptions.find((movie) => movie.id === guardedRecommendation.movie.id) ??
    findCandidateByRecommendedTitle(moviesWithDescriptions, guardedRecommendation.title);

  logger.info(
    { movieCount: moviesWithDescriptions.length },
    'Returning all movies in unified list',
  );

  const similarMovies = mapResponseSimilarMovies(moviesWithDescriptions, recommendedMovie);
  const candidateSourceDistribution = summarizeCandidateSources(similarMovies);

  logger.info({ candidateSourceDistribution }, 'Recommendation candidate source distribution');

  return {
    description: guardedRecommendation.description,
    title: guardedRecommendation.title,
    posterURL,
    movieDetails: recommendedMovie ? mapRecommendedMovieDetails(recommendedMovie) : undefined,
    similarMovies,
    candidateSourceDistribution,
    experienceMode: input.experienceMode,
    sourceStrategy: input.sourceStrategy,
    usedBroaderSearch: input.candidatePool.usedBroaderSearch,
    dbMovieCount: input.dbMovieCount ?? undefined,
  };
}

function mapResponseSimilarMovies(
  moviesWithDescriptions: EnrichedRecommendation['moviesWithDescriptions'],
  recommendedMovie: EnhancedMovieMatch | undefined,
): NonNullable<ApiResponse['similarMovies']> {
  return moviesWithDescriptions.map((movie) => ({
    id: Number(movie.id),
    tmdbId: movie.tmdbId ?? (Number(movie.id) < 0 ? Math.abs(Number(movie.id)) : null),
    name: movie.name,
    year: movie.year,
    similarity: toFiniteNumber(movie.similarity),
    age_rating: movie.age_rating,
    duration: movie.duration,
    score_rating: movie.score_rating,
    posterURL: movie.posterURL,
    aiDescription: movie.aiDescription,
    localizedName: movie.localizedName,
    metadataQualityScore: movie.metadataQualityScore,
    metadataQualityFlags: movie.metadataQualityFlags,
    originalLanguage: movie.originalLanguage,
    voteCount: movie.voteCount,
    popularity: movie.popularity,
    watchProviders: movie.watchProviders,
    isMainRecommendation: recommendedMovie ? movie.id === recommendedMovie.id : false,
    fromTMDB: Number(movie.id) < 0,
    source: getCandidateSource(movie),
  }));
}

function mapRecommendedMovieDetails(
  recommendedMovie: EnhancedMovieMatch,
): NonNullable<ApiResponse['movieDetails']> {
  return {
    year: recommendedMovie.year,
    age_rating: recommendedMovie.age_rating,
    duration: recommendedMovie.duration,
    score_rating: recommendedMovie.score_rating,
    similarity: toFiniteNumber(recommendedMovie.similarity),
  };
}

function toFiniteNumber(value: number): number {
  return Number.isFinite(value) ? value : 0;
}
