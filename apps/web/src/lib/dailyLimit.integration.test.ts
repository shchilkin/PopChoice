/** Runs the Lua script on a real Redis. Start it with `npm run test:e2e:setup`. */
import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { consumeDailyAIRequest } from './dailyLimit';
import { closeRateLimiter, getRedisClient } from './rateLimit';

// A separate database, because the site counter is shared by everything in one database.
const REDIS_DATABASE = 15;

async function countAllowed(ip: string, clientIds: string[]): Promise<number> {
  const responses = await Promise.all(
    clientIds.map((clientId) =>
      consumeDailyAIRequest(
        new Request('http://localhost/', { headers: { 'x-real-ip': ip } }),
        clientId,
      ),
    ),
  );
  return responses.filter((response) => response === null).length;
}

const anonymous = (count: number) => Array.from({ length: count }, () => 'browser-csrf');
const newAccounts = (count: number) => Array.from({ length: count }, () => `user:${randomUUID()}`);

describe('daily AI limit on Redis', () => {
  beforeAll(async () => {
    const url = process.env.E2E_REDIS_URL ?? 'redis://127.0.0.1:56379';
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('REDIS_URL', `${url}/${REDIS_DATABASE}`);
    vi.stubEnv('DAILY_RECOMMENDATION_LIMIT', '9');
    vi.stubEnv('DAILY_RECOMMENDATION_LIMIT_PER_VISITOR', '2');
    await (await getRedisClient())?.flushDb();
  });

  afterAll(async () => {
    await (await getRedisClient())?.flushDb();
    await closeRateLimiter();
    vi.unstubAllEnvs();
  });

  it('holds every limit under parallel requests', async () => {
    await expect(countAllowed('1.1.1.1', anonymous(20))).resolves.toBe(2);
    // New accounts do not reset the address: 2 of its 6 are already used.
    await expect(countAllowed('1.1.1.1', newAccounts(20))).resolves.toBe(4);
    // Refused requests did not count towards the site, so 3 of 9 are left.
    await expect(countAllowed('2.2.2.2', newAccounts(20))).resolves.toBe(3);
    await expect(countAllowed('3.3.3.3', anonymous(1))).resolves.toBe(0);
  });
});
