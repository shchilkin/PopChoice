import { GENRE_LABEL_TO_TMDB_ID } from '@/lib/tmdb';
import { getAvoidSignalsFromReason } from '@/utils/tasteSignals';

import type { EnhancedMovieMatch, PersonFormData } from './types';
import type { Locale } from '@/lib/locale';

const LONG_RUNTIME_MINUTES = 125;

/** Quiz "avoid" answers that can be checked against movie metadata. */
export type CandidateConstraints = {
  excludedGenreIds: ReadonlySet<number>;
  maxRuntime?: number;
  originalLanguage?: string;
};

/**
 * Anyone's avoid applies to the whole group. Answers without matching metadata, such as
 * "slow pacing", are left to the ranking model.
 */
export function getCandidateConstraints(
  people: Pick<PersonFormData, 'favoriteMovieWhy'>[],
  locale?: Locale,
): CandidateConstraints {
  const avoids = new Set(
    people.flatMap((person) => getAvoidSignalsFromReason(person.favoriteMovieWhy)).map(toKey),
  );
  const reasons = people.map((person) => toKey(person.favoriteMovieWhy ?? '')).join(' ');
  const avoidsHorror =
    avoids.has('horror') || avoids.has('gore') || /\b(no|avoid) (horror|gore)\b/.test(reasons);

  return {
    excludedGenreIds: new Set(avoidsHorror ? [GENRE_LABEL_TO_TMDB_ID.horror] : []),
    ...(avoids.has('long runtime') ? { maxRuntime: LONG_RUNTIME_MINUTES } : {}),
    // Dubbing is common in other locales, so original language only implies subtitles in English.
    ...(avoids.has('subtitles') && locale === 'en' ? { originalLanguage: 'en' } : {}),
  };
}

function toKey(value: string): string {
  return value.trim().toLocaleLowerCase('en-US');
}

/** Missing metadata is not treated as a violation: most seeded rows start without genres. */
export function meetsConstraints(
  movie: Pick<EnhancedMovieMatch, 'duration' | 'genreIds' | 'originalLanguage'>,
  constraints: CandidateConstraints,
): boolean {
  if (movie.genreIds?.some((id) => constraints.excludedGenreIds.has(id))) return false;
  if (constraints.maxRuntime && movie.duration > constraints.maxRuntime) return false;
  return !(
    constraints.originalLanguage &&
    movie.originalLanguage &&
    movie.originalLanguage !== constraints.originalLanguage
  );
}
