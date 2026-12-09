import {
  Injectable,
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  NotFoundException,
  Optional,
  Logger,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { SeatsGateway } from '../realtime/seats.gateway';
import { AuditService } from '../audit/audit.service';
import { EmailService } from '../notifications/email.service';
import { NotificationsService } from '../notifications/notifications.service';
import { PiiCryptoService } from '../../common/crypto/pii-crypto.service';
import { PricingService } from '../pricing/pricing.service';
import { ConcessionsService, PricedConcessionLine } from '../concessions/concessions.service';
import {
  LoyaltyService,
  POINTS_VALUE_VND,
  computeMaxRedeemablePoints,
} from '../loyalty/loyalty.service';
import { PosShiftsService } from '../pos-shifts/pos-shifts.service';
import { AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { assertTheaterScope } from '../../common/utils/theater-scope.util';
import { QrTokenService } from './qr-token.service';
import { SeatValidationService, SeatValidationNode } from './seat-validation.service';
import {
  CancelBookingDto,
  CheckInTicketDto,
  CreateBookingDto,
  CreatePosBookingDto,
} from './dto/create-booking.dto';
import { FALLBACK_SHOWTIMES } from '../../common/constants/fallback-catalogue.constant';
import {
  BookingChannel,
  ConcessionPickupStatus,
  OrderStatus,
  PaymentMethod,
  PaymentStatus,
  RefundStatus,
  RoleName,
  SeatStatus,
  SeatType,
  ShowtimeStatus,
  TicketStatus,
} from '@prisma/client';

export interface RequestMeta {
  ipAddress?: string;
  userAgent?: string;
}

@Injectable()
export class BookingsService {
  private readonly logger = new Logger(BookingsService.name);
  private readonly fallbackOrders: any[] = [];
  private readonly fallbackTickets: any[] = [];
  private readonly fallbackPayments: any[] = [];
  private readonly fallbackRefunds: any[] = [];

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly qrTokenService: QrTokenService,
    private readonly seatValidation: SeatValidationService,
    @Optional() private readonly configService?: ConfigService,
    @Optional() private readonly seatsGateway?: SeatsGateway,
    @Optional() private readonly auditService?: AuditService,
    @Optional() private readonly emailService?: EmailService,
    @Optional() private readonly notificationsService?: NotificationsService,
    @Optional() private readonly piiCrypto?: PiiCryptoService,
    @Optional() private readonly pricingService?: PricingService,
    @Optional() private readonly concessionsService?: ConcessionsService,
    @Optional() private readonly loyaltyService?: LoyaltyService,
    @Optional() private readonly posShiftsService?: PosShiftsService,
  ) {}

  getHoldTtlSeconds(): number {
    const raw = Number(this.configService?.get('BOOKING_HOLD_TTL_SECONDS') || 360);
    if (!Number.isFinite(raw)) return 360;
    return Math.min(420, Math.max(300, raw));
  }

  getCancelBeforeHours(): number {
    const raw = Number(this.configService?.get('CANCEL_BEFORE_SHOWTIME_HOURS') || 2);
    if (!Number.isFinite(raw) || raw < 0) return 2;
    return raw;
  }

  private getPendingRateLimitConfig(): { maxRequests: number; windowSeconds: number } {
    const maxRaw = Number(this.configService?.get('BOOKING_PENDING_MAX_PER_WINDOW') || 5);
    const winRaw = Number(this.configService?.get('BOOKING_PENDING_WINDOW_SECONDS') || 900);
    return {
      maxRequests: Number.isFinite(maxRaw) && maxRaw >= 1 ? maxRaw : 5,
      windowSeconds: Number.isFinite(winRaw) && winRaw >= 10 ? winRaw : 900,
    };
  }

  private async enforcePendingRateLimit(userId: number): Promise<void> {
    const { maxRequests, windowSeconds } = this.getPendingRateLimitConfig();
    const rl = await this.redis.consumeSlidingRateLimit(
      `booking:pending:rl:${userId}`,
      maxRequests,
      windowSeconds,
    );
    if (!rl.allowed) {
      throw new HttpException(
        'Bạn đã thao tác giữ chỗ quá nhiều lần liên tiếp. Vui lòng thử lại sau ít phút.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }

  private getSeatSurcharge(seatType: SeatType | string): number {
    if (seatType === SeatType.VIP || seatType === 'VIP') return 15000;
    if (seatType === SeatType.COUPLE || seatType === 'COUPLE') return 30000;
    return 0;
  }

  private async computeSeatUnitPrice(params: {
    basePrice: number;
    theaterId?: number | null;
    screenType: string;
    startTime: Date | string;
    seatType: SeatType | string;
  }): Promise<number> {
    if (this.pricingService) {
      const calc = await this.pricingService.calculateSeatPrice(params);
      return calc.finalPrice;
    }
    return params.basePrice + this.getSeatSurcharge(params.seatType);
  }

  private buildFallbackRoomSeats(showtimeId: number) {
    const rows = ['A', 'B', 'C', 'D', 'E', 'F'];
    const seats: any[] = [];
    let idCounter = 1;
    for (const r of rows) {
      for (let num = 1; num <= 8; num++) {
        const isVip = r === 'E' || r === 'F';
        seats.push({
          id: idCounter++,
          roomId: 1,
          seatRow: r,
          seatNumber: num,
          seatType: isVip ? SeatType.VIP : SeatType.STANDARD,
          status: SeatStatus.ACTIVE,
          isAisleAfter: false,
          coupleGroupId: null,
          showtimeId,
        });
      }
    }
    return seats;
  }

  private async syncFallbackShowtimeCache(showtimeId: number): Promise<void> {
    const now = new Date();
    const stateMap: Record<string, { status: string; userId: number; heldUntil: string | null }> = {};
    for (const t of this.fallbackTickets) {
      if (t.showtimeId !== showtimeId) continue;
      if (t.status === TicketStatus.BOOKED || t.status === TicketStatus.CHECKED_IN) {
        stateMap[String(t.seatId)] = { status: 'BOOKED', userId: t.userId, heldUntil: null };
      } else if (
        t.status === TicketStatus.PENDING &&
        t.heldUntil &&
        new Date(t.heldUntil) > now
      ) {
        stateMap[String(t.seatId)] = {
          status: 'PENDING',
          userId: t.userId,
          heldUntil: new Date(t.heldUntil).toISOString(),
        };
      }
    }
    await this.redis.setCache(`fallback:showtime:seats:${showtimeId}`, stateMap, 3600);
  }

  private async releaseFallbackOrderResources(order: any, reason: string): Promise<void> {
    if (!order) return;
    if (
      order.concessionItems?.length > 0 &&
      order.concessionPickupStatus !== ConcessionPickupStatus.CANCELLED
    ) {
      this.concessionsService?.restoreFallbackStock(
        order.theaterId || 1,
        order.concessionItems,
      );
      order.concessionPickupStatus = ConcessionPickupStatus.CANCELLED;
      for (const ci of order.concessionItems) {
        ci.pickupStatus = ConcessionPickupStatus.CANCELLED;
      }
      this.concessionsService?.syncFallbackPickupStatus(
        order.bookingCode,
        ConcessionPickupStatus.CANCELLED,
      );
    }

    if (order.pointsUsed > 0) {
      await this.loyaltyService?.refundRedeemedPoints({
        userId: order.userId,
        orderId: order.id,
        bookingCode: order.bookingCode,
        pointsUsed: order.pointsUsed,
        reason,
      });
    }
  }

  private async releaseDbOrderResourcesInTx(
    tx: any,
    order: {
      id: number;
      userId: number;
      bookingCode: string;
      pointsUsed?: number;
      concessionPickupStatus?: ConcessionPickupStatus;
      concessionItems?: Array<{ itemId: number; quantity: number }>;
      showtime?: { room?: { theaterId: number } };
    },
    reason: string,
  ): Promise<void> {
    if (
      order.concessionItems?.length &&
      order.concessionPickupStatus !== ConcessionPickupStatus.CANCELLED
    ) {
      const theaterId = order.showtime?.room?.theaterId;
      if (theaterId) {
        await this.concessionsService?.restoreStock(theaterId, order.concessionItems, tx);
      }
      await tx.order.update({
        where: { id: order.id },
        data: { concessionPickupStatus: ConcessionPickupStatus.CANCELLED },
      });
      await tx.orderConcessionItem.updateMany({
        where: { orderId: order.id },
        data: { pickupStatus: ConcessionPickupStatus.CANCELLED },
      });
    }

    if (order.pointsUsed && order.pointsUsed > 0) {
      await this.loyaltyService?.refundRedeemedPoints(
        {
          userId: order.userId,
          orderId: order.id,
          bookingCode: order.bookingCode,
          pointsUsed: order.pointsUsed,
          reason,
        },
        tx,
      );
    }
  }

  /**
   * Được gọi từ PaymentsService khi VNPay thất bại để hoàn tồn kho bắp nước & điểm thưởng
   */
  async releaseResourcesOnPaymentFail(bookingCode: string, reason: string): Promise<void> {
    if (!this.prisma.isConnected()) {
      const order = this.getFallbackOrder(bookingCode);
      await this.releaseFallbackOrderResources(order, reason);
      return;
    }

    const order = await this.prisma.order.findUnique({
      where: { bookingCode },
      include: {
        concessionItems: true,
        showtime: { include: { room: { select: { theaterId: true } } } },
      },
    });
    if (!order) return;

    await this.prisma.$transaction(async (tx) => {
      await this.releaseDbOrderResourcesInTx(tx, order, reason);
    });
  }

  getFallbackPayment(bookingCode: string) {
    return this.fallbackPayments.find((p) => p.bookingCode === bookingCode) || null;
  }

  getFallbackOrder(bookingCode: string) {
    return this.fallbackOrders.find((o) => o.bookingCode === bookingCode) || null;
  }

  getFallbackRefunds() {
    return [...this.fallbackRefunds].sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
    );
  }

  getFallbackOrders() {
    return [...this.fallbackOrders];
  }

  getFallbackTickets() {
    return [...this.fallbackTickets];
  }

  getFallbackPayments() {
    return [...this.fallbackPayments];
  }

  processFallbackRefund(refundId: number, status: RefundStatus, adminId: number, note?: string) {
    const req = this.fallbackRefunds.find((r) => r.id === refundId);
    if (!req) throw new NotFoundException('Không tìm thấy yêu cầu hoàn tiền.');
    req.status = status;
    req.processedBy = adminId;
    req.processedAt = new Date();
    req.note = note || req.note;

    const order = this.fallbackOrders.find((o) => o.id === req.orderId);
    const payment = this.fallbackPayments.find((p) => p.bookingCode === order?.bookingCode);

    if (status === RefundStatus.COMPLETED) {
      if (order) order.status = OrderStatus.REFUNDED;
      if (payment) payment.status = PaymentStatus.REFUNDED;
    } else if (status === RefundStatus.REJECTED) {
      if (order) order.status = OrderStatus.CANCELLED;
    }
    return req;
  }

  /**
   * Được gọi từ ShowtimesService khi hủy suất chiếu khẩn cấp ở chế độ fallback in-memory
   */
  async handleEmergencyCancelFallbackOrders(
    showtimeId: number,
    reason: string,
    actorUserId?: number,
    movieTitle = 'Suất chiếu CineCore',
  ): Promise<{ cancelledPendingOrders: number; refundPendingOrders: number }> {
    const now = new Date();
    const affectedOrders = this.fallbackOrders.filter(
      (o) =>
        o.showtimeId === showtimeId &&
        (o.status === OrderStatus.PENDING || o.status === OrderStatus.PAID),
    );

    let cancelledPendingOrders = 0;
    let refundPendingOrders = 0;
    const releasedSeatIds: number[] = [];

    for (const order of affectedOrders) {
      const tickets = this.fallbackTickets.filter(
        (t) => t.bookingCode === order.bookingCode || t.orderId === order.id,
      );
      for (const t of tickets) {
        t.status = TicketStatus.CANCELLED;
        t.heldUntil = null;
        releasedSeatIds.push(t.seatId);
      }

      await this.releaseFallbackOrderResources(order, `[Hủy suất chiếu] ${reason}`);

      if (order.status === OrderStatus.PENDING) {
        cancelledPendingOrders++;
        order.status = OrderStatus.CANCELLED;
        order.cancelReason = `SHOWTIME_EMERGENCY_CANCEL: ${reason}`;
        order.cancelledAt = now;
        const pay = this.getFallbackPayment(order.bookingCode);
        if (pay && pay.status === PaymentStatus.PENDING) {
          pay.status = PaymentStatus.FAILED;
        }
      } else if (order.status === OrderStatus.PAID) {
        refundPendingOrders++;
        order.status = OrderStatus.REFUND_PENDING;
        order.cancelReason = `SHOWTIME_EMERGENCY_CANCEL: ${reason}`;
        order.cancelledAt = now;

        this.fallbackRefunds.unshift({
          id: this.fallbackRefunds.length + 1,
          orderId: order.id,
          bookingCode: order.bookingCode,
          userId: order.userId,
          reason: `[Hủy suất chiếu] ${reason}`,
          amount: Number(order.totalAmount),
          status: RefundStatus.PENDING,
          createdAt: now,
        });

        const rawEmail = order.customerEmail
          ? this.piiCrypto?.decrypt(order.customerEmail) || order.customerEmail
          : 'customer1@cinecore.vn';
        if (rawEmail) {
          void this.emailService?.sendCancellationEmail({
            orderId: order.id,
            userId: order.userId,
            bookingCode: order.bookingCode,
            recipientEmail: rawEmail,
            customerName: order.customerName || 'Quý khách',
            movieTitle,
            reason: `Rạp buộc phải hủy suất chiếu khẩn cấp: ${reason}`,
            refundAmount: Number(order.totalAmount),
          });
        }
      }
    }

    if (releasedSeatIds.length > 0) {
      await this.redis.releaseSeatLocks(showtimeId, releasedSeatIds);
      await this.syncFallbackShowtimeCache(showtimeId);
      this.seatsGateway?.emitSeatsUpdated(
        showtimeId,
        releasedSeatIds.map((seatId) => ({
          seatId,
          status: 'AVAILABLE',
          heldByUserId: null,
          heldUntil: null,
        })),
      );
    }

    if (affectedOrders.length > 0) {
      await this.auditService?.log({
        userId: actorUserId,
        action: 'EMERGENCY_CANCEL_FALLBACK_ORDERS',
        resource: 'Showtime',
        resourceId: showtimeId,
        details: { cancelledPendingOrders, refundPendingOrders, reason },
      });
    }

    return { cancelledPendingOrders, refundPendingOrders };
  }

  async completeFallbackPayment(
    bookingCode: string,
    transactionId?: string,
    responseCode = '00',
    amountVerified = true,
  ) {
    const order = this.getFallbackOrder(bookingCode);
    const payment = this.getFallbackPayment(bookingCode);
    if (payment) {
      payment.status = PaymentStatus.COMPLETED;
      payment.transactionId = transactionId || `TXN${Date.now()}`;
      payment.vnpResponseCode = responseCode;
      payment.vnpAmountVerified = amountVerified;
      payment.paidAt = new Date();
    }
    if (order) {
      order.status = OrderStatus.PAID;
      order.heldUntil = null;
      if (order.concessionItems?.length > 0) {
        this.concessionsService?.registerFallbackPickupOrder(order);
      }
    }
    const tickets = this.fallbackTickets.filter((t) => t.bookingCode === bookingCode);
    for (const t of tickets) {
      t.status = TicketStatus.BOOKED;
      t.heldUntil = null;
      await this.syncFallbackShowtimeCache(t.showtimeId);
      await this.redis.releaseSeatLocks(t.showtimeId, [t.seatId]);
      this.seatsGateway?.emitSeatsUpdated(t.showtimeId, [
        { seatId: t.seatId, status: 'BOOKED', heldByUserId: null, heldUntil: null },
      ]);
    }
    return { order, payment, tickets };
  }

  async failFallbackPayment(bookingCode: string, responseCode = '24') {
    const order = this.getFallbackOrder(bookingCode);
    const payment = this.getFallbackPayment(bookingCode);
    if (payment) {
      payment.status = PaymentStatus.FAILED;
      payment.vnpResponseCode = responseCode;
    }
    if (order) {
      order.status = OrderStatus.CANCELLED;
      order.cancelledAt = new Date();
      await this.releaseFallbackOrderResources(order, `VNPAY_FAILED_${responseCode}`);
    }
    const tickets = this.fallbackTickets.filter((t) => t.bookingCode === bookingCode);
    for (const t of tickets) {
      t.status = TicketStatus.CANCELLED;
      t.heldUntil = null;
      await this.syncFallbackShowtimeCache(t.showtimeId);
      await this.redis.releaseSeatLocks(t.showtimeId, [t.seatId]);
      this.seatsGateway?.emitSeatsUpdated(t.showtimeId, [
        { seatId: t.seatId, status: 'AVAILABLE', heldByUserId: null, heldUntil: null },
      ]);
    }
    return { order, payment, tickets };
  }

  async markFallbackLatePaymentNeedsRefund(bookingCode: string, transactionId?: string, responseCode = '00') {
    const order = this.getFallbackOrder(bookingCode);
    const payment = this.getFallbackPayment(bookingCode);
    if (payment) {
      payment.status = PaymentStatus.NEEDS_REFUND_REVIEW;
      payment.transactionId = transactionId || payment.transactionId;
      payment.vnpResponseCode = responseCode;
    }
    if (order) {
      order.status = OrderStatus.NEEDS_REFUND_REVIEW;
      this.fallbackRefunds.unshift({
        id: this.fallbackRefunds.length + 1,
        orderId: order.id,
        bookingCode,
        userId: order.userId,
        reason: 'Thanh toán VNPay đến trễ sau khi đơn giữ chỗ đã hủy/hết hạn',
        amount: Number(payment?.amount || order.totalAmount || 0),
        status: RefundStatus.PENDING,
        createdAt: new Date(),
      });
    }
    return { order, payment };
  }

  /**
   * Ràng buộc 1 User = 1 Đơn Pending: Tự động hủy toàn bộ đơn PENDING cũ của user
   * (Đồng thời hoàn tồn kho bắp nước & điểm đã đổi nếu có)
   */
  async cancelUserPendingOrders(userId: number, reason = 'AUTO_CANCEL_NEW_CHECKOUT'): Promise<number> {
    const now = new Date();

    if (!this.prisma.isConnected()) {
      const pendingOrders = this.fallbackOrders.filter(
        (o) => o.userId === userId && o.status === OrderStatus.PENDING,
      );
      const pendingTickets = this.fallbackTickets.filter(
        (t) => t.userId === userId && t.status === TicketStatus.PENDING,
      );

      if (!pendingOrders.length && !pendingTickets.length) return 0;

      for (const o of pendingOrders) {
        o.status = OrderStatus.CANCELLED;
        o.cancelReason = reason;
        o.cancelledAt = now;
        await this.releaseFallbackOrderResources(o, reason);
      }
      for (const p of this.fallbackPayments) {
        if (p.userId === userId && p.status === PaymentStatus.PENDING) {
          p.status = PaymentStatus.FAILED;
        }
      }

      const byShowtime = new Map<number, number[]>();
      for (const t of pendingTickets) {
        t.status = TicketStatus.CANCELLED;
        t.heldUntil = null;
        const arr = byShowtime.get(t.showtimeId) || [];
        arr.push(t.seatId);
        byShowtime.set(t.showtimeId, arr);
      }

      for (const [stId, sIds] of byShowtime) {
        await this.redis.releaseSeatLocksIfOwner(stId, sIds, userId);
        await this.syncFallbackShowtimeCache(stId);
        this.seatsGateway?.emitSeatsUpdated(
          stId,
          sIds.map((seatId) => ({
            seatId,
            status: 'AVAILABLE',
            heldByUserId: null,
            heldUntil: null,
          })),
        );
      }

      return Math.max(pendingOrders.length, byShowtime.size);
    }

    const existingPendingTickets = await this.prisma.ticket.findMany({
      where: { userId, status: TicketStatus.PENDING },
      select: { id: true, showtimeId: true, seatId: true, orderId: true, paymentId: true },
    });

    const existingPendingOrders = await this.prisma.order.findMany({
      where: { userId, status: OrderStatus.PENDING },
      include: {
        concessionItems: true,
        showtime: { include: { room: { select: { theaterId: true } } } },
      },
    });

    if (!existingPendingTickets.length && !existingPendingOrders.length) {
      return 0;
    }

    const orderIds = Array.from(
      new Set([
        ...existingPendingOrders.map((o) => o.id),
        ...(existingPendingTickets.map((t) => t.orderId).filter(Boolean) as number[]),
      ]),
    );
    const paymentIds = Array.from(
      new Set(existingPendingTickets.map((t) => t.paymentId).filter(Boolean) as number[]),
    );

    await this.prisma.$transaction(async (tx) => {
      for (const ord of existingPendingOrders) {
        await this.releaseDbOrderResourcesInTx(tx, ord, reason);
      }

      if (orderIds.length) {
        await tx.order.updateMany({
          where: { id: { in: orderIds }, status: OrderStatus.PENDING },
          data: { status: OrderStatus.CANCELLED, cancelReason: reason, cancelledAt: now },
        });
      }
      await tx.ticket.updateMany({
        where: { userId, status: TicketStatus.PENDING },
        data: { status: TicketStatus.CANCELLED, heldUntil: null },
      });
      if (paymentIds.length) {
        await tx.payment.updateMany({
          where: { id: { in: paymentIds }, status: PaymentStatus.PENDING },
          data: { status: PaymentStatus.FAILED },
        });
      } else {
        await tx.payment.updateMany({
          where: { userId, status: PaymentStatus.PENDING },
          data: { status: PaymentStatus.FAILED },
        });
      }
    });

    const byShowtime = new Map<number, number[]>();
    for (const t of existingPendingTickets) {
      const list = byShowtime.get(t.showtimeId) || [];
      list.push(t.seatId);
      byShowtime.set(t.showtimeId, list);
    }

    for (const [stId, sIds] of byShowtime) {
      await this.redis.releaseSeatLocksIfOwner(stId, sIds, userId);
      this.seatsGateway?.emitSeatsUpdated(
        stId,
        sIds.map((seatId) => ({
          seatId,
          status: 'AVAILABLE',
          heldByUserId: null,
          heldUntil: null,
        })),
      );
    }

    return Math.max(orderIds.length, byShowtime.size);
  }

  /**
   * Tạo đơn đặt vé Online (Kênh CUSTOMER):
   * - Cấm CASH / POS_CARD online
   * - Validate 3 quy tắc ghế lẻ CGV/Lotte
   * - Bảng giá động + Combo bắp nước + Đổi điểm Loyalty
   * - Ràng buộc 1 User = 1 Đơn Pending
   * - Chỉ khóa ghế ở bước Checkout với TTL 5-7 phút (mặc định 6 phút = 360s)
   */
  async createBooking(userId: number, dto: CreateBookingDto, reqMeta?: RequestMeta) {
    const { showtimeId, seatIds, paymentMethod } = dto;
    const requestedPoints = Math.floor(Number(dto.usePoints) || 0);
    const uniqueSeatIds = Array.from(new Set(seatIds.map(Number)));

    if (paymentMethod === PaymentMethod.CASH || paymentMethod === PaymentMethod.POS_CARD) {
      throw new ForbiddenException(
        'Thanh toán tiền mặt hoặc quẹt thẻ chỉ áp dụng trực tiếp tại quầy POS của rạp.',
      );
    }

    if (!uniqueSeatIds.length) {
      throw new BadRequestException('Vui lòng chọn ít nhất một ghế.');
    }

    if (uniqueSeatIds.length > 8) {
      throw new BadRequestException('Chỉ được đặt tối đa 8 ghế trong một giao dịch.');
    }

    const userLockAcquired = await this.redis.acquireUserCheckoutLock(userId, 5);
    if (!userLockAcquired) {
      throw new ConflictException(
        'Hệ thống đang xử lý giao dịch trước đó của bạn. Vui lòng đợi vài giây.',
      );
    }

    const holdTtlSeconds = this.getHoldTtlSeconds();

    try {
      // =====================================================
      // MODE A: FALLBACK IN-MEMORY (Khi PostgreSQL chưa bật)
      // =====================================================
      if (!this.prisma.isConnected()) {
        const st =
          FALLBACK_SHOWTIMES.find((s) => s.id === showtimeId) || FALLBACK_SHOWTIMES[0];
        if (!st) {
          throw new NotFoundException('Không tìm thấy suất chiếu.');
        }
        if ((st as any).status === ShowtimeStatus.CANCELLED) {
          throw new BadRequestException('Suất chiếu này đã bị hủy.');
        }
        if (new Date(st.startTime) <= new Date()) {
          throw new BadRequestException('Suất chiếu đã bắt đầu hoặc đã kết thúc.');
        }

        const roomSeats = this.buildFallbackRoomSeats(showtimeId);
        const now = new Date();

        const seatNodes: SeatValidationNode[] = await Promise.all(
          roomSeats.map(async (seat) => {
            const existingTicket = this.fallbackTickets.find(
              (t) =>
                t.showtimeId === showtimeId &&
                t.seatId === seat.id &&
                (t.status === TicketStatus.BOOKED ||
                  t.status === TicketStatus.CHECKED_IN ||
                  (t.status === TicketStatus.PENDING &&
                    t.heldUntil &&
                    new Date(t.heldUntil) > now)),
            );
            let occupancy: SeatValidationNode['occupancy'] = 'AVAILABLE';
            if (existingTicket) {
              if (
                existingTicket.status === TicketStatus.BOOKED ||
                existingTicket.status === TicketStatus.CHECKED_IN
              ) {
                occupancy = 'BOOKED';
              } else {
                occupancy = existingTicket.userId === userId ? 'MY_PENDING' : 'PENDING';
              }
            } else {
              const lockOwner = await this.redis.getSeatLockOwner(showtimeId, seat.id);
              if (lockOwner) {
                occupancy = lockOwner === String(userId) ? 'MY_PENDING' : 'PENDING';
              }
            }
            return {
              id: seat.id,
              seatRow: seat.seatRow,
              seatNumber: seat.seatNumber,
              seatType: seat.seatType,
              occupancy,
              physicalStatus: seat.status,
              isAisleAfter: seat.isAisleAfter,
              coupleGroupId: seat.coupleGroupId,
            };
          }),
        );

        for (const seatId of uniqueSeatIds) {
          const node = seatNodes.find((s) => s.id === seatId);
          if (!node) throw new BadRequestException('Một số ghế không thuộc phòng chiếu này.');
          if (node.occupancy === 'BOOKED' || node.occupancy === 'PENDING') {
            throw new ConflictException('Ghế đã được đặt hoặc đang có người khác giữ chỗ.');
          }
        }

        const validation = this.seatValidation.validate(seatNodes, uniqueSeatIds);
        if (!validation.valid) {
          throw new BadRequestException({
            message: validation.message,
            code: 'ORPHAN_SEAT_VIOLATION',
            violations: validation.violations,
            orphanSeatIds: validation.orphanSeatIds,
          });
        }

        // Tính tiền vé + Combo bắp nước + Kiểm tra điểm trước khi hủy đơn cũ
        const basePrice = Number(st.price || 85000);
        const seatPricesMap = new Map<number, number>();
        let ticketSubtotal = 0;
        for (const seatId of uniqueSeatIds) {
          const seatInfo = roomSeats.find((s) => s.id === seatId)!;
          const seatPrice = await this.computeSeatUnitPrice({
            basePrice,
            theaterId: st.room.theater.id,
            screenType: st.room.screenType,
            startTime: st.startTime,
            seatType: seatInfo.seatType,
          });
          seatPricesMap.set(seatId, seatPrice);
          ticketSubtotal += seatPrice;
        }

        let concessionLines: PricedConcessionLine[] = [];
        let concessionSubtotal = 0;
        if (dto.concessions?.length && this.concessionsService) {
          const priced = await this.concessionsService.validateAndPriceItems(
            st.room.theater.id,
            dto.concessions,
          );
          concessionLines = priced.lines;
          concessionSubtotal = priced.concessionSubtotal;
        }

        const orderSubtotal = ticketSubtotal + concessionSubtotal;
        if (requestedPoints > 0 && this.loyaltyService) {
          const snap = await this.loyaltyService.getUserLoyaltySnapshot(userId);
          if (requestedPoints > snap.loyaltyPoints) {
            throw new BadRequestException('Số điểm tích lũy của bạn không đủ.');
          }
          const maxPts = computeMaxRedeemablePoints(snap.loyaltyPoints, orderSubtotal);
          if (requestedPoints > maxPts) {
            throw new BadRequestException(
              `Chỉ được dùng điểm tối đa 50% giá trị đơn hàng (tối đa ${maxPts} điểm).`,
            );
          }
        }

        await this.enforcePendingRateLimit(userId);

        // 1 User = 1 Đơn Pending: Tự động hủy đơn cũ trước khi khóa ghế mới
        const autoCancelledPreviousCount = await this.cancelUserPendingOrders(userId);

        const { success } = await this.redis.acquireSeatLocks(
          showtimeId,
          uniqueSeatIds,
          userId,
          holdTtlSeconds,
        );
        if (!success) {
          throw new ConflictException(
            'Một hoặc nhiều ghế bạn chọn vừa có người khác giữ chỗ. Vui lòng chọn ghế khác.',
          );
        }

        let stockReserved = false;
        try {
          if (concessionLines.length > 0 && this.concessionsService) {
            this.concessionsService.reserveFallbackStock(st.room.theater.id, concessionLines);
            stockReserved = true;
          }

          const bookingCode = `BK${Date.now()}${Math.floor(100 + Math.random() * 900)}`;
          const heldUntil = new Date(Date.now() + holdTtlSeconds * 1000);
          const orderId = this.fallbackOrders.length + 1;
          const paymentId = this.fallbackPayments.length + 1;

          let pointsUsed = 0;
          let pointsDiscount = 0;
          if (requestedPoints > 0 && this.loyaltyService) {
            const redeemed = await this.loyaltyService.redeemPointsForOrder({
              userId,
              orderId,
              bookingCode,
              pointsToUse: requestedPoints,
              orderSubtotal,
            });
            pointsUsed = redeemed.pointsUsed;
            pointsDiscount = redeemed.pointsDiscount;
          }

          const totalAmount = Math.max(0, orderSubtotal - pointsDiscount);
          const createdTickets: any[] = [];

          for (const seatId of uniqueSeatIds) {
            const seatInfo = roomSeats.find((s) => s.id === seatId)!;
            const seatPrice = seatPricesMap.get(seatId)!;
            const ticketId = this.fallbackTickets.length + 1;
            const qrToken = this.qrTokenService.signTicketToken(ticketId, bookingCode);

            const ticket = {
              id: ticketId,
              orderId,
              showtimeId,
              seatId,
              userId,
              paymentId,
              bookingCode,
              qrToken,
              price: seatPrice,
              status: TicketStatus.PENDING,
              heldUntil,
              checkedInAt: null,
              checkedInBy: null,
              createdAt: new Date(),
              seat: seatInfo,
              showtime: st,
            };
            this.fallbackTickets.push(ticket);
            createdTickets.push(ticket);
          }

          const orderConcessionItems = concessionLines.map((line, idx) => ({
            id: idx + 1,
            orderId,
            itemId: line.itemId,
            itemName: line.itemName,
            quantity: line.quantity,
            unitPrice: line.unitPrice,
            totalPrice: line.totalPrice,
            pickupStatus: ConcessionPickupStatus.PENDING,
          }));

          const order = {
            id: orderId,
            bookingCode,
            userId,
            staffId: null,
            showtimeId,
            theaterId: st.room.theater.id,
            theaterName: st.room.theater.name,
            roomName: st.room.name,
            movieTitle: st.movie.title,
            startTime: st.startTime,
            channel: BookingChannel.ONLINE,
            ticketSubtotal,
            concessionSubtotal,
            pointsUsed,
            pointsDiscount,
            pointsEarned: 0,
            pointsAwardedAt: null,
            concessionPickupStatus:
              orderConcessionItems.length > 0
                ? ConcessionPickupStatus.PENDING
                : ConcessionPickupStatus.NONE,
            concessionItems: orderConcessionItems,
            totalAmount,
            status: OrderStatus.PENDING,
            heldUntil,
            bypassedOrphanSeatRule: false,
            tickets: createdTickets,
            createdAt: new Date(),
          };
          this.fallbackOrders.push(order);

          for (const t of createdTickets) {
            t.order = order;
          }

          this.fallbackPayments.push({
            id: paymentId,
            orderId,
            userId,
            bookingCode,
            amount: totalAmount,
            method: paymentMethod,
            status: PaymentStatus.PENDING,
            paidAt: null,
            tickets: createdTickets,
            createdAt: new Date(),
          });

          await this.syncFallbackShowtimeCache(showtimeId);
          this.seatsGateway?.emitSeatsUpdated(
            showtimeId,
            uniqueSeatIds.map((seatId) => ({
              seatId,
              status: 'PENDING',
              heldByUserId: userId,
              heldUntil: heldUntil.toISOString(),
            })),
          );

          await this.auditService?.log({
            userId,
            action: 'CREATE_BOOKING',
            resource: 'Order',
            resourceId: bookingCode,
            ipAddress: reqMeta?.ipAddress,
            userAgent: reqMeta?.userAgent,
            details: {
              showtimeId,
              seatIds: uniqueSeatIds,
              concessionsCount: orderConcessionItems.length,
              pointsUsed,
              paymentMethod,
              autoCancelledPreviousCount,
            },
          });

          return {
            orderId,
            bookingCode,
            ticketSubtotal,
            concessionSubtotal,
            pointsUsed,
            pointsDiscount,
            totalAmount,
            concessions: orderConcessionItems,
            heldUntil,
            holdTtlSeconds,
            autoCancelledPreviousCount,
            paymentId,
            tickets: createdTickets,
            movieTitle: st.movie.title,
            theaterName: st.room.theater.name,
            roomName: st.room.name,
            startTime: st.startTime,
          };
        } catch (err) {
          if (stockReserved && concessionLines.length > 0 && this.concessionsService) {
            this.concessionsService.restoreFallbackStock(st.room.theater.id, concessionLines);
          }
          await this.redis.releaseSeatLocksIfOwner(showtimeId, uniqueSeatIds, userId);
          throw err;
        }
      }

      // =====================================================
      // MODE B: POSTGRESQL TRANSACTION + REDIS LOCK
      // =====================================================
      const showtime = await this.prisma.showtime.findUnique({
        where: { id: showtimeId },
        include: {
          movie: true,
          room: {
            include: {
              theater: true,
              seats: { orderBy: [{ seatRow: 'asc' }, { seatNumber: 'asc' }] },
            },
          },
        },
      });

      if (!showtime) {
        throw new NotFoundException('Không tìm thấy suất chiếu.');
      }
      if (showtime.status === ShowtimeStatus.CANCELLED) {
        throw new BadRequestException('Suất chiếu này đã bị hủy.');
      }

      if (new Date(showtime.startTime) <= new Date()) {
        throw new BadRequestException('Suất chiếu đã bắt đầu hoặc đã kết thúc.');
      }

      const activeTickets = await this.prisma.ticket.findMany({
        where: {
          showtimeId,
          OR: [
            { status: { in: [TicketStatus.BOOKED, TicketStatus.CHECKED_IN] } },
            { status: TicketStatus.PENDING, heldUntil: { gt: new Date() } },
          ],
        },
      });
      const activeTicketMap = new Map(activeTickets.map((t) => [t.seatId, t]));

      const seatNodes: SeatValidationNode[] = await Promise.all(
        showtime.room.seats.map(async (seat) => {
          const ticket = activeTicketMap.get(seat.id);
          let occupancy: SeatValidationNode['occupancy'] = 'AVAILABLE';
          if (ticket) {
            if (
              ticket.status === TicketStatus.BOOKED ||
              ticket.status === TicketStatus.CHECKED_IN
            ) {
              occupancy = 'BOOKED';
            } else {
              occupancy = ticket.userId === userId ? 'MY_PENDING' : 'PENDING';
            }
          } else {
            const lockOwner = await this.redis.getSeatLockOwner(showtimeId, seat.id);
            if (lockOwner) {
              occupancy = lockOwner === String(userId) ? 'MY_PENDING' : 'PENDING';
            }
          }

          return {
            id: seat.id,
            seatRow: seat.seatRow,
            seatNumber: seat.seatNumber,
            seatType: seat.seatType,
            occupancy,
            physicalStatus: seat.status,
            isAisleAfter: seat.isAisleAfter,
            coupleGroupId: seat.coupleGroupId,
          };
        }),
      );

      for (const seatId of uniqueSeatIds) {
        const node = seatNodes.find((s) => s.id === seatId);
        if (!node) {
          throw new BadRequestException('Một số ghế không thuộc phòng chiếu này.');
        }
        if (node.physicalStatus !== SeatStatus.ACTIVE) {
          throw new BadRequestException(
            `Ghế ${node.seatRow}${node.seatNumber} hiện đang bảo trì hoặc tạm khóa.`,
          );
        }
        if (node.occupancy === 'BOOKED' || node.occupancy === 'PENDING') {
          throw new ConflictException('Ghế đã được đặt hoặc đang có người khác giữ chỗ.');
        }
      }

      // Kiểm tra 3 quy tắc ghế lẻ CGV/Lotte trước khi giữ chỗ
      const validation = this.seatValidation.validate(seatNodes, uniqueSeatIds);
      if (!validation.valid) {
        throw new BadRequestException({
          message: validation.message,
          code: 'ORPHAN_SEAT_VIOLATION',
          violations: validation.violations,
          orphanSeatIds: validation.orphanSeatIds,
        });
      }

      // Tính giá vé + Combo bắp nước + Điểm trước khi hủy đơn cũ
      const basePrice = Number(showtime.price);
      const seatPricesMap = new Map<number, number>();
      let ticketSubtotal = 0;
      for (const seatId of uniqueSeatIds) {
        const node = seatNodes.find((s) => s.id === seatId)!;
        const seatPrice = await this.computeSeatUnitPrice({
          basePrice,
          theaterId: showtime.room.theaterId,
          screenType: showtime.room.screenType,
          startTime: showtime.startTime,
          seatType: node.seatType,
        });
        seatPricesMap.set(seatId, seatPrice);
        ticketSubtotal += seatPrice;
      }

      let concessionLines: PricedConcessionLine[] = [];
      let concessionSubtotal = 0;
      if (dto.concessions?.length && this.concessionsService) {
        const priced = await this.concessionsService.validateAndPriceItems(
          showtime.room.theaterId,
          dto.concessions,
        );
        concessionLines = priced.lines;
        concessionSubtotal = priced.concessionSubtotal;
      }

      const orderSubtotal = ticketSubtotal + concessionSubtotal;
      if (requestedPoints > 0 && this.loyaltyService) {
        const snap = await this.loyaltyService.getUserLoyaltySnapshot(userId);
        if (requestedPoints > snap.loyaltyPoints) {
          throw new BadRequestException('Số điểm tích lũy của bạn không đủ.');
        }
        const maxPts = computeMaxRedeemablePoints(snap.loyaltyPoints, orderSubtotal);
        if (requestedPoints > maxPts) {
          throw new BadRequestException(
            `Chỉ được dùng điểm tối đa 50% giá trị đơn hàng (tối đa ${maxPts} điểm).`,
          );
        }
      }

      await this.enforcePendingRateLimit(userId);

      // Ràng buộc 1 User = 1 Đơn Pending: Tự động hủy đơn PENDING cũ của user
      const autoCancelledPreviousCount = await this.cancelUserPendingOrders(userId);

      // Khóa ghế nguyên tử bằng Redis với TTL 5-7 phút (mặc định 360s = 6 phút)
      const { success } = await this.redis.acquireSeatLocks(
        showtimeId,
        uniqueSeatIds,
        userId,
        holdTtlSeconds,
      );
      if (!success) {
        throw new ConflictException(
          'Một hoặc nhiều ghế bạn chọn vừa có người khác giữ chỗ. Vui lòng chọn ghế khác.',
        );
      }

      try {
        const bookingResult = await this.prisma.$transaction(async (tx) => {
          const conflictingTickets = await tx.ticket.findMany({
            where: {
              showtimeId,
              seatId: { in: uniqueSeatIds },
              OR: [
                { status: { in: [TicketStatus.BOOKED, TicketStatus.CHECKED_IN] } },
                { status: TicketStatus.PENDING, heldUntil: { gt: new Date() } },
              ],
            },
          });

          if (conflictingTickets.length > 0) {
            throw new ConflictException('Ghế đã được đặt hoặc đang có người khác giữ chỗ.');
          }

          const seats = await tx.seat.findMany({
            where: { id: { in: uniqueSeatIds }, roomId: showtime.roomId },
          });

          if (seats.length !== uniqueSeatIds.length) {
            throw new BadRequestException('Một số ghế không thuộc phòng chiếu này.');
          }

          if (concessionLines.length > 0 && this.concessionsService) {
            await this.concessionsService.reserveStockInTx(
              tx,
              showtime.room.theaterId,
              concessionLines,
            );
          }

          const bookingCode = `BK${Date.now()}${Math.floor(100 + Math.random() * 900)}`;
          const heldUntil = new Date(Date.now() + holdTtlSeconds * 1000);

          const ticketCreateData = seats.map((seat) => {
            const seatPrice = seatPricesMap.get(seat.id) ?? basePrice;
            return {
              showtimeId,
              seatId: seat.id,
              userId,
              bookingCode,
              price: seatPrice,
              status: TicketStatus.PENDING,
              heldUntil,
            };
          });

          const order = await tx.order.create({
            data: {
              bookingCode,
              userId,
              showtimeId,
              channel: BookingChannel.ONLINE,
              ticketSubtotal,
              concessionSubtotal,
              concessionPickupStatus:
                concessionLines.length > 0
                  ? ConcessionPickupStatus.PENDING
                  : ConcessionPickupStatus.NONE,
              totalAmount: orderSubtotal,
              status: OrderStatus.PENDING,
              heldUntil,
              bypassedOrphanSeatRule: false,
            },
          });

          let pointsUsed = 0;
          let pointsDiscount = 0;
          if (requestedPoints > 0 && this.loyaltyService) {
            const redeemed = await this.loyaltyService.redeemPointsForOrder(
              {
                userId,
                orderId: order.id,
                bookingCode,
                pointsToUse: requestedPoints,
                orderSubtotal,
              },
              tx,
            );
            pointsUsed = redeemed.pointsUsed;
            pointsDiscount = redeemed.pointsDiscount;
          }

          const finalAmount = Math.max(0, orderSubtotal - pointsDiscount);
          if (pointsUsed > 0) {
            await tx.order.update({
              where: { id: order.id },
              data: {
                pointsUsed,
                pointsDiscount,
                totalAmount: finalAmount,
              },
            });
          }

          const createdConcessions = [];
          for (const line of concessionLines) {
            const oc = await tx.orderConcessionItem.create({
              data: {
                orderId: order.id,
                itemId: line.itemId,
                itemName: line.itemName,
                quantity: line.quantity,
                unitPrice: line.unitPrice,
                totalPrice: line.totalPrice,
                pickupStatus: ConcessionPickupStatus.PENDING,
              },
            });
            createdConcessions.push(oc);
          }

          const payment = await tx.payment.create({
            data: {
              orderId: order.id,
              userId,
              bookingCode,
              amount: finalAmount,
              method: paymentMethod,
              status: PaymentStatus.PENDING,
            },
          });

          const tickets = [];
          for (const t of ticketCreateData) {
            const created = await tx.ticket.create({
              data: {
                ...t,
                orderId: order.id,
                paymentId: payment.id,
              },
            });
            const qrToken = this.qrTokenService.signTicketToken(created.id, bookingCode);
            const updated = await tx.ticket.update({
              where: { id: created.id },
              data: { qrToken },
              include: { seat: true },
            });
            tickets.push(updated);
          }

          return {
            orderId: order.id,
            bookingCode,
            ticketSubtotal,
            concessionSubtotal,
            pointsUsed,
            pointsDiscount,
            totalAmount: finalAmount,
            concessions: createdConcessions,
            heldUntil,
            paymentId: payment.id,
            tickets,
          };
        });

        this.seatsGateway?.emitSeatsUpdated(
          showtimeId,
          uniqueSeatIds.map((seatId) => ({
            seatId,
            status: 'PENDING',
            heldByUserId: userId,
            heldUntil: bookingResult.heldUntil.toISOString(),
          })),
        );

        await this.auditService?.log({
          userId,
          action: 'CREATE_BOOKING',
          resource: 'Order',
          resourceId: bookingResult.bookingCode,
          ipAddress: reqMeta?.ipAddress,
          userAgent: reqMeta?.userAgent,
          details: {
            showtimeId,
            seatIds: uniqueSeatIds,
            concessionsCount: concessionLines.length,
            pointsUsed: bookingResult.pointsUsed,
            paymentMethod,
            holdTtlSeconds,
            autoCancelledPreviousCount,
          },
        });

        return {
          ...bookingResult,
          holdTtlSeconds,
          autoCancelledPreviousCount,
          movieTitle: showtime.movie.title,
          theaterName: showtime.room.theater.name,
          roomName: showtime.room.name,
          startTime: showtime.startTime,
        };
      } catch (err) {
        await this.redis.releaseSeatLocksIfOwner(showtimeId, uniqueSeatIds, userId);
        throw err;
      }
    } finally {
      await this.redis.releaseUserCheckoutLock(userId);
    }
  }

  /**
   * Đặt vé tại quầy POS (Dành riêng cho STAFF / ADMIN):
   * - Được phép BỎ QUA 3 luật ghế lẻ để bán vét ghế đơn còn trống
   * - Hỗ trợ Bảng giá động + Combo bắp nước tại quầy
   * - Hỗ trợ CASH, POS_CARD, VIETQR và chốt BOOKED ngay
   */
  async createPosBooking(
    staffOrId: number | AuthenticatedUser,
    dto: CreatePosBookingDto,
    reqMeta?: RequestMeta,
  ) {
    const staffId = typeof staffOrId === 'number' ? staffOrId : staffOrId.id;
    const staffActor = typeof staffOrId === 'object' ? staffOrId : undefined;
    const { showtimeId, seatIds, paymentMethod, customerEmail, customerName } = dto;
    const uniqueSeatIds = Array.from(new Set(seatIds.map(Number)));

    const allowedPosMethods: PaymentMethod[] = [
      PaymentMethod.CASH,
      PaymentMethod.POS_CARD,
      PaymentMethod.VIETQR,
    ];
    if (!allowedPosMethods.includes(paymentMethod)) {
      throw new BadRequestException(
        'Quầy POS chỉ hỗ trợ Tiền mặt (CASH), Thẻ POS (POS_CARD) hoặc VietQR.',
      );
    }

    if (!uniqueSeatIds.length) {
      throw new BadRequestException('Vui lòng chọn ít nhất một ghế.');
    }

    if (uniqueSeatIds.length > 8) {
      throw new BadRequestException('Chỉ được xuất tối đa 8 ghế trong một giao dịch POS.');
    }

    const { success } = await this.redis.acquireSeatLocks(showtimeId, uniqueSeatIds, staffId, 60);
    if (!success) {
      throw new ConflictException(
        'Một hoặc nhiều ghế vừa có khách khác giữ chỗ hoặc đặt trước đó.',
      );
    }

    try {
      if (!this.prisma.isConnected()) {
        const st =
          FALLBACK_SHOWTIMES.find((s) => s.id === showtimeId) || FALLBACK_SHOWTIMES[0];
        if (!st) throw new NotFoundException('Không tìm thấy suất chiếu.');
        if ((st as any).status === ShowtimeStatus.CANCELLED) {
          throw new BadRequestException('Suất chiếu này đã bị hủy.');
        }
        if (staffActor) {
          assertTheaterScope(staffActor, st.room.theater.id, 'bán vé tại quầy POS');
        }
        if (this.posShiftsService) {
          await this.posShiftsService.requireActiveShiftForSale(staffId, st.room.theater.id);
        }

        const now = new Date();
        const conflict = this.fallbackTickets.find(
          (t) =>
            t.showtimeId === showtimeId &&
            uniqueSeatIds.includes(t.seatId) &&
            (t.status === TicketStatus.BOOKED ||
              t.status === TicketStatus.CHECKED_IN ||
              (t.status === TicketStatus.PENDING && t.heldUntil && new Date(t.heldUntil) > now)),
        );
        if (conflict) {
          throw new ConflictException('Ghế đã có người đặt hoặc đang được giữ chỗ.');
        }

        const roomSeats = this.buildFallbackRoomSeats(showtimeId);
        const basePrice = Number(st.price || 85000);

        let concessionLines: PricedConcessionLine[] = [];
        let concessionSubtotal = 0;
        if (dto.concessions?.length && this.concessionsService) {
          const priced = await this.concessionsService.validateAndPriceItems(
            st.room.theater.id,
            dto.concessions,
          );
          concessionLines = priced.lines;
          concessionSubtotal = priced.concessionSubtotal;
          this.concessionsService.reserveFallbackStock(st.room.theater.id, concessionLines);
        }

        const bookingCode = `POS${Date.now()}${Math.floor(100 + Math.random() * 900)}`;
        const orderId = this.fallbackOrders.length + 1;
        const paymentId = this.fallbackPayments.length + 1;

        let ticketSubtotal = 0;
        const createdTickets: any[] = [];
        for (const seatId of uniqueSeatIds) {
          const seatInfo = roomSeats.find((s) => s.id === seatId);
          if (!seatInfo) throw new BadRequestException('Ghế không hợp lệ.');
          const seatPrice = await this.computeSeatUnitPrice({
            basePrice,
            theaterId: st.room.theater.id,
            screenType: st.room.screenType,
            startTime: st.startTime,
            seatType: seatInfo.seatType,
          });
          ticketSubtotal += seatPrice;
          const ticketId = this.fallbackTickets.length + 1;
          const qrToken = this.qrTokenService.signTicketToken(ticketId, bookingCode);

          const ticket = {
            id: ticketId,
            orderId,
            showtimeId,
            seatId,
            userId: staffId,
            paymentId,
            bookingCode,
            qrToken,
            price: seatPrice,
            status: TicketStatus.BOOKED,
            heldUntil: null,
            createdAt: new Date(),
            seat: seatInfo,
            showtime: st,
          };
          this.fallbackTickets.push(ticket);
          createdTickets.push(ticket);
        }

        const totalAmount = ticketSubtotal + concessionSubtotal;
        const encryptedCustomerEmail = customerEmail
          ? this.piiCrypto?.encrypt(customerEmail.trim().toLowerCase()) || customerEmail
          : null;

        const orderConcessionItems = concessionLines.map((line, idx) => ({
          id: idx + 1,
          orderId,
          itemId: line.itemId,
          itemName: line.itemName,
          quantity: line.quantity,
          unitPrice: line.unitPrice,
          totalPrice: line.totalPrice,
          pickupStatus: ConcessionPickupStatus.PENDING,
        }));

        const shiftId = await this.posShiftsService?.recordPosOrderSale({
          staffId,
          theaterId: st.room.theater.id,
          amount: totalAmount,
          paymentMethod,
        });

        const order = {
          id: orderId,
          bookingCode,
          userId: staffId,
          staffId,
          shiftId: shiftId ?? null,
          showtimeId,
          theaterId: st.room.theater.id,
          theaterName: st.room.theater.name,
          roomName: st.room.name,
          movieTitle: st.movie.title,
          startTime: st.startTime,
          customerName: customerName?.trim() || 'Khách tại quầy',
          channel: BookingChannel.POS_COUNTER,
          ticketSubtotal,
          concessionSubtotal,
          pointsUsed: 0,
          pointsDiscount: 0,
          pointsEarned: 0,
          pointsAwardedAt: null,
          concessionPickupStatus:
            orderConcessionItems.length > 0
              ? ConcessionPickupStatus.PENDING
              : ConcessionPickupStatus.NONE,
          concessionItems: orderConcessionItems,
          totalAmount,
          status: OrderStatus.PAID,
          heldUntil: null,
          customerEmail: encryptedCustomerEmail,
          bypassedOrphanSeatRule: true,
          tickets: createdTickets,
          createdAt: new Date(),
        };
        this.fallbackOrders.push(order);

        if (orderConcessionItems.length > 0) {
          this.concessionsService?.registerFallbackPickupOrder(order);
        }

        this.fallbackPayments.push({
          id: paymentId,
          orderId,
          userId: staffId,
          bookingCode,
          amount: totalAmount,
          method: paymentMethod,
          status: PaymentStatus.COMPLETED,
          paidAt: new Date(),
          tickets: createdTickets,
          createdAt: new Date(),
        });

        await this.syncFallbackShowtimeCache(showtimeId);
        this.seatsGateway?.emitSeatsUpdated(
          showtimeId,
          uniqueSeatIds.map((seatId) => ({
            seatId,
            status: 'BOOKED',
            heldByUserId: null,
            heldUntil: null,
          })),
        );

        await this.auditService?.log({
          userId: staffId,
          action: 'POS_CREATE_BOOKING',
          resource: 'Order',
          resourceId: bookingCode,
          ipAddress: reqMeta?.ipAddress,
          userAgent: reqMeta?.userAgent,
          details: {
            showtimeId,
            seatIds: uniqueSeatIds,
            concessionsCount: orderConcessionItems.length,
            paymentMethod,
            bypassedOrphanSeatRule: true,
          },
        });

        if (customerEmail) {
          void this.emailService?.sendOrderTicketsEmail({
            orderId,
            userId: staffId,
            bookingCode,
            recipientEmail: customerEmail.trim(),
            customerName: customerName?.trim() || 'Quý khách',
            movieTitle: st.movie.title,
            ageRating: (st.movie as any).ageRating,
            theaterName: st.room.theater.name,
            theaterAddress: (st.room.theater as any).address,
            roomName: st.room.name,
            startTime: st.startTime,
            totalAmount,
            concessions: orderConcessionItems,
            tickets: createdTickets.map((t) => ({
              id: t.id,
              seatLabel: `${t.seat.seatRow}${t.seat.seatNumber}`,
              seatType: t.seat.seatType,
              price: Number(t.price),
              qrToken: t.qrToken,
            })),
          });
        }

        return {
          orderId,
          bookingCode,
          shiftId: shiftId ?? null,
          ticketSubtotal,
          concessionSubtotal,
          totalAmount,
          concessions: orderConcessionItems,
          channel: BookingChannel.POS_COUNTER,
          bypassedOrphanSeatRule: true,
          paymentId,
          tickets: createdTickets,
          movieTitle: st.movie.title,
          theaterName: st.room.theater.name,
          roomName: st.room.name,
          startTime: st.startTime,
        };
      }

      // DB MODE
      const showtime = await this.prisma.showtime.findUnique({
        where: { id: showtimeId },
        include: { movie: true, room: { include: { theater: true } } },
      });
      if (!showtime) throw new NotFoundException('Không tìm thấy suất chiếu.');
      if (showtime.status === ShowtimeStatus.CANCELLED) {
        throw new BadRequestException('Suất chiếu này đã bị hủy.');
      }
      if (staffActor) {
        assertTheaterScope(staffActor, showtime.room.theaterId, 'bán vé tại quầy POS');
      }
      if (this.posShiftsService) {
        await this.posShiftsService.requireActiveShiftForSale(staffId, showtime.room.theaterId);
      }
      if (new Date(showtime.endTime) <= new Date()) {
        throw new BadRequestException('Suất chiếu đã kết thúc.');
      }

      let concessionLines: PricedConcessionLine[] = [];
      let concessionSubtotal = 0;
      if (dto.concessions?.length && this.concessionsService) {
        const priced = await this.concessionsService.validateAndPriceItems(
          showtime.room.theaterId,
          dto.concessions,
        );
        concessionLines = priced.lines;
        concessionSubtotal = priced.concessionSubtotal;
      }

      const bookingResult = await this.prisma.$transaction(async (tx) => {
        const conflictingTickets = await tx.ticket.findMany({
          where: {
            showtimeId,
            seatId: { in: uniqueSeatIds },
            OR: [
              { status: { in: [TicketStatus.BOOKED, TicketStatus.CHECKED_IN] } },
              { status: TicketStatus.PENDING, heldUntil: { gt: new Date() } },
            ],
          },
        });
        if (conflictingTickets.length > 0) {
          throw new ConflictException('Ghế đã có người đặt hoặc đang được giữ chỗ.');
        }

        const seats = await tx.seat.findMany({
          where: {
            id: { in: uniqueSeatIds },
            roomId: showtime.roomId,
            status: SeatStatus.ACTIVE,
          },
        });
        if (seats.length !== uniqueSeatIds.length) {
          throw new BadRequestException('Một số ghế không hợp lệ hoặc đang bảo trì.');
        }

        if (concessionLines.length > 0 && this.concessionsService) {
          await this.concessionsService.reserveStockInTx(
            tx,
            showtime.room.theaterId,
            concessionLines,
          );
        }

        const bookingCode = `POS${Date.now()}${Math.floor(100 + Math.random() * 900)}`;
        const basePrice = Number(showtime.price);
        let ticketSubtotal = 0;

        const ticketCreateData = [];
        for (const seat of seats) {
          const seatPrice = await this.computeSeatUnitPrice({
            basePrice,
            theaterId: showtime.room.theaterId,
            screenType: showtime.room.screenType,
            startTime: showtime.startTime,
            seatType: seat.seatType,
          });
          ticketSubtotal += seatPrice;
          ticketCreateData.push({
            showtimeId,
            seatId: seat.id,
            userId: staffId,
            bookingCode,
            price: seatPrice,
            status: TicketStatus.BOOKED,
            heldUntil: null,
          });
        }

        const totalAmount = ticketSubtotal + concessionSubtotal;
        const encryptedCustomerEmail = customerEmail
          ? this.piiCrypto?.encrypt(customerEmail.trim().toLowerCase()) || customerEmail
          : null;

        if (this.posShiftsService) {
          await this.posShiftsService.requireActiveShiftForSale(
            staffId,
            showtime.room.theaterId,
            tx,
          );
        }

        const shiftId = await this.posShiftsService?.recordPosOrderSale(
          {
            staffId,
            theaterId: showtime.room.theaterId,
            amount: totalAmount,
            paymentMethod,
          },
          tx,
        );

        const order = await tx.order.create({
          data: {
            bookingCode,
            userId: staffId,
            staffId,
            shiftId: shiftId ?? null,
            showtimeId,
            channel: BookingChannel.POS_COUNTER,
            ticketSubtotal,
            concessionSubtotal,
            concessionPickupStatus:
              concessionLines.length > 0
                ? ConcessionPickupStatus.PENDING
                : ConcessionPickupStatus.NONE,
            totalAmount,
            status: OrderStatus.PAID,
            heldUntil: null,
            customerEmail: encryptedCustomerEmail,
            bypassedOrphanSeatRule: true,
          },
        });

        const createdConcessions = [];
        for (const line of concessionLines) {
          const oc = await tx.orderConcessionItem.create({
            data: {
              orderId: order.id,
              itemId: line.itemId,
              itemName: line.itemName,
              quantity: line.quantity,
              unitPrice: line.unitPrice,
              totalPrice: line.totalPrice,
              pickupStatus: ConcessionPickupStatus.PENDING,
            },
          });
          createdConcessions.push(oc);
        }

        const payment = await tx.payment.create({
          data: {
            orderId: order.id,
            userId: staffId,
            bookingCode,
            amount: totalAmount,
            method: paymentMethod,
            status: PaymentStatus.COMPLETED,
            paidAt: new Date(),
          },
        });

        const tickets = [];
        for (const t of ticketCreateData) {
          const created = await tx.ticket.create({
            data: { ...t, orderId: order.id, paymentId: payment.id },
          });
          const qrToken = this.qrTokenService.signTicketToken(created.id, bookingCode);
          const updated = await tx.ticket.update({
            where: { id: created.id },
            data: { qrToken },
            include: { seat: true },
          });
          tickets.push(updated);
        }

        return {
          orderId: order.id,
          bookingCode,
          shiftId: shiftId ?? null,
          ticketSubtotal,
          concessionSubtotal,
          totalAmount,
          concessions: createdConcessions,
          paymentId: payment.id,
          tickets,
        };
      });

      this.seatsGateway?.emitSeatsUpdated(
        showtimeId,
        uniqueSeatIds.map((seatId) => ({
          seatId,
          status: 'BOOKED',
          heldByUserId: null,
          heldUntil: null,
        })),
      );

      await this.auditService?.log({
        userId: staffId,
        action: 'POS_CREATE_BOOKING',
        resource: 'Order',
        resourceId: bookingResult.bookingCode,
        ipAddress: reqMeta?.ipAddress,
        userAgent: reqMeta?.userAgent,
        details: {
          showtimeId,
          seatIds: uniqueSeatIds,
          concessionsCount: concessionLines.length,
          paymentMethod,
          bypassedOrphanSeatRule: true,
        },
      });

      if (customerEmail) {
        void this.emailService?.sendOrderTicketsEmail({
          orderId: bookingResult.orderId,
          userId: staffId,
          bookingCode: bookingResult.bookingCode,
          recipientEmail: customerEmail.trim(),
          customerName: customerName?.trim() || 'Quý khách',
          movieTitle: showtime.movie.title,
          ageRating: showtime.movie.ageRating,
          theaterName: showtime.room.theater.name,
          theaterAddress: showtime.room.theater.address,
          roomName: showtime.room.name,
          startTime: showtime.startTime,
          totalAmount: bookingResult.totalAmount,
          concessions: bookingResult.concessions.map((c) => ({
            itemName: c.itemName,
            quantity: c.quantity,
            totalPrice: Number(c.totalPrice),
          })),
          tickets: bookingResult.tickets.map((t) => ({
            id: t.id,
            seatLabel: `${t.seat.seatRow}${t.seat.seatNumber}`,
            seatType: t.seat.seatType,
            price: Number(t.price),
            qrToken: t.qrToken!,
          })),
        });
      }

      return {
        ...bookingResult,
        channel: BookingChannel.POS_COUNTER,
        bypassedOrphanSeatRule: true,
        movieTitle: showtime.movie.title,
        theaterName: showtime.room.theater.name,
        roomName: showtime.room.name,
        startTime: showtime.startTime,
      };
    } finally {
      await this.redis.releaseSeatLocksIfOwner(showtimeId, uniqueSeatIds, staffId);
    }
  }

  /**
   * Khách hàng chủ động hủy đơn giữ chỗ PENDING để trả ghế, hoàn bắp nước & điểm
   */
  async cancelPendingHold(userId: number, bookingCode: string, reqMeta?: RequestMeta) {
    const now = new Date();
    if (!this.prisma.isConnected()) {
      const order = this.getFallbackOrder(bookingCode);
      const tickets = this.fallbackTickets.filter((t) => t.bookingCode === bookingCode);
      if (!tickets.length && !order) {
        throw new NotFoundException('Không tìm thấy đơn giữ chỗ.');
      }
      if ((order?.userId ?? tickets[0]?.userId) !== userId) {
        throw new ForbiddenException('Bạn không có quyền hủy đơn giữ chỗ này.');
      }
      if (order && order.status !== OrderStatus.PENDING) {
        throw new BadRequestException('Chỉ có thể hủy giữ chỗ cho đơn đang chờ thanh toán.');
      }
      if (order) {
        order.status = OrderStatus.CANCELLED;
        order.cancelReason = 'USER_CANCELLED_HOLD';
        order.cancelledAt = now;
        await this.releaseFallbackOrderResources(order, 'USER_CANCELLED_HOLD');
      }
      const payment = this.getFallbackPayment(bookingCode);
      if (payment && payment.status === PaymentStatus.PENDING) {
        payment.status = PaymentStatus.FAILED;
      }
      const seatIds: number[] = [];
      let showtimeId = 0;
      for (const t of tickets) {
        if (t.status === TicketStatus.PENDING) {
          t.status = TicketStatus.CANCELLED;
          t.heldUntil = null;
          seatIds.push(t.seatId);
          showtimeId = t.showtimeId;
        }
      }
      if (showtimeId && seatIds.length) {
        await this.redis.releaseSeatLocksIfOwner(showtimeId, seatIds, userId);
        await this.syncFallbackShowtimeCache(showtimeId);
        this.seatsGateway?.emitSeatsUpdated(
          showtimeId,
          seatIds.map((seatId) => ({
            seatId,
            status: 'AVAILABLE',
            heldByUserId: null,
            heldUntil: null,
          })),
        );
      }
      await this.auditService?.log({
        userId,
        action: 'CANCEL_PENDING_HOLD',
        resource: 'Order',
        resourceId: bookingCode,
        ipAddress: reqMeta?.ipAddress,
        userAgent: reqMeta?.userAgent,
      });
      return { bookingCode, status: OrderStatus.CANCELLED, releasedSeats: seatIds.length };
    }

    const order = await this.prisma.order.findUnique({
      where: { bookingCode },
      include: {
        tickets: true,
        payment: true,
        concessionItems: true,
        showtime: { include: { room: { select: { theaterId: true } } } },
      },
    });
    if (!order) throw new NotFoundException('Không tìm thấy đơn đặt vé.');
    if (order.userId !== userId) {
      throw new ForbiddenException('Bạn không có quyền hủy đơn đặt vé này.');
    }
    if (order.status !== OrderStatus.PENDING) {
      throw new BadRequestException('Chỉ có thể hủy giữ chỗ cho đơn đang chờ thanh toán.');
    }

    await this.prisma.$transaction(async (tx) => {
      await this.releaseDbOrderResourcesInTx(tx, order, 'USER_CANCELLED_HOLD');
      await tx.order.update({
        where: { id: order.id },
        data: {
          status: OrderStatus.CANCELLED,
          cancelReason: 'USER_CANCELLED_HOLD',
          cancelledAt: now,
        },
      });
      await tx.ticket.updateMany({
        where: { orderId: order.id, status: TicketStatus.PENDING },
        data: { status: TicketStatus.CANCELLED, heldUntil: null },
      });
      if (order.payment && order.payment.status === PaymentStatus.PENDING) {
        await tx.payment.update({
          where: { id: order.payment.id },
          data: { status: PaymentStatus.FAILED },
        });
      }
    });

    const seatIds = order.tickets.map((t) => t.seatId);
    await this.redis.releaseSeatLocksIfOwner(order.showtimeId, seatIds, userId);
    this.seatsGateway?.emitSeatsUpdated(
      order.showtimeId,
      seatIds.map((seatId) => ({
        seatId,
        status: 'AVAILABLE',
        heldByUserId: null,
        heldUntil: null,
      })),
    );

    await this.auditService?.log({
      userId,
      action: 'CANCEL_PENDING_HOLD',
      resource: 'Order',
      resourceId: bookingCode,
      ipAddress: reqMeta?.ipAddress,
      userAgent: reqMeta?.userAgent,
    });

    return { bookingCode, status: OrderStatus.CANCELLED, releasedSeats: seatIds.length };
  }

  /**
   * Hủy vé đã thanh toán trước giờ chiếu và tạo yêu cầu hoàn tiền (RefundRequest)
   */
  async cancelPaidBooking(
    userId: number,
    userRole: string,
    bookingCode: string,
    dto: CancelBookingDto,
    reqMeta?: RequestMeta,
  ) {
    const cancelBeforeMs = this.getCancelBeforeHours() * 3600 * 1000;
    const now = new Date();
    const reason = dto.reason?.trim() || 'Khách hàng yêu cầu hủy vé';

    if (!this.prisma.isConnected()) {
      const order = this.getFallbackOrder(bookingCode);
      const tickets = this.fallbackTickets.filter((t) => t.bookingCode === bookingCode);
      if (!order || !tickets.length) throw new NotFoundException('Không tìm thấy đơn đặt vé.');
      if (order.userId !== userId && userRole !== 'ADMIN') {
        throw new ForbiddenException('Bạn không có quyền hủy đơn vé này.');
      }
      if (order.status !== OrderStatus.PAID) {
        throw new BadRequestException('Chỉ có thể hủy và yêu cầu hoàn tiền cho đơn đã thanh toán.');
      }
      if (tickets.some((t) => t.status === TicketStatus.CHECKED_IN)) {
        throw new BadRequestException('Vé đã được soát vào rạp, không thể hủy.');
      }
      const startTime = new Date(tickets[0].showtime.startTime);
      if (userRole !== 'ADMIN' && startTime.getTime() - now.getTime() < cancelBeforeMs) {
        throw new BadRequestException(
          `Chỉ được phép hủy vé trước giờ chiếu tối thiểu ${this.getCancelBeforeHours()} giờ.`,
        );
      }

      order.status = OrderStatus.REFUND_PENDING;
      order.cancelReason = reason;
      order.cancelledAt = now;
      await this.releaseFallbackOrderResources(order, reason);

      const seatIds: number[] = [];
      for (const t of tickets) {
        t.status = TicketStatus.CANCELLED;
        seatIds.push(t.seatId);
      }
      const refund = {
        id: this.fallbackRefunds.length + 1,
        orderId: order.id,
        bookingCode,
        userId: order.userId,
        reason,
        amount: Number(order.totalAmount),
        status: RefundStatus.PENDING,
        createdAt: now,
      };
      this.fallbackRefunds.unshift(refund);

      await this.syncFallbackShowtimeCache(order.showtimeId);
      this.seatsGateway?.emitSeatsUpdated(
        order.showtimeId,
        seatIds.map((seatId) => ({
          seatId,
          status: 'AVAILABLE',
          heldByUserId: null,
          heldUntil: null,
        })),
      );

      await this.auditService?.log({
        userId,
        action: 'CANCEL_PAID_BOOKING',
        resource: 'Order',
        resourceId: bookingCode,
        ipAddress: reqMeta?.ipAddress,
        userAgent: reqMeta?.userAgent,
        details: { reason, refundAmount: order.totalAmount },
      });

      return { bookingCode, status: OrderStatus.REFUND_PENDING, refundRequest: refund };
    }

    const order = await this.prisma.order.findUnique({
      where: { bookingCode },
      include: {
        tickets: true,
        concessionItems: true,
        showtime: { include: { movie: true, room: { select: { theaterId: true } } } },
        user: true,
      },
    });
    if (!order) throw new NotFoundException('Không tìm thấy đơn đặt vé.');
    if (order.userId !== userId && userRole !== 'ADMIN') {
      throw new ForbiddenException('Bạn không có quyền hủy đơn vé này.');
    }
    if (order.status !== OrderStatus.PAID) {
      throw new BadRequestException('Chỉ có thể hủy và yêu cầu hoàn tiền cho đơn đã thanh toán.');
    }
    if (order.tickets.some((t) => t.status === TicketStatus.CHECKED_IN)) {
      throw new BadRequestException('Vé đã được soát vào rạp, không thể hủy.');
    }

    if (
      userRole !== 'ADMIN' &&
      new Date(order.showtime.startTime).getTime() - now.getTime() < cancelBeforeMs
    ) {
      throw new BadRequestException(
        `Chỉ được phép hủy vé trước giờ chiếu tối thiểu ${this.getCancelBeforeHours()} giờ.`,
      );
    }

    const refund = await this.prisma.$transaction(async (tx) => {
      await this.releaseDbOrderResourcesInTx(tx, order, reason);
      await tx.order.update({
        where: { id: order.id },
        data: {
          status: OrderStatus.REFUND_PENDING,
          cancelReason: reason,
          cancelledAt: now,
        },
      });
      await tx.ticket.updateMany({
        where: { orderId: order.id },
        data: { status: TicketStatus.CANCELLED },
      });
      return tx.refundRequest.create({
        data: {
          orderId: order.id,
          userId: order.userId,
          reason,
          amount: order.totalAmount,
          status: RefundStatus.PENDING,
        },
      });
    });

    const seatIds = order.tickets.map((t) => t.seatId);
    this.seatsGateway?.emitSeatsUpdated(
      order.showtimeId,
      seatIds.map((seatId) => ({
        seatId,
        status: 'AVAILABLE',
        heldByUserId: null,
        heldUntil: null,
      })),
    );

    await this.auditService?.log({
      userId,
      action: 'CANCEL_PAID_BOOKING',
      resource: 'Order',
      resourceId: bookingCode,
      ipAddress: reqMeta?.ipAddress,
      userAgent: reqMeta?.userAgent,
      details: { reason, refundId: refund.id, amount: Number(order.totalAmount) },
    });

    const targetEmail = order.customerEmail
      ? this.piiCrypto?.decrypt(order.customerEmail)
      : order.user?.email
        ? this.piiCrypto?.decrypt(order.user.email)
        : undefined;
    const targetName = order.user?.fullName
      ? this.piiCrypto?.decrypt(order.user.fullName) || order.user.username
      : 'Quý khách';

    if (targetEmail) {
      void this.emailService?.sendCancellationEmail({
        orderId: order.id,
        userId: order.userId,
        bookingCode,
        recipientEmail: targetEmail,
        customerName: targetName,
        movieTitle: order.showtime.movie.title,
        reason,
        refundAmount: Number(order.totalAmount),
      });
    }

    return { bookingCode, status: OrderStatus.REFUND_PENDING, refundRequest: refund };
  }

  /**
   * Xác minh mã QR hoặc mã đặt vé trước khi cho vào phòng chiếu
   */
  async verifyQrTicket(
    params: { qrToken?: string; bookingCode?: string; ticketId?: number },
    staffActor?: AuthenticatedUser,
  ) {
    let targetTicketId = params.ticketId ? Number(params.ticketId) : undefined;
    let targetBookingCode = params.bookingCode?.trim();

    if (params.qrToken) {
      const verified = this.qrTokenService.verifyTicketToken(params.qrToken);
      if (!verified.valid) {
        return {
          valid: false,
          checkInState: 'INVALID_SIGNATURE',
          message: 'Mã QR không hợp lệ hoặc có dấu hiệu bị giả mạo (sai chữ ký HMAC).',
        };
      }
      targetTicketId = verified.ticketId;
      targetBookingCode = verified.bookingCode;
    }

    if (!targetTicketId && !targetBookingCode) {
      throw new BadRequestException('Vui lòng cung cấp mã QR hoặc mã đặt vé.');
    }

    let ticket: any = null;
    if (!this.prisma.isConnected()) {
      ticket = this.fallbackTickets.find((t) =>
        targetTicketId
          ? t.id === targetTicketId && (!targetBookingCode || t.bookingCode === targetBookingCode)
          : t.bookingCode === targetBookingCode,
      );
    } else {
      ticket = await this.prisma.ticket.findFirst({
        where: targetTicketId
          ? { id: targetTicketId, ...(targetBookingCode ? { bookingCode: targetBookingCode } : {}) }
          : { bookingCode: targetBookingCode },
        include: {
          seat: true,
          showtime: {
            include: {
              movie: true,
              room: { include: { theater: true } },
            },
          },
          user: { select: { id: true, username: true, fullName: true } },
        },
        orderBy: { id: 'asc' },
      });
      if (ticket?.user?.fullName && this.piiCrypto) {
        ticket = {
          ...ticket,
          user: { ...ticket.user, fullName: this.piiCrypto.decrypt(ticket.user.fullName) },
        };
      }
    }

    if (!ticket) {
      return {
        valid: false,
        checkInState: 'NOT_FOUND',
        message: 'Không tìm thấy thông tin vé trong hệ thống.',
      };
    }

    const now = new Date();
    const startTime = new Date(ticket.showtime.startTime);
    const endTime = new Date(ticket.showtime.endTime);
    const ageRating = ticket.showtime.movie?.ageRating || 'P';
    const requiresIdCheck = /13|16|18/.test(ageRating);

    let checkInState = 'VALID';
    let message = 'Vé hợp lệ — sẵn sàng vào phòng chiếu.';

    if (ticket.status === TicketStatus.CHECKED_IN) {
      checkInState = 'ALREADY_CHECKED_IN';
      message = 'Vé này đã được soát và vào phòng chiếu trước đó!';
    } else if (ticket.status !== TicketStatus.BOOKED) {
      checkInState = 'NOT_PAID';
      message = `Vé đang ở trạng thái ${ticket.status}, không đủ điều kiện vào phòng chiếu.`;
    } else if (now > endTime) {
      checkInState = 'SHOWTIME_ENDED';
      message = 'Suất chiếu của vé này đã kết thúc.';
    } else if (now.getTime() < startTime.getTime() - 60 * 60 * 1000) {
      checkInState = 'TOO_EARLY';
      message = 'Chưa đến khung giờ mở cửa soát vé (chỉ mở trước giờ chiếu 60 phút).';
    }

    if (
      staffActor &&
      staffActor.role !== RoleName.ADMIN &&
      staffActor.theaterId &&
      ticket.showtime?.room?.theater?.id !== staffActor.theaterId
    ) {
      checkInState = 'WRONG_THEATER';
      message = 'Vé này thuộc cụm rạp khác, không thể soát vé tại rạp hiện tại.';
    }

    return {
      valid: checkInState === 'VALID',
      checkInState,
      message,
      requiresIdCheck,
      ticket: {
        id: ticket.id,
        orderId: ticket.orderId || null,
        bookingCode: ticket.bookingCode,
        qrToken: ticket.qrToken,
        status: ticket.status,
        price: Number(ticket.price),
        checkedInAt: ticket.checkedInAt || null,
        seatLabel: `${ticket.seat.seatRow}${ticket.seat.seatNumber}`,
        seatType: ticket.seat.seatType,
        movieTitle: ticket.showtime.movie.title,
        ageRating,
        theaterId: ticket.showtime.room.theater.id,
        theaterName: ticket.showtime.room.theater.name,
        roomName: ticket.showtime.room.name,
        startTime: ticket.showtime.startTime,
        endTime: ticket.showtime.endTime,
      },
    };
  }

  /**
   * Xác nhận soát vé vào rạp (Staff / Admin) + tự động tích điểm thành viên cho đơn
   */
  async checkInTicket(
    staffOrId: number | AuthenticatedUser,
    dto: CheckInTicketDto,
    reqMeta?: RequestMeta,
  ) {
    const staffId = typeof staffOrId === 'number' ? staffOrId : staffOrId.id;
    const staffActor = typeof staffOrId === 'object' ? staffOrId : undefined;
    const verification = await this.verifyQrTicket({
      qrToken: dto.qrToken,
      bookingCode: dto.bookingCode,
      ticketId: dto.ticketId,
    });

    if (!verification.ticket) {
      throw new BadRequestException(verification.message);
    }

    if (staffActor) {
      assertTheaterScope(
        staffActor,
        (verification.ticket as any).theaterId,
        'soát vé vào phòng chiếu',
      );
    }

    if (
      verification.checkInState !== 'VALID' &&
      !(verification.checkInState === 'TOO_EARLY' && dto.forceOverride)
    ) {
      throw new BadRequestException(verification.message);
    }

    const now = new Date();
    const ticketId = verification.ticket.id;
    let loyaltyAward: { awarded: boolean; pointsEarned: number } = {
      awarded: false,
      pointsEarned: 0,
    };

    if (!this.prisma.isConnected()) {
      const ticket = this.fallbackTickets.find((t) => t.id === ticketId);
      if (!ticket) throw new NotFoundException('Không tìm thấy vé.');
      ticket.status = TicketStatus.CHECKED_IN;
      ticket.checkedInAt = now;
      ticket.checkedInBy = staffId;

      const order = this.getFallbackOrder(ticket.bookingCode);
      if (order && this.loyaltyService) {
        loyaltyAward = await this.loyaltyService.awardPointsForCompletedOrder(order);
      }
    } else {
      await this.prisma.ticket.update({
        where: { id: ticketId },
        data: {
          status: TicketStatus.CHECKED_IN,
          checkedInAt: now,
          checkedInBy: staffId,
        },
      });
      if (verification.ticket.orderId && this.loyaltyService) {
        loyaltyAward = await this.loyaltyService.awardPointsForCompletedOrder(
          verification.ticket.orderId,
        );
      }
    }

    await this.auditService?.log({
      userId: staffId,
      action: 'TICKET_CHECK_IN',
      resource: 'Ticket',
      resourceId: ticketId,
      ipAddress: reqMeta?.ipAddress,
      userAgent: reqMeta?.userAgent,
      details: {
        bookingCode: verification.ticket.bookingCode,
        seatLabel: verification.ticket.seatLabel,
        forceOverride: Boolean(dto.forceOverride),
        pointsEarned: loyaltyAward.pointsEarned,
      },
    });

    return {
      ...verification,
      valid: true,
      checkInState: 'CHECKED_IN',
      pointsEarned: loyaltyAward.pointsEarned,
      message: `Soát vé thành công — Ghế ${verification.ticket.seatLabel} đã vào phòng chiếu.`,
      ticket: {
        ...verification.ticket,
        status: TicketStatus.CHECKED_IN,
        checkedInAt: now,
      },
    };
  }

  /**
   * Gửi lại vé điện tử về Gmail người dùng (rate limit 60s)
   */
  async resendTicketEmail(userId: number, bookingCode: string) {
    const allowed = await this.redis.checkRateLimit(`email:resend:${bookingCode}`, 60);
    if (!allowed) {
      throw new BadRequestException(
        'Bạn vừa yêu cầu gửi lại email. Vui lòng đợi 60 giây trước khi thử lại.',
      );
    }

    if (!this.prisma.isConnected()) {
      const order = this.getFallbackOrder(bookingCode);
      const tickets = this.fallbackTickets.filter((t) => t.bookingCode === bookingCode);
      if (!order || !tickets.length) throw new NotFoundException('Không tìm thấy đơn vé.');
      if (order.userId !== userId) throw new ForbiddenException('Không có quyền truy cập đơn vé này.');
      if (order.status !== OrderStatus.PAID) {
        throw new BadRequestException('Đơn vé chưa hoàn tất thanh toán.');
      }

      const recipientEmail = order.customerEmail
        ? this.piiCrypto?.decrypt(order.customerEmail) || order.customerEmail
        : 'customer1@gmail.com';
      const st = tickets[0].showtime;

      const result = await this.emailService?.sendOrderTicketsEmail({
        orderId: order.id,
        userId,
        bookingCode,
        recipientEmail,
        customerName: 'Quý khách',
        movieTitle: st.movie.title,
        ageRating: st.movie.ageRating,
        theaterName: st.room.theater.name,
        theaterAddress: st.room.theater.address,
        roomName: st.room.name,
        startTime: st.startTime,
        totalAmount: Number(order.totalAmount),
        pointsDiscount: Number(order.pointsDiscount || 0),
        concessions: order.concessionItems || [],
        tickets: tickets.map((t) => ({
          id: t.id,
          seatLabel: `${t.seat.seatRow}${t.seat.seatNumber}`,
          seatType: t.seat.seatType,
          price: Number(t.price),
          qrToken: t.qrToken,
        })),
        forceResend: true,
      });
      return { bookingCode, ...result };
    }

    const order = await this.prisma.order.findUnique({
      where: { bookingCode },
      include: {
        user: true,
        concessionItems: true,
        showtime: { include: { movie: true, room: { include: { theater: true } } } },
        tickets: { include: { seat: true } },
      },
    });
    if (!order) throw new NotFoundException('Không tìm thấy đơn đặt vé.');
    if (order.userId !== userId) throw new ForbiddenException('Không có quyền truy cập đơn vé này.');
    if (order.status !== OrderStatus.PAID) {
      throw new BadRequestException('Đơn vé chưa hoàn tất thanh toán.');
    }

    const recipientEmail = order.customerEmail
      ? this.piiCrypto?.decrypt(order.customerEmail)
      : this.piiCrypto?.decrypt(order.user.email);
    const customerName = this.piiCrypto?.decrypt(order.user.fullName) || order.user.username;

    if (!recipientEmail) {
      throw new BadRequestException('Tài khoản chưa có địa chỉ email hợp lệ.');
    }

    const result = await this.emailService?.sendOrderTicketsEmail({
      orderId: order.id,
      userId,
      bookingCode,
      recipientEmail,
      customerName,
      movieTitle: order.showtime.movie.title,
      ageRating: order.showtime.movie.ageRating,
      theaterName: order.showtime.room.theater.name,
      theaterAddress: order.showtime.room.theater.address,
      roomName: order.showtime.room.name,
      startTime: order.showtime.startTime,
      totalAmount: Number(order.totalAmount),
      pointsDiscount: Number(order.pointsDiscount),
      concessions: order.concessionItems.map((c) => ({
        itemName: c.itemName,
        quantity: c.quantity,
        totalPrice: Number(c.totalPrice),
      })),
      tickets: order.tickets.map((t) => ({
        id: t.id,
        seatLabel: `${t.seat.seatRow}${t.seat.seatNumber}`,
        seatType: t.seat.seatType,
        price: Number(t.price),
        qrToken: t.qrToken || this.qrTokenService.signTicketToken(t.id, bookingCode),
      })),
      forceResend: true,
    });

    return { bookingCode, ...result };
  }

  /**
   * Lấy danh sách vé của người dùng hiện tại (kèm thông tin Combo bắp nước & Loyalty của đơn)
   */
  async getUserTickets(userId: number) {
    if (this.prisma.isConnected()) {
      try {
        return await this.prisma.ticket.findMany({
          where: { userId },
          include: {
            seat: true,
            order: {
              include: { concessionItems: true },
            },
            showtime: {
              include: {
                movie: true,
                room: { include: { theater: true } },
              },
            },
            payment: true,
          },
          orderBy: { createdAt: 'desc' },
        });
      } catch {
        // Fallback to in-memory
      }
    }
    return this.fallbackTickets
      .filter((t) => t.userId === userId)
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }

  /**
   * Cron Job chạy mỗi 30 giây: Tự động thu hồi đơn/vé PENDING quá hạn (TTL 5-7 phút),
   * hoàn tồn kho bắp nước & điểm thưởng
   */
  @Cron('*/30 * * * * *')
  async cleanExpiredPendingTickets() {
    const now = new Date();

    if (!this.prisma.isConnected()) {
      const expiredFallback = this.fallbackTickets.filter(
        (t) =>
          t.status === TicketStatus.PENDING &&
          t.heldUntil &&
          new Date(t.heldUntil) <= now,
      );
      if (!expiredFallback.length) return;

      const byShowtime = new Map<number, number[]>();
      const orderIds = new Set<number>();
      const paymentIds = new Set<number>();

      for (const t of expiredFallback) {
        t.status = TicketStatus.EXPIRED;
        t.heldUntil = null;
        if (t.orderId) orderIds.add(t.orderId);
        if (t.paymentId) paymentIds.add(t.paymentId);
        const list = byShowtime.get(t.showtimeId) || [];
        list.push(t.seatId);
        byShowtime.set(t.showtimeId, list);
        await this.redis.releaseSeatLocksIfOwner(t.showtimeId, [t.seatId], t.userId);
      }

      for (const o of this.fallbackOrders) {
        if (orderIds.has(o.id) && o.status === OrderStatus.PENDING) {
          o.status = OrderStatus.EXPIRED;
          await this.releaseFallbackOrderResources(o, 'EXPIRED_HOLD');
        }
      }
      for (const p of this.fallbackPayments) {
        if (paymentIds.has(p.id) && p.status === PaymentStatus.PENDING) {
          p.status = PaymentStatus.FAILED;
        }
      }
      for (const [stId, sIds] of byShowtime) {
        await this.syncFallbackShowtimeCache(stId);
        this.seatsGateway?.emitSeatsUpdated(
          stId,
          sIds.map((seatId) => ({
            seatId,
            status: 'AVAILABLE',
            heldByUserId: null,
            heldUntil: null,
          })),
        );
      }
      return;
    }

    try {
      const expiredTickets = await this.prisma.ticket.findMany({
        where: {
          status: TicketStatus.PENDING,
          heldUntil: { lte: now },
        },
        select: {
          id: true,
          userId: true,
          orderId: true,
          showtimeId: true,
          seatId: true,
          paymentId: true,
        },
      });

      if (!expiredTickets.length) return;

      this.logger.log(`Tìm thấy ${expiredTickets.length} vé PENDING quá hạn cần giải phóng.`);

      const ticketIds = expiredTickets.map((t) => t.id);
      const orderIds = Array.from(
        new Set(expiredTickets.map((t) => t.orderId).filter(Boolean)),
      ) as number[];
      const paymentIds = Array.from(
        new Set(expiredTickets.map((t) => t.paymentId).filter(Boolean)),
      ) as number[];

      const expiredOrders = orderIds.length
        ? await this.prisma.order.findMany({
            where: { id: { in: orderIds }, status: OrderStatus.PENDING },
            include: {
              concessionItems: true,
              showtime: { include: { room: { select: { theaterId: true } } } },
            },
          })
        : [];

      await this.prisma.$transaction(async (tx) => {
        for (const ord of expiredOrders) {
          await this.releaseDbOrderResourcesInTx(tx, ord, 'EXPIRED_HOLD');
        }
        await tx.ticket.updateMany({
          where: { id: { in: ticketIds } },
          data: { status: TicketStatus.EXPIRED, heldUntil: null },
        });
        if (orderIds.length) {
          await tx.order.updateMany({
            where: { id: { in: orderIds }, status: OrderStatus.PENDING },
            data: { status: OrderStatus.EXPIRED },
          });
        }
        if (paymentIds.length) {
          await tx.payment.updateMany({
            where: { id: { in: paymentIds }, status: PaymentStatus.PENDING },
            data: { status: PaymentStatus.FAILED },
          });
        }
      });

      const byShowtime = new Map<number, number[]>();
      for (const t of expiredTickets) {
        await this.redis.releaseSeatLocksIfOwner(t.showtimeId, [t.seatId], t.userId);
        const list = byShowtime.get(t.showtimeId) || [];
        list.push(t.seatId);
        byShowtime.set(t.showtimeId, list);
      }

      for (const [stId, sIds] of byShowtime) {
        this.seatsGateway?.emitSeatsUpdated(
          stId,
          sIds.map((seatId) => ({
            seatId,
            status: 'AVAILABLE',
            heldByUserId: null,
            heldUntil: null,
          })),
        );
      }

      this.logger.log(`Đã giải phóng thành công ${expiredTickets.length} vé hết hạn.`);
    } catch (err: any) {
      this.logger.error(`Lỗi khi dọn dẹp vé PENDING hết hạn: ${err.message}`);
    }
  }
}
