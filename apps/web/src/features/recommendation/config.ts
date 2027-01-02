/** Minimum cosine similarity returned from the DB RPC before a row is considered at all. */
export const LOCAL_VECTOR_MATCH_THRESHOLD = 0.1;

/** Minimum cosine similarity for a local result to be considered high quality. */
export const SIMILARITY_THRESHOLD = 0.4;

/** Maximum movies shown in a result. */
export const MAX_TOTAL_MOVIES = 6;

/** Ask TMDB for more candidates when the catalog cannot fill a whole result on its own. */
export const MIN_HIGH_QUALITY_LOCAL = MAX_TOTAL_MOVIES;

/** Drop weak candidates only while at least this many good ones remain. */
export const MIN_RESULT_MOVIES = 3;

/** Rows read from the vector search, leaving room for movie memory and avoids to remove some. */
export const LOCAL_CANDIDATE_LIMIT = 50;

/** One TMDB discover page. */
export const TMDB_CANDIDATE_LIMIT = 20;

/** Best candidates, from both sources together, offered to the ranking model. */
export const MAX_RANKED_CANDIDATES = 12;

/** Maximum number of TMDB movies to JIT-seed per request. */
export const MAX_JIT_SEED_MOVIES = 5;
