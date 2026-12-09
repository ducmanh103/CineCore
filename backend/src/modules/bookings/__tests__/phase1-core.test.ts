import { describe, it } from 'node:test';
import * as assert from 'node:assert/strict';
import * as crypto from 'crypto';
import { ForbiddenException, BadRequestException, HttpException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PaymentMethod, TicketStatus } from '@prisma/client';
import { QrTokenService } from '../qr-token.service';
import { SeatValidationService } from '../seat-validation.service';
import { BookingsService } from '../bookings.service';
import { PaymentsService } from '../../payments/payments.service';
import { RedisService } from '../../redis/redis.service';
import { PiiCryptoService } from '../../../common/crypto/pii-crypto.service';

function createTestContext() {
  const config = new ConfigService({
    BOOKING_HOLD_TTL_SECONDS: '360',
    CANCEL_BEFORE_SHOWTIME_HOURS: '2',
    QR_SIGNING_SECRET: 'test_qr_secret_cinecore_2026',
    VNPAY_TMN_CODE: '',
    VNPAY_HASH_SECRET: 'TEST_VNPAY_SECRET_2026',
    VNPAY_RETURN_URL: 'http://localhost:5173/booking/vnpay-return',
  });

  const prismaMock: any = {
    isConnected: () => false,
  };

  const redis = new RedisService(config);
  const qrTokenService = new QrTokenService(config);
  const seatValidation = new SeatValidationService();
  const piiCrypto = new PiiCryptoService(config);

  const auditLogs: any[] = [];
  const auditMock: any = {
    log: async (entry: any) => {
      auditLogs.push(entry);
    },
  };

  const emitedEvents: any[] = [];
  const gatewayMock: any = {
    emitSeatsUpdated: (showtimeId: number, updates: any[]) => {
      emitedEvents.push({ showtimeId, updates });
    },
  };

  const sentEmails: any[] = [];
  const emailMock: any = {
    sendOrderTicketsEmail: async (payload: any) => {
      sentEmails.push(payload);
      return { sent: true, mode: 'DEV_PREVIEW' };
    },
    sendCancellationEmail: async () => {},
  };

  const notificationsMock: any = {
    sendTelegramAlert: async () => true,
  };

  const bookingsService = new BookingsService(
    prismaMock,
    redis,
    qrTokenService,
    seatValidation,
    config,
    gatewayMock,
    auditMock,
    emailMock,
    notificationsMock,
    piiCrypto,
  );

  const paymentsService = new PaymentsService(
    config,
    prismaMock,
    redis,
    bookingsService,
    qrTokenService,
    gatewayMock,
    auditMock,
    emailMock,
    notificationsMock,
    piiCrypto,
  );

  return {
    bookingsService,
    paymentsService,
    qrTokenService,
    redis,
    auditLogs,
    emitedEvents,
    sentEmails,
  };
}

