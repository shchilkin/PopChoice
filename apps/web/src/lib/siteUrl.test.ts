import { afterEach, describe, expect, it, vi } from 'vitest';

async function loadSiteUrl() {
  vi.resetModules();
  return (await import('./siteUrl')).SITE_URL;
}

describe('SITE_URL', () => {
  afterEach(() => vi.unstubAllEnvs());

  it.each(['', '  '])('falls back to production when the base URL is %j', async (value) => {
    vi.stubEnv('NEXT_PUBLIC_BASE_URL', value);
    expect(await loadSiteUrl()).toBe('https://pop-choice.shchilkin.dev');
  });

  it('uses the configured base URL', async () => {
    vi.stubEnv('NEXT_PUBLIC_BASE_URL', 'https://preview.example.com');
    expect(await loadSiteUrl()).toBe('https://preview.example.com');
  });
});
