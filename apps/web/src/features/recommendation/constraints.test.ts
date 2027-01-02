import { describe, expect, it } from 'vitest';

import { GENRE_LABEL_TO_TMDB_ID } from '@/lib/tmdb';

import { getCandidateConstraints, meetsConstraints } from './constraints';

const { horror, thriller } = GENRE_LABEL_TO_TMDB_ID;
const movie = { duration: 110, genreIds: [thriller], originalLanguage: 'en' };

describe('candidate constraints', () => {
  it('reads every listed avoid, not only the first one', () => {
    const constraints = getCandidateConstraints(
      [{ favoriteMovieWhy: 'Avoid: subtitles, long runtime, horror.' }],
      'en',
    );

    expect(constraints).toEqual({
      excludedGenreIds: new Set([horror]),
      maxRuntime: 125,
      originalLanguage: 'en',
    });
  });

  it('keeps avoids when the 300 character limit cut the closing period', () => {
    const constraints = getCandidateConstraints([
      { favoriteMovieWhy: 'Avoid: gore, long runtime' },
    ]);

    expect(constraints.maxRuntime).toBe(125);
    expect(constraints.excludedGenreIds).toContain(horror);
  });

  it('applies one participant avoid to the whole group', () => {
    const constraints = getCandidateConstraints([{}, { favoriteMovieWhy: 'Avoid: horror.' }]);

    expect(meetsConstraints({ ...movie, genreIds: [thriller, horror] }, constraints)).toBe(false);
    expect(meetsConstraints(movie, constraints)).toBe(true);
  });

  it('does not read a mood or a favourite as an avoid', () => {
    const constraints = getCandidateConstraints([{ favoriteMovieWhy: 'I love horror.' }]);

    expect(constraints.excludedGenreIds.size).toBe(0);
  });

  it('only links original language to subtitles for the English locale', () => {
    const people = [{ favoriteMovieWhy: 'Avoid: subtitles.' }];
    const french = { ...movie, originalLanguage: 'fr' };

    expect(meetsConstraints(french, getCandidateConstraints(people, 'en'))).toBe(false);
    expect(meetsConstraints(french, getCandidateConstraints(people, 'ru'))).toBe(true);
  });

  it('keeps films with unknown metadata', () => {
    const constraints = getCandidateConstraints(
      [{ favoriteMovieWhy: 'Avoid: horror, long runtime, subtitles.' }],
      'en',
    );

    expect(meetsConstraints({ duration: 0 }, constraints)).toBe(true);
  });
});
