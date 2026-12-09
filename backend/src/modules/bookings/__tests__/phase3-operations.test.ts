import { describe, it } from 'node:test';
import * as assert from 'node:assert/strict';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  PaymentMethod,
  RefundStatus,
  RoleName,
  SeatStatus,
  SeatType,
  ShiftStatus,
  ShowtimeStatus,
} from '@prisma/client';
import { TheatersService } from '../../theaters/theaters.service';
import { ShowtimesService } from '../../showtimes/showtimes.service';
import { PosShiftsService } from '../../pos-shifts/pos-shifts.service';
import { AdminService } from '../../admin/admin.service';
import { PricingService } from '../../pricing/pricing.service';
import { ConcessionsService } from '../../concessions/concessions.service';
import { LoyaltyService } from '../../loyalty/loyalty.service';
import { QrTokenService } from '../qr-token.service';
import { SeatValidationService } from '../seat-validation.service';
import { BookingsService } from '../bookings.service';
import { PaymentsService } from '../../payments/payments.service';
import { RedisService } from '../../redis/redis.service';
import { PiiCryptoService } from '../../../common/crypto/pii-crypto.service';

function createPhase3Context() {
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
  const emittedCancellations: Array<{ showtimeId: number; reason: string }> = [];
  const gatewayMock: any = {
    emitSeatsUpdated: () => {},
    emitShowtimeCancelled: (showtimeId: number, reason: string) => {
      emittedCancellations.push({ showtimeId, reason });
    },
  };
  const cancelEmails: any[] = [];
  const emailMock: any = {
    sendOrderTicketsEmail: async () => ({ sent: true, mode: 'DEV_PREVIEW' }),
    sendCancellationEmail: async (payload: any) => {
      cancelEmails.push(payload);
    },
  };
  const telegramAlerts: string[] = [];
  const notificationsMock: any = {
    sendTelegramAlert: async (msg: string) => {
      telegramAlerts.push(msg);
      return true;
    },
  };

  const theatersService = new TheatersService(prismaMock, auditMock);
  const concessionsService = new ConcessionsService(prismaMock, auditMock, piiCrypto);
  const loyaltyService = new LoyaltyService(prismaMock, auditMock, piiCrypto);
  const pricingService = new PricingService(
    prismaMock,
    auditMock,
    concessionsService,
    loyaltyService,
  );
  const posShiftsService = new PosShiftsService(
    prismaMock,
    auditMock,
    notificationsMock,
    piiCrypto,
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
    posShiftsService,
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

  const showtimesService = new ShowtimesService(
    prismaMock,
    redis,
    config,
    auditMock,
    pricingService,
    concessionsService,
    loyaltyService,
    gatewayMock,
    emailMock,
    notificationsMock,
    piiCrypto,
    bookingsService,
  );

  const adminService = new AdminService(
    prismaMock,
    redis,
    piiCrypto,
    auditMock,
    bookingsService,
  );

  const adminActor = {
    id: 1,
    username: 'admin',
    role: RoleName.ADMIN,
    securityStamp: 's-admin',
    theaterId: null,
  };
  const managerTheater1 = {
    id: 4,
    username: 'manager1',
    role: RoleName.THEATER_MANAGER,
    securityStamp: 's-mgr1',
    theaterId: 1,
  };
  const staffTheater1 = {
    id: 2,
    username: 'staff1',
    role: RoleName.STAFF,
    securityStamp: 's-staff1',
    theaterId: 1,
  };

  return {
    theatersService,
    showtimesService,
    posShiftsService,
    bookingsService,
    paymentsService,
    concessionsService,
    loyaltyService,
    adminService,
    adminActor,
    managerTheater1,
    staffTheater1,
    emittedCancellations,
    cancelEmails,
    telegramAlerts,
  };
}

describe('Phase 3 Chain Operations, Seat Designer, Emergency Cancel, Shifts & Scope RBAC', () => {
  it('Theaters CRUD, Room auto-generation, Visual Seat Map Designer & branch scope', async () => {
    const { theatersService, adminActor, managerTheater1 } = createPhase3Context();

    // THEATER_MANAGER cannot create theaters
    await assert.rejects(
      () =>
        theatersService.createTheater(
          { name: 'Rạp Trái Phép', address: '123', city: 'HN' },
          managerTheater1,
        ),
      ForbiddenException,
    );

    // ADMIN can create theater
    const createdTheater = await theatersService.createTheater(
      { name: 'CineCore Thủ Đức', address: '216 Võ Văn Ngân', city: 'TP.HCM' },
      adminActor,
    );
    assert.ok(createdTheater.id >= 100);

    // Manager scoped to theater 1 can add room & design seats for theater 1, but NOT theater 2
    await assert.rejects(
      () =>
        theatersService.createRoom(
          2,
          { name: 'Phòng Rạp Khác', rowsCount: 4, colsCount: 6 },
          managerTheater1,
        ),
      ForbiddenException,
    );

    const createdRoom: any = await theatersService.createRoom(
      1,
      {
        name: 'Phòng Thiết Kế Mới',
        screenType: 'IMAX Laser 4K',
        rowsCount: 5,
        colsCount: 8,
        cleaningBufferMinutes: 25,
        coupleLastRow: true,
      },
      managerTheater1,
    );
    assert.equal(createdRoom.seats.length, 40);
    assert.equal(createdRoom.cleaningBufferMinutes, 25);
    const lastRowSeats = createdRoom.seats.filter((s: any) => s.seatRow === 'E');
    assert.equal(lastRowSeats.every((s: any) => s.seatType === SeatType.COUPLE), true);

    // Visual Seat Map Designer: set 2 seats DISABLED (walkway), 2 MAINTENANCE, recalculate totalSeats
    const designedSeats = createdRoom.seats.map((s: any) => {
      if (s.seatRow === 'A' && (s.seatNumber === 1 || s.seatNumber === 8)) {
        return { ...s, status: SeatStatus.DISABLED };
      }
      if (s.seatRow === 'B' && (s.seatNumber === 4 || s.seatNumber === 5)) {
        return { ...s, status: SeatStatus.MAINTENANCE, isAisleAfter: true };
      }
      return s;
    });

    const savedMap = await theatersService.updateRoomSeatMap(
      createdRoom.id,
      { rowsCount: 5, colsCount: 8, seats: designedSeats },
      managerTheater1,
    );
    assert.equal(savedMap.room.totalSeats, 38);
    assert.equal(
      savedMap.seats.filter((s: any) => s.status === SeatStatus.DISABLED).length,
      2,
    );
    assert.equal(
      savedMap.seats.filter((s: any) => s.status === SeatStatus.MAINTENANCE).length,
      2,
    );

    // Cross-theater seat map inspect/save rejected for managerTheater1 on room in theater 2 (roomId 3)
    await assert.rejects(
      () => theatersService.getRoomSeatMap(3, managerTheater1),
      ForbiddenException,
    );
  });

  it('Bulk showtime scheduling skips overlaps respecting cleaning buffer & enforces theater scope', async () => {
    const { showtimesService, adminActor, managerTheater1 } = createPhase3Context();

    // Manager 1 blocked from bulk scheduling room 3 (theater 2)
    await assert.rejects(
      () =>
        showtimesService.bulkCreateShowtimes(
          {
            movieId: 1,
            roomId: 3,
            dates: ['2027-02-15'],
            timeSlots: ['10:00', '14:00'],
            price: 95000,
          },
          managerTheater1,
        ),
      ForbiddenException,
    );

    // Movie 1 duration is 94m + 20m cleaning buffer = 114m
    // Slots: 10:00 (created, ends 11:54), 11:30 (overlaps -> skipped!), 14:00 (created!)
    const result = await showtimesService.bulkCreateShowtimes(
      {
        movieId: 1,
        roomId: 1,
        dates: ['2027-02-15'],
        timeSlots: ['10:00', '11:30', '14:00'],
        price: 105000,
      },
      adminActor,
    );

    assert.equal(result.createdCount, 2);
    assert.equal(result.skippedCount, 1);
    assert.equal(result.skipped[0].timeSlot, '11:30');
    assert.equal(result.cleaningBufferMinutes, 20);
  });

  it('Emergency showtime cancellation refunds PAID orders, restores stocks & points, cancels PENDING holds & blocks bookings', async () => {
    const {
      showtimesService,
      bookingsService,
      paymentsService,
      concessionsService,
      loyaltyService,
      adminActor,
      emittedCancellations,
      cancelEmails,
      telegramAlerts,
    } = createPhase3Context();

    // Dedicated showtime for this emergency cancellation scenario
    const showtime = await showtimesService.createShowtime(
      {
        movieId: 1,
        roomId: 1,
        startTime: new Date(Date.now() + 72 * 3600 * 1000).toISOString(),
        price: 100000,
      },
      adminActor,
    );

    const stockBefore = (await concessionsService.findAvailableForTheater(1))[0].stockQuantity;
    const pointsBefore = (await loyaltyService.getUserLoyaltySnapshot(3)).loyaltyPoints;

    // Customer 1 creates PAID order with 2 concessions + 20 redeemed points
    const paidCheckout = await bookingsService.createBooking(3, {
      showtimeId: showtime.id,
      seatIds: [9, 10], // B1, B2
      paymentMethod: PaymentMethod.VNPAY,
      concessions: [{ itemId: 1, quantity: 2 }],
      usePoints: 20,
    });
    const stockDuring = (await concessionsService.findAvailableForTheater(1))[0].stockQuantity;
    assert.equal(stockDuring, stockBefore - 2);
    const { paymentUrl } = await paymentsService.createVnpayUrl(paidCheckout.bookingCode);
    const vnpQuery: Record<string, string> = {};
    new URL(paymentUrl).searchParams.forEach((v, k) => {
      vnpQuery[k] = v;
    });
    const ipnRes = await paymentsService.processVnpayIpn(vnpQuery);
    assert.equal(ipnRes.RspCode, '00');

    // Another customer holds a seat (PENDING)
    const pendingCheckout = await bookingsService.createBooking(99, {
      showtimeId: showtime.id,
      seatIds: [11, 12], // B3, B4
      paymentMethod: PaymentMethod.VNPAY,
    });

    const cancelSummary = await showtimesService.emergencyCancelShowtime(
      showtime.id,
      { reason: 'Mất điện toàn rạp phòng chiếu số 1' },
      adminActor,
    );

    assert.equal(cancelSummary.status, ShowtimeStatus.CANCELLED);
    assert.equal(cancelSummary.refundPendingOrders, 1);
    assert.equal(cancelSummary.cancelledPendingOrders, 1);
    assert.equal(emittedCancellations.length, 1);
    assert.equal(telegramAlerts.length >= 1, true);
    assert.equal(cancelEmails.length, 1);

    // Check RefundRequest created
    const refunds = bookingsService.getFallbackRefunds();
    const hitRefund = refunds.find((r) => r.bookingCode === paidCheckout.bookingCode);
    assert.ok(hitRefund);
    assert.equal(hitRefund.status, RefundStatus.PENDING);

    // Check order statuses & stock + redeemed points restored
    const paidOrder = bookingsService.getFallbackOrder(paidCheckout.bookingCode);
    const pendingOrder = bookingsService.getFallbackOrder(pendingCheckout.bookingCode);
    assert.equal(paidOrder.status, 'REFUND_PENDING');
    assert.equal(pendingOrder.status, 'CANCELLED');

    const stockAfter = (await concessionsService.findAvailableForTheater(1))[0].stockQuantity;
    const pointsAfter = (await loyaltyService.getUserLoyaltySnapshot(3)).loyaltyPoints;
    assert.equal(stockAfter, stockBefore);
    assert.equal(pointsAfter, pointsBefore);

    // Cancelled showtime cannot accept new bookings or seat queries
    await assert.rejects(
      () => showtimesService.getShowtimeWithSeats(showtime.id),
      BadRequestException,
    );
    await assert.rejects(
      () =>
        bookingsService.createBooking(3, {
          showtimeId: showtime.id,
          seatIds: [1, 2],
          paymentMethod: PaymentMethod.VNPAY,
        }),
      BadRequestException,
    );
  });

  it('POS Shift lifecycle tracks CASH / POS_CARD / VIETQR sales and calculates cash variance on close', async () => {
    const { posShiftsService, bookingsService, showtimesService, adminActor, staffTheater1 } =
      createPhase3Context();

    // Must open shift before selling POS tickets
    await assert.rejects(
      () =>
        bookingsService.createPosBooking(staffTheater1, {
          showtimeId: 1,
          seatIds: [1],
          paymentMethod: PaymentMethod.CASH,
        }),
      BadRequestException,
    );

    // Open shift
    const shift = await posShiftsService.openShift(staffTheater1, {
      openingCash: 500000,
      notes: 'Ca sáng test',
    });
    assert.equal(shift.status, ShiftStatus.OPEN);
    assert.equal(shift.openingCash, 500000);

    // Cannot open duplicate shift for same staff
    await assert.rejects(
      () => posShiftsService.openShift(staffTheater1, { openingCash: 300000 }),
      ConflictException,
    );

    // CASH POS sale
    const cashPos = await bookingsService.createPosBooking(staffTheater1, {
      showtimeId: 1,
      seatIds: [1],
      paymentMethod: PaymentMethod.CASH,
    });
    assert.equal(cashPos.shiftId, shift.id);

    // POS_CARD POS sale
    const cardPos = await bookingsService.createPosBooking(staffTheater1, {
      showtimeId: 1,
      seatIds: [3],
      paymentMethod: PaymentMethod.POS_CARD,
    });
    assert.equal(cardPos.shiftId, shift.id);

    // VIETQR POS sale
    await bookingsService.createPosBooking(staffTheater1, {
      showtimeId: 1,
      seatIds: [5],
      paymentMethod: PaymentMethod.VIETQR,
    });

    const currentRes = await posShiftsService.getCurrentShift(staffTheater1);
    assert.ok(currentRes.shift);
    assert.equal(currentRes.shift.ordersCount, 3);
    assert.equal(currentRes.shift.cashSales, Number(cashPos.totalAmount));
    assert.equal(currentRes.shift.cardSales, Number(cardPos.totalAmount));
    assert.ok(currentRes.shift.qrSales > 0);

    const expectedCash = 500000 + Number(cashPos.totalAmount);
    const closed = await posShiftsService.closeShift(shift.id, staffTheater1, {
      closingCash: expectedCash - 15000,
    });
    assert.equal(closed.status, ShiftStatus.CLOSED);
    assert.equal(closed.expectedCash, expectedCash);
    assert.equal(closed.cashVariance, -15000);

    // Cannot sell POS ticket after closing shift
    await assert.rejects(
      () =>
        bookingsService.createPosBooking(staffTheater1, {
          showtimeId: 1,
          seatIds: [7],
          paymentMethod: PaymentMethod.CASH,
        }),
      BadRequestException,
    );

    // Admin with open shift on Theater 1 cannot sell showtime in Theater 2
    await posShiftsService.openShift(adminActor, {
      theaterId: 1,
      openingCash: 500000,
    });
    const stT2 = await showtimesService.createShowtime(
      {
        movieId: 1,
        roomId: 3,
        startTime: new Date(Date.now() + 72 * 3600 * 1000).toISOString(),
        price: 110000,
      },
      adminActor,
    );
    await assert.rejects(
      () =>
        bookingsService.createPosBooking(adminActor, {
          showtimeId: stT2.id,
          seatIds: [1],
          paymentMethod: PaymentMethod.CASH,
        }),
      BadRequestException,
    );
  });

  it('Branch-scoped RBAC blocks cross-theater POS, check-in, concessions and enforces assignment rules', async () => {
    const {
      showtimesService,
      bookingsService,
      concessionsService,
      posShiftsService,
      adminService,
      adminActor,
      staffTheater1,
    } = createPhase3Context();

    // Create a showtime in Theater 2 (roomId 3) as ADMIN
    const stTheater2 = await showtimesService.createShowtime(
      {
        movieId: 1,
        roomId: 3,
        startTime: new Date(Date.now() + 48 * 3600 * 1000).toISOString(),
        price: 110000,
      },
      adminActor,
    );

    // Staff assigned to Theater 1 cannot sell POS ticket for Theater 2
    await assert.rejects(
      () =>
        bookingsService.createPosBooking(staffTheater1, {
          showtimeId: stTheater2.id,
          seatIds: [2],
          paymentMethod: PaymentMethod.CASH,
        }),
      ForbiddenException,
    );

    // Admin CAN sell POS ticket in Theater 2 (when shift opened in Theater 2), then staffTheater1 CANNOT check it in
    await posShiftsService.openShift(adminActor, {
      theaterId: 2,
      openingCash: 500000,
    });
    const posTheater2 = await bookingsService.createPosBooking(adminActor, {
      showtimeId: stTheater2.id,
      seatIds: [2],
      paymentMethod: PaymentMethod.CASH,
    });
    await assert.rejects(
      () =>
        bookingsService.checkInTicket(staffTheater1, {
          qrToken: posTheater2.tickets[0].qrToken,
          forceOverride: true,
        }),
      ForbiddenException,
    );

    // StaffTheater1 cannot adjust stock for Theater 2
    await assert.rejects(
      () =>
        concessionsService.upsertTheaterStock(
          { theaterId: 2, itemId: 1, stockQuantity: 50 },
          staffTheater1,
        ),
      ForbiddenException,
    );

    // AdminService.updateUserAssignment requires theaterId for THEATER_MANAGER / STAFF
    await assert.rejects(
      () =>
        adminService.updateUserAssignment(
          2,
          { role: RoleName.THEATER_MANAGER, theaterId: null },
          adminActor.id,
        ),
      BadRequestException,
    );

    const reassigned = await adminService.updateUserAssignment(
      2,
      { role: RoleName.THEATER_MANAGER, theaterId: 2 },
      adminActor.id,
    );
    assert.equal(reassigned.role, RoleName.THEATER_MANAGER);
    assert.equal(reassigned.theaterId, 2);
  });
});
