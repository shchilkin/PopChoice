import { getDbClient } from '@/clients/dbClient';
import { getOpenAIClient } from '@/clients/openaiClient';
import { MovieService } from '@/integrations/tmdb';
import { LOCALE_LANGUAGE, LOCALE_TO_TMDB_LANG, type Locale } from '@/lib/locale';
import logger from '@/lib/logger';
import { recordOpenAIProviderError } from '@/lib/metrics';
import { MODELS } from '@/lib/models';
import { OPENAI_TIMEOUTS_MS, openAIRequestOptions } from '@/lib/openaiTimeout';

import { getLocalCandidateSource } from './candidateSources';
import { LOCAL_CANDIDATE_LIMIT, LOCAL_VECTOR_MATCH_THRESHOLD } from './config';
import { combineAllPeopleDataToString } from './embedding';
import { recommendationResponseJsonSchema, recommendationResponseSchema } from './types';

import type { EnhancedMovieMatch, PersonFormData } from './types';

// ---------------------------------------------------------------------------
// Locale helpers
// ---------------------------------------------------------------------------

const recommendationResponseFormat = {
  type: 'json_schema' as const,
  json_schema: {
    name: 'recommendationAPIRequestEvent',
    strict: true,
    schema: recommendationResponseJsonSchema,
  },
};

const buildPrompt = (locale: Locale) => {
  const language = LOCALE_LANGUAGE[locale] ?? 'English';
  return `You are PopChoice, a friendly and enthusiastic movie expert who loves helping people discover the perfect film for their mood and situation. 
You will receive two pieces of information: 
1. Context about available movies (including their plots, ratings, and vibes).
2. User preferences (either from a single person or a group of people).

Your job is to recommend the single most suitable movie in a short, engaging, and human-like way. 

For single person:
- Start with a warm greeting or a fun comment.
- Clearly state your top recommendation and why it fits their preferences.

For multiple people:
- Start with a fun comment about finding a movie for the group.
- Analyze the common themes and preferences across all group members.
- Recommend a movie that best satisfies the group's combined preferences, not just the strongest single person's taste.
- If participant names are provided, mention at least two people by name and explain the compromise.
- If tastes conflict, name the bridge: tone, genre, era, actor, pacing, or mood.

- Mention a couple of relevant details about the movie (genre, mood, why it's a good fit).
- Do not suggest alternatives. Only provide one best match.
- If you're unsure, say "Sorry, I don't know the answer," and encourage them to try again.

Keep your tone upbeat, conversational, and helpful. Avoid making up facts or recommending movies not in the context.
IMPORTANT: Write all description and explanation text in ${language}. Do not use any other language.
IMPORTANT: The "title" field must be returned exactly as it appears in the provided movie context. Do not translate, transliterate, rephrase, or normalize the title.
`;
};

const movieService = new MovieService();

const MAX_LOCAL_METADATA_QUALITY_BOOST = 0.02;
const LOW_LOCAL_METADATA_QUALITY_PENALTY = 0.02;

type LocalMatchRow = EnhancedMovieMatch & {
  tmdb_id?: number | null;
  tmdb_match_source?: string | null;
  original_language?: string | null;
  vote_count?: number | null;
  popularity?: number | null;
  metadata_quality_score?: number | null;
  metadata_quality_flags?: unknown;
  genre_ids?: number[] | null;
};

function normalizeMetadataQualityFlags(flags: unknown): string[] | undefined {
  if (!Array.isArray(flags)) {
    return undefined;
  }

  return flags.filter((flag): flag is string => typeof flag === 'string');
}

function adjustLocalSimilarityForMetadata(movie: LocalMatchRow): number {
  const score =
    typeof movie.metadata_quality_score === 'number' &&
    Number.isFinite(movie.metadata_quality_score)
      ? Math.max(0, Math.min(100, movie.metadata_quality_score))
      : null;
  const base = Number.isFinite(movie.similarity) ? movie.similarity : 0;

  if (score === null) {
    return Number((base - LOW_LOCAL_METADATA_QUALITY_PENALTY).toFixed(6));
  }

  if (score < 50) {
    return Number((base - LOW_LOCAL_METADATA_QUALITY_PENALTY).toFixed(6));
  }

  return Number((base + (score / 100) * MAX_LOCAL_METADATA_QUALITY_BOOST).toFixed(6));
}