describe('Phase 1 Core Flows: QR HMAC, Checkout TTL, 1-Pending, POS Bypass, VNPay IPN', () => {
  it('QrTokenService ký và xác thực chống giả mạo bằng HMAC-SHA256', () => {
    const { qrTokenService } = createTestContext();
    const token = qrTokenService.signTicketToken(42, 'BK173000123');
    assert.ok(token.startsWith('CC1.42.BK173000123.'));

    const ok = qrTokenService.verifyTicketToken(token);
    assert.equal(ok.valid, true);
    assert.equal(ok.ticketId, 42);
    assert.equal(ok.bookingCode, 'BK173000123');

    // Giả mạo ticketId hoặc chữ ký
    const tampered = token.replace('CC1.42.', 'CC1.43.');
    assert.equal(qrTokenService.verifyTicketToken(tampered).valid, false);
    assert.equal(qrTokenService.verifyTicketToken('FAKE_TOKEN').valid, false);
  });

  it('Kênh Online cấm thanh toán CASH / POS_CARD', async () => {
    const { bookingsService } = createTestContext();
    await assert.rejects(
      () =>
        bookingsService.createBooking(10, {
          showtimeId: 1,
          seatIds: [1, 2],
          paymentMethod: PaymentMethod.CASH,
        }),
      ForbiddenException,
    );
  });

  it('Online Checkout chặn ghế lẻ và KHÔNG khóa Redis khi vi phạm', async () => {
    const { bookingsService, redis } = createTestContext();
    await assert.rejects(
      () =>
        bookingsService.createBooking(11, {
          showtimeId: 1,
          seatIds: [2, 3], // bỏ trống ghế A1 sát biên trái
          paymentMethod: PaymentMethod.VNPAY,
        }),
      BadRequestException,
    );

    // Đảm bảo ghế 2 và 3 chưa bị khóa trên Redis
    assert.equal(await redis.getSeatLockOwner(1, 2), null);
    assert.equal(await redis.getSeatLockOwner(1, 3), null);
  });

  it('TTL giữ ghế 6 phút (360s) & Ràng buộc 1 User = 1 Đơn Pending tự hủy đơn cũ', async () => {
    const { bookingsService, redis } = createTestContext();

    // Đơn 1 của User 20: ghế [1, 2]
    const first = await bookingsService.createBooking(20, {
      showtimeId: 1,
      seatIds: [1, 2],
      paymentMethod: PaymentMethod.VNPAY,
    });
    assert.equal(first.holdTtlSeconds, 360);
    assert.equal(first.autoCancelledPreviousCount, 0);
    assert.equal(await redis.getSeatLockOwner(1, 1), '20');

    // Đơn 2 của chính User 20: ghế [9, 10] (B1, B2) -> tự hủy đơn 1
    const second = await bookingsService.createBooking(20, {
      showtimeId: 1,
      seatIds: [9, 10],
      paymentMethod: PaymentMethod.VNPAY,
    });
    assert.equal(second.autoCancelledPreviousCount, 1);

    // Ghế đơn 1 đã được trả trống, ghế đơn 2 đang khóa
    assert.equal(await redis.getSeatLockOwner(1, 1), null);
    assert.equal(await redis.getSeatLockOwner(1, 2), null);
    assert.equal(await redis.getSeatLockOwner(1, 9), '20');
    assert.equal(await redis.getSeatLockOwner(1, 10), '20');

    const myTickets = await bookingsService.getUserTickets(20);
    const oldTickets = myTickets.filter((t) => t.bookingCode === first.bookingCode);
    assert.ok(oldTickets.every((t) => t.status === TicketStatus.CANCELLED));
  });

  it('POS Quầy vé (Staff/Admin) bỏ qua 3 luật ghế lẻ để bán vét ghế đơn và chốt BOOKED ngay', async () => {
    const { bookingsService, sentEmails, auditLogs } = createTestContext();
    // Chọn ghế 2 (A2) bỏ trống ghế 1 (A1) sát biên -> online bị cấm, POS được phép
    const posRes = await bookingsService.createPosBooking(2, {
      showtimeId: 1,
      seatIds: [2],
      paymentMethod: PaymentMethod.CASH,
      customerEmail: 'guest@gmail.com',
      customerName: 'Khách Quầy',
    });

    assert.equal(posRes.bypassedOrphanSeatRule, true);
    assert.equal(posRes.tickets[0].status, TicketStatus.BOOKED);
    assert.ok(posRes.tickets[0].qrToken);
    assert.equal(sentEmails.length, 1);
    assert.equal(sentEmails[0].recipientEmail, 'guest@gmail.com');
    assert.ok(auditLogs.some((a) => a.action === 'POS_CREATE_BOOKING'));
  });

  it('Soát vé QR: Kiểm tra khung giờ TOO_EARLY/forceOverride, VALID + CCCD (T18), và chặn quét lặp lần 2', async () => {
    const { bookingsService } = createTestContext();

    // Suất 1 có startTime = +2h (> 60 phút) -> TOO_EARLY
    const posEarly = await bookingsService.createPosBooking(2, {
      showtimeId: 1,
      seatIds: [5],
      paymentMethod: PaymentMethod.CASH,
    });
    const earlyToken = posEarly.tickets[0].qrToken;

    const verifyEarly = await bookingsService.verifyQrTicket({ qrToken: earlyToken });
    assert.equal(verifyEarly.valid, false);
    assert.equal(verifyEarly.checkInState, 'TOO_EARLY');

    await assert.rejects(
      () => bookingsService.checkInTicket(2, { qrToken: earlyToken }),
      BadRequestException,
    );

    const overrideRes = await bookingsService.checkInTicket(2, {
      qrToken: earlyToken,
      forceOverride: true,
    });
    assert.equal(overrideRes.checkInState, 'CHECKED_IN');

    // Quét lại lần 2 -> ALREADY_CHECKED_IN & chặn check-in
    const verifyDup = await bookingsService.verifyQrTicket({ qrToken: earlyToken });
    assert.equal(verifyDup.valid, false);
    assert.equal(verifyDup.checkInState, 'ALREADY_CHECKED_IN');
    await assert.rejects(
      () => bookingsService.checkInTicket(2, { qrToken: earlyToken }),
      BadRequestException,
    );

    // Suất 3 (phim "Mai", ageRating: T18): đặt startTime vào khung +15 phút -> VALID + requiresIdCheck
    const posT18 = await bookingsService.createPosBooking(2, {
      showtimeId: 3,
      seatIds: [6],
      paymentMethod: PaymentMethod.CASH,
    });
    posT18.tickets[0].showtime = {
      ...posT18.tickets[0].showtime,
      startTime: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
      endTime: new Date(Date.now() + 145 * 60 * 1000).toISOString(),
    };
    const t18Token = posT18.tickets[0].qrToken;

    const verifyT18 = await bookingsService.verifyQrTicket({ qrToken: t18Token });
    assert.equal(verifyT18.valid, true);
    assert.equal(verifyT18.checkInState, 'VALID');
    assert.equal(verifyT18.requiresIdCheck, true);

    const checkInT18 = await bookingsService.checkInTicket(2, { qrToken: t18Token });
    assert.equal(checkInT18.checkInState, 'CHECKED_IN');
  });

  it('VNPay Signature, IPN Idempotency, Amount Check & Chống Late Payment Overbooking', async () => {
    const { bookingsService, paymentsService, sentEmails } = createTestContext();

    // 1. Tạo đơn bình thường và lấy URL sandbox đã ký
    const booking = await bookingsService.createBooking(30, {
      showtimeId: 1,
      seatIds: [1, 2],
      paymentMethod: PaymentMethod.VNPAY,
    });
    const { paymentUrl } = await paymentsService.createVnpayUrl(booking.bookingCode);
    const parsedUrl = new URL(paymentUrl);
    const query: Record<string, string> = {};
    parsedUrl.searchParams.forEach((v, k) => {
      query[k] = v;
    });

    // Từ chối khi thiếu vnp_SecureHash
    const noSigQuery = { ...query };
    delete noSigQuery.vnp_SecureHash;
    const invalidIpn = await paymentsService.processVnpayIpn(noSigQuery);
    assert.equal(invalidIpn.RspCode, '97');

    // Từ chối khi chữ ký hợp lệ nhưng lệch vnp_Amount -> RspCode '04'
    const badAmountParams: Record<string, string> = { ...query, vnp_Amount: '10000' };
    delete badAmountParams.vnp_SecureHash;
    const badSignData = Object.keys(badAmountParams)
      .sort()
      .map(
        (k) =>
          `${encodeURIComponent(k)}=${encodeURIComponent(badAmountParams[k]).replace(/%20/g, '+')}`,
      )
      .join('&');
    badAmountParams.vnp_SecureHash = crypto
      .createHmac('sha512', 'TEST_VNPAY_SECRET_2026')
      .update(Buffer.from(badSignData, 'utf-8'))
      .digest('hex');
    const badAmountIpn = await paymentsService.processVnpayIpn(badAmountParams);
    assert.equal(badAmountIpn.RspCode, '04');

    // Gọi IPN hợp lệ lần 1 -> RspCode '00', chốt BOOKED & gửi email
    const okIpn1 = await paymentsService.processVnpayIpn(query);
    assert.equal(okIpn1.RspCode, '00');
    assert.equal(sentEmails.length, 1);

    // Gọi IPN hợp lệ lần 2 -> Idempotent RspCode '02'
    const okIpn2 = await paymentsService.processVnpayIpn(query);
    assert.equal(okIpn2.RspCode, '02');

    // 2. Kịch bản Late Payment: User tạo đơn rồi hủy giữ chỗ trước khi VNPay báo '00'
    const booking2 = await bookingsService.createBooking(31, {
      showtimeId: 1,
      seatIds: [9, 10],
      paymentMethod: PaymentMethod.VNPAY,
    });
    const { paymentUrl: url2 } = await paymentsService.createVnpayUrl(booking2.bookingCode);
    const query2: Record<string, string> = {};
    new URL(url2).searchParams.forEach((v, k) => {
      query2[k] = v;
    });

    // User hủy giữ chỗ -> ghế trả trống
    await bookingsService.cancelPendingHold(31, booking2.bookingCode);

    // VNPay IPN đến trễ báo thành công -> KHÔNG được chuyển vé thành BOOKED, chuyển NEEDS_REFUND_REVIEW
    const lateIpn = await paymentsService.processVnpayIpn(query2);
    assert.equal(lateIpn.RspCode, '02');
    const order2 = bookingsService.getFallbackOrder(booking2.bookingCode);
    assert.equal(order2.status, 'NEEDS_REFUND_REVIEW');
  });

  it('Cron dọn vé PENDING quá hạn: chuyển Order/Ticket sang EXPIRED và nhả Redis lock', async () => {
    const { bookingsService, redis } = createTestContext();

    const booking = await bookingsService.createBooking(40, {
      showtimeId: 1,
      seatIds: [11, 12],
      paymentMethod: PaymentMethod.VNPAY,
    });
    assert.equal(await redis.getSeatLockOwner(1, 11), '40');

    // Đẩy heldUntil về quá khứ
    const pastDate = new Date(Date.now() - 60_000);
    for (const t of booking.tickets) {
      t.heldUntil = pastDate;
    }

    await bookingsService.cleanExpiredPendingTickets();

    assert.equal(await redis.getSeatLockOwner(1, 11), null);
    assert.equal(await redis.getSeatLockOwner(1, 12), null);
    const order = bookingsService.getFallbackOrder(booking.bookingCode);
    assert.equal(order.status, 'EXPIRED');
    const tickets = await bookingsService.getUserTickets(40);
    assert.ok(tickets.every((t) => t.status === TicketStatus.EXPIRED));
  });

  it('Chống spam giữ chỗ Pending: vượt quá 5 lần/15 phút bị chặn HTTP 429', async () => {
    const { bookingsService } = createTestContext();
    const spamUserId = 77;
    const seatPairs: [number, number][] = [
      [1, 2],
      [9, 10],
      [17, 18],
      [25, 26],
      [33, 34],
    ];

    for (const pair of seatPairs) {
      await bookingsService.createBooking(spamUserId, {
        showtimeId: 1,
        seatIds: pair,
        paymentMethod: PaymentMethod.VNPAY,
      });
    }

    await assert.rejects(
      () =>
        bookingsService.createBooking(spamUserId, {
          showtimeId: 1,
          seatIds: [3, 4],
          paymentMethod: PaymentMethod.VNPAY,
        }),
      (err: any) => err instanceof HttpException && err.getStatus() === 429,
    );
  });

  it('VNPAY_GATEWAY chuẩn hóa IPv4 từ ::1, mã hóa dấu cách thành + và verifyVnpaySignature khớp', async () => {
    const config = new ConfigService({
      BOOKING_HOLD_TTL_SECONDS: '360',
      QR_SIGNING_SECRET: 'test_qr_secret_cinecore_2026',
      VNPAY_TMN_CODE: 'TESTTMN1',
      VNPAY_HASH_SECRET: 'TEST_VNPAY_SECRET_2026',
      VNPAY_URL: 'https://sandbox.vnpayment.vn/paymentv2/vpcpay.html',
      VNPAY_RETURN_URL: 'http://localhost:5173/booking/vnpay-return',
    });
    const prismaMock: any = { isConnected: () => false };
    const redis = new RedisService(config);
    const qrTokenService = new QrTokenService(config);
    const bookingsService = new BookingsService(
      prismaMock,
      redis,
      qrTokenService,
      new SeatValidationService(),
      config,
    );
    const paymentsService = new PaymentsService(
      config,
      prismaMock,
      redis,
      bookingsService,
      qrTokenService,
    );

    const booking = await bookingsService.createBooking(88, {
      showtimeId: 1,
      seatIds: [1, 2],
      paymentMethod: PaymentMethod.VNPAY,
    });
    const { paymentUrl, mode } = await paymentsService.createVnpayUrl(booking.bookingCode, '::1');
    assert.equal(mode, 'VNPAY_GATEWAY');
    assert.ok(paymentUrl.includes('vnp_OrderInfo=Thanh+toan+ve+xem+phim+ma+'));
    assert.ok(!paymentUrl.includes('%20'));

    const parsed = new URL(paymentUrl);
    assert.equal(parsed.searchParams.get('vnp_IpAddr'), '127.0.0.1');

    const decodedQuery: Record<string, string> = {};
    parsed.searchParams.forEach((v, k) => {
      decodedQuery[k] = v;
    });
    assert.equal(paymentsService.verifyVnpaySignature(decodedQuery, 'TEST_VNPAY_SECRET_2026'), true);
  });
});
