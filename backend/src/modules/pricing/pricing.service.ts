import {
  Injectable,
  NotFoundException,
  ConflictException,
  Optional,
  Logger,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { ConcessionsService } from '../concessions/concessions.service';
import {
  LoyaltyService,
  POINTS_VALUE_VND,
  computeMaxRedeemablePoints,
  computePointsToEarn,
} from '../loyalty/loyalty.service';
import {
  DayType,
  PriceAdjustmentType,
  SeatType,
  TicketCategory,
  TimeSlot,
} from '@prisma/client';
import {
  CreateHolidayDto,
  CreatePricingRuleDto,
  PricingQuoteDto,
  UpdatePricingRuleDto,
} from './dto/pricing.dto';
import { FALLBACK_SHOWTIMES } from '../../common/constants/fallback-catalogue.constant';

export interface PricingRuleLike {
  id: number;
  name: string;
  screenType?: string | null;
  seatType?: SeatType | null;
  dayType: DayType;
  timeSlot: TimeSlot;
  ticketCategory: TicketCategory;
  adjustmentType: PriceAdjustmentType;
  amount: number;
  priority: number;
  isActive: boolean;
}

export interface AppliedRuleInfo {
  ruleId: number;
  name: string;
  adjustmentType: PriceAdjustmentType;
  amount: number;
}

export function classifyVietnamShowtime(
  startTime: Date | string,
  holidayDates: Set<string>,
): {
  dayType: DayType;
  timeSlot: TimeSlot;
  vnDateStr: string;
  isHoliday: boolean;
} {
  const raw = new Date(startTime);
  const vn = new Date(raw.getTime() + 7 * 3600 * 1000);
  const yyyy = vn.getUTCFullYear();
  const mm = String(vn.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(vn.getUTCDate()).padStart(2, '0');
  const vnDateStr = `${yyyy}-${mm}-${dd}`;
  const dow = vn.getUTCDay(); // 0=CN, 3=T4, 5=T6, 6=T7
  const hour = vn.getUTCHours();

  const isHoliday = holidayDates.has(vnDateStr);
  let dayType: DayType = DayType.WEEKDAY;
  if (isHoliday) {
    dayType = DayType.HOLIDAY;
  } else if (dow === 3) {
    dayType = DayType.WEDNESDAY;
  } else if (dow === 0 || dow === 6 || (dow === 5 && hour >= 17)) {
    dayType = DayType.WEEKEND;
  }

  let timeSlot: TimeSlot = TimeSlot.EVENING;
  if (hour < 12) timeSlot = TimeSlot.MORNING;
  else if (hour < 17) timeSlot = TimeSlot.AFTERNOON;
  else if (hour < 22) timeSlot = TimeSlot.EVENING;
  else timeSlot = TimeSlot.LATE_NIGHT;

  return { dayType, timeSlot, vnDateStr, isHoliday };
}

export function computeDynamicSeatPrice(params: {
  basePrice: number;
  screenType: string;
  seatType: SeatType | string;
  dayType: DayType;
  timeSlot: TimeSlot;
  ticketCategory: TicketCategory;
  rules: PricingRuleLike[];
}): {
  basePrice: number;
  finalPrice: number;
  appliedRules: AppliedRuleInfo[];
} {
  const screenUpper = (params.screenType || '2D Digital').toUpperCase();
  const matching = params.rules.filter((rule) => {
    if (!rule.isActive) return false;
    if (rule.screenType && !screenUpper.includes(rule.screenType.toUpperCase())) {
      return false;
    }
    if (rule.seatType && rule.seatType !== params.seatType) {
      return false;
    }
    if (rule.dayType !== DayType.ALL && rule.dayType !== params.dayType) {
      return false;
    }
    if (rule.timeSlot !== TimeSlot.ALL && rule.timeSlot !== params.timeSlot) {
      return false;
    }
    if (
      rule.ticketCategory !== params.ticketCategory &&
      !(
        rule.ticketCategory === TicketCategory.ADULT &&
        rule.adjustmentType === PriceAdjustmentType.SURCHARGE
      )
    ) {
      return false;
    }
    return true;
  });

  // Chọn rule FIXED_PRICE có priority cao nhất (số lớn hơn ưu tiên cao hơn)
  const fixedRules = matching
    .filter((r) => r.adjustmentType === PriceAdjustmentType.FIXED_PRICE)
    .sort((a, b) => b.priority - a.priority || b.id - a.id);

  let effectiveBase = Number(params.basePrice);
  const appliedRules: AppliedRuleInfo[] = [];

  if (fixedRules.length > 0) {
    const winner = fixedRules[0];
    effectiveBase = Number(winner.amount);
    appliedRules.push({
      ruleId: winner.id,
      name: winner.name,
      adjustmentType: winner.adjustmentType,
      amount: Number(winner.amount),
    });
  }

  // Cộng dồn các rule SURCHARGE
  const surcharges = matching
    .filter((r) => r.adjustmentType === PriceAdjustmentType.SURCHARGE)
    .sort((a, b) => a.priority - b.priority || a.id - b.id);

  let surchargeSum = 0;
  for (const s of surcharges) {
    const amt = Number(s.amount);
    surchargeSum += amt;
    appliedRules.push({
      ruleId: s.id,
      name: s.name,
      adjustmentType: s.adjustmentType,
      amount: amt,
    });
  }

  const finalPrice = Math.max(30000, Math.round(effectiveBase + surchargeSum));
  return {
    basePrice: Number(params.basePrice),
    finalPrice,
    appliedRules,
  };
}

@Injectable()
export class PricingService {
  private readonly logger = new Logger(PricingService.name);

  private readonly fallbackRules: PricingRuleLike[] = [
    {
      id: 1,
      name: 'Phụ thu ghế VIP',
      screenType: null,
      seatType: SeatType.VIP,
      dayType: DayType.ALL,
      timeSlot: TimeSlot.ALL,
      ticketCategory: TicketCategory.ADULT,
      adjustmentType: PriceAdjustmentType.SURCHARGE,
      amount: 15000,
      priority: 10,
      isActive: true,
    },
    {
      id: 2,
      name: 'Phụ thu ghế đôi Couple',
      screenType: null,
      seatType: SeatType.COUPLE,
      dayType: DayType.ALL,
      timeSlot: TimeSlot.ALL,
      ticketCategory: TicketCategory.ADULT,
      adjustmentType: PriceAdjustmentType.SURCHARGE,
      amount: 30000,
      priority: 10,
      isActive: true,
    },
    {
      id: 3,
      name: 'Phụ thu phòng chiếu IMAX',
      screenType: 'IMAX',
      seatType: null,
      dayType: DayType.ALL,
      timeSlot: TimeSlot.ALL,
      ticketCategory: TicketCategory.ADULT,
      adjustmentType: PriceAdjustmentType.SURCHARGE,
      amount: 40000,
      priority: 20,
      isActive: true,
    },
    {
      id: 4,
      name: 'Phụ thu phòng chiếu 3D / Gold Class',
      screenType: '3D',
      seatType: null,
      dayType: DayType.ALL,
      timeSlot: TimeSlot.ALL,
      ticketCategory: TicketCategory.ADULT,
      adjustmentType: PriceAdjustmentType.SURCHARGE,
      amount: 20000,
      priority: 20,
      isActive: true,
    },
    {
      id: 5,
      name: 'Phụ thu Cuối tuần (T6 tối - CN)',
      screenType: null,
      seatType: null,
      dayType: DayType.WEEKEND,
      timeSlot: TimeSlot.ALL,
      ticketCategory: TicketCategory.ADULT,
      adjustmentType: PriceAdjustmentType.SURCHARGE,
      amount: 15000,
      priority: 15,
      isActive: true,
    },
    {
      id: 6,
      name: 'Phụ thu Ngày lễ',
      screenType: null,
      seatType: null,
      dayType: DayType.HOLIDAY,
      timeSlot: TimeSlot.ALL,
      ticketCategory: TicketCategory.ADULT,
      adjustmentType: PriceAdjustmentType.SURCHARGE,
      amount: 25000,
      priority: 25,
      isActive: true,
    },
    {
      id: 7,
      name: 'Thứ Tư vui vẻ (Đồng giá 2D)',
      screenType: '2D',
      seatType: null,
      dayType: DayType.WEDNESDAY,
      timeSlot: TimeSlot.ALL,
      ticketCategory: TicketCategory.ADULT,
      adjustmentType: PriceAdjustmentType.FIXED_PRICE,
      amount: 50000,
      priority: 50,
      isActive: true,
    },
    {
      id: 8,
      name: 'Đồng giá U22 ngày thường (2D)',
      screenType: '2D',
      seatType: null,
      dayType: DayType.WEEKDAY,
      timeSlot: TimeSlot.ALL,
      ticketCategory: TicketCategory.U22,
      adjustmentType: PriceAdjustmentType.FIXED_PRICE,
      amount: 55000,
      priority: 60,
      isActive: true,
    },
    {
      id: 9,
      name: 'Ưu đãi Trẻ em',
      screenType: null,
      seatType: null,
      dayType: DayType.ALL,
      timeSlot: TimeSlot.ALL,
      ticketCategory: TicketCategory.CHILD,
      adjustmentType: PriceAdjustmentType.SURCHARGE,
      amount: -20000,
      priority: 30,
      isActive: true,
    },
    {
      id: 10,
      name: 'Ưu đãi Người cao tuổi',
      screenType: null,
      seatType: null,
      dayType: DayType.ALL,
      timeSlot: TimeSlot.ALL,
      ticketCategory: TicketCategory.SENIOR,
      adjustmentType: PriceAdjustmentType.SURCHARGE,
      amount: -20000,
      priority: 30,
      isActive: true,
    },
  ];

  private readonly fallbackHolidays: Array<{ id: number; date: string; name: string }> = [
    { id: 1, date: `${new Date().getFullYear()}-01-01`, name: 'Tết Dương Lịch' },
    { id: 2, date: `${new Date().getFullYear()}-04-30`, name: 'Ngày Giải phóng miền Nam' },
    { id: 3, date: `${new Date().getFullYear()}-05-01`, name: 'Ngày Quốc tế Lao động' },
    { id: 4, date: `${new Date().getFullYear()}-09-02`, name: 'Ngày Quốc Khánh' },
  ];

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly auditService?: AuditService,
    @Optional() private readonly concessionsService?: ConcessionsService,
    @Optional() private readonly loyaltyService?: LoyaltyService,
  ) {}

  async getActiveRulesAndHolidays(): Promise<{
    rules: PricingRuleLike[];
    holidayDates: Set<string>;
  }> {
    if (this.prisma.isConnected()) {
      try {
        const [dbRules, dbHolidays] = await Promise.all([
          this.prisma.pricingRule.findMany({
            where: { isActive: true },
            orderBy: [{ priority: 'asc' }, { id: 'asc' }],
          }),
          this.prisma.holidayCalendar.findMany(),
        ]);

        if (dbRules.length > 0) {
          return {
            rules: dbRules.map((r) => ({ ...r, amount: Number(r.amount) })),
            holidayDates: new Set(
              dbHolidays.map((h) => h.date.toISOString().slice(0, 10)),
            ),
          };
        }
      } catch (err: any) {
        this.logger.warn(`Lỗi tải pricing rules từ DB: ${err.message}`);
      }
    }

    return {
      rules: this.fallbackRules.filter((r) => r.isActive),
      holidayDates: new Set(this.fallbackHolidays.map((h) => h.date)),
    };
  }

  async calculateSeatPrice(params: {
    basePrice: number;
    screenType: string;
    startTime: Date | string;
    seatType: SeatType | string;
    ticketCategory?: TicketCategory;
  }) {
    const { rules, holidayDates } = await this.getActiveRulesAndHolidays();
    const { dayType, timeSlot, isHoliday, vnDateStr } = classifyVietnamShowtime(
      params.startTime,
      holidayDates,
    );
    const calc = computeDynamicSeatPrice({
      basePrice: params.basePrice,
      screenType: params.screenType,
      seatType: params.seatType,
      dayType,
      timeSlot,
      ticketCategory: params.ticketCategory || TicketCategory.ADULT,
      rules,
    });
    return {
      ...calc,
      dayType,
      timeSlot,
      isHoliday,
      vnDateStr,
    };
  }

  async getAllRules() {
    if (this.prisma.isConnected()) {
      try {
        const rows = await this.prisma.pricingRule.findMany({
          orderBy: [{ priority: 'desc' }, { id: 'asc' }],
        });
        if (rows.length > 0) {
          return rows.map((r) => ({ ...r, amount: Number(r.amount) }));
        }
      } catch {}
    }
    return [...this.fallbackRules].sort((a, b) => b.priority - a.priority || a.id - b.id);
  }

  async createRule(dto: CreatePricingRuleDto, actorUserId?: number) {
    if (this.prisma.isConnected()) {
      const created = await this.prisma.pricingRule.create({
        data: {
          name: dto.name,
          screenType: dto.screenType || null,
          seatType: dto.seatType || null,
          dayType: dto.dayType,
          timeSlot: dto.timeSlot,
          ticketCategory: dto.ticketCategory,
          adjustmentType: dto.adjustmentType,
          amount: dto.amount,
          priority: dto.priority ?? 10,
          isActive: dto.isActive ?? true,
        },
      });
      await this.auditService?.log({
        userId: actorUserId,
        action: 'CREATE_PRICING_RULE',
        resource: 'PricingRule',
        resourceId: created.id,
        details: { name: created.name, amount: Number(created.amount) },
      });
      return { ...created, amount: Number(created.amount) };
    }

    const newRule: PricingRuleLike = {
      id: (this.fallbackRules[this.fallbackRules.length - 1]?.id || 0) + 1,
      name: dto.name,
      screenType: dto.screenType || null,
      seatType: dto.seatType || null,
      dayType: dto.dayType,
      timeSlot: dto.timeSlot,
      ticketCategory: dto.ticketCategory,
      adjustmentType: dto.adjustmentType,
      amount: Number(dto.amount),
      priority: dto.priority ?? 10,
      isActive: dto.isActive ?? true,
    };
    this.fallbackRules.push(newRule);
    await this.auditService?.log({
      userId: actorUserId,
      action: 'CREATE_PRICING_RULE',
      resource: 'PricingRule',
      resourceId: newRule.id,
      details: { name: newRule.name, amount: newRule.amount },
    });
    return newRule;
  }

  async updateRule(id: number, dto: UpdatePricingRuleDto, actorUserId?: number) {
    if (this.prisma.isConnected()) {
      const existing = await this.prisma.pricingRule.findUnique({ where: { id } });
      if (!existing) throw new NotFoundException('Không tìm thấy quy tắc giá.');
      const updated = await this.prisma.pricingRule.update({
        where: { id },
        data: {
          name: dto.name ?? existing.name,
          screenType: dto.screenType !== undefined ? dto.screenType : existing.screenType,
          seatType: dto.seatType !== undefined ? dto.seatType : existing.seatType,
          dayType: dto.dayType ?? existing.dayType,
          timeSlot: dto.timeSlot ?? existing.timeSlot,
          ticketCategory: dto.ticketCategory ?? existing.ticketCategory,
          adjustmentType: dto.adjustmentType ?? existing.adjustmentType,
          amount: dto.amount !== undefined ? dto.amount : existing.amount,
          priority: dto.priority !== undefined ? dto.priority : existing.priority,
          isActive: dto.isActive !== undefined ? dto.isActive : existing.isActive,
        },
      });
      await this.auditService?.log({
        userId: actorUserId,
        action: 'UPDATE_PRICING_RULE',
        resource: 'PricingRule',
        resourceId: id,
        details: dto as any,
      });
      return { ...updated, amount: Number(updated.amount) };
    }

    const rule = this.fallbackRules.find((r) => r.id === id);
    if (!rule) throw new NotFoundException('Không tìm thấy quy tắc giá.');
    Object.assign(rule, dto);
    await this.auditService?.log({
      userId: actorUserId,
      action: 'UPDATE_PRICING_RULE',
      resource: 'PricingRule',
      resourceId: id,
      details: dto as any,
    });
    return rule;
  }

  async deleteRule(id: number, actorUserId?: number) {
    if (this.prisma.isConnected()) {
      const existing = await this.prisma.pricingRule.findUnique({ where: { id } });
      if (!existing) throw new NotFoundException('Không tìm thấy quy tắc giá.');
      await this.prisma.pricingRule.delete({ where: { id } });
      await this.auditService?.log({
        userId: actorUserId,
        action: 'DELETE_PRICING_RULE',
        resource: 'PricingRule',
        resourceId: id,
      });
      return { message: 'Đã xóa quy tắc giá.' };
    }

    const idx = this.fallbackRules.findIndex((r) => r.id === id);
    if (idx === -1) throw new NotFoundException('Không tìm thấy quy tắc giá.');
    this.fallbackRules.splice(idx, 1);
    return { message: 'Đã xóa quy tắc giá.' };
  }

  async getHolidays() {
    if (this.prisma.isConnected()) {
      try {
        const rows = await this.prisma.holidayCalendar.findMany({
          orderBy: { date: 'asc' },
        });
        return rows.map((h) => ({
          id: h.id,
          date: h.date.toISOString().slice(0, 10),
          name: h.name,
        }));
      } catch {}
    }
    return [...this.fallbackHolidays].sort((a, b) => a.date.localeCompare(b.date));
  }

  async createHoliday(dto: CreateHolidayDto, actorUserId?: number) {
    const dateStr = dto.date.slice(0, 10);
    if (this.prisma.isConnected()) {
      const dateObj = new Date(`${dateStr}T00:00:00.000Z`);
      const existing = await this.prisma.holidayCalendar.findUnique({ where: { date: dateObj } });
      if (existing) throw new ConflictException(`Ngày lễ ${dateStr} đã tồn tại.`);
      const created = await this.prisma.holidayCalendar.create({
        data: { date: dateObj, name: dto.name },
      });
      await this.auditService?.log({
        userId: actorUserId,
        action: 'CREATE_HOLIDAY',
        resource: 'HolidayCalendar',
        resourceId: created.id,
        details: { date: dateStr, name: dto.name },
      });
      return { id: created.id, date: dateStr, name: created.name };
    }

    if (this.fallbackHolidays.some((h) => h.date === dateStr)) {
      throw new ConflictException(`Ngày lễ ${dateStr} đã tồn tại.`);
    }
    const created = {
      id: (this.fallbackHolidays[this.fallbackHolidays.length - 1]?.id || 0) + 1,
      date: dateStr,
      name: dto.name,
    };
    this.fallbackHolidays.push(created);
    await this.auditService?.log({
      userId: actorUserId,
      action: 'CREATE_HOLIDAY',
      resource: 'HolidayCalendar',
      resourceId: created.id,
      details: { date: dateStr, name: dto.name },
    });
    return created;
  }

  async deleteHoliday(id: number, actorUserId?: number) {
    if (this.prisma.isConnected()) {
      const existing = await this.prisma.holidayCalendar.findUnique({ where: { id } });
      if (!existing) throw new NotFoundException('Không tìm thấy ngày lễ.');
      await this.prisma.holidayCalendar.delete({ where: { id } });
      await this.auditService?.log({
        userId: actorUserId,
        action: 'DELETE_HOLIDAY',
        resource: 'HolidayCalendar',
        resourceId: id,
      });
      return { message: 'Đã xóa ngày lễ.' };
    }

    const idx = this.fallbackHolidays.findIndex((h) => h.id === id);
    if (idx === -1) throw new NotFoundException('Không tìm thấy ngày lễ.');
    this.fallbackHolidays.splice(idx, 1);
    return { message: 'Đã xóa ngày lễ.' };
  }

  /**
   * Tính báo giá toàn đơn (Vé theo bảng giá động + Combo bắp nước + Quy đổi điểm Loyalty)
   */
  async calculateQuote(dto: PricingQuoteDto, userId?: number) {
    const ticketCategory = dto.ticketCategory || TicketCategory.ADULT;
    let basePrice = 85000;
    let screenType = '2D Digital';
    let startTime: Date | string = new Date();
    let theaterId = 1;
    let seatObjects: Array<{ id: number; seatRow: string; seatNumber: number; seatType: SeatType | string }> = [];

    if (this.prisma.isConnected()) {
      const st = await this.prisma.showtime.findUnique({
        where: { id: dto.showtimeId },
        include: { room: { include: { seats: true } } },
      });
      if (!st) throw new NotFoundException('Không tìm thấy suất chiếu.');
      basePrice = Number(st.price);
      screenType = st.room.screenType;
      startTime = st.startTime;
      theaterId = st.room.theaterId;
      if (dto.seatIds?.length) {
        const seatMap = new Map(st.room.seats.map((s) => [s.id, s]));
        seatObjects = dto.seatIds
          .map((id) => seatMap.get(Number(id)))
          .filter(Boolean) as any[];
      }
    } else {
      const st =
        FALLBACK_SHOWTIMES.find((s) => s.id === dto.showtimeId) || FALLBACK_SHOWTIMES[0];
      basePrice = Number(st.price);
      screenType = st.room.screenType;
      startTime = st.startTime;
      theaterId = st.room.theater.id;
      if (dto.seatIds?.length) {
        const rows = ['A', 'B', 'C', 'D', 'E', 'F'];
        seatObjects = dto.seatIds.map((id) => {
          const rowIdx = Math.floor((Number(id) - 1) / 8);
          const seatRow = rows[rowIdx] || 'A';
          const seatNumber = ((Number(id) - 1) % 8) + 1;
          const isVip = seatRow === 'E' || seatRow === 'F';
          return {
            id: Number(id),
            seatRow,
            seatNumber,
            seatType: isVip ? SeatType.VIP : SeatType.STANDARD,
          };
        });
      }
    }

    const { rules, holidayDates } = await this.getActiveRulesAndHolidays();
    const { dayType, timeSlot, isHoliday, vnDateStr } = classifyVietnamShowtime(
      startTime,
      holidayDates,
    );

    const sampleStandard = computeDynamicSeatPrice({
      basePrice,
      screenType,
      seatType: SeatType.STANDARD,
      dayType,
      timeSlot,
      ticketCategory,
      rules,
    });

    const ticketLines = seatObjects.map((s) => {
      const calc = computeDynamicSeatPrice({
        basePrice,
        screenType,
        seatType: s.seatType,
        dayType,
        timeSlot,
        ticketCategory,
        rules,
      });
      return {
        seatId: s.id,
        seatLabel: `${s.seatRow}${s.seatNumber}`,
        seatType: s.seatType,
        unitPrice: calc.finalPrice,
        appliedRules: calc.appliedRules,
      };
    });

    const ticketSubtotal = ticketLines.reduce((sum, l) => sum + l.unitPrice, 0);

    let concessionSubtotal = 0;
    let concessionLines: any[] = [];
    if (dto.concessions?.length && this.concessionsService) {
      const res = await this.concessionsService.validateAndPriceItems(
        theaterId,
        dto.concessions,
      );
      concessionLines = res.lines;
      concessionSubtotal = res.concessionSubtotal;
    }

    const orderSubtotal = ticketSubtotal + concessionSubtotal;
    let availablePoints = 0;
    let membershipTier: string = 'MEMBER';
    let maxRedeemablePoints = 0;
    let pointsUsed = 0;
    let pointsDiscount = 0;
    let estimatedPointsEarned = 0;

    if (userId && this.loyaltyService) {
      const snap = await this.loyaltyService.getUserLoyaltySnapshot(userId);
      availablePoints = snap.loyaltyPoints;
      membershipTier = snap.membershipTier;
      maxRedeemablePoints = computeMaxRedeemablePoints(availablePoints, orderSubtotal);
      pointsUsed = Math.min(Math.max(0, Math.floor(Number(dto.usePoints) || 0)), maxRedeemablePoints);
      pointsDiscount = pointsUsed * POINTS_VALUE_VND;
    }

    const totalAmount = Math.max(0, orderSubtotal - pointsDiscount);
    if (userId) {
      estimatedPointsEarned = computePointsToEarn(totalAmount, membershipTier);
    }

    return {
      showtimeId: dto.showtimeId,
      screenType,
      ticketCategory,
      dayType,
      timeSlot,
      isHoliday,
      vnDateStr,
      basePrice,
      standardUnitPrice: sampleStandard.finalPrice,
      appliedRulesSample: sampleStandard.appliedRules,
      ticketLines,
      ticketSubtotal,
      concessionLines,
      concessionSubtotal,
      orderSubtotal,
      membershipTier,
      availablePoints,
      maxRedeemablePoints,
      pointsUsed,
      pointsDiscount,
      totalAmount,
      estimatedPointsEarned,
    };
  }
}
