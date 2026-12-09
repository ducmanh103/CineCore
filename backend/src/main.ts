import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { ValidationPipe, Logger } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import * as cookieParser from 'cookie-parser';
import { NestExpressApplication } from '@nestjs/platform-express';
import * as path from 'path';

function parseCorsOrigins(): string[] {
  const rawList = [
    process.env.FRONTEND_URL || 'http://localhost:5173',
    ...(process.env.CORS_ORIGINS ? process.env.CORS_ORIGINS.split(',') : []),
    'http://localhost:3000',
    'http://localhost',
    'http://localhost:8080',
  ];
  return Array.from(
    new Set(rawList.map((origin) => origin.trim()).filter(Boolean)),
  );
}

async function bootstrap() {
  const logger = new Logger('CineCore-Bootstrap');
  const app = await NestFactory.create<NestExpressApplication>(AppModule);

  // Graceful shutdown for Docker / Kubernetes SIGTERM
  app.enableShutdownHooks();

  // Trust reverse proxy headers (Nginx / Cloudflare) for accurate req.ip
  app.set('trust proxy', 1);

  // Global Prefix
  app.setGlobalPrefix('api');

  // Cookie Parser
  app.use(cookieParser());

  // CORS Configuration
  app.enableCors({
    origin: parseCorsOrigins(),
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With'],
  });

  // Validation Pipe
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
      forbidNonWhitelisted: false,
    }),
  );

  // Static files for uploaded images (/uploads)
  const uploadsPath = path.resolve(__dirname, '..', 'uploads');
  app.useStaticAssets(uploadsPath, {
    prefix: '/uploads/',
  });

  // Swagger Documentation (/api/docs)
  if (process.env.ENABLE_SWAGGER !== 'false') {
    const config = new DocumentBuilder()
      .setTitle('CineCore API Documentation')
      .setDescription(
        'Tài liệu API nền tảng đặt vé xem phim CineCore (NestJS 11 + PostgreSQL 16 + Redis 7)',
      )
      .setVersion('1.0')
      .addBearerAuth()
      .addCookieAuth('access_token')
      .build();

    const document = SwaggerModule.createDocument(app, config);
    SwaggerModule.setup('api/docs', app, document, {
      swaggerOptions: {
        persistAuthorization: true,
      },
    });
  }

  const port = process.env.PORT || 3000;
  await app.listen(port);

  logger.log(`🚀 CineCore Backend API đang chạy tại: http://localhost:${port}/api`);
  if (process.env.ENABLE_SWAGGER !== 'false') {
    logger.log(`📚 Swagger API Docs có sẵn tại: http://localhost:${port}/api/docs`);
  }
}

bootstrap();
