import z from 'zod';

export const morePicksPersonFormDataSchema = z.object({
  favoriteMovie: z.string().max(200),
  favoriteMovieWhy: z.string().max(300).optional(),
  newVsClassic: z.string().min(1).max(100),
  moodPreference: z.array(z.string().max(100)).min(1).max(10),
  tonePreference: z.string().min(1).max(100),
});

export type MorePicksPersonFormData = z.infer<typeof morePicksPersonFormDataSchema>;
