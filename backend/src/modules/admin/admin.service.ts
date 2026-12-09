import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { AuditService } from '../audit/audit.service';
import { BookingsService } from '../bookings/bookings.service';
import { PosShiftsService } from '../pos-shifts/pos-shifts.service';
import { PiiCryptoService } from '../../common/crypto/pii-crypto.service';
import {
  FALLBACK_MOVIES,
  FALLBACK_SHOWTIMES,
  FALLBACK_THEATERS,
} from '../../common/constants/fallback-catalogue.constant';
import { AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { assertTheaterScope } from '../../common/utils/theater-scope.util';
import { UpdateUserAssignmentDto } from './dto/admin.dto';
import {
  buildCsvWithBom,
  buildExcelXmlWorkbook,
  classifyHourSlotVietnam,
  HourSlotKey,
  round1,
} from './utils/report-export.util';
import {
  BookingChannel,
  PaymentMethod,
  UserStatus,
  TicketStatus,
  PaymentStatus,
  RefundStatus,
  OrderStatus,
  RoleName,
  ShowtimeStatus,
  ShiftStatus,
} from '@prisma/client';
import * as crypto from 'crypto';

const HOUR_SLOT_LABELS: Record<HourSlotKey, string> = {
  MORNING: 'Sáng (Trước 12:00)',
  AFTERNOON: 'Chiều (12:00 - 16:59)',
  EVENING: 'Tối / Prime (17:00 - 21:59)',
  LATE_NIGHT: 'Khuya (Từ 22:00)',
};

export interface NormalizedOrderFact {
  id: number;
  bookingCode: string;
  theaterId: number;
  theaterName: string;
  city: string;
  movieId: number;
  movieTitle: string;
  showtimeId: number;
  channel: string;
  paymentMethod: string;
  ticketSubtotal: number;
  concessionSubtotal: number;
  pointsDiscount: number;
  totalAmount: number;
  ticketsSold: number;
  paidAt: Date;
}

export interface NormalizedShowtimeFact {
  id: number;
  movieId: number;
  movieTitle: string;
  theaterId: number;
  theaterName: string;
  city: string;
  roomId: number;
  roomName: string;
  screenType: string;
  startTime: Date;
  capacity: number;
  soldSeats: number;
  ticketRevenue: number;
}

export interface NormalizedShiftFact {
  id: number;
  staffUsername: string;
  theaterId: number;
  theaterName: string;
  status: string;
  openingCash: number;
  closingCash: number | null;
  expectedCash: number | null;
  cashVariance: number | null;
  cashSales: number;
  qrSales: number;
  cardSales: number;
  ordersCount: number;
  openedAt: Date;
  closedAt: Date | null;
}

@Injectable()
export class AdminService {
  private readonly fallbackUsers: Array<{
    id: number;
    username: string;
    fullName: string;
    email: string;
    phone: string;
    status: UserStatus;
    role: RoleName;
    theaterId: number | null;
    createdAt: Date;
  }> = [
    {
      id: 1,
      username: 'admin',
      fullName: 'Quản Trị Viên',
      email: 'admin@cinecore.vn',
      phone: '0901000001',
      status: UserStatus.ACTIVE,
      role: RoleName.ADMIN,
      theaterId: null,
      createdAt: new Date(),
    },
    {
      id: 2,
      username: 'staff1',
      fullName: 'Nhân Viên 1',
      email: 'staff1@cinecore.vn',
      phone: '0901000002',
      status: UserStatus.ACTIVE,
      role: RoleName.STAFF,
      theaterId: 1,
      createdAt: new Date(),
    },
    {
      id: 3,
      username: 'customer1',
      fullName: 'Nguyễn Khách Hàng',
      email: 'customer1@cinecore.vn',
      phone: '0901000003',
      status: UserStatus.ACTIVE,
      role: RoleName.CUSTOMER,
      theaterId: null,
      createdAt: new Date(),
    },
    {
      id: 4,
      username: 'manager1',
      fullName: 'Lê Minh Quản Lý Rạp',
      email: 'manager1@cinecore.vn',
      phone: '0901000004',
      status: UserStatus.ACTIVE,
      role: RoleName.THEATER_MANAGER,
      theaterId: 1,
      createdAt: new Date(),
    },
  ];
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly piiCrypto: PiiCryptoService,
    @Optional() private readonly auditService?: AuditService,
    @Optional() private readonly bookingsService?: BookingsService,
    @Optional() private readonly posShiftsService?: PosShiftsService,
  ) {}

  private resolveAnalyticsTheaterScope(
    actor?: AuthenticatedUser,
    requestedTheaterId?: number,
  ): number | null {
    const normalizedRequested =
      requestedTheaterId && Number.isFinite(Number(requestedTheaterId))
        ? Number(requestedTheaterId)
        : undefined;
    if (!actor || actor.role === RoleName.ADMIN) {
      return normalizedRequested ?? null;
    }
    assertTheaterScope(
      actor,
      normalizedRequested ?? actor.theaterId,
      'xem báo cáo doanh thu và vận hành cụm rạp',
    );
    return actor.theaterId ?? null;
  }

  private resolveDateWindow(params: { year?: number; from?: string; to?: string }) {
    const year = params.year && Number.isFinite(Number(params.year))
      ? Number(params.year)
      : new Date().getFullYear();

    const startDate = params.from
      ? new Date(`${params.from.trim()}T00:00:00.000+07:00`)
      : new Date(`${year}-01-01T00:00:00.000+07:00`);
    const endDate = params.to
      ? new Date(`${params.to.trim()}T23:59:59.999+07:00`)
      : new Date(`${year}-12-31T23:59:59.999+07:00`);

    if (isNaN(startDate.getTime()) || isNaN(endDate.getTime()) || startDate > endDate) {
      throw new BadRequestException('Khoảng thời gian thống kê (from/to) không hợp lệ.');
    }

    return { year, startDate, endDate };
  }

  private collectFallbackOrderFacts(
    startDate: Date,
    endDate: Date,
    scopedTheaterId: number | null,
  ): NormalizedOrderFact[] {
    const allOrders = this.bookingsService?.getFallbackOrders() || [];
    const allPayments = this.bookingsService?.getFallbackPayments() || [];
    const paymentByCode = new Map<string, any>(
      allPayments.map((p) => [p.bookingCode, p]),
    );

    const facts: NormalizedOrderFact[] = [];
    for (const o of allOrders) {
      if (o.status !== OrderStatus.PAID) continue;
      const st: any =
        (FALLBACK_SHOWTIMES as any[]).find((s) => s.id === o.showtimeId) ||
        o.tickets?.[0]?.showtime;
      const theaterId = Number(o.theaterId ?? st?.room?.theater?.id ?? 1);
      if (scopedTheaterId && theaterId !== scopedTheaterId) continue;

      const pay = paymentByCode.get(o.bookingCode);
      const paidAt = new Date(pay?.paidAt || o.createdAt || Date.now());
      if (paidAt < startDate || paidAt > endDate) continue;

      const activeTickets = (o.tickets || []).filter(
        (t: any) =>
          t.status !== TicketStatus.CANCELLED && t.status !== TicketStatus.EXPIRED,
      );

      facts.push({
        id: o.id,
        bookingCode: o.bookingCode,
        theaterId,
        theaterName: o.theaterName ?? st?.room?.theater?.name ?? `Rạp #${theaterId}`,
        city: st?.room?.theater?.city ?? 'Việt Nam',
        movieId: Number(st?.movie?.id ?? st?.movieId ?? 1),
        movieTitle: o.movieTitle ?? st?.movie?.title ?? 'Phim CineCore',
        showtimeId: o.showtimeId,
        channel: o.channel || BookingChannel.ONLINE,
        paymentMethod:
          pay?.method ||
          (o.channel === BookingChannel.POS_COUNTER
            ? PaymentMethod.CASH
            : PaymentMethod.VNPAY),
        ticketSubtotal: Number(o.ticketSubtotal || 0),
        concessionSubtotal: Number(o.concessionSubtotal || 0),
        pointsDiscount: Number(o.pointsDiscount || 0),
        totalAmount: Number(o.totalAmount || 0),
        ticketsSold: activeTickets.length,
        paidAt,
      });
    }
    return facts;
  }

  private collectFallbackShowtimeFacts(
    startDate: Date | null,
    endDate: Date | null,
    scopedTheaterId: number | null,
    movieIdFilter?: number,
  ): NormalizedShowtimeFact[] {
    const allTickets = this.bookingsService?.getFallbackTickets() || [];
    const facts: NormalizedShowtimeFact[] = [];

    for (const st of FALLBACK_SHOWTIMES as any[]) {
      if (st.status === ShowtimeStatus.CANCELLED) continue;
      const theaterId = Number(st.room?.theater?.id ?? 1);
      if (scopedTheaterId && theaterId !== scopedTheaterId) continue;
      if (movieIdFilter && Number(st.movieId) !== Number(movieIdFilter)) continue;

      const startTime = new Date(st.startTime);
      if (startDate && startTime < startDate) continue;
      if (endDate && startTime > endDate) continue;

      const soldTickets = allTickets.filter(
        (t) =>
          t.showtimeId === st.id &&
          (t.status === TicketStatus.BOOKED || t.status === TicketStatus.CHECKED_IN),
      );
      const ticketRevenue = soldTickets.reduce((s, t) => s + Number(t.price || 0), 0);
      const capacity = Number(st.room?.totalSeats || 48);

      facts.push({
        id: st.id,
        movieId: Number(st.movieId || st.movie?.id || 1),
        movieTitle: st.movie?.title || 'Phim CineCore',
        theaterId,
        theaterName: st.room?.theater?.name || `Rạp #${theaterId}`,
        city: st.room?.theater?.city || 'Việt Nam',
        roomId: Number(st.roomId || st.room?.id || 1),
        roomName: st.room?.name || 'Phòng 1',
        screenType: st.room?.screenType || '2D Digital',
        startTime,
        capacity,
        soldSeats: soldTickets.length,
        ticketRevenue,
      });
    }
    return facts;
  }

  private collectFallbackShiftFacts(
    startDate: Date | null,
    endDate: Date | null,
    scopedTheaterId: number | null,
  ): NormalizedShiftFact[] {
    const rawShifts = this.posShiftsService?.getFallbackShifts() || [];
    return rawShifts
      .filter((s) => {
        if (scopedTheaterId && s.theaterId !== scopedTheaterId) return false;
        if (startDate && s.openedAt < startDate) return false;
        if (endDate && s.openedAt > endDate) return false;
        return true;
      })
      .map((s) => ({
        id: s.id,
        staffUsername: s.staffUsername || `staff#${s.staffId}`,
        theaterId: s.theaterId,
        theaterName: s.theaterName,
        status: s.status,
        openingCash: s.openingCash,
        closingCash: s.closingCash,
        expectedCash: s.expectedCash,
        cashVariance: s.cashVariance,
        cashSales: s.cashSales,
        qrSales: s.qrSales,
        cardSales: s.cardSales,
        ordersCount: s.ordersCount,
        openedAt: s.openedAt,
        closedAt: s.closedAt,
      }));
  }

  private aggregateRevenueAnalytics(params: {
    year: number;
    from: string | null;
    to: string | null;
    scopedTheaterId: number | null;
    orders: NormalizedOrderFact[];
    showtimes: NormalizedShowtimeFact[];
    shifts: NormalizedShiftFact[];
  }) {
    const { year, from, to, scopedTheaterId, orders, showtimes, shifts } = params;
    const monthlyRevenue = new Array(12).fill(0);
    const monthlyBreakdown = Array.from({ length: 12 }, (_, idx) => ({
      month: idx + 1,
      label: `Tháng ${idx + 1}`,
      totalRevenue: 0,
      ticketRevenue: 0,
      concessionRevenue: 0,
      ordersCount: 0,
      ticketsSold: 0,
    }));

    let cashOnly = 0;
    let posCard = 0;
    let vnpayOnly = 0;
    let vietqr = 0;

    let totalRevenue = 0;
    let ticketRevenue = 0;
    let concessionRevenue = 0;
    let pointsDiscount = 0;
    let ticketsSold = 0;
    let ordersWithConcessions = 0;
    let onlineRevenue = 0;
    let posRevenue = 0;
    let onlineOrders = 0;
    let posOrders = 0;

    const movieAgg = new Map<
      number,
      {
        movieId: number;
        title: string;
        ordersCount: number;
        ticketsSold: number;
        ticketRevenue: number;
        concessionRevenue: number;
        totalRevenue: number;
      }
    >();

    const theaterAgg = new Map<
      number,
      {
        theaterId: number;
        theaterName: string;
        city: string;
        ordersCount: number;
        ticketsSold: number;
        ticketRevenue: number;
        concessionRevenue: number;
        totalRevenue: number;
        showtimesCount: number;
        totalCapacity: number;
        showtimeSoldSeats: number;
      }
    >();

    for (const o of orders) {
      totalRevenue += o.totalAmount;
      ticketRevenue += o.ticketSubtotal;
      concessionRevenue += o.concessionSubtotal;
      pointsDiscount += o.pointsDiscount;
      ticketsSold += o.ticketsSold;
      if (o.concessionSubtotal > 0) ordersWithConcessions++;

      if (o.channel === BookingChannel.POS_COUNTER) {
        posRevenue += o.totalAmount;
        posOrders++;
      } else {
        onlineRevenue += o.totalAmount;
        onlineOrders++;
      }

      if (o.paymentMethod === PaymentMethod.CASH) cashOnly += o.totalAmount;
      else if (o.paymentMethod === PaymentMethod.POS_CARD) posCard += o.totalAmount;
      else if (o.paymentMethod === PaymentMethod.VIETQR) vietqr += o.totalAmount;
      else vnpayOnly += o.totalAmount;

      const mIdx = o.paidAt.getMonth();
      if (mIdx >= 0 && mIdx < 12) {
        monthlyRevenue[mIdx] += o.totalAmount;
        monthlyBreakdown[mIdx].totalRevenue += o.totalAmount;
        monthlyBreakdown[mIdx].ticketRevenue += o.ticketSubtotal;
        monthlyBreakdown[mIdx].concessionRevenue += o.concessionSubtotal;
        monthlyBreakdown[mIdx].ordersCount += 1;
        monthlyBreakdown[mIdx].ticketsSold += o.ticketsSold;
      }

      const mov = movieAgg.get(o.movieId) || {
        movieId: o.movieId,
        title: o.movieTitle,
        ordersCount: 0,
        ticketsSold: 0,
        ticketRevenue: 0,
        concessionRevenue: 0,
        totalRevenue: 0,
      };
      mov.ordersCount += 1;
      mov.ticketsSold += o.ticketsSold;
      mov.ticketRevenue += o.ticketSubtotal;
      mov.concessionRevenue += o.concessionSubtotal;
      mov.totalRevenue += o.totalAmount;
      movieAgg.set(o.movieId, mov);

      const th = theaterAgg.get(o.theaterId) || {
        theaterId: o.theaterId,
        theaterName: o.theaterName,
        city: o.city,
        ordersCount: 0,
        ticketsSold: 0,
        ticketRevenue: 0,
        concessionRevenue: 0,
        totalRevenue: 0,
        showtimesCount: 0,
        totalCapacity: 0,
        showtimeSoldSeats: 0,
      };
      th.ordersCount += 1;
      th.ticketsSold += o.ticketsSold;
      th.ticketRevenue += o.ticketSubtotal;
      th.concessionRevenue += o.concessionSubtotal;
      th.totalRevenue += o.totalAmount;
      theaterAgg.set(o.theaterId, th);
    }

    const hourSlotAgg = new Map<
      HourSlotKey,
      { showtimesCount: number; ticketsSold: number; revenue: number; totalCapacity: number }
    >([
      ['MORNING', { showtimesCount: 0, ticketsSold: 0, revenue: 0, totalCapacity: 0 }],
      ['AFTERNOON', { showtimesCount: 0, ticketsSold: 0, revenue: 0, totalCapacity: 0 }],
      ['EVENING', { showtimesCount: 0, ticketsSold: 0, revenue: 0, totalCapacity: 0 }],
      ['LATE_NIGHT', { showtimesCount: 0, ticketsSold: 0, revenue: 0, totalCapacity: 0 }],
    ]);

    const orderRevByShowtime = new Map<number, number>();
    for (const o of orders) {
      orderRevByShowtime.set(
        o.showtimeId,
        (orderRevByShowtime.get(o.showtimeId) || 0) + o.totalAmount,
      );
    }

    for (const st of showtimes) {
      const th = theaterAgg.get(st.theaterId) || {
        theaterId: st.theaterId,
        theaterName: st.theaterName,
        city: st.city,
        ordersCount: 0,
        ticketsSold: 0,
        ticketRevenue: 0,
        concessionRevenue: 0,
        totalRevenue: 0,
        showtimesCount: 0,
        totalCapacity: 0,
        showtimeSoldSeats: 0,
      };
      th.showtimesCount += 1;
      th.totalCapacity += st.capacity;
      th.showtimeSoldSeats += st.soldSeats;
      theaterAgg.set(st.theaterId, th);

      const slotKey = classifyHourSlotVietnam(st.startTime);
      const slot = hourSlotAgg.get(slotKey)!;
      slot.showtimesCount += 1;
      slot.ticketsSold += st.soldSeats;
      slot.totalCapacity += st.capacity;
      slot.revenue += orderRevByShowtime.get(st.id) ?? st.ticketRevenue;
    }

    const byMovie = Array.from(movieAgg.values())
      .map((m) => ({
        ...m,
        avgTicketPrice: m.ticketsSold > 0 ? Math.round(m.ticketRevenue / m.ticketsSold) : 0,
        sharePct: totalRevenue > 0 ? round1((m.totalRevenue / totalRevenue) * 100) : 0,
      }))
      .sort((a, b) => b.totalRevenue - a.totalRevenue);

    const byTheater = Array.from(theaterAgg.values())
      .map((t) => ({
        theaterId: t.theaterId,
        theaterName: t.theaterName,
        city: t.city,
        ordersCount: t.ordersCount,
        ticketsSold: t.ticketsSold,
        ticketRevenue: t.ticketRevenue,
        concessionRevenue: t.concessionRevenue,
        totalRevenue: t.totalRevenue,
        showtimesCount: t.showtimesCount,
        totalCapacity: t.totalCapacity,
        occupancyRate:
          t.totalCapacity > 0
            ? round1((Math.max(t.showtimeSoldSeats, t.ticketsSold) / t.totalCapacity) * 100)
            : 0,
      }))
      .sort((a, b) => b.totalRevenue - a.totalRevenue);

    const byHourSlot = (['MORNING', 'AFTERNOON', 'EVENING', 'LATE_NIGHT'] as HourSlotKey[]).map(
      (slotKey) => {
        const row = hourSlotAgg.get(slotKey)!;
        return {
          slot: slotKey,
          label: HOUR_SLOT_LABELS[slotKey],
          showtimesCount: row.showtimesCount,
          ticketsSold: row.ticketsSold,
          revenue: row.revenue,
          avgOccupancyRate:
            row.totalCapacity > 0 ? round1((row.ticketsSold / row.totalCapacity) * 100) : 0,
        };
      },
    );

    const paidOrdersCount = orders.length;
    const summary = {
      totalRevenue,
      ticketRevenue,
      concessionRevenue,
      pointsDiscount,
      paidOrdersCount,
      ticketsSold,
      averageTicketPrice: ticketsSold > 0 ? Math.round(ticketRevenue / ticketsSold) : 0,
      concessionSpendPerHead: ticketsSold > 0 ? Math.round(concessionRevenue / ticketsSold) : 0,
      concessionAttachRate:
        paidOrdersCount > 0 ? round1((ordersWithConcessions / paidOrdersCount) * 100) : 0,
      onlineRevenue,
      posRevenue,
      onlineOrders,
      posOrders,
    };

    const shiftSummary = {
      totalShifts: shifts.length,
      openShifts: shifts.filter((s) => s.status === ShiftStatus.OPEN).length,
      closedShifts: shifts.filter((s) => s.status === ShiftStatus.CLOSED).length,
      totalCashSales: shifts.reduce((s, x) => s + x.cashSales, 0),
      totalCardSales: shifts.reduce((s, x) => s + x.cardSales, 0),
      totalQrSales: shifts.reduce((s, x) => s + x.qrSales, 0),
      totalCashVariance: shifts.reduce((s, x) => s + (x.cashVariance ?? 0), 0),
      recentShifts: [...shifts]
        .sort((a, b) => b.openedAt.getTime() - a.openedAt.getTime())
        .slice(0, 20),
    };

    return {
      year,
      filters: { year, from, to, theaterId: scopedTheaterId },
      monthlyRevenue,
      monthlyBreakdown,
      paymentDistribution: {
        cash: cashOnly,
        posCard,
        vnpay: vnpayOnly,
        vietqr,
        onlineTotal: vnpayOnly + vietqr,
        counterTotal: cashOnly + posCard,
      },
      summary,
      byMovie,
      byTheater,
      byHourSlot,
      shiftSummary,
    };
  }

  private buildDemoRevenueBaseline(year: number, scopedTheaterId: number | null) {
    const monthlyRevenue = [
      1500000, 2200000, 1800000, 3100000, 2900000, 3400000, 4200000, 3800000, 4500000,
      5100000, 5800000, 6200000,
    ].map((v) => (scopedTheaterId ? Math.round(v * 0.25) : v));
    const totalRevenue = monthlyRevenue.reduce((a, b) => a + b, 0);
    const ticketRevenue = Math.round(totalRevenue * 0.78);
    const concessionRevenue = totalRevenue - ticketRevenue;
    const ticketsSold = Math.max(1, Math.round(ticketRevenue / 95000));
    const paidOrdersCount = Math.max(1, Math.round(ticketsSold / 2.2));
    const cash = Math.round(totalRevenue * 0.18);
    const posCard = Math.round(totalRevenue * 0.09);
    const vietqr = Math.round(totalRevenue * 0.16);
    const vnpay = totalRevenue - cash - posCard - vietqr;

    const theatersPool = (scopedTheaterId
      ? FALLBACK_THEATERS.filter((t) => t.id === scopedTheaterId)
      : FALLBACK_THEATERS
    );
    const weights = [0.28, 0.24, 0.2, 0.15, 0.13];

    return {
      year,
      filters: { year, from: null, to: null, theaterId: scopedTheaterId },
      monthlyRevenue,
      monthlyBreakdown: monthlyRevenue.map((rev, idx) => ({
        month: idx + 1,
        label: `Tháng ${idx + 1}`,
        totalRevenue: rev,
        ticketRevenue: Math.round(rev * 0.78),
        concessionRevenue: rev - Math.round(rev * 0.78),
        ordersCount: Math.max(1, Math.round(rev / 220000)),
        ticketsSold: Math.max(1, Math.round((rev * 0.78) / 95000)),
      })),
      paymentDistribution: {
        cash,
        posCard,
        vnpay,
        vietqr,
        onlineTotal: vnpay + vietqr,
        counterTotal: cash + posCard,
      },
      summary: {
        totalRevenue,
        ticketRevenue,
        concessionRevenue,
        pointsDiscount: Math.round(totalRevenue * 0.02),
        paidOrdersCount,
        ticketsSold,
        averageTicketPrice: Math.round(ticketRevenue / ticketsSold),
        concessionSpendPerHead: Math.round(concessionRevenue / ticketsSold),
        concessionAttachRate: 44.5,
        onlineRevenue: vnpay + vietqr,
        posRevenue: cash + posCard,
        onlineOrders: Math.round(paidOrdersCount * 0.73),
        posOrders: Math.max(1, paidOrdersCount - Math.round(paidOrdersCount * 0.73)),
      },
      byMovie: FALLBACK_MOVIES.slice(0, 5).map((m, idx) => {
        const w = weights[idx] || 0.1;
        const mTotal = Math.round(totalRevenue * w);
        const mTicket = Math.round(mTotal * 0.78);
        const mSold = Math.max(1, Math.round(mTicket / 95000));
        return {
          movieId: m.id,
          title: m.title,
          ordersCount: Math.max(1, Math.round(paidOrdersCount * w)),
          ticketsSold: mSold,
          ticketRevenue: mTicket,
          concessionRevenue: mTotal - mTicket,
          totalRevenue: mTotal,
          avgTicketPrice: Math.round(mTicket / mSold),
          sharePct: round1(w * 100),
        };
      }),
      byTheater: theatersPool.map((t, idx) => {
        const share = theatersPool.length === 1 ? 1 : weights[idx] || 0.2;
        const tTotal = Math.round(totalRevenue * share);
        const tTicket = Math.round(tTotal * 0.78);
        const tSold = Math.max(1, Math.round(tTicket / 95000));
        const showtimesCount = (t.rooms?.length || 3) * 4;
        const cap = showtimesCount * 40;
        return {
          theaterId: t.id,
          theaterName: t.name,
          city: t.city,
          ordersCount: Math.max(1, Math.round(paidOrdersCount * share)),
          ticketsSold: tSold,
          ticketRevenue: tTicket,
          concessionRevenue: tTotal - tTicket,
          totalRevenue: tTotal,
          showtimesCount,
          totalCapacity: cap,
          occupancyRate: round1(Math.min(88, 52 + idx * 5)),
        };
      }),
      byHourSlot: [
        { slot: 'MORNING' as HourSlotKey, label: HOUR_SLOT_LABELS.MORNING, showtimesCount: 8, ticketsSold: Math.round(ticketsSold * 0.15), revenue: Math.round(totalRevenue * 0.14), avgOccupancyRate: 34.2 },
        { slot: 'AFTERNOON' as HourSlotKey, label: HOUR_SLOT_LABELS.AFTERNOON, showtimesCount: 14, ticketsSold: Math.round(ticketsSold * 0.3), revenue: Math.round(totalRevenue * 0.28), avgOccupancyRate: 56.8 },
        { slot: 'EVENING' as HourSlotKey, label: HOUR_SLOT_LABELS.EVENING, showtimesCount: 16, ticketsSold: Math.round(ticketsSold * 0.45), revenue: Math.round(totalRevenue * 0.48), avgOccupancyRate: 78.4 },
        { slot: 'LATE_NIGHT' as HourSlotKey, label: HOUR_SLOT_LABELS.LATE_NIGHT, showtimesCount: 4, ticketsSold: Math.round(ticketsSold * 0.1), revenue: Math.round(totalRevenue * 0.1), avgOccupancyRate: 41.0 },
      ],
      shiftSummary: {
        totalShifts: 0,
        openShifts: 0,
        closedShifts: 0,
        totalCashSales: 0,
        totalCardSales: 0,
        totalQrSales: 0,
        totalCashVariance: 0,
        recentShifts: [],
      },
    };
  }

  async getDashboardKpis(actor?: AuthenticatedUser, requestedTheaterId?: number) {
    const scopedTheaterId = this.resolveAnalyticsTheaterScope(actor, requestedTheaterId);

    if (this.prisma.isConnected()) {
      try {
        const today = new Date();
        today.setHours(0, 0, 0, 0);
        const tomorrow = new Date(today);
        tomorrow.setDate(tomorrow.getDate() + 1);

        const theaterRoomFilter = scopedTheaterId ? { room: { theaterId: scopedTheaterId } } : {};
        const orderTheaterFilter = scopedTheaterId
          ? { showtime: { room: { theaterId: scopedTheaterId } } }
          : {};

        const [
          totalMovies,
          todayShowtimesList,
          totalTickets,
          paidOrders,
          recentTickets,
          pendingRefundsCount,
          openShiftsCount,
        ] = await Promise.all([
          this.prisma.movie.count(),
          this.prisma.showtime.findMany({
            where: {
              status: ShowtimeStatus.SCHEDULED,
              startTime: { gte: today, lt: tomorrow },
              ...theaterRoomFilter,
            },
            include: {
              room: { select: { totalSeats: true } },
              _count: {
                select: {
                  tickets: {
                    where: { status: { in: [TicketStatus.BOOKED, TicketStatus.CHECKED_IN] } },
                  },
                },
              },
            },
          }),
          this.prisma.ticket.count({
            where: {
              status: { in: [TicketStatus.BOOKED, TicketStatus.CHECKED_IN] },
              ...(scopedTheaterId ? { showtime: { room: { theaterId: scopedTheaterId } } } : {}),
            },
          }),
          this.prisma.order.findMany({
            where: {
              status: OrderStatus.PAID,
              ...orderTheaterFilter,
            },
            include: {
              showtime: { include: { movie: { select: { id: true, title: true } } } },
            },
          }),
          this.prisma.ticket.findMany({
            where: {
              status: { in: [TicketStatus.BOOKED, TicketStatus.CHECKED_IN] },
              ...(scopedTheaterId ? { showtime: { room: { theaterId: scopedTheaterId } } } : {}),
            },
            include: {
              showtime: { include: { movie: true, room: { include: { theater: true } } } },
              seat: true,
              user: { select: { id: true, username: true, fullName: true } },
            },
            orderBy: { createdAt: 'desc' },
            take: 10,
          }),
          this.prisma.refundRequest.count({
            where: {
              status: RefundStatus.PENDING,
              ...(scopedTheaterId
                ? { order: { showtime: { room: { theaterId: scopedTheaterId } } } }
                : {}),
            },
          }),
          this.prisma.posShift.count({
            where: {
              status: ShiftStatus.OPEN,
              ...(scopedTheaterId ? { theaterId: scopedTheaterId } : {}),
            },
          }),
        ]);

        let totalRevenue = 0;
        let ticketRevenue = 0;
        let concessionRevenue = 0;
        let pointsDiscountTotal = 0;
        let onlineRevenue = 0;
        let posRevenue = 0;
        let onlineOrders = 0;
        let posOrders = 0;
        const movieMap = new Map<number, { movieId: number; title: string; revenue: number; ordersCount: number }>();

        for (const o of paidOrders) {
          const amt = Number(o.totalAmount);
          totalRevenue += amt;
          ticketRevenue += Number(o.ticketSubtotal);
          concessionRevenue += Number(o.concessionSubtotal);
          pointsDiscountTotal += Number(o.pointsDiscount);
          if (o.channel === BookingChannel.POS_COUNTER) {
            posRevenue += amt;
            posOrders++;
          } else {
            onlineRevenue += amt;
            onlineOrders++;
          }
          const m = movieMap.get(o.showtime.movieId) || {
            movieId: o.showtime.movieId,
            title: o.showtime.movie.title,
            revenue: 0,
            ordersCount: 0,
          };
          m.revenue += amt;
          m.ordersCount += 1;
          movieMap.set(o.showtime.movieId, m);
        }

        const totalCapacity = todayShowtimesList.reduce((s, st) => s + (st.room?.totalSeats || 40), 0);
        const totalTodaySold = todayShowtimesList.reduce((s, st) => s + (st._count?.tickets || 0), 0);
        const averageOccupancyRate =
          totalCapacity > 0 ? round1((totalTodaySold / totalCapacity) * 100) : 0;

        const formattedRecentTickets = recentTickets.map((t) => ({
          ...t,
          user: {
            ...t.user,
            fullName: this.piiCrypto.decrypt(t.user.fullName),
          },
        }));

        return {
          scopedTheaterId,
          totalMovies,
          todayShowtimes: todayShowtimesList.length,
          totalTickets,
          totalRevenue,
          ticketRevenue,
          concessionRevenue,
          pointsDiscountTotal,
          paidOrdersCount: paidOrders.length,
          averageOccupancyRate,
          pendingRefundsCount,
          openShiftsCount,
          channelBreakdown: { onlineRevenue, posRevenue, onlineOrders, posOrders },
          topMovies: Array.from(movieMap.values())
            .sort((a, b) => b.revenue - a.revenue)
            .slice(0, 5),
          recentTickets: formattedRecentTickets,
        };
      } catch {}
    }

    const allFallbackOrders = this.bookingsService?.getFallbackOrders() || [];
    const allFallbackShifts = this.posShiftsService?.getFallbackShifts() || [];
    const allFallbackRefunds = this.bookingsService?.getFallbackRefunds() || [];
    const openShiftsCount = allFallbackShifts.filter(
      (s) => s.status === ShiftStatus.OPEN && (!scopedTheaterId || s.theaterId === scopedTheaterId),
    ).length;
    const pendingRefundsCount = allFallbackRefunds.filter(
      (r) => r.status === RefundStatus.PENDING,
    ).length;

    if (allFallbackOrders.length > 0 || allFallbackShifts.length > 0) {
      const start = new Date(2000, 0, 1);
      const end = new Date(2100, 11, 31);
      const orderFacts = this.collectFallbackOrderFacts(start, end, scopedTheaterId);
      const showtimeFacts = this.collectFallbackShowtimeFacts(null, null, scopedTheaterId);
      const shiftFacts = this.collectFallbackShiftFacts(null, null, scopedTheaterId);
      const agg = this.aggregateRevenueAnalytics({
        year: new Date().getFullYear(),
        from: null,
        to: null,
        scopedTheaterId,
        orders: orderFacts,
        showtimes: showtimeFacts,
        shifts: shiftFacts,
      });

      const totalCap = showtimeFacts.reduce((s, x) => s + x.capacity, 0);
      const totalSold = showtimeFacts.reduce((s, x) => s + x.soldSeats, 0);

      const recentTickets = (this.bookingsService?.getFallbackTickets() || [])
        .filter((t) => {
          if (t.status !== TicketStatus.BOOKED && t.status !== TicketStatus.CHECKED_IN) return false;
          const thId = t.showtime?.room?.theater?.id;
          return !scopedTheaterId || !thId || thId === scopedTheaterId;
        })
        .slice(-10)
        .reverse();

      return {
        scopedTheaterId,
        totalMovies: FALLBACK_MOVIES.length,
        todayShowtimes: showtimeFacts.length,
        totalTickets: agg.summary.ticketsSold,
        totalRevenue: agg.summary.totalRevenue,
        ticketRevenue: agg.summary.ticketRevenue,
        concessionRevenue: agg.summary.concessionRevenue,
        pointsDiscountTotal: agg.summary.pointsDiscount,
        paidOrdersCount: agg.summary.paidOrdersCount,
        averageOccupancyRate: totalCap > 0 ? round1((totalSold / totalCap) * 100) : 0,
        pendingRefundsCount,
        openShiftsCount,
        channelBreakdown: {
          onlineRevenue: agg.summary.onlineRevenue,
          posRevenue: agg.summary.posRevenue,
          onlineOrders: agg.summary.onlineOrders,
          posOrders: agg.summary.posOrders,
        },
        topMovies: agg.byMovie.slice(0, 5).map((m) => ({
          movieId: m.movieId,
          title: m.title,
          revenue: m.totalRevenue,
          ordersCount: m.ordersCount,
        })),
        recentTickets,
      };
    }

    const demo = this.buildDemoRevenueBaseline(new Date().getFullYear(), scopedTheaterId);
    const scopedTheaters = scopedTheaterId
      ? FALLBACK_THEATERS.filter((t) => t.id === scopedTheaterId)
      : FALLBACK_THEATERS;
    const roomsCount = scopedTheaters.reduce((s, t) => s + (t.rooms?.length || 0), 0);

    return {
      scopedTheaterId,
      totalMovies: FALLBACK_MOVIES.length,
      todayShowtimes: Math.max(4, roomsCount * 2),
      totalTickets: demo.summary.ticketsSold,
      totalRevenue: demo.summary.totalRevenue,
      ticketRevenue: demo.summary.ticketRevenue,
      concessionRevenue: demo.summary.concessionRevenue,
      pointsDiscountTotal: demo.summary.pointsDiscount,
      paidOrdersCount: demo.summary.paidOrdersCount,
      averageOccupancyRate: 58.5,
      pendingRefundsCount,
      openShiftsCount,
      channelBreakdown: {
        onlineRevenue: demo.summary.onlineRevenue,
        posRevenue: demo.summary.posRevenue,
        onlineOrders: demo.summary.onlineOrders,
        posOrders: demo.summary.posOrders,
      },
      topMovies: demo.byMovie.slice(0, 5).map((m) => ({
        movieId: m.movieId,
        title: m.title,
        revenue: m.totalRevenue,
        ordersCount: m.ordersCount,
      })),
      recentTickets: [],
    };
  }

  async getRevenueAnalytics(
    yearOrParams:
      | number
      | { year?: number; from?: string; to?: string; theaterId?: number } = new Date().getFullYear(),
    actor?: AuthenticatedUser,
  ) {
    const queryParams =
      typeof yearOrParams === 'number' ? { year: yearOrParams } : yearOrParams || {};
    const scopedTheaterId = this.resolveAnalyticsTheaterScope(actor, queryParams.theaterId);
    const { year, startDate, endDate } = this.resolveDateWindow(queryParams);

    if (this.prisma.isConnected()) {
      try {
        const orderWhere: any = {
          status: OrderStatus.PAID,
          OR: [
            { payment: { paidAt: { gte: startDate, lte: endDate } } },
            { createdAt: { gte: startDate, lte: endDate } },
          ],
          ...(scopedTheaterId
            ? { showtime: { room: { theaterId: scopedTheaterId } } }
            : {}),
        };

        const showtimeWhere: any = {
          status: ShowtimeStatus.SCHEDULED,
          startTime: { gte: startDate, lte: endDate },
          ...(scopedTheaterId ? { room: { theaterId: scopedTheaterId } } : {}),
        };

        const shiftWhere: any = {
          openedAt: { gte: startDate, lte: endDate },
          ...(scopedTheaterId ? { theaterId: scopedTheaterId } : {}),
        };

        const [orders, showtimes, shifts] = await Promise.all([
          this.prisma.order.findMany({
            where: orderWhere,
            include: {
              payment: { select: { method: true, paidAt: true } },
              tickets: { select: { status: true } },
              showtime: {
                include: {
                  movie: { select: { id: true, title: true } },
                  room: { include: { theater: { select: { id: true, name: true, city: true } } } },
                },
              },
            },
          }),
          this.prisma.showtime.findMany({
            where: showtimeWhere,
            include: {
              movie: { select: { id: true, title: true } },
              room: { include: { theater: { select: { id: true, name: true, city: true } } } },
              tickets: {
                where: { status: { in: [TicketStatus.BOOKED, TicketStatus.CHECKED_IN] } },
                select: { price: true },
              },
            },
          }),
          this.prisma.posShift.findMany({
            where: shiftWhere,
            include: {
              theater: { select: { id: true, name: true } },
              staff: { select: { username: true } },
            },
            orderBy: { openedAt: 'desc' },
          }),
        ]);

        const orderFacts: NormalizedOrderFact[] = orders.map((o) => {
          const paidAt = o.payment?.paidAt || o.createdAt;
          const activeTickets = o.tickets.filter(
            (t) => t.status !== TicketStatus.CANCELLED && t.status !== TicketStatus.EXPIRED,
          );
          return {
            id: o.id,
            bookingCode: o.bookingCode,
            theaterId: o.showtime.room.theater.id,
            theaterName: o.showtime.room.theater.name,
            city: o.showtime.room.theater.city,
            movieId: o.showtime.movie.id,
            movieTitle: o.showtime.movie.title,
            showtimeId: o.showtimeId,
            channel: o.channel,
            paymentMethod:
              o.payment?.method ||
              (o.channel === BookingChannel.POS_COUNTER
                ? PaymentMethod.CASH
                : PaymentMethod.VNPAY),
            ticketSubtotal: Number(o.ticketSubtotal),
            concessionSubtotal: Number(o.concessionSubtotal),
            pointsDiscount: Number(o.pointsDiscount),
            totalAmount: Number(o.totalAmount),
            ticketsSold: activeTickets.length,
            paidAt,
          };
        });

        const showtimeFacts: NormalizedShowtimeFact[] = showtimes.map((st) => ({
          id: st.id,
          movieId: st.movie.id,
          movieTitle: st.movie.title,
          theaterId: st.room.theater.id,
          theaterName: st.room.theater.name,
          city: st.room.theater.city,
          roomId: st.room.id,
          roomName: st.room.name,
          screenType: st.room.screenType,
          startTime: st.startTime,
          capacity: st.room.totalSeats || 40,
          soldSeats: st.tickets.length,
          ticketRevenue: st.tickets.reduce((s, t) => s + Number(t.price), 0),
        }));

        const shiftFacts: NormalizedShiftFact[] = shifts.map((s) => ({
          id: s.id,
          staffUsername: s.staff.username,
          theaterId: s.theaterId,
          theaterName: s.theater.name,
          status: s.status,
          openingCash: Number(s.openingCash),
          closingCash: s.closingCash !== null ? Number(s.closingCash) : null,
          expectedCash: s.expectedCash !== null ? Number(s.expectedCash) : null,
          cashVariance: s.cashVariance !== null ? Number(s.cashVariance) : null,
          cashSales: Number(s.cashSales),
          qrSales: Number(s.qrSales),
          cardSales: Number(s.cardSales),
          ordersCount: s.ordersCount,
          openedAt: s.openedAt,
          closedAt: s.closedAt,
        }));

        return this.aggregateRevenueAnalytics({
          year,
          from: queryParams.from || null,
          to: queryParams.to || null,
          scopedTheaterId,
          orders: orderFacts,
          showtimes: showtimeFacts,
          shifts: shiftFacts,
        });
      } catch {}
    }

    const allFallbackOrders = this.bookingsService?.getFallbackOrders() || [];
    const allFallbackShifts = this.posShiftsService?.getFallbackShifts() || [];

    if (allFallbackOrders.length > 0 || allFallbackShifts.length > 0) {
      const orderFacts = this.collectFallbackOrderFacts(startDate, endDate, scopedTheaterId);
      const showtimeFacts = this.collectFallbackShowtimeFacts(
        null,
        null,
        scopedTheaterId,
      );
      const shiftFacts = this.collectFallbackShiftFacts(
        startDate,
        endDate,
        scopedTheaterId,
      );

      return this.aggregateRevenueAnalytics({
        year,
        from: queryParams.from || null,
        to: queryParams.to || null,
        scopedTheaterId,
        orders: orderFacts,
        showtimes: showtimeFacts,
        shifts: shiftFacts,
      });
    }

    return this.buildDemoRevenueBaseline(year, scopedTheaterId);
  }

  async getOccupancyAnalytics(
    params: { from?: string; to?: string; theaterId?: number; movieId?: number } = {},
    actor?: AuthenticatedUser,
  ) {
    const scopedTheaterId = this.resolveAnalyticsTheaterScope(actor, params.theaterId);
    const startDate = params.from
      ? new Date(`${params.from.trim()}T00:00:00.000+07:00`)
      : null;
    const endDate = params.to
      ? new Date(`${params.to.trim()}T23:59:59.999+07:00`)
      : null;

    if ((startDate && isNaN(startDate.getTime())) || (endDate && isNaN(endDate.getTime()))) {
      throw new BadRequestException('Khoảng ngày lọc tỷ lệ lấp đầy không hợp lệ.');
    }

    let showtimeFacts: NormalizedShowtimeFact[] = [];
    if (this.prisma.isConnected()) {
      try {
        const where: any = {
          status: ShowtimeStatus.SCHEDULED,
          ...(scopedTheaterId ? { room: { theaterId: scopedTheaterId } } : {}),
          ...(params.movieId ? { movieId: Number(params.movieId) } : {}),
          ...(startDate || endDate
            ? {
                startTime: {
                  ...(startDate ? { gte: startDate } : {}),
                  ...(endDate ? { lte: endDate } : {}),
                },
              }
            : {}),
        };
        const rows = await this.prisma.showtime.findMany({
          where,
          include: {
            movie: { select: { id: true, title: true } },
            room: { include: { theater: { select: { id: true, name: true, city: true } } } },
            tickets: {
              where: { status: { in: [TicketStatus.BOOKED, TicketStatus.CHECKED_IN] } },
              select: { price: true },
            },
          },
          orderBy: { startTime: 'asc' },
          take: 200,
        });

        showtimeFacts = rows.map((st) => ({
          id: st.id,
          movieId: st.movie.id,
          movieTitle: st.movie.title,
          theaterId: st.room.theater.id,
          theaterName: st.room.theater.name,
          city: st.room.theater.city,
          roomId: st.room.id,
          roomName: st.room.name,
          screenType: st.room.screenType,
          startTime: st.startTime,
          capacity: st.room.totalSeats || 40,
          soldSeats: st.tickets.length,
          ticketRevenue: st.tickets.reduce((s, t) => s + Number(t.price), 0),
        }));
      } catch {
        showtimeFacts = this.collectFallbackShowtimeFacts(
          startDate,
          endDate,
          scopedTheaterId,
          params.movieId,
        );
      }
    } else {
      showtimeFacts = this.collectFallbackShowtimeFacts(
        startDate,
        endDate,
        scopedTheaterId,
        params.movieId,
      );
    }

    let totalCapacity = 0;
    let totalSoldSeats = 0;
    let totalTicketRevenue = 0;
    let highDemandCount = 0;
    let lowDemandCount = 0;

    const roomMap = new Map<
      number,
      {
        roomId: number;
        roomName: string;
        screenType: string;
        theaterName: string;
        showtimesCount: number;
        totalCapacity: number;
        soldSeats: number;
        ticketRevenue: number;
      }
    >();

    const showtimes = showtimeFacts.map((st) => {
      const occupancyRate = st.capacity > 0 ? round1((st.soldSeats / st.capacity) * 100) : 0;
      const revpas = st.capacity > 0 ? Math.round(st.ticketRevenue / st.capacity) : 0;
      totalCapacity += st.capacity;
      totalSoldSeats += st.soldSeats;
      totalTicketRevenue += st.ticketRevenue;
      if (occupancyRate >= 75) highDemandCount++;
      if (occupancyRate < 25) lowDemandCount++;

      const rm = roomMap.get(st.roomId) || {
        roomId: st.roomId,
        roomName: st.roomName,
        screenType: st.screenType,
        theaterName: st.theaterName,
        showtimesCount: 0,
        totalCapacity: 0,
        soldSeats: 0,
        ticketRevenue: 0,
      };
      rm.showtimesCount += 1;
      rm.totalCapacity += st.capacity;
      rm.soldSeats += st.soldSeats;
      rm.ticketRevenue += st.ticketRevenue;
      roomMap.set(st.roomId, rm);

      return {
        showtimeId: st.id,
        movieId: st.movieId,
        movieTitle: st.movieTitle,
        theaterId: st.theaterId,
        theaterName: st.theaterName,
        roomId: st.roomId,
        roomName: st.roomName,
        screenType: st.screenType,
        startTime: st.startTime,
        capacity: st.capacity,
        soldSeats: st.soldSeats,
        occupancyRate,
        ticketRevenue: st.ticketRevenue,
        revenuePerAvailableSeat: revpas,
      };
    });

    const byRoom = Array.from(roomMap.values())
      .map((r) => ({
        ...r,
        occupancyRate: r.totalCapacity > 0 ? round1((r.soldSeats / r.totalCapacity) * 100) : 0,
        revenuePerAvailableSeat:
          r.totalCapacity > 0 ? Math.round(r.ticketRevenue / r.totalCapacity) : 0,
      }))
      .sort((a, b) => b.occupancyRate - a.occupancyRate);

    return {
      filters: {
        from: params.from || null,
        to: params.to || null,
        theaterId: scopedTheaterId,
        movieId: params.movieId ? Number(params.movieId) : null,
      },
      summary: {
        totalShowtimes: showtimes.length,
        totalCapacity,
        totalSoldSeats,
        averageOccupancyRate:
          totalCapacity > 0 ? round1((totalSoldSeats / totalCapacity) * 100) : 0,
        highDemandCount,
        lowDemandCount,
        totalTicketRevenue,
        revenuePerAvailableSeat:
          totalCapacity > 0 ? Math.round(totalTicketRevenue / totalCapacity) : 0,
      },
      byRoom,
      showtimes,
    };
  }

  async exportReport(
    params: {
      format: 'csv' | 'excel';
      section?: 'overview' | 'movies' | 'theaters' | 'occupancy' | 'shifts';
      year?: number;
      from?: string;
      to?: string;
      theaterId?: number;
    },
    actor?: AuthenticatedUser,
  ): Promise<{ filename: string; contentType: string; content: string }> {
    if (actor && actor.role !== RoleName.ADMIN && actor.role !== RoleName.THEATER_MANAGER) {
      throw new ForbiddenException('Chỉ ADMIN hoặc Quản lý rạp mới có quyền xuất báo cáo.');
    }

    const format = params.format === 'excel' ? 'excel' : 'csv';
    const section = params.section || 'overview';
    const scopedTheaterId = this.resolveAnalyticsTheaterScope(actor, params.theaterId);

    const [revenueData, occupancyData] = await Promise.all([
      this.getRevenueAnalytics(
        {
          year: params.year,
          from: params.from,
          to: params.to,
          theaterId: scopedTheaterId ?? undefined,
        },
        actor,
      ),
      this.getOccupancyAnalytics(
        {
          from: params.from,
          to: params.to,
          theaterId: scopedTheaterId ?? undefined,
        },
        actor,
      ),
    ]);

    const dateTag = new Date().toISOString().slice(0, 10);
    const scopeTag = scopedTheaterId ? `rap-${scopedTheaterId}` : 'toan-chuoi';

    const overviewHeaders = [
      'Tháng',
      'Tổng doanh thu (VNĐ)',
      'Doanh thu vé (VNĐ)',
      'Doanh thu bắp nước (VNĐ)',
      'Số đơn hàng',
      'Số vé đã bán',
    ];
    const overviewRows = revenueData.monthlyBreakdown.map((m) => [
      m.label,
      m.totalRevenue,
      m.ticketRevenue,
      m.concessionRevenue,
      m.ordersCount,
      m.ticketsSold,
    ]);

    const moviesHeaders = [
      'Mã phim',
      'Tên phim',
      'Số đơn',
      'Số vé',
      'Giá vé TB (VNĐ)',
      'Doanh thu vé (VNĐ)',
      'Doanh thu bắp nước (VNĐ)',
      'Tổng doanh thu (VNĐ)',
      'Tỷ trọng (%)',
    ];
    const moviesRows = revenueData.byMovie.map((m) => [
      m.movieId,
      m.title,
      m.ordersCount,
      m.ticketsSold,
      m.avgTicketPrice,
      m.ticketRevenue,
      m.concessionRevenue,
      m.totalRevenue,
      m.sharePct,
    ]);

    const theatersHeaders = [
      'Mã rạp',
      'Tên cụm rạp',
      'Thành phố',
      'Số suất chiếu',
      'Tổng sức chứa',
      'Tỷ lệ lấp đầy (%)',
      'Số đơn',
      'Số vé',
      'Doanh thu vé (VNĐ)',
      'Doanh thu bắp nước (VNĐ)',
      'Tổng doanh thu (VNĐ)',
    ];
    const theatersRows = revenueData.byTheater.map((t) => [
      t.theaterId,
      t.theaterName,
      t.city,
      t.showtimesCount,
      t.totalCapacity,
      t.occupancyRate,
      t.ordersCount,
      t.ticketsSold,
      t.ticketRevenue,
      t.concessionRevenue,
      t.totalRevenue,
    ]);

    const occupancyHeaders = [
      'Mã suất',
      'Phim',
      'Cụm rạp',
      'Phòng chiếu',
      'Giờ chiếu',
      'Sức chứa',
      'Ghế đã bán',
      'Tỷ lệ lấp đầy (%)',
      'Doanh thu vé (VNĐ)',
      'RevPAS (VNĐ/ghế)',
    ];
    const occupancyRows = occupancyData.showtimes.map((s) => [
      s.showtimeId,
      s.movieTitle,
      s.theaterName,
      s.roomName,
      new Date(s.startTime).toISOString(),
      s.capacity,
      s.soldSeats,
      s.occupancyRate,
      s.ticketRevenue,
      s.revenuePerAvailableSeat,
    ]);

    const shiftsHeaders = [
      'Mã ca',
      'Thu ngân',
      'Cụm rạp',
      'Trạng thái',
      'Tiền đầu ca',
      'Thu tiền mặt',
      'Thu thẻ POS',
      'Thu VietQR',
      'Số đơn POS',
      'Tiền dự kiến',
      'Tiền thực đếm',
      'Chênh lệch két',
    ];
    const shiftsRows = revenueData.shiftSummary.recentShifts.map((s) => [
      s.id,
      s.staffUsername,
      s.theaterName,
      s.status,
      s.openingCash,
      s.cashSales,
      s.cardSales,
      s.qrSales,
      s.ordersCount,
      s.expectedCash ?? '',
      s.closingCash ?? '',
      s.cashVariance ?? '',
    ]);

    await this.auditService?.log({
      userId: actor?.id,
      action: 'EXPORT_ANALYTICS_REPORT',
      resource: 'AnalyticsReport',
      resourceId: `${format}:${section}:${scopeTag}`,
      details: { format, section, year: revenueData.year, theaterId: scopedTheaterId },
    });

    if (format === 'excel') {
      return {
        filename: `cinecore-bao-cao-${scopeTag}-${revenueData.year}-${dateTag}.xls`,
        contentType: 'application/vnd.ms-excel; charset=utf-8',
        content: buildExcelXmlWorkbook([
          { name: 'Tong_Quan', headers: overviewHeaders, rows: overviewRows },
          { name: 'Theo_Phim', headers: moviesHeaders, rows: moviesRows },
          { name: 'Theo_Cum_Rap', headers: theatersHeaders, rows: theatersRows },
          { name: 'Ty_Le_Lap_Day', headers: occupancyHeaders, rows: occupancyRows },
          { name: 'Ca_Thu_Ngan', headers: shiftsHeaders, rows: shiftsRows },
        ]),
      };
    }

    const csvSectionMap = {
      overview: { headers: overviewHeaders, rows: overviewRows },
      movies: { headers: moviesHeaders, rows: moviesRows },
      theaters: { headers: theatersHeaders, rows: theatersRows },
      occupancy: { headers: occupancyHeaders, rows: occupancyRows },
      shifts: { headers: shiftsHeaders, rows: shiftsRows },
    };
    const chosen = csvSectionMap[section] || csvSectionMap.overview;
    return {
      filename: `cinecore-${section}-${scopeTag}-${revenueData.year}-${dateTag}.csv`,
      contentType: 'text/csv; charset=utf-8',
      content: buildCsvWithBom(chosen.headers, chosen.rows),
    };
  }

  async getUsers() {
    if (this.prisma.isConnected()) {
      try {
        const users = await this.prisma.user.findMany({
          include: {
            role: true,
            assignedTheater: { select: { id: true, name: true } },
          },
          orderBy: { createdAt: 'desc' },
        });

        return users.map((u) => ({
          id: u.id,
          username: u.username,
          fullName: this.piiCrypto.decrypt(u.fullName),
          email: this.piiCrypto.decrypt(u.email),
          phone: u.phone,
          status: u.status,
          role: u.role.name,
          theaterId: u.theaterId ?? null,
          theaterName: u.assignedTheater?.name ?? null,
          createdAt: u.createdAt,
        }));
      } catch {}
    }

    return this.fallbackUsers.map((u) => ({
      ...u,
      theaterName: u.theaterId
        ? FALLBACK_THEATERS.find((t) => t.id === u.theaterId)?.name ?? `Rạp #${u.theaterId}`
        : null,
    }));
  }

  async updateUserStatus(userId: number, status: UserStatus, actorUserId?: number) {
    if (this.prisma.isConnected()) {
      const user = await this.prisma.user.update({
        where: { id: userId },
        data: { status, securityStamp: crypto.randomUUID() },
      });

      await this.redis.deleteUserStamp(userId);
      await this.auditService?.log({
        userId: actorUserId,
        action: 'UPDATE_USER_STATUS',
        resource: 'User',
        resourceId: userId,
        details: { newStatus: status, username: user.username },
      });
      return {
        id: user.id,
        username: user.username,
        status: user.status,
      };
    }

    const fallbackUser = this.fallbackUsers.find((u) => u.id === userId);
    if (fallbackUser) {
      fallbackUser.status = status;
    }

    await this.redis.deleteUserStamp(userId);
    await this.auditService?.log({
      userId: actorUserId,
      action: 'UPDATE_USER_STATUS',
      resource: 'User',
      resourceId: userId,
      details: { newStatus: status },
    });
    return { id: userId, status };
  }

  async updateUserAssignment(
    userId: number,
    dto: UpdateUserAssignmentDto,
    actorUserId?: number,
  ) {
    const needsTheater =
      dto.role === RoleName.THEATER_MANAGER || dto.role === RoleName.STAFF;
    const normalizedTheaterId = needsTheater ? (dto.theaterId ?? null) : null;

    if (needsTheater && !normalizedTheaterId) {
      throw new BadRequestException(
        `Vai trò ${dto.role} bắt buộc phải được phân công một cụm rạp (theaterId).`,
      );
    }

    if (this.prisma.isConnected()) {
      const existing = await this.prisma.user.findUnique({ where: { id: userId } });
      if (!existing) throw new NotFoundException('Không tìm thấy người dùng.');

      const roleRecord = await this.prisma.role.findUnique({ where: { name: dto.role } });
      if (!roleRecord) {
        throw new NotFoundException(`Vai trò ${dto.role} chưa được khởi tạo.`);
      }

      if (normalizedTheaterId) {
        const theater = await this.prisma.theater.findUnique({
          where: { id: normalizedTheaterId },
          select: { id: true },
        });
        if (!theater) {
          throw new NotFoundException(`Không tìm thấy cụm rạp #${normalizedTheaterId}.`);
        }
      }

      const updated = await this.prisma.user.update({
        where: { id: userId },
        data: {
          roleId: roleRecord.id,
          theaterId: normalizedTheaterId,
          securityStamp: crypto.randomUUID(),
        },
        include: {
          role: true,
          assignedTheater: { select: { id: true, name: true } },
        },
      });

      await this.redis.deleteUserStamp(userId);
      await this.auditService?.log({
        userId: actorUserId,
        action: 'UPDATE_USER_ASSIGNMENT',
        resource: 'User',
        resourceId: userId,
        details: {
          username: updated.username,
          role: updated.role.name,
          theaterId: updated.theaterId,
        },
      });

      return {
        id: updated.id,
        username: updated.username,
        role: updated.role.name,
        theaterId: updated.theaterId ?? null,
        theaterName: updated.assignedTheater?.name ?? null,
      };
    }

    const fallbackUser = this.fallbackUsers.find((u) => u.id === userId);
    if (!fallbackUser) {
      throw new NotFoundException('Không tìm thấy người dùng.');
    }
    if (normalizedTheaterId && !FALLBACK_THEATERS.some((t) => t.id === normalizedTheaterId)) {
      throw new NotFoundException(`Không tìm thấy cụm rạp #${normalizedTheaterId}.`);
    }

    fallbackUser.role = dto.role;
    fallbackUser.theaterId = normalizedTheaterId;
    await this.redis.deleteUserStamp(userId);
    await this.auditService?.log({
      userId: actorUserId,
      action: 'UPDATE_USER_ASSIGNMENT',
      resource: 'User',
      resourceId: userId,
      details: {
        username: fallbackUser.username,
        role: fallbackUser.role,
        theaterId: fallbackUser.theaterId,
      },
    });

    return {
      id: fallbackUser.id,
      username: fallbackUser.username,
      role: fallbackUser.role,
      theaterId: fallbackUser.theaterId,
      theaterName: fallbackUser.theaterId
        ? FALLBACK_THEATERS.find((t) => t.id === fallbackUser.theaterId)?.name ?? null
        : null,
    };
  }

  async getAuditLogs(params: { action?: string; resource?: string; page?: number; limit?: number }) {
    if (!this.auditService) {
      return { items: [], total: 0, page: 1, limit: 25 };
    }
    return this.auditService.findAll(params);
  }

  async getRefundRequests() {
    if (this.prisma.isConnected()) {
      try {
        const rows = await this.prisma.refundRequest.findMany({
          include: {
            order: {
              include: {
                showtime: { include: { movie: true } },
              },
            },
            user: { select: { id: true, username: true, fullName: true } },
          },
          orderBy: { createdAt: 'desc' },
        });
        return rows.map((r) => ({
          ...r,
          amount: Number(r.amount),
          bookingCode: r.order.bookingCode,
          movieTitle: r.order.showtime?.movie?.title,
          user: {
            ...r.user,
            fullName: this.piiCrypto.decrypt(r.user.fullName),
          },
        }));
      } catch {}
    }

    return this.bookingsService?.getFallbackRefunds() || [];
  }

  async processRefundRequest(
    refundId: number,
    status: RefundStatus,
    adminId: number,
    note?: string,
  ) {
    if (!this.prisma.isConnected()) {
      const updated = this.bookingsService?.processFallbackRefund(refundId, status, adminId, note);
      await this.auditService?.log({
        userId: adminId,
        action: 'PROCESS_REFUND_REQUEST',
        resource: 'RefundRequest',
        resourceId: refundId,
        details: { status, note },
      });
      return updated;
    }

    const existing = await this.prisma.refundRequest.findUnique({
      where: { id: refundId },
      include: { order: { include: { payment: true } } },
    });
    if (!existing) throw new NotFoundException('Không tìm thấy yêu cầu hoàn tiền.');

    const updated = await this.prisma.$transaction(async (tx) => {
      const ref = await tx.refundRequest.update({
        where: { id: refundId },
        data: {
          status,
          processedBy: adminId,
          processedAt: new Date(),
          note: note ?? existing.note,
        },
      });

      if (status === RefundStatus.COMPLETED) {
        await tx.order.update({
          where: { id: existing.orderId },
          data: { status: OrderStatus.REFUNDED },
        });
        if (existing.order.payment) {
          await tx.payment.update({
            where: { id: existing.order.payment.id },
            data: { status: PaymentStatus.REFUNDED },
          });
        }
      } else if (status === RefundStatus.REJECTED) {
        await tx.order.update({
          where: { id: existing.orderId },
          data: { status: OrderStatus.CANCELLED },
        });
      }

      return ref;
    });

    await this.auditService?.log({
      userId: adminId,
      action: 'PROCESS_REFUND_REQUEST',
      resource: 'RefundRequest',
      resourceId: refundId,
      details: { orderId: existing.orderId, status, note },
    });

    return updated;
  }
}
