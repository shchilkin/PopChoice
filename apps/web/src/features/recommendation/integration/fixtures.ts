import type { PersonFormData, RecommendationExperienceMode } from '../types';

export const GENRE = {
  action: 28,
  adventure: 12,
  animation: 16,
  comedy: 35,
  crime: 80,
  documentary: 99,
  drama: 18,
  family: 10751,
  fantasy: 14,
  horror: 27,
  romance: 10749,
  scifi: 878,
  thriller: 53,
} as const;

type Genre = keyof typeof GENRE;

export type LocalMovie = {
  name: string;
  year: number;
  duration: number;
  genres: Genre[];
  description: string;
  tmdbId: number;
  language?: string;
};

export type FakeTMDBMovie = {
  id: number;
  title: string;
  overview: string;
  release_date: string;
  vote_average: number;
  vote_count: number;
  popularity: number;
  original_language: string;
  genre_ids: number[];
  poster_path: string;
  runtime: number;
};

const local = (
  tmdbId: number,
  name: string,
  year: number,
  duration: number,
  genres: Genre[],
  description: string,
  language = 'en',
): LocalMovie => ({ tmdbId, name, year, duration, genres, description, language });

/** Strong on thrillers and dramas, thin on comedy and animation. */
export const LOCAL_MOVIES: LocalMovie[] = [
  local(
    1,
    'The Silent Hour',
    2001,
    118,
    ['thriller'],
    'A tense, gripping thriller full of suspense.',
  ),
  local(
    2,
    'Cold Harbor',
    2012,
    109,
    ['thriller', 'crime'],
    'A gripping thriller about a tense stakeout.',
  ),
  local(3, 'Night Ledger', 1998, 121, ['thriller'], 'Intense suspense thriller in a bank.'),
  local(
    4,
    'The Long Siege',
    2009,
    178,
    ['thriller', 'action'],
    'A gripping, tense, intense thriller siege.',
  ),
  local(
    5,
    'Hollow House',
    2016,
    101,
    ['horror', 'thriller'],
    'A gripping, intense horror thriller in a haunted house.',
  ),
  local(6, 'Red Cellar', 2019, 95, ['horror'], 'Terrifying haunted horror with gore.'),
  local(7, 'Paper Boats', 2005, 112, ['drama'], 'A moving, emotional drama between two brothers.'),
  local(
    8,
    'The Last Orchard',
    2018,
    126,
    ['drama'],
    'An emotional, thought-provoking drama on a farm.',
  ),
  local(
    9,
    'Winter Letters',
    1994,
    117,
    ['drama', 'romance'],
    'A moving drama and a quiet love story.',
  ),
  local(
    10,
    'Empire of Salt',
    1985,
    201,
    ['drama'],
    'A moving, emotional, thought-provoking drama epic.',
  ),
  local(11, 'Two Tickets', 2014, 98, ['comedy', 'romance'], 'A funny romantic comedy on a train.'),
  local(12, 'Orbit Nine', 2013, 124, ['scifi'], 'A sci-fi story about space and the future.'),
  local(13, 'Glass Robot', 2021, 108, ['scifi', 'drama'], 'A robot sci-fi drama about the future.'),
  local(14, 'Deep Signal', 2007, 169, ['scifi'], 'A slow space sci-fi journey.'),
  local(15, 'Sous la pluie', 2011, 104, ['drama'], 'A moving, emotional drama in Lyon.', 'fr'),
  local(
    16,
    'River Run',
    2003,
    111,
    ['adventure', 'action'],
    'An adventure quest with an explosive chase.',
  ),
  local(17, 'Corridor B', 2015, 99, ['thriller'], 'Tense suspense thriller in a hospital.'),
  local(
    18,
    'The Witness Box',
    2000,
    115,
    ['thriller', 'drama'],
    'A gripping courtroom thriller and drama.',
  ),
];

const tmdb = (
  id: number,
  title: string,
  year: number,
  popularity: number,
  runtime: number,
  genres: Genre[],
  overview: string,
): FakeTMDBMovie => ({
  id,
  title,
  overview,
  release_date: `${year}-06-01`,
  vote_average: 6 + (id % 20) / 10,
  vote_count: 2000,
  popularity,
  original_language: 'en',
  genre_ids: genres.map((genre) => GENRE[genre]),
  poster_path: `/${id}.jpg`,
  runtime,
});

