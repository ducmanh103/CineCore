import { describe, it } from 'node:test';
import * as assert from 'node:assert/strict';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  ConcessionPickupStatus,
  DayType,
  MembershipTier,
  PaymentMethod,
  SeatType,
} from '@prisma/client';
import {
  PricingService,
  classifyVietnamShowtime,
  computeDynamicSeatPrice,
} from '../../pricing/pricing.service';
import { ConcessionsService } from '../../concessions/concessions.service';
import { LoyaltyService } from '../../loyalty/loyalty.service';
import { QrTokenService } from '../qr-token.service';
import { SeatValidationService } from '../seat-validation.service';
import { BookingsService } from '../bookings.service';
import { PaymentsService } from '../../payments/payments.service';
import { RedisService } from '../../redis/redis.service';
import { PiiCryptoService } from '../../../common/crypto/pii-crypto.service';

function createPhase2Context() {
  const config = new ConfigService({
    BOOKING_HOLD_TTL_SECONDS: '360',
    CANCEL_BEFORE_SHOWTIME_HOURS: '2',
    QR_SIGNING_SECRET: 'test_qr_secret_cinecore_2026',
    VNPAY_TMN_CODE: '',
    VNPAY_HASH_SECRET: 'TEST_VNPAY_SECRET_2026',
    VNPAY_RETURN_URL: 'http://localhost:5173/booking/vnpay-return',
  });

  const prismaMock: any = { isConnected: () => false };
  const redis = new RedisService(config);
  const piiCrypto = new PiiCryptoService(config);
  const qrTokenService = new QrTokenService(config);
  const seatValidation = new SeatValidationService();

  const auditMock: any = { log: async () => {} };
  const gatewayMock: any = { emitSeatsUpdated: () => {} };
  const emailMock: any = {
    sendOrderTicketsEmail: async () => ({ sent: true, mode: 'DEV_PREVIEW' }),
    sendCancellationEmail: async () => {},
  };
  const notificationsMock: any = { sendTelegramAlert: async () => true };

  const concessionsService = new ConcessionsService(prismaMock, auditMock, piiCrypto);
  const loyaltyService = new LoyaltyService(prismaMock, auditMock, piiCrypto);
  const pricingService = new PricingService(
    prismaMock,
    auditMock,
    concessionsService,
    loyaltyService,
  );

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
    pricingService,
    concessionsService,
    loyaltyService,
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
    pricingService,
    concessionsService,
    loyaltyService,
    bookingsService,
    paymentsService,
  };
}

