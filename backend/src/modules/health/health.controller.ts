import { Controller, Get } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Public } from '../../common/decorators/public.decorator';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';

@ApiTags('Health')
@Controller('health')
export class HealthController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
  ) {}

  @Public()
  @Get()
  @ApiOperation({ summary: 'Kiểm tra trạng thái sống của API, PostgreSQL và Redis' })
  async checkHealth() {
    let dbOk = this.prisma.isConnected();
    if (dbOk) {
      try {
        await this.prisma.$queryRaw`SELECT 1`;
      } catch {
        dbOk = false;
      }
    }

    const redisOk = await this.redis.ping();

    return {
      status: dbOk && redisOk ? 'ok' : 'degraded',
      uptimeSeconds: Math.round(process.uptime()),
      timestamp: new Date().toISOString(),
      services: {
        postgres: dbOk ? 'up' : 'fallback',
        redis: redisOk ? 'up' : 'fallback',
      },
    };
  }

  @Public()
  @Get('ready')
  @ApiOperation({ summary: 'Kiểm tra readiness kết nối database & cache cho orchestrator' })
  async checkReady() {
    let dbReady = false;
    if (this.prisma.isConnected()) {
      try {
        await this.prisma.$queryRaw`SELECT 1`;
        dbReady = true;
      } catch {
        dbReady = false;
      }
    }
    const redisReady = await this.redis.ping();

    return {
      ready: dbReady,
      postgres: dbReady ? 'ready' : 'offline',
      redis: redisReady ? 'ready' : 'offline',
      timestamp: new Date().toISOString(),
    };
  }
}