/** The most popular films are loud blockbusters, as in the real popularity ranking. */
export const TMDB_MOVIES: FakeTMDBMovie[] = [
  tmdb(101, 'Titan Impact 4', 2026, 990, 141, ['action'], 'An explosive action chase.'),
  tmdb(102, 'The Crypt Returns', 2026, 960, 99, ['horror'], 'A terrifying haunted horror.'),
  tmdb(103, 'Star Legion', 2025, 940, 152, ['scifi', 'action'], 'Explosive action in space.'),
  tmdb(104, 'Blood Exit', 2026, 920, 97, ['thriller', 'horror'], 'Gore and a terrifying chase.'),
  tmdb(
    105,
    'Steel Code',
    2025,
    900,
    131,
    ['action', 'thriller'],
    'An explosive chase, tense action.',
  ),
  tmdb(106, 'Dune Raiders', 2024, 880, 155, ['adventure', 'action'], 'An explosive action quest.'),
  tmdb(107, 'Loud Neighbors', 2025, 700, 102, ['comedy'], 'A comedy with an explosive chase.'),
  tmdb(108, 'Office Ghosts', 2024, 690, 96, ['comedy', 'horror'], 'A funny haunted horror comedy.'),
  tmdb(109, 'Agent Dad', 2025, 680, 128, ['comedy', 'action'], 'Explosive action comedy.'),
  tmdb(110, 'Heist Week', 2025, 670, 117, ['comedy', 'crime'], 'A chase comedy.'),
  tmdb(
    111,
    'Monster Truck Summer',
    2024,
    660,
    101,
    ['comedy', 'action'],
    'Explosive chase comedy.',
  ),
  tmdb(112, 'Bad Landlords', 2023, 650, 94, ['comedy'], 'A comedy about rent.'),
  tmdb(
    113,
    'The Pie Shop',
    2019,
    320,
    97,
    ['comedy', 'family'],
    'A cozy, heartwarming, funny family comedy.',
  ),
  tmdb(
    114,
    'Grandma Goes Viral',
    2022,
    310,
    93,
    ['comedy', 'family'],
    'A hilarious, funny, heartwarming comedy.',
  ),
  tmdb(
    115,
    'Best Worst Wedding',
    2018,
    300,
    104,
    ['comedy', 'romance'],
    'A funny, romantic, hilarious comedy.',
  ),
  tmdb(
    116,
    'Lighthouse Bakery',
    2016,
    290,
    99,
    ['family', 'drama'],
    'A cozy, heartwarming family story.',
  ),
  tmdb(
    117,
    'Cloud Painter',
    2020,
    280,
    92,
    ['animation', 'family'],
    'An animated, heartwarming family quest.',
  ),
  tmdb(
    118,
    'Fox and Lantern',
    2017,
    270,
    88,
    ['animation', 'adventure'],
    'An animated adventure quest.',
  ),
  tmdb(119, 'The Tin Parade', 2015, 260, 95, ['animation'], 'A funny animated parade.'),
  tmdb(120, 'Little Comet', 2021, 250, 90, ['animation', 'scifi'], 'An animated journey in space.'),
  tmdb(121, 'Ink and Snow', 1999, 240, 86, ['animation'], 'A moving animated story.'),
  tmdb(122, 'Paper Kingdom', 1996, 230, 84, ['animation', 'fantasy'], 'An animated quest.'),
  tmdb(
    123,
    'The Upside Town',
    2014,
    220,
    107,
    ['fantasy', 'scifi'],
    'A weird, surreal, strange town.',
  ),
  tmdb(
    124,
    'Clockwork Aunt',
    2012,
    210,
    103,
    ['fantasy', 'comedy'],
    'A weird, strange, funny comedy.',
  ),
  tmdb(125, 'Keeper of Bees', 2013, 200, 94, ['documentary'], 'An archival documentary.'),
  tmdb(126, 'Ten Miles Down', 2018, 190, 91, ['documentary'], 'A tense documentary journey.'),
  tmdb(127, 'After the Flood', 2011, 180, 98, ['documentary'], 'A moving archival documentary.'),
  tmdb(
    128,
    'Slow Sunday',
    2010,
    170,
    171,
    ['comedy', 'family'],
    'A cozy, funny, heartwarming family comedy.',
  ),
  tmdb(129, 'The Cheese Trial', 2009, 160, 95, ['comedy'], 'A hilarious, comic, funny comedy.'),
  tmdb(
    130,
    'Second Spring',
    2008,
    150,
    106,
    ['romance', 'comedy'],
    'A funny, romantic love comedy.',
  ),
];

const base: PersonFormData = {
  favoriteMovie: '',
  newVsClassic: 'Both new and classic',
  moodPreference: ['Thriller'],
  tonePreference: 'Balanced',
};

