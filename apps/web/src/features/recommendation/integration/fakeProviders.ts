/**
 * Deterministic stand-ins for OpenAI and TMDB, used by the pipeline integration test.
 *
 * The embedder maps text onto a few film concepts, so similarity is explainable. It says nothing
 * about the quality of real embeddings. Like a real one, it does not understand negation:
 * "Avoid: horror" still moves the query towards horror.
 */
import type { FakeTMDBMovie } from './fixtures';

const EMBEDDING_DIMENSIONS = 3072;
const SHARED_BASELINE = 0.6;

const CONCEPTS: RegExp[] = [
  /\b(action|explosive|chase)\b/g,
  /\b(comedy|funny|hilarious|comic|light and fun)\b/g,
  /\b(drama|emotional|moving|thought-provoking)\b/g,
  /\b(sci-fi|space|future|robot)\b/g,
  /\b(thriller|gripping|tense|suspense|intense)\b/g,
  /\b(romance|romantic|love)\b/g,
  /\b(horror|haunted|terrifying|gore)\b/g,
  /\b(adventure|quest|journey)\b/g,
  /\b(animation|animated)\b/g,
  /\b(documentary|archival)\b/g,
  /\b(cozy|heartwarming|family|easy)\b/g,
  /\b(weird|surreal|strange)\b/g,
];

export function embedText(text: string): number[] {
  const normalized = text.toLowerCase();
  const vector = new Array<number>(EMBEDDING_DIMENSIONS).fill(0);
  CONCEPTS.forEach((pattern, index) => {
    vector[index] = Math.sqrt(normalized.match(pattern)?.length ?? 0);
  });
  vector[CONCEPTS.length] = SHARED_BASELINE;

  const length = Math.hypot(...vector);
  return vector.map((value) => value / length);
}

type ChatRequest = { messages: { role: string; content: string }[]; response_format?: unknown };

/** Picks the first supplied candidate by default, so the outcome depends on candidate selection. */
export function createFakeOpenAIClient({ pick = 'first' }: { pick?: 'first' | 'last' } = {}) {
  const rankingContexts: string[] = [];
  const client = {
    chat: {
      completions: {
        create: async (request: ChatRequest) => {
          const userMessage = request.messages.at(-1)?.content ?? '';
          if (!request.response_format) return { choices: [{ message: { content: '' } }] };

          const context = userMessage.split('\n\nViewer preferences:')[0];
          rankingContexts.push(context);
          const titles = Array.from(
            context.replace('Available movie context:\n', '').matchAll(/^(.+?) \(\d{4}\) \|/gm),
            (match) => match[1],
          );
          const title = titles.at(pick === 'first' ? 0 : -1);
          return {
            choices: [{ message: { content: JSON.stringify({ description: 'Picked.', title }) } }],
          };
        },
      },
    },
    embeddings: {
      create: async ({ input }: { input: string | string[] }) => ({
        data: [input].flat().map((text) => ({ embedding: embedText(text) })),
      }),
    },
  };
  return { client, rankingContexts };
}

const json = (body: unknown) =>
  new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });

/** Applies the same discover filters and sorting that TMDB documents. */
export function createFakeTMDBFetch(movies: FakeTMDBMovie[]) {
  const discoverQueries: URLSearchParams[] = [];
  const fakeFetch = async (input: string | URL | Request): Promise<Response> => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.pathname === '/3/discover/movie') {
      discoverQueries.push(url.searchParams);
      return json({ results: discover(movies, url.searchParams) });
    }

    const id = Number(/^\/3\/movie\/(\d+)$/.exec(url.pathname)?.[1]);
    const movie = movies.find((candidate) => candidate.id === id);
    if (movie) return json(toDetails(movie));
    return json({ results: [] });
  };
  return { discoverQueries, fetch: fakeFetch as typeof fetch };
}

function discover(movies: FakeTMDBMovie[], query: URLSearchParams) {
  const ids = (name: string) => (query.get(name) ?? '').split(/[|,]/).filter(Boolean).map(Number);
  const included = ids('with_genres');
  const excluded = ids('without_genres');
  const maxRuntime = Number(query.get('with_runtime.lte') ?? Infinity);
  const sortKey = query.get('sort_by') === 'vote_average.desc' ? 'vote_average' : 'popularity';

  return movies
    .filter((movie) => included.length === 0 || movie.genre_ids.some((id) => included.includes(id)))
    .filter((movie) => !movie.genre_ids.some((id) => excluded.includes(id)))
    .filter((movie) => movie.runtime <= maxRuntime)
    .filter((movie) => movie.release_date >= (query.get('primary_release_date.gte') ?? ''))
    .filter((movie) => movie.release_date <= (query.get('primary_release_date.lte') ?? '9999'))
    .toSorted((a, b) => b[sortKey] - a[sortKey])
    .slice(0, 20)
    .map(({ runtime: _runtime, ...movie }) => movie);
}

function toDetails(movie: FakeTMDBMovie) {
  return {
    ...movie,
    genres: movie.genre_ids.map((id) => ({ id, name: String(id) })),
    credits: { cast: [], crew: [] },
    keywords: { keywords: [] },
    release_dates: { results: [] },
    'watch/providers': { results: {} },
  };
}
