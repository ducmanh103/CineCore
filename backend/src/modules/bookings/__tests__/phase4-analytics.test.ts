import { describe, it } from 'node:test';
import * as assert from 'node:assert/strict';
import { ForbiddenException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PaymentMethod, RoleName } from '@prisma/client';
import {
  buildCsvWithBom,
  buildExcelXmlWorkbook,
  classifyHourSlotVietnam,
  sanitizeSpreadsheetCell,
} from '../../admin/utils/report-export.util';
import { AdminService } from '../../admin/admin.service';
import { ShowtimesService } from '../../showtimes/showtimes.service';
import { PosShiftsService } from '../../pos-shifts/pos-shifts.service';
import { PricingService } from '../../pricing/pricing.service';
import { ConcessionsService } from '../../concessions/concessions.service';
import { LoyaltyService } from '../../loyalty/loyalty.service';
import { QrTokenService } from '../qr-token.service';
import { SeatValidationService } from '../seat-validation.service';
import { BookingsService } from '../bookings.service';
import { PaymentsService } from '../../payments/payments.service';
import { RedisService } from '../../redis/redis.service';
import { PiiCryptoService } from '../../../common/crypto/pii-crypto.service';

function createPhase4Context() {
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

  const auditLogs: any[] = [];
  const auditMock: any = {
    log: async (entry: any) => {
      auditLogs.push(entry);
    },
  };
  const gatewayMock: any = {
    emitSeatsUpdated: () => {},
    emitShowtimeCancelled: () => {},
  };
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
    posShiftsService,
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
    adminService,
    showtimesService,
    posShiftsService,
    bookingsService,
    paymentsService,
    loyaltyService,
    adminActor,
    managerTheater1,
    staffTheater1,
    auditLogs,
  };
}

