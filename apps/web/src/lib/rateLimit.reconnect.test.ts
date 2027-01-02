import { createServer, type AddressInfo, type Server, type Socket } from 'node:net';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { applyRateLimit, closeRateLimiter } from './rateLimit';

vi.mock('@/lib/logger', () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

/**
 * Minimal Redis server used with the real node-redis client, because the bugs
 * covered here live in how that client behaves when its socket drops.
 */
class FakeRedis {
  /** Count returned by the rate-limit script. Above the limit means 429. */
  count = 99;
  silent = false;
  private server: Server | null = null;
  private sockets = new Set<Socket>();

  async start(port = 0): Promise<number> {
    const server = createServer((socket) => {
      this.sockets.add(socket);
      socket.on('close', () => this.sockets.delete(socket));
      socket.on('error', () => undefined);
      socket.on('data', (chunk) => this.reply(socket, chunk.toString()));
    });
    this.server = server;
    await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve));
    return (server.address() as AddressInfo).port;
  }

  async stop(): Promise<void> {
    const server = this.server;
    if (!server) return;
    this.server = null;
    const closed = new Promise<void>((resolve) => server.close(() => resolve()));
    for (const socket of this.sockets) socket.destroy();
    await closed;
  }

  private reply(socket: Socket, data: string) {
    if (this.silent) return;
    // Each command starts with a RESP array header such as "*3\r\n".
    for (const command of data.split(/(?=\*\d+\r\n\$)/)) {
      socket.write(command.includes('EVAL') ? `*2\r\n:${this.count}\r\n:60\r\n` : '+OK\r\n');
    }
  }
}

function checkRateLimit() {
  return applyRateLimit(
    new Request('http://localhost/api/recommendations', {
      method: 'POST',
      headers: { 'x-forwarded-for': '1.2.3.4' },
    }),
  );
}

describe('applyRateLimit when Redis misbehaves', () => {
  let redis: FakeRedis;
  let port: number;

  beforeEach(async () => {
    redis = new FakeRedis();
    port = await redis.start();
    vi.stubEnv('REDIS_URL', `redis://127.0.0.1:${port}`);
  });

  afterEach(async () => {
    await closeRateLimiter().catch(() => undefined);
    await redis.stop();
    vi.unstubAllEnvs();
  });

  it('fails open while Redis is down and limits again once it is back', async () => {
    expect((await checkRateLimit())?.status).toBe(429);

    await redis.stop();
    expect(await checkRateLimit()).toBeNull();

    await redis.start(port);
    await vi.waitFor(async () => expect((await checkRateLimit())?.status).toBe(429), {
      timeout: 4_000,
      interval: 50,
    });
  });

  it('fails open when Redis is unreachable at first use, then connects later', async () => {
    await redis.stop();
    expect(await checkRateLimit()).toBeNull();

    await redis.start(port);
    expect((await checkRateLimit())?.status).toBe(429);
  });

  it('fails open when Redis accepts the command but never answers', async () => {
    expect((await checkRateLimit())?.status).toBe(429);

    redis.silent = true;
    expect(await checkRateLimit()).toBeNull();
  });
});
