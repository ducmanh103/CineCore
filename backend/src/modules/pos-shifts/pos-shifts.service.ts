import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { NotificationsService } from '../notifications/notifications.service';
import { PiiCryptoService } from '../../common/crypto/pii-crypto.service';
import { FALLBACK_THEATERS } from '../../common/constants/fallback-catalogue.constant';
import { AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { assertTheaterScope } from '../../common/utils/theater-scope.util';
import { PaymentMethod, RoleName, ShiftStatus } from '@prisma/client';
import { ClosePosShiftDto, OpenPosShiftDto } from './dto/pos-shift.dto';

export interface FallbackPosShiftRecord {
  id: number;
  staffId: number;
  staffUsername?: string;
  theaterId: number;
  theaterName: string;
  status: ShiftStatus;
  openingCash: number;
  closingCash: number | null;
  expectedCash: number | null;
  cashVariance: number | null;
  cashSales: number;
  qrSales: number;
  cardSales: number;
  ordersCount: number;
  notes: string | null;
  openedAt: Date;
  closedAt: Date | null;
}

@Injectable()
export class PosShiftsService {
  private readonly logger = new Logger(PosShiftsService.name);
  private readonly fallbackShifts: FallbackPosShiftRecord[] = [];
  private nextFallbackShiftId = 1;

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly auditService?: AuditService,
    @Optional() private readonly notificationsService?: NotificationsService,
    @Optional() private readonly piiCrypto?: PiiCryptoService,
  ) {}

  private serializeDbShift(shift: any) {
    return {
      ...shift,
      openingCash: Number(shift.openingCash),
      closingCash: shift.closingCash !== null && shift.closingCash !== undefined ? Number(shift.closingCash) : null,
      expectedCash: shift.expectedCash !== null && shift.expectedCash !== undefined ? Number(shift.expectedCash) : null,
      cashVariance: shift.cashVariance !== null && shift.cashVariance !== undefined ? Number(shift.cashVariance) : null,
      cashSales: Number(shift.cashSales),
      qrSales: Number(shift.qrSales),
      cardSales: Number(shift.cardSales),
      staff: shift.staff
        ? {
            id: shift.staff.id,
            username: shift.staff.username,
            fullName: shift.staff.fullName ? this.piiCrypto?.decrypt(shift.staff.fullName) || shift.staff.username : shift.staff.username,
          }
        : undefined,
    };
  }

  async openShift(actor: AuthenticatedUser, dto: OpenPosShiftDto) {
    const resolvedTheaterId =
      actor.role === RoleName.ADMIN
        ? Number(dto.theaterId || actor.theaterId || 0)
        : Number(dto.theaterId ?? actor.theaterId ?? 0);

    if (!resolvedTheaterId) {
      throw new BadRequestException('Vui lòng chọn cụm rạp để mở ca thu ngân POS.');
    }
    assertTheaterScope(actor, resolvedTheaterId, 'mở ca thu ngân POS');

    const openingCash = Number(dto.openingCash) || 0;

    if (this.prisma.isConnected()) {
      const theater = await this.prisma.theater.findUnique({
        where: { id: resolvedTheaterId },
      });
      if (!theater) throw new NotFoundException('Không tìm thấy cụm rạp.');

      const existingOpen = await this.prisma.posShift.findFirst({
        where: { staffId: actor.id, status: ShiftStatus.OPEN },
      });
      if (existingOpen) {
        throw new ConflictException(
          `Bạn đang có ca #${existingOpen.id} chưa chốt. Vui lòng chốt ca cũ trước khi mở ca mới.`,
        );
      }

      const created = await this.prisma.posShift.create({
        data: {
          staffId: actor.id,
          theaterId: resolvedTheaterId,
          status: ShiftStatus.OPEN,
          openingCash,
          notes: dto.notes?.trim() || null,
        },
        include: {
          theater: { select: { id: true, name: true, city: true } },
          staff: { select: { id: true, username: true, fullName: true } },
        },
      });

      await this.auditService?.log({
        userId: actor.id,
        action: 'OPEN_POS_SHIFT',
        resource: 'PosShift',
        resourceId: created.id,
        details: { theaterId: resolvedTheaterId, openingCash },
      });

      return this.serializeDbShift(created);
    }

    const theater = FALLBACK_THEATERS.find((t) => t.id === resolvedTheaterId);
    if (!theater) throw new NotFoundException('Không tìm thấy cụm rạp.');

    const existingOpen = this.fallbackShifts.find(
      (s) => s.staffId === actor.id && s.status === ShiftStatus.OPEN,
    );
    if (existingOpen) {
      throw new ConflictException(
        `Bạn đang có ca #${existingOpen.id} chưa chốt. Vui lòng chốt ca cũ trước khi mở ca mới.`,
      );
    }

    const shift: FallbackPosShiftRecord = {
      id: this.nextFallbackShiftId++,
      staffId: actor.id,
      staffUsername: actor.username,
      theaterId: resolvedTheaterId,
      theaterName: theater.name,
      status: ShiftStatus.OPEN,
      openingCash,
      closingCash: null,
      expectedCash: null,
      cashVariance: null,
      cashSales: 0,
      qrSales: 0,
      cardSales: 0,
      ordersCount: 0,
      notes: dto.notes?.trim() || null,
      openedAt: new Date(),
      closedAt: null,
    };
    this.fallbackShifts.unshift(shift);

    await this.auditService?.log({
      userId: actor.id,
      action: 'OPEN_POS_SHIFT',
      resource: 'PosShift',
      resourceId: shift.id,
      details: { theaterId: resolvedTheaterId, openingCash },
    });
    return shift;
  }

  async getCurrentShift(actor: AuthenticatedUser) {
    if (this.prisma.isConnected()) {
      const current = await this.prisma.posShift.findFirst({
        where: { staffId: actor.id, status: ShiftStatus.OPEN },
        include: {
          theater: { select: { id: true, name: true, city: true } },
          staff: { select: { id: true, username: true, fullName: true } },
        },
        orderBy: { openedAt: 'desc' },
      });
      return { shift: current ? this.serializeDbShift(current) : null };
    }

    const current =
      this.fallbackShifts.find(
        (s) => s.staffId === actor.id && s.status === ShiftStatus.OPEN,
      ) || null;
    return { shift: current };
  }

  /**
   * Bắt buộc nhân viên phải đang mở ca thu ngân POS và ca đó phải thuộc đúng cụm rạp của suất chiếu.
   */
  async requireActiveShiftForSale(
    staffId: number,
    theaterId: number,
    tx?: any,
  ): Promise<{ id: number; theaterId: number; theaterName: string }> {
    if (this.prisma.isConnected()) {
      const client = tx || this.prisma;
      const openShift = await client.posShift.findFirst({
        where: { staffId, status: ShiftStatus.OPEN },
        include: { theater: { select: { id: true, name: true } } },
        orderBy: { openedAt: 'desc' },
      });
      if (!openShift) {
        throw new BadRequestException(
          'Bạn chưa mở ca thu ngân POS. Vui lòng mở ca và nhập tiền đầu ca trước khi xuất vé.',
        );
      }
      if (openShift.theaterId !== theaterId) {
        const shiftTheaterName = openShift.theater?.name || `rạp #${openShift.theaterId}`;
        throw new BadRequestException(
          `Ca thu ngân #${openShift.id} đang mở tại ${shiftTheaterName}. Bạn chỉ được bán vé đúng cụm rạp của ca đang mở hoặc chốt ca trước khi đổi rạp.`,
        );
      }
      return {
        id: openShift.id,
        theaterId: openShift.theaterId,
        theaterName: openShift.theater?.name || '',
      };
    }

    const openShift = this.fallbackShifts.find(
      (s) => s.staffId === staffId && s.status === ShiftStatus.OPEN,
    );
    if (!openShift) {
      throw new BadRequestException(
        'Bạn chưa mở ca thu ngân POS. Vui lòng mở ca và nhập tiền đầu ca trước khi xuất vé.',
      );
    }
    if (openShift.theaterId !== theaterId) {
      const shiftTheaterName = openShift.theaterName || `rạp #${openShift.theaterId}`;
      throw new BadRequestException(
        `Ca thu ngân #${openShift.id} đang mở tại ${shiftTheaterName}. Bạn chỉ được bán vé đúng cụm rạp của ca đang mở hoặc chốt ca trước khi đổi rạp.`,
      );
    }
    return {
      id: openShift.id,
      theaterId: openShift.theaterId,
      theaterName: openShift.theaterName,
    };
  }

  /**
   * Ghi nhận doanh thu từ một giao dịch bán vé POS thành công vào ca đang mở (nếu có).
   */
  async recordPosOrderSale(
    params: {
      staffId: number;
      theaterId: number;
      amount: number;
      paymentMethod: PaymentMethod;
    },
    tx?: any,
  ): Promise<number | null> {
    const amount = Number(params.amount) || 0;
    const isCash = params.paymentMethod === PaymentMethod.CASH;
    const isCard = params.paymentMethod === PaymentMethod.POS_CARD;

    if (this.prisma.isConnected()) {
      const client = tx || this.prisma;
      const openShift = await client.posShift.findFirst({
        where: {
          staffId: params.staffId,
          theaterId: params.theaterId,
          status: ShiftStatus.OPEN,
        },
        orderBy: { openedAt: 'desc' },
      });
      if (!openShift) return null;

      await client.posShift.update({
        where: { id: openShift.id },
        data: {
          ordersCount: { increment: 1 },
          ...(isCash ? { cashSales: { increment: amount } } : {}),
          ...(isCard ? { cardSales: { increment: amount } } : {}),
          ...(!isCash && !isCard ? { qrSales: { increment: amount } } : {}),
        },
      });
      return openShift.id;
    }

    const openShift = this.fallbackShifts.find(
      (s) =>
        s.staffId === params.staffId &&
        s.theaterId === params.theaterId &&
        s.status === ShiftStatus.OPEN,
    );
    if (!openShift) return null;

    openShift.ordersCount += 1;
    if (isCash) {
      openShift.cashSales += amount;
    } else if (isCard) {
      openShift.cardSales += amount;
    } else {
      openShift.qrSales += amount;
    }
    return openShift.id;
  }

  async closeShift(shiftId: number, actor: AuthenticatedUser, dto: ClosePosShiftDto) {
    const closingCash = Number(dto.closingCash);

    if (this.prisma.isConnected()) {
      const existing = await this.prisma.posShift.findUnique({
        where: { id: shiftId },
        include: {
          theater: { select: { id: true, name: true } },
          staff: { select: { id: true, username: true, fullName: true } },
        },
      });
      if (!existing) throw new NotFoundException('Không tìm thấy ca thu ngân.');
      if (existing.status !== ShiftStatus.OPEN) {
        throw new BadRequestException('Ca thu ngân này đã được chốt trước đó.');
      }
      if (actor.role !== RoleName.ADMIN && existing.staffId !== actor.id) {
        if (actor.role === RoleName.THEATER_MANAGER) {
          assertTheaterScope(actor, existing.theaterId, 'chốt ca thu ngân của nhân viên');
        } else {
          throw new ForbiddenException('Bạn chỉ có thể tự chốt ca làm việc của mình.');
        }
      }

      const expectedCash = Number(existing.openingCash) + Number(existing.cashSales);
      const cashVariance = closingCash - expectedCash;

      const updated = await this.prisma.posShift.update({
        where: { id: shiftId },
        data: {
          status: ShiftStatus.CLOSED,
          closingCash,
          expectedCash,
          cashVariance,
          notes: dto.notes?.trim() || existing.notes,
          closedAt: new Date(),
        },
        include: {
          theater: { select: { id: true, name: true } },
          staff: { select: { id: true, username: true, fullName: true } },
        },
      });

      if (cashVariance !== 0) {
        await this.notificationsService?.sendTelegramAlert(
          `⚠️ <b>CHÊNH LỆCH TIỀN MẶT CHỐT CA #${shiftId}</b>\n` +
            `📍 Rạp: ${existing.theater?.name}\n` +
            `👤 Thu ngân: ${existing.staff?.username}\n` +
            `💵 Dự kiến: ${expectedCash.toLocaleString('vi-VN')}đ | Thực đếm: ${closingCash.toLocaleString('vi-VN')}đ\n` +
            `📉 Lệch quỹ: <b>${cashVariance > 0 ? '+' : ''}${cashVariance.toLocaleString('vi-VN')}đ</b>`,
        );
      }

      await this.auditService?.log({
        userId: actor.id,
        action: 'CLOSE_POS_SHIFT',
        resource: 'PosShift',
        resourceId: shiftId,
        details: { expectedCash, closingCash, cashVariance, ordersCount: existing.ordersCount },
      });

      return this.serializeDbShift(updated);
    }

    const shift = this.fallbackShifts.find((s) => s.id === shiftId);
    if (!shift) throw new NotFoundException('Không tìm thấy ca thu ngân.');
    if (shift.status !== ShiftStatus.OPEN) {
      throw new BadRequestException('Ca thu ngân này đã được chốt trước đó.');
    }
    if (actor.role !== RoleName.ADMIN && shift.staffId !== actor.id) {
      if (actor.role === RoleName.THEATER_MANAGER) {
        assertTheaterScope(actor, shift.theaterId, 'chốt ca thu ngân của nhân viên');
      } else {
        throw new ForbiddenException('Bạn chỉ có thể tự chốt ca làm việc của mình.');
      }
    }

    const expectedCash = shift.openingCash + shift.cashSales;
    const cashVariance = closingCash - expectedCash;
    shift.status = ShiftStatus.CLOSED;
    shift.closingCash = closingCash;
    shift.expectedCash = expectedCash;
    shift.cashVariance = cashVariance;
    shift.closedAt = new Date();
    if (dto.notes?.trim()) shift.notes = dto.notes.trim();

    await this.auditService?.log({
      userId: actor.id,
      action: 'CLOSE_POS_SHIFT',
      resource: 'PosShift',
      resourceId: shiftId,
      details: { expectedCash, closingCash, cashVariance, ordersCount: shift.ordersCount },
    });

    return shift;
  }

  async listShifts(
    actor: AuthenticatedUser,
    params: { theaterId?: number; status?: ShiftStatus },
  ) {
    let scopedTheaterId = params.theaterId;
    if (actor.role !== RoleName.ADMIN) {
      assertTheaterScope(actor, params.theaterId ?? actor.theaterId, 'xem lịch sử ca thu ngân');
      scopedTheaterId = actor.theaterId ?? undefined;
    }

    if (this.prisma.isConnected()) {
      const where: any = {};
      if (scopedTheaterId) where.theaterId = scopedTheaterId;
      if (params.status) where.status = params.status;
      if (actor.role === RoleName.STAFF) where.staffId = actor.id;

      const rows = await this.prisma.posShift.findMany({
        where,
        include: {
          theater: { select: { id: true, name: true } },
          staff: { select: { id: true, username: true, fullName: true } },
        },
        orderBy: { openedAt: 'desc' },
        take: 50,
      });
      return rows.map((r) => this.serializeDbShift(r));
    }

    return this.fallbackShifts.filter((s) => {
      if (scopedTheaterId && s.theaterId !== scopedTheaterId) return false;
      if (params.status && s.status !== params.status) return false;
      if (actor.role === RoleName.STAFF && s.staffId !== actor.id) return false;
      return true;
    });
  }

  getFallbackShifts(): FallbackPosShiftRecord[] {
    return [...this.fallbackShifts];
  }
}
