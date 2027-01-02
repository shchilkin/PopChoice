import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';

import pg from 'pg';

import { embedText } from './fakeProviders';
import { GENRE, LOCAL_MOVIES } from './fixtures';

const MIGRATIONS_DIR = path.resolve(import.meta.dirname, '../../../../../../db/init');

const serverUrl =
  process.env.E2E_DATABASE_URL ?? 'postgresql://popchoice_e2e@127.0.0.1:55432/popchoice_e2e';

export async function withClient<T>(
  url: string,
  run: (client: pg.Client) => Promise<T>,
): Promise<T> {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    return await run(client);
  } finally {
    await client.end();
  }
}

/** Creates a throwaway database with the real schema, so runs never touch other data. */
export async function createIntegrationDatabase() {
  const name = `popchoice_integration_${process.pid}_${Date.now()}`;
  await withClient(serverUrl, (client) => client.query(`CREATE DATABASE ${name}`));

  const url = new URL(serverUrl);
  url.pathname = `/${name}`;
  await withClient(url.toString(), async (client) => {
    await migrate(client);
    await seed(client);
  });

  return {
    url: url.toString(),
    drop: () =>
      withClient(serverUrl, (client) => client.query(`DROP DATABASE ${name} WITH (FORCE)`)),
  };
}

async function migrate(client: pg.Client) {
  const files = (await readdir(MIGRATIONS_DIR)).filter((file) => file.endsWith('.sql')).toSorted();
  for (const file of files) {
    await client.query(await readFile(path.join(MIGRATIONS_DIR, file), 'utf8'));
  }
}

async function seed(client: pg.Client) {
  for (const [name, tmdbId] of Object.entries(GENRE)) {
    await client.query('INSERT INTO catalog_genres (tmdb_id, name) VALUES ($1, $2)', [
      tmdbId,
      name,
    ]);
  }

  for (const movie of LOCAL_MOVIES) {
    await client.query(
      `WITH inserted AS (
         INSERT INTO movies (name, age_rating, description, duration, score_rating, year,
                             tmdb_id, original_language, metadata_quality_score, embedding)
         VALUES ($1, 'PG-13', $2, $3, 7.5, $4, $5, $6, 80, $7::vector)
         RETURNING id
       )
       INSERT INTO movie_genres (movie_id, genre_id)
       SELECT inserted.id, catalog_genres.id
       FROM inserted, catalog_genres
       WHERE catalog_genres.tmdb_id = ANY($8::int[])`,
      [
        movie.name,
        movie.description,
        movie.duration,
        movie.year,
        movie.tmdbId,
        movie.language,
        JSON.stringify(embedText(`${movie.name} ${movie.description}`)),
        movie.genres.map((genre) => GENRE[genre]),
      ],
    );
  }
}
