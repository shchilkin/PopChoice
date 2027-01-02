/**
 * Runs the real recommendation pipeline against real PostgreSQL + pgvector.
 * Only OpenAI and TMDB are replaced. Start the database with `npm run test:e2e:setup`.
 */
import { writeFile } from 'node:fs/promises';

import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { createIntegrationDatabase } from './integration/database';
import { createFakeOpenAIClient, createFakeTMDBFetch } from './integration/fakeProviders';
import { GENRE, LOCAL_MOVIES, SCENARIOS, TMDB_MOVIES } from './integration/fixtures';

import type { Scenario } from './integration/fixtures';
import type { ApiResponse } from './types';

const openAI = vi.hoisted(() => ({ client: undefined as unknown }));

vi.mock('@/clients/openaiClient', () => ({ getOpenAIClient: () => openAI.client }));
vi.mock('@/features/catalogMaintenance/jobs', () => ({
  enqueueCatalogSeedTMDBMovies: async ({ movies }: { movies: unknown[] }) => movies.length,
}));

type ShownMovie = { name: string; genres: number[]; runtime: number; language: string };

const CATALOG = new Map<number, ShownMovie>([
  ...LOCAL_MOVIES.map(
    (movie) =>
      [
        movie.tmdbId,
        {
          name: movie.name,
          genres: movie.genres.map((genre) => GENRE[genre]),
          runtime: movie.duration,
          language: movie.language ?? 'en',
        },
      ] as const,
  ),
  ...TMDB_MOVIES.map(
    (movie) =>
      [
        movie.id,
        {
          name: movie.title,
          genres: movie.genre_ids,
          runtime: movie.runtime,
          language: movie.original_language,
        },
      ] as const,
  ),
]);

const [THRILLER_FAN] = SCENARIOS[0].people;
const ANIMATION_FAN = {
  ...THRILLER_FAN,
  moodPreference: ['Animation'],
  tonePreference: 'Light and fun',
};

let database: Awaited<ReturnType<typeof createIntegrationDatabase>>;
let tmdb: ReturnType<typeof createFakeTMDBFetch>;
let rankingContexts: string[];
const report: Record<string, unknown>[] = [];

const poolQuery = vi.spyOn(pg.Pool.prototype, 'query');

beforeAll(async () => {
  database = await createIntegrationDatabase();
  vi.stubEnv('DATABASE_URL', database.url);
  vi.stubEnv('TMDB_API_KEY', 'fake-key');
});

beforeEach(() => {
  const fakeOpenAI = createFakeOpenAIClient();
  openAI.client = fakeOpenAI.client;
  rankingContexts = fakeOpenAI.rankingContexts;
  tmdb = createFakeTMDBFetch(TMDB_MOVIES);
  vi.stubGlobal('fetch', tmdb.fetch);
});

afterAll(async () => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  if (process.env.SCENARIO_REPORT) {
    await writeFile(process.env.SCENARIO_REPORT, JSON.stringify(report, null, 2));
  }
  const pools = new Set(poolQuery.mock.contexts as pg.Pool[]);
  await Promise.all(Array.from(pools, (pool) => pool.end()));
  await database?.drop();
});

async function recommend(
  scenario: Pick<Scenario, 'experienceMode' | 'people'>,
  surviveRankingFailure = false,
): Promise<ApiResponse> {
  const { runRecommendationPipeline } = await import('./pipeline');
  return runRecommendationPipeline(scenario.people, 'en', {
    experienceMode: scenario.experienceMode,
    surviveRankingFailure,
  });
}

function inspect(scenario: Scenario, response: ApiResponse) {
  const shown = (response.similarMovies ?? []).map((movie) => {
    const known = CATALOG.get(movie.tmdbId ?? 0);
    if (!known) throw new Error(`Unexpected movie in the result: ${movie.name}`);
    return known;
  });
  const wanted = new Set<number>(scenario.wanted.map((genre) => GENRE[genre]));
  const forbidden = new Set<number>((scenario.forbiddenGenres ?? []).map((genre) => GENRE[genre]));
  const violatesAvoid = (movie: ShownMovie) =>
    movie.genres.some((genre) => forbidden.has(genre)) ||
    movie.runtime > (scenario.maxRuntime ?? Infinity) ||
    Boolean(scenario.forbiddenLanguage?.(movie.language));

  return {
    shown: shown.map((movie) => movie.name),
    onTopic: shown.filter((movie) => movie.genres.some((genre) => wanted.has(genre))).length,
    avoidViolations: shown.filter(violatesAvoid).map((movie) => movie.name),
    tmdbCalls: tmdb.discoverQueries.length,
    rankedCandidates: rankingContexts[0]?.match(/\(\d{4}\) \|/g)?.length ?? 0,
  };
}

async function runSQL<T extends object>(sql: string, values: unknown[] = []): Promise<T[]> {
  const { withClient } = await import('./integration/database');
  return withClient(database.url, async (client) => (await client.query<T>(sql, values)).rows);
}

