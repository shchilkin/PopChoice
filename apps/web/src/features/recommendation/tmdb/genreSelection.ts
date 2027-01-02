import { GENRE_LABEL_TO_TMDB_ID, normalizeGenreLabel } from '@/lib/tmdb';

const MAX_DISCOVER_LABELS = 3;

/** Fast Pick asks for a mood, while TMDB discover filters by genre. */
const MOOD_TO_TMDB_GENRE_IDS: Record<string, number[]> = {
  easy: [35, 10751, 12],
  funny: [35],
  gripping: [53, 80, 9648],
  emotional: [18, 10749],
  weird: [14, 878],
  cozy: [10751, 35, 10749],
  dark: [53, 80, 18],
};

function toGenreIds(label: string): number[] {
  const key = normalizeGenreLabel(label);
  const genreId = GENRE_LABEL_TO_TMDB_ID[key];
  return genreId === undefined ? (MOOD_TO_TMDB_GENRE_IDS[key] ?? []) : [genreId];
}

/** Genre ids for the most requested genres or moods, without repeats or excluded genres. */
export function getTopTMDBGenreIds(
  moodPreferences: string[],
  options: { withoutGenreIds?: ReadonlySet<number> } = {},
): number[] {
  const labelCounts = new Map<string, number>();
  for (const mood of moodPreferences) labelCounts.set(mood, (labelCounts.get(mood) ?? 0) + 1);

  const genreIds = Array.from(labelCounts.entries())
    .toSorted(([, a], [, b]) => b - a)
    .slice(0, MAX_DISCOVER_LABELS)
    .flatMap(([label]) => toGenreIds(label));

  return Array.from(new Set(genreIds)).filter((id) => !options.withoutGenreIds?.has(id));
}
