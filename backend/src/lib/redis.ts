import Redis from 'ioredis';

let redisInstance: Redis | null = null;

export function getRedis(): Redis {
  if (!redisInstance) {
    redisInstance = new Redis(process.env['REDIS_URL'] ?? 'redis://localhost:6379', {
      enableReadyCheck: true,
      maxRetriesPerRequest: 3,
      lazyConnect: false,
    });

    redisInstance.on('error', (err) => {
      console.error('Redis error:', err);
    });
  }

  return redisInstance;
}
