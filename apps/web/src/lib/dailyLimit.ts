import { DAILY_LIMIT_REACHED_CODE } from '@/lib/dailyLimitCode';
import logger from '@/lib/logger';
import { getRedisClient, withCommandTimeout } from '@/lib/rateLimit';
import { getClientIp } from '@/lib/requestIp';

const SITE_LIMIT_ENV = 'DAILY_RECOMMENDATION_LIMIT';
const VISITOR_LIMIT_ENV = 'DAILY_RECOMMENDATION_LIMIT_PER_VISITOR';
const DEFAULT_SITE_LIMIT = 200;
const DEFAULT_VISITOR_LIMIT = 10;
// Signing up is free, so accounts on one address also share a wider limit.
const ACCOUNTS_PER_ADDRESS = 3;
const SECONDS_PER_DAY = 86_400;

// KEYS[i] is limited by ARGV[i], the last argument is the expiry, and a limit of 0 is off. Every
// counter is checked before any is raised, so a blocked visitor cannot use up the site limit.
const CONSUME_SCRIPT = `
  for i, key in ipairs(KEYS) do
    local limit = tonumber(ARGV[i])
    if limit > 0 and tonumber(redis.call('GET', key) or '0') >= limit then return key end
  end
  for _, key in ipairs(KEYS) do
    redis.call('INCR', key)
    redis.call('EXPIRE', key, ARGV[#ARGV])
  end
  return 'ok'
`;

/**
 * Counts one paid AI request against today's limits (UTC) and returns a response when it must not
 * run. Unlike the per-minute limiter this fails closed: without Redis nothing would cap spending.
 */
export async function consumeDailyAIRequest(
  req: Request & { ip?: string },
  clientId: string,
): Promise<Response | null> {
  if (!isEnforced()) return null;

  const siteLimit = readLimit(SITE_LIMIT_ENV, DEFAULT_SITE_LIMIT);
  const visitorLimit = readLimit(VISITOR_LIMIT_ENV, DEFAULT_VISITOR_LIMIT);
  if (siteLimit === 0 && visitorLimit === 0) return null;

  const now = Math.floor(Date.now() / 1000);
  const secondsLeft = SECONDS_PER_DAY - (now % SECONDS_PER_DAY);

  try {
    const client = await getRedisClient();
    if (!client) throw new Error('Redis is not available');

    const day = new Date(now * 1000).toISOString().slice(0, 10);
    const counters = [
      ...getVisitorCounters(req, clientId, visitorLimit),
      { name: 'site', limit: siteLimit },
    ];
    const outcome = await withCommandTimeout(
      client.eval(CONSUME_SCRIPT, {
        keys: counters.map((counter) => `ai-daily:${day}:${counter.name}`),
        arguments: [...counters.map((counter) => counter.limit), secondsLeft].map(String),
      }),
    );
    if (outcome === 'ok') return null;

    logger.warn(
      { siteLimitReached: String(outcome).endsWith(':site') },
      'Daily AI request limit reached',
    );
    return limitReachedResponse(secondsLeft);
  } catch (error) {
    logger.error({ err: error }, 'Daily AI limit check failed; refusing the request');
    return Response.json({ error: 'Recommendations are unavailable right now' }, { status: 503 });
  }
}

/** Always on in production. Local development opts in by setting either variable. */
function isEnforced(): boolean {
  return (
    process.env.NODE_ENV === 'production' ||
    Boolean(process.env[SITE_LIMIT_ENV] || process.env[VISITOR_LIMIT_ENV])
  );
}

function readLimit(name: string, fallback: number): number {
  const raw = process.env[name]?.trim();
  if (!raw) return fallback;
  if (/^\d+$/.test(raw)) return Number(raw);

  logger.warn({ name, fallback }, 'Invalid daily AI limit; using the default');
  return fallback;
}

type Counter = { name: string; limit: number };

function getVisitorCounters(
  req: Request & { ip?: string },
  clientId: string,
  limit: number,
): Counter[] {
  if (clientId.startsWith('client:')) return [{ name: clientId, limit }];

  const address = { name: `ip:${getAddressGroup(getClientIp(req))}`, limit };
  if (!clientId.startsWith('user:')) return [address];
  return [
    { name: clientId, limit },
    { ...address, limit: limit * ACCOUNTS_PER_ADDRESS },
  ];
}

/** One IPv6 customer usually owns a whole /64 network, so its addresses count as one visitor. */
function getAddressGroup(ip: string | null): string {
  if (!ip) return 'unknown';
  if (!ip.includes(':')) return ip;
  if (ip.includes('.')) return ip.slice(ip.lastIndexOf(':') + 1);

  const [head, tail] = ip.split('::').map((part) => part.split(':').filter(Boolean));
  const zeros = tail ? Array<string>(8 - head.length - tail.length).fill('0') : [];
  const network = [...head, ...zeros, ...(tail ?? [])].slice(0, 4);
  return `${network.map((group) => Number.parseInt(group, 16).toString(16)).join(':')}::/64`;
}

function limitReachedResponse(retryAfterSeconds: number): Response {
  return Response.json(
    { error: 'Daily recommendation limit reached', code: DAILY_LIMIT_REACHED_CODE },
    { status: 429, headers: { 'Retry-After': String(retryAfterSeconds) } },
  );
}
