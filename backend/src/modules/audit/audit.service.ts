import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { PiiCryptoService } from '../../common/crypto/pii-crypto.service';

export interface AuditLogInput {
  userId?: number | null;
  action: string;
  resource: string;
  resourceId?: string | number | null;
  ipAddress?: string | null;
  userAgent?: string | null;
  details?: Record<string, any> | null;
}

@Injectable()
export class AuditService {
  private readonly logger = new Logger(AuditService.name);
  private readonly fallbackLogs: Array<{
    id: number;
    userId: number | null;
    action: string;
    resource: string;
    resourceId: string | null;
    ipAddress: string | null;
    userAgent: string | null;
    details: Record<string, any> | null;
    createdAt: Date;
  }> = [];

  constructor(
    private readonly prisma: PrismaService,
    private readonly piiCrypto: PiiCryptoService,
  ) {}

  async log(entry: AuditLogInput): Promise<void> {
    const resourceId =
      entry.resourceId !== undefined && entry.resourceId !== null
        ? String(entry.resourceId)
        : null;

    if (this.prisma.isConnected()) {
      try {
        await this.prisma.auditLog.create({
          data: {
            userId: entry.userId ?? null,
            action: entry.action,
            resource: entry.resource,
            resourceId,
            ipAddress: entry.ipAddress ?? null,
            userAgent: entry.userAgent ?? null,
            details: entry.details ?? undefined,
          },
        });
        return;
      } catch (err: any) {
        this.logger.warn(`Không thể ghi AuditLog vào PostgreSQL: ${err.message}`);
      }
    }

    this.fallbackLogs.unshift({
      id: this.fallbackLogs.length + 1,
      userId: entry.userId ?? null,
      action: entry.action,
      resource: entry.resource,
      resourceId,
      ipAddress: entry.ipAddress ?? null,
      userAgent: entry.userAgent ?? null,
      details: entry.details ?? null,
      createdAt: new Date(),
    });
    if (this.fallbackLogs.length > 500) {
      this.fallbackLogs.length = 500;
    }
  }

  async findAll(params: {
    action?: string;
    resource?: string;
    page?: number;
    limit?: number;
  }) {
    const page = Math.max(1, Number(params.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(params.limit) || 25));

    if (this.prisma.isConnected()) {
      try {
        const where: any = {};
        if (params.action) where.action = { contains: params.action, mode: 'insensitive' };
        if (params.resource) where.resource = { contains: params.resource, mode: 'insensitive' };

        const [items, total] = await Promise.all([
          this.prisma.auditLog.findMany({
            where,
            include: {
              user: { select: { id: true, username: true, fullName: true } },
            },
            orderBy: { createdAt: 'desc' },
            skip: (page - 1) * limit,
            take: limit,
          }),
          this.prisma.auditLog.count({ where }),
        ]);

        return {
          items: items.map((item) => ({
            ...item,
            user: item.user
              ? {
                  id: item.user.id,
                  username: item.user.username,
                  fullName: this.piiCrypto.decrypt(item.user.fullName),
                }
              : null,
          })),
          total,
          page,
          limit,
        };
      } catch (err: any) {
        this.logger.warn(`Lỗi truy vấn AuditLogs: ${err.message}`);
      }
    }

    let filtered = [...this.fallbackLogs];
    if (params.action) {
      const q = params.action.toLowerCase();
      filtered = filtered.filter((l) => l.action.toLowerCase().includes(q));
    }
    if (params.resource) {
      const q = params.resource.toLowerCase();
      filtered = filtered.filter((l) => l.resource.toLowerCase().includes(q));
    }

    const start = (page - 1) * limit;
    return {
      items: filtered.slice(start, start + limit),
      total: filtered.length,
      page,
      limit,
    };
  }
}
