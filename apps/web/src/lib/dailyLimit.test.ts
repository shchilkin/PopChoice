import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mockEval = vi.fn();
const mockGetRedisClient = vi.fn();

vi.mock('@/lib/rateLimit', () => ({
  getRedisClient: () => mockGetRedisClient(),
  withCommandTimeout: <T>(command: Promise<T>) => command,
}));

import { consumeDailyAIRequest } from './dailyLimit';

function makeRequest(ip = '1.2.3.4') {
  return new Request('http://localhost/api/recommendations', {
    method: 'POST',
    headers: { 'x-real-ip': ip },
  });
}

function getEvalInput() {
  return mockEval.mock.calls[0][1] as { keys: string[]; arguments: string[] };
}

describe('consumeDailyAIRequest', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: new Date('2027-01-02T23:00:00Z') });
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('DAILY_RECOMMENDATION_LIMIT', '');
    vi.stubEnv('DAILY_RECOMMENDATION_LIMIT_PER_VISITOR', '');
    mockGetRedisClient.mockResolvedValue({ eval: mockEval });
    mockEval.mockResolvedValue('ok');
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.resetAllMocks();
  });

  it('counts a request against the visitor and the site until midnight UTC', async () => {
    await expect(consumeDailyAIRequest(makeRequest(), 'browser-csrf')).resolves.toBeNull();

    expect(getEvalInput()).toEqual({
      keys: ['ai-daily:2027-01-02:ip:1.2.3.4', 'ai-daily:2027-01-02:site'],
      arguments: ['10', '200', '3600'],
    });
  });

  it('counts an account, and also its address with a wider limit', async () => {
    await consumeDailyAIRequest(makeRequest(), 'user:42');

    expect(getEvalInput()).toEqual({
      keys: ['user:42', 'ip:1.2.3.4', 'site'].map((name) => `ai-daily:2027-01-02:${name}`),
      arguments: ['10', '30', '200', '3600'],
    });
  });

  it('counts an API key without its address', async () => {
    await consumeDailyAIRequest(makeRequest(), 'client:abc123');

    expect(getEvalInput().keys).toEqual([
      'ai-daily:2027-01-02:client:abc123',
      'ai-daily:2027-01-02:site',
    ]);
  });

  it.each([
    ['2001:db8:1:2:aaaa::1', '2001:db8:1:2::/64'],
    ['2001:0DB8:1:2:3:4:5:6', '2001:db8:1:2::/64'],
    ['2001:db8::1', '2001:db8:0:0::/64'],
    ['::1', '0:0:0:0::/64'],
    ['::ffff:1.2.3.4', '1.2.3.4'],
  ])('groups %s as %s', async (ip, group) => {
    await consumeDailyAIRequest(makeRequest(ip), 'browser-csrf');

    expect(getEvalInput().keys[0]).toBe(`ai-daily:2027-01-02:ip:${group}`);
  });

  it('refuses when a limit is used up', async () => {
    mockEval.mockResolvedValue('ai-daily:2027-01-02:site');

    const response = await consumeDailyAIRequest(makeRequest(), 'browser-csrf');

    expect(response?.status).toBe(429);
    expect(response?.headers.get('Retry-After')).toBe('3600');
    await expect(response?.json()).resolves.toMatchObject({ code: 'DAILY_LIMIT_REACHED' });
  });

  it('refuses when Redis is missing or fails', async () => {
    mockGetRedisClient.mockResolvedValueOnce(null);
    expect((await consumeDailyAIRequest(makeRequest(), 'browser-csrf'))?.status).toBe(503);

    mockEval.mockRejectedValueOnce(new Error('Connection lost'));
    expect((await consumeDailyAIRequest(makeRequest(), 'browser-csrf'))?.status).toBe(503);
  });

  it('reads limits from the environment and ignores invalid ones', async () => {
    vi.stubEnv('DAILY_RECOMMENDATION_LIMIT', '50');
    vi.stubEnv('DAILY_RECOMMENDATION_LIMIT_PER_VISITOR', 'ten');

    await consumeDailyAIRequest(makeRequest(), 'browser-csrf');

    expect(getEvalInput().arguments.slice(0, 2)).toEqual(['10', '50']);
  });

  it('does nothing when both limits are 0, or outside production by default', async () => {
    vi.stubEnv('DAILY_RECOMMENDATION_LIMIT', '0');
    vi.stubEnv('DAILY_RECOMMENDATION_LIMIT_PER_VISITOR', '0');
    await expect(consumeDailyAIRequest(makeRequest(), 'browser-csrf')).resolves.toBeNull();

    vi.unstubAllEnvs();
    vi.stubEnv('NODE_ENV', 'development');
    await expect(consumeDailyAIRequest(makeRequest(), 'browser-csrf')).resolves.toBeNull();

    expect(mockGetRedisClient).not.toHaveBeenCalled();
  });
});