describe('Phase 4 Multi-Dimensional Analytics, Occupancy, Shift Reconciliation & Export', () => {
  it('Report export utils sanitize formula injection and generate valid UTF-8 BOM CSV and 5-sheet Excel XML', () => {
    assert.equal(sanitizeSpreadsheetCell('=SUM(A1:A2)'), "'=SUM(A1:A2)");
    assert.equal(sanitizeSpreadsheetCell('@cmd'), "'@cmd");
    assert.equal(sanitizeSpreadsheetCell(-15000), '-15000');

    const csv = buildCsvWithBom(
      ['Tên phim', 'Doanh thu'],
      [
        ['=CMD()', 100000],
        ['Mai, "Đạo diễn Trấn Thành"', 250000],
      ],
    );
    assert.equal(csv.startsWith('\uFEFF'), true);
    assert.equal(csv.includes("'=CMD()"), true);
    assert.equal(csv.includes('"Mai, ""Đạo diễn Trấn Thành"""'), true);

    const xls = buildExcelXmlWorkbook([
      {
        name: 'Tong/Quan:Nam*2026',
        headers: ['Chỉ số', 'Giá trị'],
        rows: [
          ['Doanh thu', 500000],
          ['+HACK', 0],
        ],
      },
    ]);
    assert.equal(xls.includes('<?xml version="1.0" encoding="UTF-8"?>'), true);
    assert.equal(xls.includes('<?mso-application progid="Excel.Sheet"?>'), true);
    assert.equal(xls.includes('<Worksheet ss:Name="Tong_Quan_Nam_2026">'), true);
    assert.equal(xls.includes('<Data ss:Type="Number">500000</Data>'), true);
    assert.equal(xls.includes('&apos;+HACK'), true);

    // 02:30Z = 09:30 +07:00 MORNING; 07:30Z = 14:30 AFTERNOON; 12:30Z = 19:30 EVENING; 15:30Z = 22:30 LATE_NIGHT
    assert.equal(classifyHourSlotVietnam('2026-12-20T02:30:00.000Z'), 'MORNING');
    assert.equal(classifyHourSlotVietnam('2026-12-20T07:30:00.000Z'), 'AFTERNOON');
    assert.equal(classifyHourSlotVietnam('2026-12-20T12:30:00.000Z'), 'EVENING');
    assert.equal(classifyHourSlotVietnam('2026-12-20T15:30:00.000Z'), 'LATE_NIGHT');
  });

  it('Computes ticket vs concession breakdown, ATP, SPH, Online vs POS, occupancy RevPAS, and shift variance', async () => {
    const {
      adminService,
      showtimesService,
      posShiftsService,
      bookingsService,
      paymentsService,
      adminActor,
      staffTheater1,
    } = createPhase4Context();

    // Create dedicated showtime in Theater 1 (roomId 1) and Theater 2 (roomId 3)
    const st1 = await showtimesService.createShowtime(
      {
        movieId: 1,
        roomId: 1,
        startTime: new Date(Date.now() + 24 * 3600 * 1000).toISOString(),
        price: 100000,
      },
      adminActor,
    );
    const st2 = await showtimesService.createShowtime(
      {
        movieId: 2,
        roomId: 3,
        startTime: new Date(Date.now() + 26 * 3600 * 1000).toISOString(),
        price: 120000,
      },
      adminActor,
    );

    // Open POS shift on Theater 1
    const shift = await posShiftsService.openShift(staffTheater1, {
      openingCash: 500000,
    });

    // Online order on Theater 1 (Customer 3): 2 seats + 1 combo + 20 points discount
    const onlineBooking = await bookingsService.createBooking(3, {
      showtimeId: st1.id,
      seatIds: [1, 2],
      paymentMethod: PaymentMethod.VNPAY,
      concessions: [{ itemId: 1, quantity: 1 }],
      usePoints: 20,
    });
    const { paymentUrl } = await paymentsService.createVnpayUrl(onlineBooking.bookingCode);
    const q1: Record<string, string> = {};
    new URL(paymentUrl).searchParams.forEach((v, k) => {
      q1[k] = v;
    });
    await paymentsService.processVnpayIpn(q1);

    // POS Cash & Card orders on Theater 1 inside open shift
    const posCash = await bookingsService.createPosBooking(staffTheater1, {
      showtimeId: st1.id,
      seatIds: [5],
      paymentMethod: PaymentMethod.CASH,
    });
    await bookingsService.createPosBooking(staffTheater1, {
      showtimeId: st1.id,
      seatIds: [7],
      paymentMethod: PaymentMethod.POS_CARD,
    });

    // Close shift with -5000 variance
    await posShiftsService.closeShift(shift.id, staffTheater1, {
      closingCash: 500000 + Number(posCash.totalAmount) - 5000,
    });

    // Online order on Theater 2
    const onlineT2 = await bookingsService.createBooking(40, {
      showtimeId: st2.id,
      seatIds: [1, 2],
      paymentMethod: PaymentMethod.VNPAY,
    });
    const { paymentUrl: payUrl2 } = await paymentsService.createVnpayUrl(onlineT2.bookingCode);
    const q2: Record<string, string> = {};
    new URL(payUrl2).searchParams.forEach((v, k) => {
      q2[k] = v;
    });
    await paymentsService.processVnpayIpn(q2);

    const kpis = await adminService.getDashboardKpis(adminActor);
    assert.equal(kpis.paidOrdersCount, 4);
    assert.equal(kpis.totalTickets, 6);
    assert.ok(kpis.concessionRevenue > 0);
    assert.equal(kpis.pointsDiscountTotal, 20000);

    const year = new Date().getFullYear();
    const rev = await adminService.getRevenueAnalytics({ year }, adminActor);
    assert.equal(rev.summary.paidOrdersCount, 4);
    assert.equal(rev.summary.ticketsSold, 6);
    assert.equal(rev.summary.onlineOrders, 2);
    assert.equal(rev.summary.posOrders, 2);
    assert.equal(rev.summary.concessionAttachRate, 25); // 1/4 = 25%
    assert.ok(rev.summary.averageTicketPrice > 0);
    assert.ok(rev.summary.concessionSpendPerHead > 0);
    assert.equal(rev.byMovie.length >= 2, true);
    assert.equal(rev.byTheater.length >= 2, true);
    assert.equal(rev.byHourSlot.length, 4);
    assert.equal(rev.shiftSummary.closedShifts, 1);
    assert.equal(rev.shiftSummary.totalCashVariance, -5000);

    const occ = await adminService.getOccupancyAnalytics({}, adminActor);
    const st1Occ = occ.showtimes.find((s) => s.showtimeId === st1.id);
    assert.ok(st1Occ);
    assert.equal(st1Occ.soldSeats, 4);
    assert.ok(st1Occ.occupancyRate > 0);
    assert.ok(st1Occ.revenuePerAvailableSeat > 0);
  });

  it('Enforces branch-scoped RBAC on analytics and exports CSV & Excel with AuditLog', async () => {
    const {
      adminService,
      showtimesService,
      posShiftsService,
      bookingsService,
      paymentsService,
      adminActor,
      managerTheater1,
      staffTheater1,
      auditLogs,
    } = createPhase4Context();

    const st1 = await showtimesService.createShowtime(
      {
        movieId: 1,
        roomId: 1,
        startTime: new Date(Date.now() + 30 * 3600 * 1000).toISOString(),
        price: 95000,
      },
      adminActor,
    );
    const st2 = await showtimesService.createShowtime(
      {
        movieId: 2,
        roomId: 3,
        startTime: new Date(Date.now() + 32 * 3600 * 1000).toISOString(),
        price: 115000,
      },
      adminActor,
    );

    await posShiftsService.openShift(staffTheater1, {
      openingCash: 500000,
    });

    const b1 = await bookingsService.createPosBooking(staffTheater1, {
      showtimeId: st1.id,
      seatIds: [1],
      paymentMethod: PaymentMethod.CASH,
    });
    const b2 = await bookingsService.createBooking(3, {
      showtimeId: st2.id,
      seatIds: [1, 2],
      paymentMethod: PaymentMethod.VNPAY,
    });
    const { paymentUrl } = await paymentsService.createVnpayUrl(b2.bookingCode);
    const query: Record<string, string> = {};
    new URL(paymentUrl).searchParams.forEach((v, k) => {
      query[k] = v;
    });
    await paymentsService.processVnpayIpn(query);

    // Manager scoped to Theater 1 cannot query Theater 2
    await assert.rejects(
      () => adminService.getRevenueAnalytics({ theaterId: 2 }, managerTheater1),
      ForbiddenException,
    );
    await assert.rejects(
      () => adminService.getOccupancyAnalytics({ theaterId: 2 }, managerTheater1),
      ForbiddenException,
    );
    await assert.rejects(
      () => adminService.exportReport({ format: 'csv', theaterId: 2 }, managerTheater1),
      ForbiddenException,
    );

    // STAFF cannot export reports
    await assert.rejects(
      () => adminService.exportReport({ format: 'csv' }, staffTheater1),
      ForbiddenException,
    );

    // Manager of Theater 1 sees ONLY Theater 1 revenue
    const mgrRev = await adminService.getRevenueAnalytics({}, managerTheater1);
    assert.equal(mgrRev.summary.paidOrdersCount, 1);
    assert.equal(mgrRev.summary.totalRevenue, Number(b1.totalAmount));

    // Admin exports CSV & Excel
    const csvExport = await adminService.exportReport(
      { format: 'csv', section: 'movies' },
      adminActor,
    );
    assert.equal(csvExport.contentType, 'text/csv; charset=utf-8');
    assert.equal(csvExport.filename.endsWith('.csv'), true);
    assert.equal(csvExport.content.startsWith('\uFEFF'), true);

    const xlsExport = await adminService.exportReport({ format: 'excel' }, adminActor);
    assert.equal(xlsExport.contentType, 'application/vnd.ms-excel; charset=utf-8');
    assert.equal(xlsExport.filename.endsWith('.xls'), true);
    assert.equal(xlsExport.content.includes('<Worksheet ss:Name="Tong_Quan">'), true);
    assert.equal(xlsExport.content.includes('<Worksheet ss:Name="Theo_Phim">'), true);
    assert.equal(xlsExport.content.includes('<Worksheet ss:Name="Theo_Cum_Rap">'), true);
    assert.equal(xlsExport.content.includes('<Worksheet ss:Name="Ty_Le_Lap_Day">'), true);
    assert.equal(xlsExport.content.includes('<Worksheet ss:Name="Ca_Thu_Ngan">'), true);

    assert.ok(auditLogs.some((a) => a.action === 'EXPORT_ANALYTICS_REPORT'));
  });
});