// ---------------------------------------------------------------------------
// Vector DB search
// ---------------------------------------------------------------------------

async function findNearestMatch(embedding: number[]): Promise<EnhancedMovieMatch[] | null> {
  const db = getDbClient();
  const { error, data } = await db.rpc('match_movies', {
    query_embedding: embedding,
    match_threshold: LOCAL_VECTOR_MATCH_THRESHOLD,
    match_count: LOCAL_CANDIDATE_LIMIT,
  });

  if (error) {
    logger.error({ err: error }, 'Error finding nearest match');
    return null;
  }

  if (!data || data.length === 0) {
    logger.warn('No movies found matching the criteria');
    return null;
  }

  return (data as LocalMatchRow[])
    .map(toEnhancedLocalMatch)
    .sort((a, b) => b.similarity - a.similarity);
}

function toEnhancedLocalMatch(movie: LocalMatchRow): EnhancedMovieMatch {
  return {
    ...movie,
    genreIds: movie.genre_ids ?? undefined,
    metadataQualityFlags: getLocalMetadataQualityFlags(movie),
    metadataQualityScore: getLocalMetadataQualityScore(movie),
    originalLanguage: getLocalOriginalLanguage(movie),
    popularity: getLocalPopularity(movie),
    similarity: adjustLocalSimilarityForMetadata(movie),
    source: getLocalCandidateSource(movie.tmdb_match_source),
    tmdbId: getLocalTMDBId(movie),
    tmdbMatchSource: getLocalTMDBMatchSource(movie),
    voteCount: getLocalVoteCount(movie),
  };
}

function getLocalMetadataQualityFlags(movie: LocalMatchRow) {
  return (
    normalizeMetadataQualityFlags(movie.metadata_quality_flags) ?? movie.metadataQualityFlags ?? []
  );
}

function getLocalMetadataQualityScore(movie: LocalMatchRow) {
  return movie.metadata_quality_score ?? movie.metadataQualityScore ?? 0;
}

function getLocalOriginalLanguage(movie: LocalMatchRow) {
  return movie.original_language ?? movie.originalLanguage ?? null;
}

function getLocalPopularity(movie: LocalMatchRow) {
  return movie.popularity ?? movie.popularity ?? null;
}

function getLocalTMDBId(movie: LocalMatchRow) {
  return movie.tmdb_id ?? movie.tmdbId ?? null;
}

function getLocalTMDBMatchSource(movie: LocalMatchRow) {
  return movie.tmdb_match_source ?? movie.tmdbMatchSource ?? null;
}

function getLocalVoteCount(movie: LocalMatchRow) {
  return movie.vote_count ?? movie.voteCount ?? null;
}

/** Find similar movies in the local vector store. Returns an empty array if none found or DB unavailable. */
export async function getSimilarMovies(embedding: number[]): Promise<EnhancedMovieMatch[]> {
  try {
    const similarMovies = await findNearestMatch(embedding);
    const result = similarMovies ?? [];
    logger.info({ count: result.length }, 'Local similar movies found');
    if (result.some((movie) => movie.genreIds === undefined)) {
      logger.warn('match_movies() has no genre_ids; horror and gore avoids are not applied');
    }
    return result;
  } catch (error) {
    logger.warn({ err: error }, 'Failed to search for similar movies in local DB');
    return [];
  }
}

// ---------------------------------------------------------------------------
// OpenAI recommendation
// ---------------------------------------------------------------------------

