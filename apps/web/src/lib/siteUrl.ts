const PRODUCTION_SITE_URL = 'https://pop-choice.shchilkin.dev';

/**
 * Public origin used for canonical and social-preview URLs.
 *
 * Pages are prerendered, so this is resolved at build time. Images are built
 * once and promoted between environments without NEXT_PUBLIC_BASE_URL, which is
 * why production is the fallback.
 */
export const SITE_URL = process.env.NEXT_PUBLIC_BASE_URL?.trim() || PRODUCTION_SITE_URL;