const fast = (moods: string[], tone: string, avoid = ''): PersonFormData => ({
  ...base,
  favoriteMovieWhy: [
    `Fast Pick intent: ${moods.join(', ')}.`,
    avoid ? `Avoid: ${avoid}.` : 'No hard avoids.',
    'Discovery appetite: Balanced discovery.',
  ].join(' '),
  moodPreference: moods,
  tonePreference: tone,
});

export type Scenario = {
  name: string;
  experienceMode: RecommendationExperienceMode;
  people: PersonFormData[];
  /** A shown film is on topic when it has at least one of these genres. */
  wanted: Genre[];
  forbiddenGenres?: Genre[];
  maxRuntime?: number;
  forbiddenLanguage?: (language: string) => boolean;
  /** Whether the local catalog already holds enough good matches. */
  localIsEnough: boolean;
};

export const SCENARIOS: Scenario[] = [
  {
    name: 'solo, Normal: thriller, catalog is strong',
    experienceMode: 'normal-match',
    people: [{ ...base, tonePreference: 'Dark and intense' }],
    wanted: ['thriller'],
    localIsEnough: true,
  },
  {
    name: 'solo, Normal: drama, catalog is strong',
    experienceMode: 'normal-match',
    people: [
      { ...base, moodPreference: ['Drama'], tonePreference: 'Serious and thought-provoking' },
    ],
    wanted: ['drama'],
    localIsEnough: true,
  },
  {
    name: 'solo, Normal: thriller without horror',
    experienceMode: 'normal-match',
    people: [{ ...base, favoriteMovieWhy: 'Avoid: horror.' }],
    wanted: ['thriller'],
    forbiddenGenres: ['horror'],
    localIsEnough: true,
  },
  {
    name: 'solo, Normal: animation, catalog has none',
    experienceMode: 'normal-match',
    people: [{ ...base, moodPreference: ['Animation'], tonePreference: 'Light and fun' }],
    wanted: ['animation'],
    localIsEnough: false,
  },
  {
    name: 'solo, Normal: documentary, catalog has none',
    experienceMode: 'normal-match',
    people: [{ ...base, moodPreference: ['Documentary'] }],
    wanted: ['documentary'],
    localIsEnough: false,
  },
  {
    name: 'solo, Fast: funny',
    experienceMode: 'fast-pick',
    people: [fast(['Funny'], 'Light and fun')],
    wanted: ['comedy'],
    localIsEnough: false,
  },
  {
    name: 'solo, Fast: cozy, no subtitles or horror',
    experienceMode: 'fast-pick',
    people: [fast(['Cozy'], 'Light and fun', 'subtitles, horror')],
    wanted: ['comedy', 'family', 'romance', 'animation'],
    forbiddenGenres: ['horror'],
    forbiddenLanguage: (language) => language !== 'en',
    localIsEnough: false,
  },
  {
    name: 'solo, Fast: gripping, nothing long',
    experienceMode: 'fast-pick',
    people: [fast(['Gripping'], 'Dark and intense', 'long runtime')],
    wanted: ['thriller', 'crime'],
    maxRuntime: 125,
    localIsEnough: true,
  },
  {
    name: 'solo, Fast: emotional, nothing long, no subtitles',
    experienceMode: 'fast-pick',
    people: [fast(['Emotional'], 'Serious and thought-provoking', 'subtitles, long runtime')],
    wanted: ['drama', 'romance'],
    maxRuntime: 125,
    forbiddenLanguage: (language) => language !== 'en',
    localIsEnough: false,
  },
  {
    name: 'solo, Fast: weird',
    experienceMode: 'fast-pick',
    people: [fast(['Weird'], 'Balanced')],
    wanted: ['fantasy', 'scifi'],
    localIsEnough: false,
  },
  {
    name: 'duo, Fast: gripping + gripping, one avoids gore',
    experienceMode: 'fast-pick',
    people: [
      fast(['Gripping'], 'Dark and intense'),
      fast(['Gripping'], 'Dark and intense', 'long runtime, gore'),
    ],
    wanted: ['thriller', 'crime'],
    forbiddenGenres: ['horror'],
    maxRuntime: 125,
    localIsEnough: false,
  },
  {
    name: 'group, Fast: funny + cozy + funny, nothing long',
    experienceMode: 'fast-pick',
    people: [
      fast(['Funny'], 'Light and fun', 'horror'),
      fast(['Cozy'], 'Light and fun', 'long runtime'),
      fast(['Funny', 'Cozy'], 'Light and fun'),
    ],
    wanted: ['comedy', 'family', 'romance', 'animation'],
    forbiddenGenres: ['horror'],
    maxRuntime: 125,
    localIsEnough: false,
  },
];