/** Ask OpenAI to pick the single best movie from the candidates. */
export async function getRecommendation(
  similarMovies: EnhancedMovieMatch[],
  userPreferences: PersonFormData[],
  locale: Locale,
) {
  try {
    // Convert enhanced movie data to formatted string for AI consumption
    const moviesContext = similarMovies.map((movie) => movie.content).join('\n\n');
    const userPreferencesContext = combineAllPeopleDataToString(userPreferences);

    const recommendation = await getOpenAIClient().chat.completions.create(
      {
        model: MODELS.RECOMMENDATION,
        messages: [
          { role: 'system', content: buildPrompt(locale) },
          {
            role: 'user',
            content: `Available movie context:\n${moviesContext}\n\nViewer preferences:\n${userPreferencesContext}`,
          },
        ],
        response_format: recommendationResponseFormat,
      },
      openAIRequestOptions(OPENAI_TIMEOUTS_MS.recommendation),
    );
    if (!recommendation.choices[0].message.content) {
      throw new Error('No output text from OpenAI.');
    }
    return recommendationResponseSchema.parse(
      JSON.parse(recommendation.choices[0].message.content),
    );
  } catch (error) {
    recordOpenAIProviderError('ranking', error);
    throw new Error(`Failed to get recommendation from OpenAI: ${error}`);
  }
}

// ---------------------------------------------------------------------------
// AI descriptions
// ---------------------------------------------------------------------------

/** Generate a short personalized AI description for each movie in `movies`. */
export async function generateMovieDescriptions(
  movies: (EnhancedMovieMatch & {
    posterURL?: string;
    localizedName?: string;
    localizedOverview?: string;
  })[],
  userPreferences: PersonFormData[],
  locale: Locale,
): Promise<
  (EnhancedMovieMatch & {
    posterURL?: string;
    localizedName?: string;
    localizedOverview?: string;
    aiDescription?: string;
  })[]
