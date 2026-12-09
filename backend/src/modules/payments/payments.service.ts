import { Injectable, BadRequestException, ForbiddenException, Optional, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { BookingsService } from '../bookings/bookings.service';
import { QrTokenService } from '../bookings/qr-token.service';
import { SeatsGateway } from '../realtime/seats.gateway';
import { AuditService } from '../audit/audit.service';
import { EmailService } from '../notifications/email.service';
import { NotificationsService } from '../notifications/notifications.service';
import { PiiCryptoService } from '../../common/crypto/pii-crypto.service';
import { AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { OrderStatus, PaymentStatus, RefundStatus, RoleName, TicketStatus } from '@prisma/client';
import { VietnamTime } from '../../common/utils/vietnam-time.util';
import * as crypto from 'crypto';

@Injectable()
export class PaymentsService {
  private readonly logger = new Logger(PaymentsService.name);

  constructor(
    private readonly configService: ConfigService,
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly bookingsService: BookingsService,
    private readonly qrTokenService: QrTokenService,
    @Optional() private readonly seatsGateway?: SeatsGateway,
    @Optional() private readonly auditService?: AuditService,
    @Optional() private readonly emailService?: EmailService,
    @Optional() private readonly notificationsService?: NotificationsService,
    @Optional() private readonly piiCrypto?: PiiCryptoService,
  ) {}

  private getHashSecret(): string {
    return (
      this.configService?.get<string>('VNPAY_HASH_SECRET') ||
      'SANDBOX_HASH_SECRET_CINECORE_2026'
    ).trim();
  }

  private encodeVnpParam(value: string): string {
    return encodeURIComponent(value).replace(/%20/g, '+');
  }

  private normalizeIpAddr(rawIp?: string): string {
    if (!rawIp || typeof rawIp !== 'string') {
      return '127.0.0.1';
    }
    const candidate = rawIp.split(',')[0].trim().replace(/^::ffff:/i, '');
    return /^(?:\d{1,3}\.){3}\d{1,3}$/.test(candidate) ? candidate : '127.0.0.1';
  }

  private formatVnpDate(vnDate: Date): string {
    return [
      vnDate.getUTCFullYear(),
      String(vnDate.getUTCMonth() + 1).padStart(2, '0'),
      String(vnDate.getUTCDate()).padStart(2, '0'),
      String(vnDate.getUTCHours()).padStart(2, '0'),
      String(vnDate.getUTCMinutes()).padStart(2, '0'),
      String(vnDate.getUTCSeconds()).padStart(2, '0'),
    ].join('');
  }

  verifyVnpaySignature(query: Record<string, string>, hashSecret = this.getHashSecret()): boolean {
    const receivedHash = query['vnp_SecureHash'];
    if (!receivedHash || typeof receivedHash !== 'string' || !/^[0-9a-f]+$/i.test(receivedHash)) {
      return false;
    }

    const params: Record<string, string> = {};
    for (const key of Object.keys(query)) {
      if (
        key.startsWith('vnp_') &&
        key !== 'vnp_SecureHash' &&
        key !== 'vnp_SecureHashType' &&
        query[key] !== undefined &&
        query[key] !== null &&
        String(query[key]) !== ''
      ) {
        params[key] = String(query[key]);
      }
    }

    const sortedKeys = Object.keys(params).sort();
    const signData = sortedKeys
      .map((k) => `${this.encodeVnpParam(k)}=${this.encodeVnpParam(params[k])}`)
      .join('&');

    const checkHash = crypto
      .createHmac('sha512', hashSecret)
      .update(Buffer.from(signData, 'utf-8'))
      .digest('hex');

    const receivedBuf = Buffer.from(receivedHash.toLowerCase(), 'utf8');
    const expectedBuf = Buffer.from(checkHash.toLowerCase(), 'utf8');

    if (receivedBuf.length !== expectedBuf.length) {
      return false;
    }

    return crypto.timingSafeEqual(receivedBuf, expectedBuf);
  }

  /**
   * Tạo URL thanh toán VNPay Sandbox (hoặc Local Sandbox Return nếu chưa cấu hình TMN_CODE)
   */
  async createVnpayUrl(bookingCode: string, ipAddr = '127.0.0.1', actor?: AuthenticatedUser) {
    if (!bookingCode) {
      throw new BadRequestException('Thiếu mã đơn đặt vé (bookingCode).');
    }

    let paymentAmount = 100000;
    let heldUntil: Date | null = null;

    if (this.prisma.isConnected()) {
      const payment = await this.prisma.payment.findUnique({
        where: { bookingCode },
        include: { order: true, tickets: true },
      });

      if (!payment) {
        throw new BadRequestException('Không tìm thấy thông tin thanh toán.');
      }

      if (actor && actor.role === RoleName.CUSTOMER && payment.userId !== actor.id) {
        throw new ForbiddenException('Bạn không có quyền thanh toán đơn đặt vé của tài khoản khác.');
      }

      if (payment.status !== PaymentStatus.PENDING) {
        throw new BadRequestException('Đơn hàng đã được thanh toán hoặc đã hủy.');
      }

      heldUntil = payment.order?.heldUntil || payment.tickets[0]?.heldUntil || null;
      if (heldUntil && new Date(heldUntil) <= new Date()) {
        throw new BadRequestException('Đơn giữ chỗ đã hết hạn. Vui lòng chọn ghế và tạo đơn mới.');
      }

      paymentAmount = Number(payment.amount);
    } else {
      const fallbackPayment = this.bookingsService.getFallbackPayment(bookingCode);
      const fallbackOrder = this.bookingsService.getFallbackOrder(bookingCode);
      if (!fallbackPayment) {
        throw new BadRequestException('Không tìm thấy thông tin thanh toán.');
      }
      if (actor && actor.role === RoleName.CUSTOMER && fallbackPayment.userId !== actor.id) {
        throw new ForbiddenException('Bạn không có quyền thanh toán đơn đặt vé của tài khoản khác.');
      }
      if (fallbackPayment.status !== PaymentStatus.PENDING) {
        throw new BadRequestException('Đơn hàng đã được thanh toán hoặc đã hủy.');
      }
      heldUntil = fallbackOrder?.heldUntil ? new Date(fallbackOrder.heldUntil) : null;
      if (heldUntil && heldUntil <= new Date()) {
        throw new BadRequestException('Đơn giữ chỗ đã hết hạn. Vui lòng chọn ghế và tạo đơn mới.');
      }
      paymentAmount = Number(fallbackPayment.amount);
    }

    const tmnCode = (this.configService.get<string>('VNPAY_TMN_CODE') || '').trim();
    const hashSecret = this.getHashSecret();
    const normalizedIp = this.normalizeIpAddr(ipAddr);
    const vnpUrl =
      this.configService.get<string>('VNPAY_URL') ||
      'https://sandbox.vnpayment.vn/paymentv2/vpcpay.html';
    const returnUrl =
      this.configService.get<string>('VNPAY_RETURN_URL') ||
      'http://localhost:5173/booking/vnpay-return';

    const vnNow = VietnamTime.now();
    const createDate = this.formatVnpDate(vnNow);
    const minExpireMs = vnNow.getTime() + 60 * 1000;
    const rawExpireMs = heldUntil
      ? heldUntil.getTime() + 7 * 3600 * 1000
      : vnNow.getTime() + this.bookingsService.getHoldTtlSeconds() * 1000;
    const expireDate = this.formatVnpDate(new Date(Math.max(minExpireMs, rawExpireMs)));

    if (!tmnCode || tmnCode === 'SANDBOX_TMN') {
      const mockReturnParams: Record<string, string> = {
        vnp_Amount: Math.round(paymentAmount * 100).toString(),
        vnp_BankCode: 'NCB',
        vnp_CardType: 'ATM',
        vnp_OrderInfo: `Thanh toan ve xem phim ma ${bookingCode}`,
        vnp_PayDate: createDate,
        vnp_ResponseCode: '00',
        vnp_TmnCode: 'CINECORE_SANDBOX',
        vnp_TransactionNo: `${Date.now()}`,
        vnp_TransactionStatus: '00',
        vnp_TxnRef: bookingCode,
      };

      const sortedKeys = Object.keys(mockReturnParams).sort();
      const signData = sortedKeys
        .map((key) => `${this.encodeVnpParam(key)}=${this.encodeVnpParam(mockReturnParams[key])}`)
        .join('&');

      const signed = crypto
        .createHmac('sha512', hashSecret)
        .update(Buffer.from(signData, 'utf-8'))
        .digest('hex');

      const paymentUrl = `${returnUrl}?${signData}&vnp_SecureHash=${signed}`;
      return { paymentUrl, bookingCode, mode: 'LOCAL_SANDBOX' };
    }

    const vnpParams: Record<string, string> = {
      vnp_Version: '2.1.0',
      vnp_Command: 'pay',
      vnp_TmnCode: tmnCode,
      vnp_Locale: 'vn',
      vnp_CurrCode: 'VND',
      vnp_TxnRef: bookingCode,
      vnp_OrderInfo: `Thanh toan ve xem phim ma ${bookingCode}`,
      vnp_OrderType: 'other',
      vnp_Amount: Math.round(paymentAmount * 100).toString(),
      vnp_ReturnUrl: returnUrl,
      vnp_IpAddr: normalizedIp,
      vnp_CreateDate: createDate,
      vnp_ExpireDate: expireDate,
    };

    const sortedKeys = Object.keys(vnpParams).sort();
    const signData = sortedKeys
      .map((key) => `${this.encodeVnpParam(key)}=${this.encodeVnpParam(vnpParams[key])}`)
      .join('&');

    const signed = crypto
      .createHmac('sha512', hashSecret)
      .update(Buffer.from(signData, 'utf-8'))
      .digest('hex');

    const paymentUrl = `${vnpUrl}?${signData}&vnp_SecureHash=${signed}`;
    return { paymentUrl, bookingCode, mode: 'VNPAY_GATEWAY' };
  }

  private async handleVnpayCallback(
    query: Record<string, string>,
    source: 'RETURN' | 'IPN',
  ) {
    const hashSecret = this.getHashSecret();
    const isSignatureValid = this.verifyVnpaySignature(query, hashSecret);
    const bookingCode = query['vnp_TxnRef'] || '';
    const responseCode = query['vnp_ResponseCode'] || '';
    const transactionNo = query['vnp_TransactionNo'] || undefined;

    if (!isSignatureValid) {
      await this.auditService?.log({
        action: 'VNPAY_INVALID_SIGNATURE',
        resource: 'Payment',
        resourceId: bookingCode,
        details: { source, responseCode },
      });
      return {
        rspCode: '97',
        rspMessage: 'Invalid signature',
        isValid: false,
        isSuccess: false,
        bookingCode,
        responseCode,
        message: 'Chữ ký xác thực VNPay không hợp lệ.',
      };
    }

    if (!bookingCode) {
      return {
        rspCode: '01',
        rspMessage: 'Order not found',
        isValid: false,
        isSuccess: false,
        bookingCode: '',
        responseCode,
        message: 'Thiếu mã đơn đặt vé.',
      };
    }

    // =====================================================
    // FALLBACK MODE
    // =====================================================
    if (!this.prisma.isConnected()) {
      const payment = this.bookingsService.getFallbackPayment(bookingCode);
      const order = this.bookingsService.getFallbackOrder(bookingCode);
      if (!payment) {
        return {
          rspCode: '01',
          rspMessage: 'Order not found',
          isValid: true,
          isSuccess: false,
          bookingCode,
          responseCode,
          message: 'Không tìm thấy giao dịch.',
        };
      }

      const vnpAmount = Number(query['vnp_Amount']);
      const expectedAmount = Math.round(Number(payment.amount) * 100);
      if (!Number.isFinite(vnpAmount) || vnpAmount !== expectedAmount) {
        return {
          rspCode: '04',
          rspMessage: 'Invalid amount',
          isValid: false,
          isSuccess: false,
          bookingCode,
          responseCode,
          message: 'Số tiền thanh toán không khớp với đơn hàng.',
        };
      }

      if (payment.status === PaymentStatus.COMPLETED) {
        return {
          rspCode: '02',
          rspMessage: 'Order already confirmed',
          isValid: true,
          isSuccess: true,
          bookingCode,
          responseCode: '00',
          message: 'Thanh toán thành công qua cổng VNPay',
        };
      }

      if (
        payment.status !== PaymentStatus.PENDING ||
        order?.status === OrderStatus.CANCELLED ||
        order?.status === OrderStatus.EXPIRED
      ) {
        if (responseCode === '00') {
          await this.bookingsService.markFallbackLatePaymentNeedsRefund(
            bookingCode,
            transactionNo,
            responseCode,
          );
          await this.notificationsService?.sendTelegramAlert(
            `⚠️ <b>LATE PAYMENT OVERBOOKING PREVENTED</b>\nĐơn <b>#${bookingCode}</b> đã hủy/hết hạn trước khi VNPay báo thành công. Đã chuyển sang NEEDS_REFUND_REVIEW.`,
          );
        }
        return {
          rspCode: '02',
          rspMessage: 'Order already cancelled or expired',
          isValid: true,
          isSuccess: false,
          bookingCode,
          responseCode,
          message:
            'Đơn giữ chỗ đã hết hạn hoặc đã hủy trước đó. Hệ thống đã ghi nhận kiểm tra hoàn tiền.',
        };
      }

      if (responseCode === '00') {
        const { tickets } = await this.bookingsService.completeFallbackPayment(
          bookingCode,
          transactionNo,
          responseCode,
          true,
        );
        const first = tickets[0];
        if (first && this.emailService) {
          void this.emailService.sendOrderTicketsEmail({
            orderId: order?.id,
            userId: order?.userId,
            bookingCode,
            recipientEmail: 'customer1@gmail.com',
            customerName: 'Quý khách',
            movieTitle: first.showtime.movie.title,
            ageRating: first.showtime.movie.ageRating,
            theaterName: first.showtime.room.theater.name,
            theaterAddress: first.showtime.room.theater.address,
            roomName: first.showtime.room.name,
            startTime: first.showtime.startTime,
            totalAmount: Number(payment.amount),
            pointsDiscount: Number(order?.pointsDiscount || 0),
            concessions: order?.concessionItems || [],
            tickets: tickets.map((t) => ({
              id: t.id,
              seatLabel: `${t.seat.seatRow}${t.seat.seatNumber}`,
              seatType: t.seat.seatType,
              price: Number(t.price),
              qrToken: t.qrToken || this.qrTokenService.signTicketToken(t.id, bookingCode),
            })),
          });
        }

        return {
          rspCode: '00',
          rspMessage: 'Confirm Success',
          isValid: true,
          isSuccess: true,
          bookingCode,
          responseCode,
          message: 'Thanh toán thành công qua cổng VNPay',
        };
      }

      await this.bookingsService.failFallbackPayment(bookingCode, responseCode);
      return {
        rspCode: '00',
        rspMessage: 'Confirm Success',
        isValid: true,
        isSuccess: false,
        bookingCode,
        responseCode,
        message: 'Giao dịch thanh toán chưa hoàn tất hoặc bị hủy',
      };
    }

    // =====================================================
    // POSTGRESQL MODE
    // =====================================================
    const payment = await this.prisma.payment.findUnique({
      where: { bookingCode },
      include: {
        order: { include: { concessionItems: true } },
        user: true,
        tickets: {
          include: {
            seat: true,
            showtime: { include: { movie: true, room: { include: { theater: true } } } },
          },
        },
      },
    });

    if (!payment) {
      return {
        rspCode: '01',
        rspMessage: 'Order not found',
        isValid: true,
        isSuccess: false,
        bookingCode,
        responseCode,
        message: 'Không tìm thấy thông tin thanh toán.',
      };
    }

    const vnpAmount = Number(query['vnp_Amount']);
    const expectedAmount = Math.round(Number(payment.amount) * 100);
    if (!Number.isFinite(vnpAmount) || vnpAmount !== expectedAmount) {
      await this.auditService?.log({
        userId: payment.userId,
        action: 'VNPAY_AMOUNT_MISMATCH',
        resource: 'Payment',
        resourceId: bookingCode,
        details: { expectedAmount, receivedAmount: vnpAmount, source },
      });
      return {
        rspCode: '04',
        rspMessage: 'Invalid amount',
        isValid: false,
        isSuccess: false,
        bookingCode,
        responseCode,
        message: 'Số tiền thanh toán không khớp với đơn hàng.',
      };
    }

    // Idempotency: đã COMPLETED trước đó
    if (payment.status === PaymentStatus.COMPLETED) {
      return {
        rspCode: '02',
        rspMessage: 'Order already confirmed',
        isValid: true,
        isSuccess: true,
        bookingCode,
        responseCode: '00',
        message: 'Thanh toán thành công qua cổng VNPay',
      };
    }

    // Chống Late Payment / Overbooking nếu đơn đã CANCELLED hoặc EXPIRED
    if (
      payment.status !== PaymentStatus.PENDING ||
      payment.order?.status === OrderStatus.CANCELLED ||
      payment.order?.status === OrderStatus.EXPIRED
    ) {
      if (responseCode === '00') {
        await this.prisma.$transaction(async (tx) => {
          await tx.payment.update({
            where: { id: payment.id },
            data: {
              status: PaymentStatus.NEEDS_REFUND_REVIEW,
              transactionId: transactionNo || payment.transactionId,
              vnpResponseCode: responseCode,
              ipnReceivedAt: source === 'IPN' ? new Date() : payment.ipnReceivedAt,
              vnpAmountVerified: true,
            },
          });
          if (payment.orderId) {
            await tx.order.update({
              where: { id: payment.orderId },
              data: { status: OrderStatus.NEEDS_REFUND_REVIEW },
            });
            await tx.refundRequest.create({
              data: {
                orderId: payment.orderId,
                userId: payment.userId,
                reason: 'Thanh toán VNPay đến trễ sau khi đơn giữ chỗ đã hủy/hết hạn',
                amount: payment.amount,
                status: RefundStatus.PENDING,
              },
            });
          }
        });

        await this.auditService?.log({
          userId: payment.userId,
          action: 'VNPAY_LATE_PAYMENT_NEEDS_REFUND',
          resource: 'Order',
          resourceId: bookingCode,
          details: { transactionNo, source, amount: Number(payment.amount) },
        });

        await this.notificationsService?.sendTelegramAlert(
          `⚠️ <b>LATE PAYMENT NEEDS REFUND</b>\nĐơn <b>#${bookingCode}</b> đã hủy/hết hạn trước khi VNPay báo thành công (${Number(payment.amount).toLocaleString('vi-VN')}đ). Đã tạo yêu cầu kiểm tra hoàn tiền.`,
        );
      }

      return {
        rspCode: '02',
        rspMessage: 'Order already cancelled or expired',
        isValid: true,
        isSuccess: false,
        bookingCode,
        responseCode,
        message:
          'Đơn giữ chỗ đã hết hạn hoặc bị hủy trước đó. Hệ thống đã ghi nhận để kiểm tra hoàn tiền.',
      };
    }

    const now = new Date();
    if (responseCode === '00') {
      const alreadyProcessed = await this.prisma.$transaction(async (tx) => {
        const updated = await tx.payment.updateMany({
          where: { id: payment.id, status: PaymentStatus.PENDING },
          data: {
            status: PaymentStatus.COMPLETED,
            transactionId: transactionNo || null,
            vnpResponseCode: responseCode,
            ipnReceivedAt: source === 'IPN' ? now : payment.ipnReceivedAt,
            vnpAmountVerified: true,
            paidAt: now,
          },
        });
        if (updated.count === 0) {
          return true;
        }

        if (payment.orderId) {
          await tx.order.update({
            where: { id: payment.orderId },
            data: { status: OrderStatus.PAID, heldUntil: null },
          });
        }

        await tx.ticket.updateMany({
          where: { paymentId: payment.id },
          data: { status: TicketStatus.BOOKED, heldUntil: null },
        });
        return false;
      });

      if (alreadyProcessed) {
        return {
          rspCode: '02',
          rspMessage: 'Order already confirmed',
          isValid: true,
          isSuccess: true,
          bookingCode,
          responseCode: '00',
          message: 'Thanh toán thành công qua cổng VNPay',
        };
      }

      const byShowtime = new Map<number, number[]>();
      for (const t of payment.tickets) {
        const list = byShowtime.get(t.showtimeId) || [];
        list.push(t.seatId);
        byShowtime.set(t.showtimeId, list);
      }
      for (const [stId, sIds] of byShowtime) {
        await this.redis.releaseSeatLocksIfOwner(stId, sIds, payment.userId);
        this.seatsGateway?.emitSeatsUpdated(
          stId,
          sIds.map((seatId) => ({
            seatId,
            status: 'BOOKED',
            heldByUserId: null,
            heldUntil: null,
          })),
        );
      }

      await this.auditService?.log({
        userId: payment.userId,
        action: 'VNPAY_PAYMENT_CONFIRMED',
        resource: 'Payment',
        resourceId: bookingCode,
        details: { transactionNo, source, amount: Number(payment.amount) },
      });

      // Gửi Email vé điện tử bất đồng bộ (idempotent qua ticketEmailSentAt)
      const firstTicket = payment.tickets[0];
      const recipientEmail = payment.order?.customerEmail
        ? this.piiCrypto?.decrypt(payment.order.customerEmail)
        : payment.user?.email
          ? this.piiCrypto?.decrypt(payment.user.email)
          : undefined;
      const customerName = payment.user?.fullName
        ? this.piiCrypto?.decrypt(payment.user.fullName) || payment.user.username
        : 'Quý khách';

      if (firstTicket && recipientEmail && this.emailService) {
        void this.emailService.sendOrderTicketsEmail({
          orderId: payment.orderId,
          userId: payment.userId,
          bookingCode,
          recipientEmail,
          customerName,
          movieTitle: firstTicket.showtime.movie.title,
          ageRating: firstTicket.showtime.movie.ageRating,
          theaterName: firstTicket.showtime.room.theater.name,
          theaterAddress: firstTicket.showtime.room.theater.address,
          roomName: firstTicket.showtime.room.name,
          startTime: firstTicket.showtime.startTime,
          totalAmount: Number(payment.amount),
          pointsDiscount: Number(payment.order?.pointsDiscount || 0),
          concessions: (payment.order?.concessionItems || []).map((c) => ({
            itemName: c.itemName,
            quantity: c.quantity,
            totalPrice: Number(c.totalPrice),
          })),
          tickets: payment.tickets.map((t) => ({
            id: t.id,
            seatLabel: `${t.seat.seatRow}${t.seat.seatNumber}`,
            seatType: t.seat.seatType,
            price: Number(t.price),
            qrToken: t.qrToken || this.qrTokenService.signTicketToken(t.id, bookingCode),
          })),
        });
      }

      return {
        rspCode: '00',
        rspMessage: 'Confirm Success',
        isValid: true,
        isSuccess: true,
        bookingCode,
        responseCode,
        message: 'Thanh toán thành công qua cổng VNPay',
      };
    }

    // Giao dịch thất bại hoặc khách hủy
    const transitionedToFailed = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.payment.updateMany({
        where: { id: payment.id, status: PaymentStatus.PENDING },
        data: {
          status: PaymentStatus.FAILED,
          vnpResponseCode: responseCode || '24',
          ipnReceivedAt: source === 'IPN' ? now : payment.ipnReceivedAt,
        },
      });
      if (updated.count === 0) {
        return false;
      }
      if (payment.orderId) {
        await tx.order.update({
          where: { id: payment.orderId },
          data: {
            status: OrderStatus.CANCELLED,
            cancelReason: `VNPAY_FAILED_${responseCode || '24'}`,
            cancelledAt: now,
          },
        });
      }
      await tx.ticket.updateMany({
        where: { paymentId: payment.id },
        data: { status: TicketStatus.CANCELLED, heldUntil: null },
      });
      return true;
    });

    if (transitionedToFailed) {
      await this.bookingsService.releaseResourcesOnPaymentFail(
        bookingCode,
        `VNPAY_FAILED_${responseCode || '24'}`,
      );

      const byShowtime = new Map<number, number[]>();
      for (const t of payment.tickets) {
        const list = byShowtime.get(t.showtimeId) || [];
        list.push(t.seatId);
        byShowtime.set(t.showtimeId, list);
      }
      for (const [stId, sIds] of byShowtime) {
        await this.redis.releaseSeatLocksIfOwner(stId, sIds, payment.userId);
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
    }

    return {
      rspCode: '00',
      rspMessage: 'Confirm Success',
      isValid: true,
      isSuccess: false,
      bookingCode,
      responseCode,
      message: 'Giao dịch thanh toán chưa hoàn tất hoặc bị hủy',
    };
  }

  /**
   * Xử lý VNPay Return URL (Khách hàng quay lại sau thanh toán)
   */
  async processVnpayReturn(query: Record<string, string>) {
    const res = await this.handleVnpayCallback(query, 'RETURN');
    return {
      isValid: res.isValid,
      isSuccess: res.isSuccess,
      bookingCode: res.bookingCode,
      responseCode: res.responseCode,
      message: res.message,
    };
  }

  /**
   * Xử lý VNPay IPN Webhook (Server-to-Server callback chuẩn VNPay)
   */
  async processVnpayIpn(query: Record<string, string>) {
    const res = await this.handleVnpayCallback(query, 'IPN');
    return {
      RspCode: res.rspCode,
      Message: res.rspMessage,
    };
  }
}