describe('Phase 2 Revenue Engine: Dynamic Pricing, Concessions F&B, Loyalty', () => {
  it('Dynamic Pricing: Tính giá chuẩn theo ngày thường, VIP, COUPLE, IMAX, Thứ 4, Cuối tuần & Ngày lễ', async () => {
    const { pricingService } = createPhase2Context();
    const { rules, holidayDates } = await pricingService.getActiveRulesAndHolidays();

    // Thứ 3 14:00 giờ VN = 07:00 UTC (2026-12-08 là Thứ 3) -> WEEKDAY + AFTERNOON
    const tue = classifyVietnamShowtime('2026-12-08T07:00:00.000Z', holidayDates);
    assert.equal(tue.dayType, DayType.WEEKDAY);

    const stdWeekday = computeDynamicSeatPrice({
      basePrice: 85000,
      screenType: '2D Digital',
      seatType: SeatType.STANDARD,
      dayType: tue.dayType,
      timeSlot: tue.timeSlot,
      rules,
    });
    assert.equal(stdWeekday.finalPrice, 85000);

    const vipWeekday = computeDynamicSeatPrice({
      basePrice: 85000,
      screenType: '2D Digital',
      seatType: SeatType.VIP,
      dayType: tue.dayType,
      timeSlot: tue.timeSlot,
      rules,
    });
    assert.equal(vipWeekday.finalPrice, 100000); // +15k

    const imaxCouple = computeDynamicSeatPrice({
      basePrice: 85000,
      screenType: 'IMAX Laser 4K',
      seatType: SeatType.COUPLE,
      dayType: tue.dayType,
      timeSlot: tue.timeSlot,
      rules,
    });
    assert.equal(imaxCouple.finalPrice, 155000); // 85k + 30k COUPLE + 40k IMAX

    // Thứ 4 vui vẻ (2026-12-09 là Thứ 4) -> đồng giá 50k cho 2D
    const wed = classifyVietnamShowtime('2026-12-09T07:00:00.000Z', holidayDates);
    assert.equal(wed.dayType, DayType.WEDNESDAY);
    const wed2d = computeDynamicSeatPrice({
      basePrice: 85000,
      screenType: '2D Digital',
      seatType: SeatType.STANDARD,
      dayType: wed.dayType,
      timeSlot: wed.timeSlot,
      rules,
    });
    assert.equal(wed2d.finalPrice, 50000);

    // Cuối tuần (+15k)
    const sat = classifyVietnamShowtime('2026-12-12T07:00:00.000Z', holidayDates);
    assert.equal(sat.dayType, DayType.WEEKEND);
    const sat2d = computeDynamicSeatPrice({
      basePrice: 85000,
      screenType: '2D Digital',
      seatType: SeatType.STANDARD,
      dayType: sat.dayType,
      timeSlot: sat.timeSlot,
      rules,
    });
    assert.equal(sat2d.finalPrice, 100000);

    // Ngày lễ (2026-09-02 Quốc Khánh) -> +25k
    const holiday = classifyVietnamShowtime('2026-09-02T07:00:00.000Z', holidayDates);
    assert.equal(holiday.dayType, DayType.HOLIDAY);
    const hol2d = computeDynamicSeatPrice({
      basePrice: 85000,
      screenType: '2D Digital',
      seatType: SeatType.STANDARD,
      dayType: holiday.dayType,
      timeSlot: holiday.timeSlot,
      rules,
    });
    assert.equal(hol2d.finalPrice, 110000);
  });

  it('Dynamic Pricing: Phân tách rõ giá theo Cụm rạp (theaterId), Định dạng phòng (2D/3D/Gold Class/VIP Lounge/IMAX/4DX) và Loại ghế', async () => {
    const { pricingService } = createPhase2Context();
    const { rules, holidayDates } = await pricingService.getActiveRulesAndHolidays();
    const tue = classifyVietnamShowtime('2026-12-08T07:00:00.000Z', holidayDates);

    const calc = (screenType: string, theaterId?: number, seatType: SeatType = SeatType.STANDARD) =>
      computeDynamicSeatPrice({
        basePrice: 85000,
        theaterId,
        screenType,
        seatType,
        dayType: tue.dayType,
        timeSlot: tue.timeSlot,
        rules,
      }).finalPrice;

    // 1. Khác biệt theo định dạng phòng chiếu (không áp phụ thu cụm rạp)
    assert.equal(calc('2D Digital'), 85000);
    assert.equal(calc('3D Digital'), 105000); // +20k 3D
    assert.equal(calc('VIP Lounge'), 115000); // +30k VIP Lounge
    assert.equal(calc('Gold Class'), 120000); // +35k Gold Class
    assert.equal(calc('IMAX Laser 4K'), 125000); // +40k IMAX
    assert.equal(calc('4DX Laser'), 135000); // +50k 4DX
    assert.equal(calc('Gold Class 3D'), 140000); // +20k 3D + 35k Gold Class

    // 2. Khác biệt theo Cụm rạp (cùng phòng 2D Digital, ghế STANDARD)
    assert.equal(calc('2D Digital', 1), 100000); // TP.HCM (+15k)
    assert.equal(calc('2D Digital', 2), 95000); // Hà Nội (+10k)
    assert.equal(calc('2D Digital', 3), 85000); // Đà Nẵng (0k)
    assert.equal(calc('2D Digital', 4), 80000); // Cần Thơ (-5k)
    assert.equal(calc('2D Digital', 5), 80000); // Huế (-5k)

    // 3. Kết hợp cả 3 chiều: TP.HCM (+15k) + IMAX (+40k) + ghế VIP (+15k)
    assert.equal(calc('IMAX Laser 4K', 1, SeatType.VIP), 155000);
  });

  it('Concessions F&B: Trừ tồn kho, chặn hết hàng, tự hoàn tồn kho khi hủy & quy trình Pickup Quầy', async () => {
    const { concessionsService, bookingsService, paymentsService } = createPhase2Context();

    // Giới hạn tồn kho item 1 tại rạp 1 còn 3 phần
    await concessionsService.upsertTheaterStock({
      theaterId: 1,
      itemId: 1,
      stockQuantity: 3,
      isAvailable: true,
    });

    // Đặt vượt quá tồn kho (4 phần) -> ConflictException
    await assert.rejects(
      () =>
        bookingsService.createBooking(50, {
          showtimeId: 1,
          seatIds: [1, 2],
          paymentMethod: PaymentMethod.VNPAY,
          concessions: [{ itemId: 1, quantity: 4 }],
        }),
      ConflictException,
    );

    // Đặt hợp lệ 2 phần -> tồn kho giảm từ 3 xuống 1
    const b1 = await bookingsService.createBooking(50, {
      showtimeId: 1,
      seatIds: [1, 2],
      paymentMethod: PaymentMethod.VNPAY,
      concessions: [{ itemId: 1, quantity: 2 }],
    });
    assert.equal(b1.concessionSubtotal, 158000); // 79k * 2
    let items = await concessionsService.findAvailableForTheater(1);
    assert.equal(items.find((i) => i.id === 1)?.stockQuantity, 1);

    // Khách hủy giữ chỗ -> tồn kho hoàn lại về 3
    await bookingsService.cancelPendingHold(50, b1.bookingCode);
    items = await concessionsService.findAvailableForTheater(1);
    assert.equal(items.find((i) => i.id === 1)?.stockQuantity, 3);

    // Khách đặt lại 2 phần và thanh toán VNPay thành công -> vào Pickup Queue
    const b2 = await bookingsService.createBooking(51, {
      showtimeId: 1,
      seatIds: [3, 4],
      paymentMethod: PaymentMethod.VNPAY,
      concessions: [{ itemId: 1, quantity: 2 }],
    });
    const { paymentUrl } = await paymentsService.createVnpayUrl(b2.bookingCode);
    const query: Record<string, string> = {};
    new URL(paymentUrl).searchParams.forEach((v, k) => {
      query[k] = v;
    });
    const ipnRes = await paymentsService.processVnpayIpn(query);
    assert.equal(ipnRes.RspCode, '00');

    const queue = await concessionsService.getPickupQueue(1, ConcessionPickupStatus.PENDING);
    assert.ok(queue.some((q) => q.bookingCode === b2.bookingCode));

    await concessionsService.updateOrderPickupStatus(
      b2.bookingCode,
      ConcessionPickupStatus.PREPARING,
      2,
    );
    const done = await concessionsService.updateOrderPickupStatus(
      b2.bookingCode,
      ConcessionPickupStatus.PICKED_UP,
      2,
    );
    assert.equal(done.concessionPickupStatus, ConcessionPickupStatus.PICKED_UP);
  });

  it('Loyalty: Đổi điểm (giới hạn 50%), Hoàn điểm khi hủy, Tích điểm khi Check-in & Tự nâng hạng VIP/VVIP', async () => {
    const { loyaltyService, bookingsService, paymentsService } = createPhase2Context();

    // Cấp 500 điểm (tương đương 500.000đ) cho User 60
    loyaltyService.setFallbackMemberState(60, {
      membershipTier: MembershipTier.MEMBER,
      loyaltyPoints: 500,
      totalSpentYear: 1_900_000,
    });

    // Chặn đổi vượt quá 50% đơn hàng
    await assert.rejects(
      () =>
        bookingsService.createBooking(60, {
          showtimeId: 1,
          seatIds: [1, 2],
          paymentMethod: PaymentMethod.VNPAY,
          usePoints: 400, // 400k > 50% tổng đơn 2 vé
        }),
      BadRequestException,
    );

    // Đổi 40 điểm (-40.000đ)
    const b1 = await bookingsService.createBooking(60, {
      showtimeId: 1,
      seatIds: [1, 2],
      paymentMethod: PaymentMethod.VNPAY,
      usePoints: 40,
    });
    assert.equal(b1.pointsUsed, 40);
    assert.equal(b1.pointsDiscount, 40000);
    assert.equal(b1.totalAmount, b1.ticketSubtotal - 40000);

    let snap = await loyaltyService.getUserLoyaltySnapshot(60);
    assert.equal(snap.loyaltyPoints, 460);

    // Hủy giữ chỗ -> tự hoàn 40 điểm về 500
    await bookingsService.cancelPendingHold(60, b1.bookingCode);
    snap = await loyaltyService.getUserLoyaltySnapshot(60);
    assert.equal(snap.loyaltyPoints, 500);

    // Đặt lại với 20 điểm + 2 Combo (158k) để tổng tiền thực trả > 100k -> tổng chi tiêu năm >= 2.000.000đ -> Lên hạng VIP!
    const b2 = await bookingsService.createBooking(60, {
      showtimeId: 1,
      seatIds: [1, 2],
      paymentMethod: PaymentMethod.VNPAY,
      concessions: [{ itemId: 1, quantity: 2 }],
      usePoints: 20,
    });
    const { paymentUrl } = await paymentsService.createVnpayUrl(b2.bookingCode);
    const query: Record<string, string> = {};
    new URL(paymentUrl).searchParams.forEach((v, k) => {
      query[k] = v;
    });
    await paymentsService.processVnpayIpn(query);

    // Check-in vé -> tự tích điểm và xét nâng hạng (idempotent nếu check-in vé thứ 2 cùng đơn)
    const t1 = b2.tickets[0];
    const t2 = b2.tickets[1];
    const check1 = await bookingsService.checkInTicket(2, {
      qrToken: t1.qrToken,
      forceOverride: true,
    });
    assert.ok((check1.pointsEarned ?? 0) > 0);

    const check2 = await bookingsService.checkInTicket(2, {
      qrToken: t2.qrToken,
      forceOverride: true,
    });
    // Vé thứ 2 của cùng đơn không được cộng điểm trùng lần 2
    assert.equal(check2.pointsEarned, 0);

    const profile = await loyaltyService.getMemberProfile(60);
    assert.equal(profile.membershipTier, MembershipTier.VIP);
    assert.ok(profile.totalSpentYear >= 2_000_000);
    assert.equal(profile.loyaltyPoints, 480 + (check1.pointsEarned ?? 0));
  });
});
