import { Injectable, OnModuleInit, OnModuleDestroy, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';

@Injectable()
export class RedisService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RedisService.name);
  private client: Redis | null = null;
  private isConnected = false;

  // In-memory fallback khi Redis 7 chưa được bật hoặc chạy local
  private readonly memStore = new Map<string, { value: string; expiresAt: number }>();

  constructor(private readonly configService: ConfigService) { }

  onModuleInit() {
    const redisUrl = this.configService.get<string>('REDIS_URL');
    const host = this.configService.get<string>('REDIS_HOST', 'localhost');
    const port = Number(this.configService.get<number>('REDIS_PORT', 6379));
    const password = this.configService.get<string>('REDIS_PASSWORD', 'redis123');

    try {
      const redisOptions = {
        retryStrategy: (times: number) => {
          if (times > 3) return null; // stop retrying after 3 attempts
          return Math.min(times * 1000, 2000);
        },
        maxRetriesPerRequest: 1,
        enableOfflineQueue: false,
        lazyConnect: true,
      };

      this.client = redisUrl
        ? new Redis(redisUrl, redisOptions)
        : new Redis({
          host,
          port,
          password: password || undefined,
          ...redisOptions,
        });

      this.client.connect().then(() => {
        this.isConnected = true;
        this.logger.log(
          redisUrl
            ? 'Đã kết nối thành công tới Redis 7 qua REDIS_URL'
            : `Đã kết nối thành công tới Redis 7 tại ${host}:${port}`,
        );
      }).catch((err) => {
        this.isConnected = false;
        this.logger.warn(`Redis 7 (${redisUrl || `${host}:${port}`}) chưa khả dụng: ${err.message}. Hệ thống chuyển sang chế độ dự phòng.`);
      });

      this.client.on('error', () => {
        this.isConnected = false;
      });

      this.client.on('ready', () => {
        this.isConnected = true;
      });
    } catch (e: any) {
      this.logger.warn(`Không thể khởi tạo kết nối Redis: ${e.message}`);
    }
  }

  async onModuleDestroy() {
    if (this.client) {
      try {
        await this.client.quit();
      } catch { }
      this.logger.log('Đã ngắt kết nối Redis 7.');
    }
  }

  getClient(): Redis | null {
    return this.client;
  }

  isRedisConnected(): boolean {
    return this.isConnected;
  }

  async ping(): Promise<boolean> {
    if (!this.client || !this.isConnected) return false;
    try {
      const res = await this.client.ping();
      return res === 'PONG';
    } catch {
      return false;
    }
  }

  private isReady(): boolean {
    return !!this.client && this.client.status === 'ready';
  }

  // ==========================================
  // DISTRIBUTED SEAT LOCK (Zero Overbooking)
  // ==========================================

  async acquireSeatLocks(
    showtimeId: number,
    seatIds: number[],
    userId: number,
    ttlSeconds = 360,
  ): Promise<{ success: boolean; lockedSeats: number[] }> {
    const acquired: number[] = [];

    const acquireInMemory = async () => {
      const now = Date.now();
      for (const seatId of seatIds) {
        const key = `seat:lock:${showtimeId}:${seatId}`;
        const existing = this.memStore.get(key);
        if (existing && existing.expiresAt > now) {
          await this.releaseSeatLocksIfOwner(showtimeId, acquired, userId);
          return { success: false, lockedSeats: [] };
        }
        this.memStore.set(key, {
          value: userId.toString(),
          expiresAt: now + ttlSeconds * 1000,
        });
        acquired.push(seatId);
      }
      return { success: true, lockedSeats: acquired };
    };

    if (!this.isReady()) {
      return acquireInMemory();
    }

    try {
      for (const seatId of seatIds) {
        const key = `seat:lock:${showtimeId}:${seatId}`;
        const result = await this.client!.set(key, userId.toString(), 'EX', ttlSeconds, 'NX');
        if (result === 'OK') {
          acquired.push(seatId);
        } else {
          await this.releaseSeatLocksIfOwner(showtimeId, acquired, userId);
          return { success: false, lockedSeats: [] };
        }
      }
      return { success: true, lockedSeats: acquired };
    } catch {
      await this.releaseSeatLocksIfOwner(showtimeId, acquired, userId);
      return acquireInMemory();
    }
  }

  async releaseSeatLocks(showtimeId: number, seatIds: number[]): Promise<void> {
    if (!seatIds.length) return;
    for (const id of seatIds) {
      this.memStore.delete(`seat:lock:${showtimeId}:${id}`);
    }
    if (!this.isReady()) return;
    try {
      const keys = seatIds.map((id) => `seat:lock:${showtimeId}:${id}`);
      await this.client!.del(...keys);
    } catch { }
  }

  async releaseSeatLocksIfOwner(
    showtimeId: number,
    seatIds: number[],
    ownerId: string | number,
  ): Promise<void> {
    if (!seatIds.length) return;
    const ownerStr = String(ownerId);

    for (const id of seatIds) {
      const key = `seat:lock:${showtimeId}:${id}`;
      const existing = this.memStore.get(key);
      if (existing && existing.value === ownerStr) {
        this.memStore.delete(key);
      }
    }

    if (!this.isReady()) return;

    const luaScript = `
      if redis.call("get", KEYS[1]) == ARGV[1] then
        return redis.call("del", KEYS[1])
      else
        return 0
      end
    `;

    try {
      await Promise.all(
        seatIds.map((id) =>
          this.client!.eval(luaScript, 1, `seat:lock:${showtimeId}:${id}`, ownerStr),
        ),
      );
    } catch { }
  }

  async acquireUserCheckoutLock(userId: number, ttlSeconds = 5): Promise<boolean> {
    const key = `user:checkout:lock:${userId}`;
    const now = Date.now();

    if (!this.isReady()) {
      const existing = this.memStore.get(key);
      if (existing && existing.expiresAt > now) {
        return false;
      }
      this.memStore.set(key, { value: '1', expiresAt: now + ttlSeconds * 1000 });
      return true;
    }

    try {
      const res = await this.client!.set(key, '1', 'EX', ttlSeconds, 'NX');
      return res === 'OK';
    } catch {
      const existing = this.memStore.get(key);
      if (existing && existing.expiresAt > now) return false;
      this.memStore.set(key, { value: '1', expiresAt: now + ttlSeconds * 1000 });
      return true;
    }
  }

  async releaseUserCheckoutLock(userId: number): Promise<void> {
    const key = `user:checkout:lock:${userId}`;
    this.memStore.delete(key);
    if (!this.isReady()) return;
    try {
      await this.client!.del(key);
    } catch { }
  }

  async checkRateLimit(key: string, ttlSeconds: number): Promise<boolean> {
    const now = Date.now();
    if (!this.isReady()) {
      const existing = this.memStore.get(key);
      if (existing && existing.expiresAt > now) {
        return false;
      }
      this.memStore.set(key, { value: '1', expiresAt: now + ttlSeconds * 1000 });
      return true;
    }

    try {
      const res = await this.client!.set(key, '1', 'EX', ttlSeconds, 'NX');
      return res === 'OK';
    } catch {
      const existing = this.memStore.get(key);
      if (existing && existing.expiresAt > now) return false;
      this.memStore.set(key, { value: '1', expiresAt: now + ttlSeconds * 1000 });
      return true;
    }
  }

  /**
   * Đếm số lần thao tác trong cửa sổ thời gian cố định (dùng chặn spam giữ ghế Pending).
   */
  async consumeSlidingRateLimit(
    key: string,
    maxRequests: number,
    windowSeconds: number,
  ): Promise<{ allowed: boolean; count: number; retryAfterSeconds: number }> {
    const now = Date.now();

    const consumeInMemory = () => {
      const existing = this.memStore.get(key);
      if (existing && existing.expiresAt > now) {
        try {
          const parsed = JSON.parse(existing.value) as { count: number };
          const nextCount = Number(parsed?.count || 0) + 1;
          const retryAfterSeconds = Math.max(
            1,
            Math.ceil((existing.expiresAt - now) / 1000),
          );
          this.memStore.set(key, {
            value: JSON.stringify({ count: nextCount }),
            expiresAt: existing.expiresAt,
          });
          return {
            allowed: nextCount <= maxRequests,
            count: nextCount,
            retryAfterSeconds,
          };
        } catch {
          // reset below
        }
      }
      this.memStore.set(key, {
        value: JSON.stringify({ count: 1 }),
        expiresAt: now + windowSeconds * 1000,
      });
      return {
        allowed: 1 <= maxRequests,
        count: 1,
        retryAfterSeconds: windowSeconds,
      };
    };

    if (!this.isReady()) {
      return consumeInMemory();
    }

    try {
      const count = await this.client!.incr(key);
      if (count === 1) {
        await this.client!.expire(key, windowSeconds);
      }
      const ttl = await this.client!.ttl(key);
      const retryAfterSeconds = ttl > 0 ? ttl : windowSeconds;
      return {
        allowed: count <= maxRequests,
        count,
        retryAfterSeconds,
      };
    } catch {
      return consumeInMemory();
    }
  }

  async getSeatLockOwner(showtimeId: number, seatId: number): Promise<string | null> {
    const key = `seat:lock:${showtimeId}:${seatId}`;
    if (!this.isReady()) {
      const entry = this.memStore.get(key);
      if (!entry || Date.now() > entry.expiresAt) {
        this.memStore.delete(key);
        return null;
      }
      return entry.value;
    }
    try {
      return await this.client!.get(key);
    } catch {
      return null;
    }
  }

  // ==========================================
  // BRUTE-FORCE PROTECTION (with In-Memory Fallback)
  // ==========================================

  async isAccountLocked(username: string): Promise<boolean> {
    const lockKey = `auth:lock:${username.toLowerCase()}`;
    if (!this.isReady()) {
      const entry = this.memStore.get(lockKey);
      if (!entry || Date.now() > entry.expiresAt) {
        this.memStore.delete(lockKey);
        return false;
      }
      return true;
    }
    try {
      const isLocked = await this.client!.exists(lockKey);
      return isLocked === 1;
    } catch {
      return false;
    }
  }

  async recordLoginFailure(
    username: string,
    maxAttempts = 5,
    lockDuration = 900,
  ): Promise<{ attempts: number; isLocked: boolean }> {
    const norm = username.toLowerCase();
    const failKey = `auth:fail:${norm}`;
    const lockKey = `auth:lock:${norm}`;

    if (!this.isReady()) {
      const now = Date.now();
      const existing = this.memStore.get(failKey);
      const currentAttempts =
        existing && existing.expiresAt > now ? Number(existing.value) + 1 : 1;

      if (currentAttempts >= maxAttempts) {
        this.memStore.set(lockKey, {
          value: 'locked',
          expiresAt: now + lockDuration * 1000,
        });
        this.memStore.delete(failKey);
        return { attempts: currentAttempts, isLocked: true };
      }

      this.memStore.set(failKey, {
        value: currentAttempts.toString(),
        expiresAt: now + 1800 * 1000,
      });
      return { attempts: currentAttempts, isLocked: false };
    }

    try {
      const attempts = await this.client!.incr(failKey);
      if (attempts === 1) {
        await this.client!.expire(failKey, 1800);
      }

      if (attempts >= maxAttempts) {
        await this.client!.set(lockKey, 'locked', 'EX', lockDuration);
        await this.client!.del(failKey);
        return { attempts, isLocked: true };
      }

      return { attempts, isLocked: false };
    } catch {
      return { attempts: 1, isLocked: false };
    }
  }

  async clearLoginFailures(username: string): Promise<void> {
    const norm = username.toLowerCase();
    this.memStore.delete(`auth:fail:${norm}`);
    this.memStore.delete(`auth:lock:${norm}`);
    if (!this.isReady()) return;
    try {
      await this.client!.del(`auth:fail:${norm}`, `auth:lock:${norm}`);
    } catch { }
  }

  // ==========================================
  // SECURITY STAMP (Revocation O(1))
  // ==========================================

  async setUserStamp(userId: number, stamp: string, ttl = 3600): Promise<void> {
    const key = `user:stamp:${userId}`;
    this.memStore.set(key, { value: stamp, expiresAt: Date.now() + ttl * 1000 });
    if (!this.isReady()) return;
    try {
      await this.client!.set(key, stamp, 'EX', ttl);
    } catch { }
  }

  async getUserStamp(userId: number): Promise<string | null> {
    const key = `user:stamp:${userId}`;
    if (!this.isReady()) {
      const entry = this.memStore.get(key);
      if (!entry || Date.now() > entry.expiresAt) return null;
      return entry.value;
    }
    try {
      return await this.client!.get(key);
    } catch {
      const entry = this.memStore.get(key);
      if (!entry || Date.now() > entry.expiresAt) return null;
      return entry.value;
    }
  }

  async deleteUserStamp(userId: number): Promise<void> {
    const key = `user:stamp:${userId}`;
    this.memStore.delete(key);
    if (!this.isReady()) return;
    try {
      await this.client!.del(key);
    } catch { }
  }

  // ==========================================
  // OTP & MFA SESSIONS (with In-Memory Fallback)
  // ==========================================

  async setOtpSession(key: string, data: any, ttlSeconds = 900): Promise<void> {
    const serialized = JSON.stringify(data);
    if (!this.isReady()) {
      this.memStore.set(key, {
        value: serialized,
        expiresAt: Date.now() + ttlSeconds * 1000,
      });
      return;
    }
    try {
      await this.client!.set(key, serialized, 'EX', ttlSeconds);
    } catch {
      this.memStore.set(key, {
        value: serialized,
        expiresAt: Date.now() + ttlSeconds * 1000,
      });
    }
  }

  async getOtpSession<T>(key: string): Promise<T | null> {
    if (!this.isReady()) {
      const entry = this.memStore.get(key);
      if (!entry) return null;
      if (Date.now() > entry.expiresAt) {
        this.memStore.delete(key);
        return null;
      }
      try {
        return JSON.parse(entry.value) as T;
      } catch {
        return null;
      }
    }
    try {
      const raw = await this.client!.get(key);
      if (!raw) {
        // Fallback to memStore if previously saved in memory
        const entry = this.memStore.get(key);
        if (entry && Date.now() <= entry.expiresAt) {
          return JSON.parse(entry.value) as T;
        }
        return null;
      }
      return JSON.parse(raw) as T;
    } catch {
      const entry = this.memStore.get(key);
      if (entry && Date.now() <= entry.expiresAt) {
        return JSON.parse(entry.value) as T;
      }
      return null;
    }
  }

  async deleteKey(key: string): Promise<void> {
    this.memStore.delete(key);
    if (!this.isReady()) return;
    try {
      await this.client!.del(key);
    } catch { }
  }

  // ==========================================
  // GENERAL CACHE HELPERS (with In-Memory Fallback)
  // ==========================================

  async getCache<T>(key: string): Promise<T | null> {
    if (!this.isReady()) {
      const entry = this.memStore.get(key);
      if (!entry) return null;
      if (Date.now() > entry.expiresAt) {
        this.memStore.delete(key);
        return null;
      }
      try {
        return JSON.parse(entry.value) as T;
      } catch {
        return null;
      }
    }
    try {
      const val = await this.client!.get(key);
      if (!val) return null;
      return JSON.parse(val) as T;
    } catch {
      return null;
    }
  }

  async setCache(key: string, value: any, ttlSeconds = 120): Promise<void> {
    const serialized = JSON.stringify(value);
    if (!this.isReady()) {
      this.memStore.set(key, {
        value: serialized,
        expiresAt: Date.now() + ttlSeconds * 1000,
      });
      return;
    }
    try {
      await this.client!.set(key, serialized, 'EX', ttlSeconds);
    } catch {
      this.memStore.set(key, {
        value: serialized,
        expiresAt: Date.now() + ttlSeconds * 1000,
      });
    }
  }

  async delCacheByPattern(pattern: string): Promise<void> {
    // Clean matching from memStore
    const regex = new RegExp('^' + pattern.replace(/\*/g, '.*') + '$');
    for (const k of this.memStore.keys()) {
      if (regex.test(k)) {
        this.memStore.delete(k);
      }
    }

    if (!this.isReady()) return;
    try {
      const keys = await this.client!.keys(pattern);
      if (keys.length > 0) {
        await this.client!.del(...keys);
      }
    } catch { }
  }
}