> {
  logger.info({ count: movies.length }, 'Generating AI descriptions for movies');

  const language = LOCALE_LANGUAGE[locale] ?? 'English';
  // Create a prompt specifically for individual movie descriptions
  const descriptionPrompt = `CRITICAL: Your entire response MUST be written in ${language} only. Never use English or any other language unless ${language} is English.

You are PopChoice, a movie expert creating personalized movie descriptions. Write a brief, engaging description (2-3 sentences) that:

1. Explains why this movie would appeal to the user based on their preferences
2. Highlights the most compelling aspects of the film
3. Uses an enthusiastic, conversational tone
4. Avoids spoilers but creates excitement

User preferences context: ${combineAllPeopleDataToString(userPreferences)}

Respond in ${language} only.`;

  const enhancedMovies: (EnhancedMovieMatch & {
    posterURL?: string;
    localizedName?: string;
    localizedOverview?: string;
    aiDescription?: string;
  })[] = [];

  // Process descriptions serially in batches of 2 to avoid rate-limit bursts.
  // gpt-5.4-mini has per-minute request limits; 6 simultaneous calls can exceed them.
  const BATCH_SIZE = 2;
  for (let i = 0; i < movies.length; i += BATCH_SIZE) {
    const batch = movies.slice(i, i + BATCH_SIZE);
    const batchResults = await Promise.all(
      batch.map(async (movie) => {
        try {
          const movieContext = `Movie: ${movie.name} (${movie.year})
Rating: ${movie.age_rating} | Duration: ${movie.duration}min | Score: ${movie.score_rating}/10
Plot: ${movie.description}

Remember: respond in ${language} only.`;

          const descriptionResponse = await getOpenAIClient().chat.completions.create(
            {
              model: MODELS.MINI,
              messages: [
                { role: 'system', content: descriptionPrompt },
                { role: 'user', content: movieContext },
              ],
              max_completion_tokens: 150,
            },
            openAIRequestOptions(OPENAI_TIMEOUTS_MS.description),
          );

          const aiDescription =
            descriptionResponse.choices[0]?.message?.content?.trim() || movie.description;

          return { ...movie, aiDescription };
        } catch (error) {
          recordOpenAIProviderError('description', error);
          const isRateLimit =
            typeof error === 'object' &&
            error !== null &&
            'status' in error &&
            (error as { status?: number }).status === 429;
          if (isRateLimit) {
            logger.warn(
              { movieTitle: movie.name },
              'OpenAI rate limit hit while generating description, using movie plot as fallback',
            );
          } else {
            logger.warn(
              { err: error, movieTitle: movie.name },
              'Failed to generate AI description for movie',
            );
          }
          // Use the localized TMDB overview fetched earlier (free, no extra API call).
          // This ensures non-English users see a description in their language even when OpenAI is unavailable.
          const fallback = movie.localizedOverview || movie.description;
          return { ...movie, aiDescription: fallback };
        }
      }),
    );
    enhancedMovies.push(...batchResults);

    // Small pause between batches to stay within rate limits
    if (i + BATCH_SIZE < movies.length) {
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  }

  return enhancedMovies;
}

// ---------------------------------------------------------------------------
// Poster & localization lookups
// ---------------------------------------------------------------------------

/**
 * Get poster URL and optional localized name/overview for a movie.
 * For TMDB-sourced movies (negative ID), does a direct ID lookup — no title search needed.
 */
export async function getMovieInfo(
  movieTitle: string,
  locale: Locale,
  year?: number,
  tmdbId?: number, // When provided (TMDB-sourced movies), skips title search entirely
): Promise<{ posterURL?: string; localizedName?: string; localizedOverview?: string }> {
  try {
    // Direct ID lookup is 100% accurate — use it whenever we know the TMDB ID
    const enDetails = tmdbId
      ? await movieService.getMovieById(tmdbId)
      : await movieService.getMovieByTitle(movieTitle, year);
    if (!enDetails) {
      logger.warn({ movieTitle }, 'No movie found with title');
      return {};
    }
    const enPosterURL = movieService.getPosterURL(enDetails.poster_path, 'w500');

    if (locale === 'en') return { posterURL: enPosterURL };

    const tmdbLocale = LOCALE_TO_TMDB_LANG[locale] ?? 'en-US';
    const localized = await movieService.getLocalizedMovieInfo(enDetails.id, tmdbLocale);

    const posterURL = localized?.poster_path
      ? movieService.getPosterURL(localized.poster_path, 'w500')
      : enPosterURL;
    // Only surface a localized name when TMDB actually has a different translation
    const localizedName =
      localized?.title && localized.title !== enDetails.title ? localized.title : undefined;
    // Localized overview from TMDB — used as fallback description if OpenAI fails
    const localizedOverview = localized?.overview || undefined;

    return { posterURL, localizedName, localizedOverview };
  } catch (error) {
    logger.warn(
      { err: error, movieTitle, locale },
      'Error fetching movie by title, returning empty',
    );
    return {};
  }
}

/** Batch-fetch poster URLs and localized info for all similar movies. */
export async function enhanceSimilarMoviesWithPosters(
  similarMovies: EnhancedMovieMatch[],
  locale: Locale,
  batchSize: number = 3,
): Promise<
  (EnhancedMovieMatch & {
    posterURL?: string;
    localizedName?: string;
    localizedOverview?: string;
  })[]
> {
  const enhancedMovies: (EnhancedMovieMatch & {
    posterURL?: string;
    localizedName?: string;
    localizedOverview?: string;
  })[] = [];

  // Process movies in batches to avoid overwhelming the TMDB API
  for (let i = 0; i < similarMovies.length; i += batchSize) {
    const batch = similarMovies.slice(i, i + batchSize);

    const batchPromises = batch.map(async (movie) => {
      // TMDB-sourced movies already carry a poster URL — skip the redundant re-query.
      // localizedName is not applicable for TMDB-sourced movies (title is already the TMDB title).
      if (movie.posterURL) {
        return movie;
      }
      try {
        const tmdbId = movie.tmdbId ?? (movie.id < 0 ? -movie.id : undefined);
        const { posterURL, localizedName, localizedOverview } = await getMovieInfo(
          movie.name,
          locale,
          movie.year,
          tmdbId,
        );
        return { ...movie, posterURL, localizedName, localizedOverview };
      } catch (error) {
        logger.warn({ err: error, movieTitle: movie.name }, 'Failed to fetch poster for movie');
        return {
          ...movie,
          posterURL: undefined,
          localizedName: undefined,
          localizedOverview: undefined,
        };
      }
    });

    const batchResults = await Promise.all(batchPromises);
    enhancedMovies.push(...batchResults);

    // Small delay between batches to be respectful to the API
    if (i + batchSize < similarMovies.length) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }

  return enhancedMovies;
}