describe('recommendation pipeline with pgvector', () => {
  it.each(SCENARIOS)('$name', async (scenario) => {
    const result = inspect(scenario, await recommend(scenario));
    report.push({ name: scenario.name, ...result });

    expect(result.avoidViolations).toEqual([]);
    expect(result.shown.length).toBeGreaterThanOrEqual(3);
    expect(result.onTopic / result.shown.length).toBeGreaterThanOrEqual(0.5);
    expect(result.tmdbCalls).toBe(scenario.localIsEnough ? 0 : 1);
  });

  it('keeps the result when the ranking model is down', async () => {
    const { client } = createFakeOpenAIClient();
    client.chat.completions.create = async () => {
      throw new Error('OpenAI is down');
    };
    openAI.client = client;

    await expect(recommend(SCENARIOS[0])).rejects.toThrow('OpenAI is down');
    const response = await recommend(SCENARIOS[0], true);

    expect(response.similarMovies).toHaveLength(6);
    expect(response.title).toBe(response.similarMovies?.[0]?.name);
    expect(response.description).toContain('closest match to your answers');
  });

  it('never offers a weak catalog film to the model when good ones are enough', async () => {
    openAI.client = createFakeOpenAIClient({ pick: 'last' }).client;

    const response = await recommend(SCENARIOS[0]);

    expect(response.movieDetails?.similarity).toBeGreaterThanOrEqual(0.4);
  });

  it('checks avoids before cutting the TMDB list', async () => {
    const animated = TMDB_MOVIES.find((movie) => movie.title === 'The Tin Parade');
    if (!animated) throw new Error('Missing fixture');
    const films = (count: number, language: string, firstId: number) =>
      Array.from({ length: count }, (_, index) => ({
        ...animated,
        id: firstId + index,
        title: `${language} film ${index}`,
        original_language: language,
      }));
    tmdb = createFakeTMDBFetch([...films(13, 'ko', 500), ...films(7, 'en', 600)]);
    vi.stubGlobal('fetch', tmdb.fetch);

    const response = await recommend({
      experienceMode: 'normal-match',
      people: [{ ...ANIMATION_FAN, favoriteMovieWhy: 'Avoid: subtitles.' }],
    });

    const shown = response.similarMovies ?? [];
    expect(shown).toHaveLength(6);
    expect(shown.every((movie) => movie.name.startsWith('en film'))).toBe(true);
  });

  it('keeps TMDB films when their details are rate limited', async () => {
    const { fetch: workingFetch } = tmdb;
    vi.stubGlobal('fetch', async (input: string | URL | Request) =>
      /\/movie\/\d+/.test(String(input))
        ? new Response('{}', { status: 429, headers: { 'retry-after': '30' } })
        : workingFetch(input),
    );

    const response = await recommend({ experienceMode: 'normal-match', people: [ANIMATION_FAN] });

    expect(response.similarMovies?.some((movie) => movie.fromTMDB)).toBe(true);
  });

  it('relaxes the runtime avoid, but not the genre one, when nothing else is left', async () => {
    vi.stubGlobal('fetch', async () => new Response('{}', { status: 500 }));
    await runSQL('UPDATE movies SET duration = duration + 1000');
    try {
      const response = await recommend({
        experienceMode: 'normal-match',
        people: [{ ...THRILLER_FAN, favoriteMovieWhy: 'Avoid: long runtime, horror.' }],
      });
      const genres = (response.similarMovies ?? []).flatMap(
        (movie) => CATALOG.get(movie.tmdbId ?? 0)?.genres ?? [],
      );

      expect(genres).toContain(GENRE.thriller);
      expect(genres).not.toContain(GENRE.horror);
    } finally {
      await runSQL('UPDATE movies SET duration = duration - 1000');
    }
  });

  it('ranks more picks and leaves out films that were shown or avoided', async () => {
    const { runMorePicksPipeline } = await import('./morePicksPipeline');
    const quizData = { ...ANIMATION_FAN, favoriteMovieWhy: 'Avoid: horror.' };

    const all = await runMorePicksPipeline(quizData, [], 1, 'en');
    const rest = await runMorePicksPipeline(quizData, [all[0].id], 1, 'en', [all[1].name]);

    const names = rest.map((movie) => movie.name);
    expect(all.length).toBeGreaterThanOrEqual(3);
    expect(all.map((movie) => movie.similarity)).toEqual(
      all.map((movie) => movie.similarity).toSorted((a = 0, b = 0) => b - a),
    );
    expect(names).not.toContain(all[0].name);
    expect(names).not.toContain(all[1].name);
    for (const movie of [...all, ...rest]) {
      expect(CATALOG.get(-movie.id)?.genres).not.toContain(GENRE.horror);
    }
  });

  it('counts catalog films as shown when more picks are requested', async () => {
    const [{ id }] = await runSQL<{ id: string }>(
      `INSERT INTO recommendations (slug, quiz_data) VALUES ('shown', '[]') RETURNING id`,
    );
    await runSQL(
      `INSERT INTO recommendation_movies (recommendation_id, movie_id, position)
       SELECT $1, id, 0 FROM movies WHERE name = 'Two Tickets'`,
      [id],
    );
    const { getRecommendationShownMovies } = await import('@/lib/db/recommendations');

    await expect(getRecommendationShownMovies(id)).resolves.toEqual({
      excludeIds: [-11],
      excludeTitles: ['Two Tickets'],
    });
  });
});
