import {
  Injectable,
  BadRequestException,
  NotFoundException,
  Optional,
  Logger,
} from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { PiiCryptoService } from '../../common/crypto/pii-crypto.service';
import {
  MembershipTier,
  OrderStatus,
  PointTransactionType,
} from '@prisma/client';
import { AdjustMemberDto } from './dto/loyalty.dto';

export const POINTS_VALUE_VND = 1000;
export const MAX_REDEEM_PERCENT = 0.5;
export const VIP_THRESHOLD_VND = 2_000_000;
export const VVIP_THRESHOLD_VND = 5_000_000;

export function getEarnRatePercent(tier: MembershipTier | string): number {
  if (tier === MembershipTier.VVIP || tier === 'VVIP') return 10;
  if (tier === MembershipTier.VIP || tier === 'VIP') return 7;
  return 5; // MEMBER & U22
}

export function resolveMembershipTier(
  currentTier: MembershipTier | string,
  totalSpentYear: number,
): MembershipTier {
  if (totalSpentYear >= VVIP_THRESHOLD_VND) return MembershipTier.VVIP;
  if (totalSpentYear >= VIP_THRESHOLD_VND) return MembershipTier.VIP;
  if (currentTier === MembershipTier.U22 || currentTier === 'U22') {
    return MembershipTier.U22;
  }
  return MembershipTier.MEMBER;
}

export function computePointsToEarn(
  finalPaidAmount: number,
  tier: MembershipTier | string,
): number {
  if (finalPaidAmount <= 0) return 0;
  const rate = getEarnRatePercent(tier);
  return Math.floor((finalPaidAmount * rate) / 100 / POINTS_VALUE_VND);
}

export function computeMaxRedeemablePoints(
  availablePoints: number,
  orderSubtotal: number,
): number {
  if (availablePoints <= 0 || orderSubtotal <= 0) return 0;
  const maxByOrder = Math.floor((orderSubtotal * MAX_REDEEM_PERCENT) / POINTS_VALUE_VND);
  return Math.max(0, Math.min(availablePoints, maxByOrder));
}

@Injectable()
export class LoyaltyService {
  private readonly logger = new Logger(LoyaltyService.name);

  private readonly fallbackMembers = new Map<
    number,
    {
      userId: number;
      username: string;
      fullName: string;
      membershipTier: MembershipTier;
      loyaltyPoints: number;
      totalSpentYear: number;
    }
  >();

  private readonly fallbackTransactions: Array<{
    id: number;
    userId: number;
    orderId: number | null;
    bookingCode?: string | null;
    type: PointTransactionType;
    points: number;
    balanceAfter: number;
    description: string;
    createdAt: Date;
  }> = [];

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly auditService?: AuditService,
    @Optional() private readonly piiCrypto?: PiiCryptoService,
  ) {
    this.fallbackMembers.set(1, {
      userId: 1,
      username: 'admin',
      fullName: 'Quản Trị Viên',
      membershipTier: MembershipTier.VIP,
      loyaltyPoints: 100,
      totalSpentYear: 2500000,
    });
    this.fallbackMembers.set(2, {
      userId: 2,
      username: 'staff1',
      fullName: 'Nhân Viên 1',
      membershipTier: MembershipTier.MEMBER,
      loyaltyPoints: 0,
      totalSpentYear: 0,
    });
    this.fallbackMembers.set(3, {
      userId: 3,
      username: 'customer1',
      fullName: 'Nguyễn Khách Hàng',
      membershipTier: MembershipTier.MEMBER,
      loyaltyPoints: 50,
      totalSpentYear: 350000,
    });
  }

  private getOrCreateFallbackMember(userId: number) {
    let m = this.fallbackMembers.get(userId);
    if (!m) {
      m = {
        userId,
        username: `user${userId}`,
        fullName: `Thành viên #${userId}`,
        membershipTier: MembershipTier.MEMBER,
        loyaltyPoints: 0,
        totalSpentYear: 0,
      };
      this.fallbackMembers.set(userId, m);
    }
    return m;
  }

  setFallbackMemberState(
    userId: number,
    patch: Partial<{
      membershipTier: MembershipTier;
      loyaltyPoints: number;
      totalSpentYear: number;
    }>,
  ) {
    const member = this.getOrCreateFallbackMember(userId);
    Object.assign(member, patch);
    return member;
  }

  async getUserLoyaltySnapshot(userId: number): Promise<{
    membershipTier: MembershipTier;
    loyaltyPoints: number;
    totalSpentYear: number;
  }> {
    if (this.prisma.isConnected()) {
      const user = await this.prisma.user.findUnique({
        where: { id: userId },
        select: {
          membershipTier: true,
          loyaltyPoints: true,
          totalSpentYear: true,
        },
      });
      if (user) {
        return {
          membershipTier: user.membershipTier,
          loyaltyPoints: user.loyaltyPoints,
          totalSpentYear: Number(user.totalSpentYear),
        };
      }
    }

    const m = this.getOrCreateFallbackMember(userId);
    return {
      membershipTier: m.membershipTier,
      loyaltyPoints: m.loyaltyPoints,
      totalSpentYear: m.totalSpentYear,
    };
  }

  async getMemberProfile(userId: number) {
    let snap: {
      membershipTier: MembershipTier;
      loyaltyPoints: number;
      totalSpentYear: number;
    };
    let transactions: any[] = [];
    let fullName = '';
    let username = '';

    if (this.prisma.isConnected()) {
      const user = await this.prisma.user.findUnique({
        where: { id: userId },
        select: {
          username: true,
          fullName: true,
          membershipTier: true,
          loyaltyPoints: true,
          totalSpentYear: true,
          pointTransactions: {
            orderBy: { createdAt: 'desc' },
            take: 50,
          },
        },
      });
      if (!user) throw new NotFoundException('Không tìm thấy tài khoản.');
      username = user.username;
      fullName = this.piiCrypto?.decrypt(user.fullName) || user.username;
      snap = {
        membershipTier: user.membershipTier,
        loyaltyPoints: user.loyaltyPoints,
        totalSpentYear: Number(user.totalSpentYear),
      };
      transactions = user.pointTransactions;
    } else {
      const m = this.getOrCreateFallbackMember(userId);
      username = m.username;
      fullName = m.fullName;
      snap = {
        membershipTier: m.membershipTier,
        loyaltyPoints: m.loyaltyPoints,
        totalSpentYear: m.totalSpentYear,
      };
      transactions = this.fallbackTransactions
        .filter((t) => t.userId === userId)
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    }

    const nextTier =
      snap.membershipTier === MembershipTier.VVIP
        ? null
        : snap.membershipTier === MembershipTier.VIP
          ? MembershipTier.VVIP
          : MembershipTier.VIP;

    const nextThreshold =
      nextTier === MembershipTier.VVIP
        ? VVIP_THRESHOLD_VND
        : nextTier === MembershipTier.VIP
          ? VIP_THRESHOLD_VND
          : null;

    return {
      userId,
      username,
      fullName,
      membershipTier: snap.membershipTier,
      loyaltyPoints: snap.loyaltyPoints,
      pointsValueVnd: snap.loyaltyPoints * POINTS_VALUE_VND,
      totalSpentYear: snap.totalSpentYear,
      earnRatePercent: getEarnRatePercent(snap.membershipTier),
      nextTier,
      nextThresholdVnd: nextThreshold,
      amountToNextTier:
        nextThreshold !== null ? Math.max(0, nextThreshold - snap.totalSpentYear) : 0,
      transactions,
    };
  }

  /**
   * Kiểm tra và khấu trừ điểm khi tạo đơn Checkout
   */
  async redeemPointsForOrder(
    params: {
      userId: number;
      orderId: number;
      bookingCode: string;
      pointsToUse: number;
      orderSubtotal: number;
    },
    tx?: any,
  ): Promise<{ pointsUsed: number; pointsDiscount: number }> {
    const points = Math.floor(Number(params.pointsToUse) || 0);
    if (points <= 0) return { pointsUsed: 0, pointsDiscount: 0 };

    const maxByOrder = Math.floor(
      (params.orderSubtotal * MAX_REDEEM_PERCENT) / POINTS_VALUE_VND,
    );
    if (points > maxByOrder) {
      throw new BadRequestException(
        `Chỉ được dùng điểm tối đa 50% giá trị đơn hàng (tối đa ${maxByOrder} điểm).`,
      );
    }

    const discount = points * POINTS_VALUE_VND;

    if (this.prisma.isConnected()) {
      const client = tx || this.prisma;
      const updated = await client.user.updateMany({
        where: {
          id: params.userId,
          loyaltyPoints: { gte: points },
        },
        data: {
          loyaltyPoints: { decrement: points },
        },
      });
      if (updated.count === 0) {
        throw new BadRequestException('Số điểm tích lũy của bạn không đủ để thực hiện giao dịch này.');
      }

      const freshUser = await client.user.findUnique({
        where: { id: params.userId },
        select: { loyaltyPoints: true },
      });

      await client.pointTransaction.create({
        data: {
          userId: params.userId,
          orderId: params.orderId,
          type: PointTransactionType.REDEEM,
          points: -points,
          balanceAfter: freshUser?.loyaltyPoints ?? 0,
          description: `Đổi ${points} điểm cho đơn #${params.bookingCode} (-${discount.toLocaleString('vi-VN')}đ)`,
        },
      });

      return { pointsUsed: points, pointsDiscount: discount };
    }

    const m = this.getOrCreateFallbackMember(params.userId);
    if (m.loyaltyPoints < points) {
      throw new BadRequestException('Số điểm tích lũy của bạn không đủ để thực hiện giao dịch này.');
    }
    m.loyaltyPoints -= points;
    this.fallbackTransactions.unshift({
      id: this.fallbackTransactions.length + 1,
      userId: params.userId,
      orderId: params.orderId,
      bookingCode: params.bookingCode,
      type: PointTransactionType.REDEEM,
      points: -points,
      balanceAfter: m.loyaltyPoints,
      description: `Đổi ${points} điểm cho đơn #${params.bookingCode} (-${discount.toLocaleString('vi-VN')}đ)`,
      createdAt: new Date(),
    });

    return { pointsUsed: points, pointsDiscount: discount };
  }

  /**
   * Hoàn trả điểm đã đổi nếu đơn bị hủy / hết hạn / thanh toán thất bại (Idempotent)
   */
  async refundRedeemedPoints(
    params: {
      userId: number;
      orderId: number;
      bookingCode: string;
      pointsUsed: number;
      reason: string;
    },
    tx?: any,
  ): Promise<void> {
    const points = Math.floor(Number(params.pointsUsed) || 0);
    if (points <= 0) return;

    if (this.prisma.isConnected()) {
      const client = tx || this.prisma;
      const alreadyRefunded = await client.pointTransaction.findFirst({
        where: {
          orderId: params.orderId,
          type: PointTransactionType.REFUND_REDEEM,
        },
      });
      if (alreadyRefunded) return;

      const updatedUser = await client.user.update({
        where: { id: params.userId },
        data: { loyaltyPoints: { increment: points } },
        select: { loyaltyPoints: true },
      });

      await client.pointTransaction.create({
        data: {
          userId: params.userId,
          orderId: params.orderId,
          type: PointTransactionType.REFUND_REDEEM,
          points,
          balanceAfter: updatedUser.loyaltyPoints,
          description: `Hoàn ${points} điểm từ đơn #${params.bookingCode} (${params.reason})`,
        },
      });
      return;
    }

    const already = this.fallbackTransactions.find(
      (t) => t.orderId === params.orderId && t.type === PointTransactionType.REFUND_REDEEM,
    );
    if (already) return;

    const m = this.getOrCreateFallbackMember(params.userId);
    m.loyaltyPoints += points;
    this.fallbackTransactions.unshift({
      id: this.fallbackTransactions.length + 1,
      userId: params.userId,
      orderId: params.orderId,
      bookingCode: params.bookingCode,
      type: PointTransactionType.REFUND_REDEEM,
      points,
      balanceAfter: m.loyaltyPoints,
      description: `Hoàn ${points} điểm từ đơn #${params.bookingCode} (${params.reason})`,
      createdAt: new Date(),
    });
  }

  /**
   * Tích điểm & tự nâng hạng thành viên cho đơn đã hoàn thành xem phim (Idempotent)
   */
  async awardPointsForCompletedOrder(
    orderOrId:
      | number
      | {
          id: number;
          userId: number;
          bookingCode: string;
          totalAmount: number;
          status: OrderStatus | string;
          channel?: string;
          pointsAwardedAt?: Date | null;
          pointsEarned?: number;
        },
    tx?: any,
  ): Promise<{ awarded: boolean; pointsEarned: number; newTier?: MembershipTier }> {
    if (this.prisma.isConnected()) {
      const client = tx || this.prisma;
      const orderId = typeof orderOrId === 'number' ? orderOrId : orderOrId.id;
      const order = await client.order.findUnique({
        where: { id: orderId },
        include: { user: { include: { role: true } } },
      });

      if (!order || order.status !== OrderStatus.PAID || order.pointsAwardedAt) {
        return { awarded: false, pointsEarned: 0 };
      }

      // Chỉ tích điểm cho tài khoản khách hàng (không tự cộng điểm cho Staff khi bán vé tại quầy)
      if (order.channel === 'POS_COUNTER' && order.user?.role?.name !== 'CUSTOMER') {
        await client.order.update({
          where: { id: order.id },
          data: { pointsAwardedAt: new Date(), pointsEarned: 0 },
        });
        return { awarded: false, pointsEarned: 0 };
      }

      const paidAmount = Number(order.totalAmount);
      const earned = computePointsToEarn(paidAmount, order.user.membershipTier);
      const newTotalSpent = Number(order.user.totalSpentYear) + paidAmount;
      const newTier = resolveMembershipTier(order.user.membershipTier, newTotalSpent);
      const newBalance = order.user.loyaltyPoints + earned;

      const claimed = await client.order.updateMany({
        where: { id: order.id, pointsAwardedAt: null },
        data: { pointsAwardedAt: new Date(), pointsEarned: earned },
      });
      if (claimed.count === 0) {
        return { awarded: false, pointsEarned: 0 };
      }

      await client.user.update({
        where: { id: order.userId },
        data: {
          loyaltyPoints: { increment: earned },
          totalSpentYear: newTotalSpent,
          membershipTier: newTier,
        },
      });

      if (earned > 0) {
        await client.pointTransaction.create({
          data: {
            userId: order.userId,
            orderId: order.id,
            type: PointTransactionType.EARN,
            points: earned,
            balanceAfter: newBalance,
            description: `Tích ${earned} điểm hoàn tất đơn #${order.bookingCode}`,
          },
        });
      }

      return { awarded: true, pointsEarned: earned, newTier };
    }

    // FALLBACK MODE
    if (typeof orderOrId === 'number') {
      return { awarded: false, pointsEarned: 0 };
    }
    const order = orderOrId;
    if (order.status !== OrderStatus.PAID || order.pointsAwardedAt) {
      return { awarded: false, pointsEarned: 0 };
    }

    const member = this.getOrCreateFallbackMember(order.userId);
    const paidAmount = Number(order.totalAmount);
    const earned = computePointsToEarn(paidAmount, member.membershipTier);
    member.totalSpentYear += paidAmount;
    member.loyaltyPoints += earned;
    member.membershipTier = resolveMembershipTier(member.membershipTier, member.totalSpentYear);
    order.pointsAwardedAt = new Date();
    order.pointsEarned = earned;

    if (earned > 0) {
      this.fallbackTransactions.unshift({
        id: this.fallbackTransactions.length + 1,
        userId: order.userId,
        orderId: order.id,
        bookingCode: order.bookingCode,
        type: PointTransactionType.EARN,
        points: earned,
        balanceAfter: member.loyaltyPoints,
        description: `Tích ${earned} điểm hoàn tất đơn #${order.bookingCode}`,
        createdAt: new Date(),
      });
    }

    return { awarded: true, pointsEarned: earned, newTier: member.membershipTier };
  }

  async getAllMembers() {
    if (this.prisma.isConnected()) {
      const users = await this.prisma.user.findMany({
        include: { role: true },
        orderBy: { totalSpentYear: 'desc' },
      });
      return users.map((u) => ({
        userId: u.id,
        username: u.username,
        fullName: this.piiCrypto?.decrypt(u.fullName) || u.username,
        role: u.role.name,
        membershipTier: u.membershipTier,
        loyaltyPoints: u.loyaltyPoints,
        totalSpentYear: Number(u.totalSpentYear),
      }));
    }

    return Array.from(this.fallbackMembers.values());
  }

  async adjustMember(adminId: number, userId: number, dto: AdjustMemberDto) {
    const delta = dto.pointsDelta !== undefined ? Math.trunc(Number(dto.pointsDelta)) : 0;

    if (this.prisma.isConnected()) {
      const user = await this.prisma.user.findUnique({ where: { id: userId } });
      if (!user) throw new NotFoundException('Không tìm thấy thành viên.');

      const nextPoints = Math.max(0, user.loyaltyPoints + delta);
      const nextTier = dto.membershipTier || user.membershipTier;

      await this.prisma.$transaction(async (tx) => {
        await tx.user.update({
          where: { id: userId },
          data: {
            loyaltyPoints: nextPoints,
            membershipTier: nextTier,
          },
        });
        if (delta !== 0) {
          await tx.pointTransaction.create({
            data: {
              userId,
              type: PointTransactionType.ADJUST,
              points: delta,
              balanceAfter: nextPoints,
              description: dto.reason,
            },
          });
        }
      });

      await this.auditService?.log({
        userId: adminId,
        action: 'LOYALTY_ADJUST_MEMBER',
        resource: 'User',
        resourceId: userId,
        details: { pointsDelta: delta, membershipTier: nextTier, reason: dto.reason },
      });

      return { userId, loyaltyPoints: nextPoints, membershipTier: nextTier };
    }

    const m = this.getOrCreateFallbackMember(userId);
    m.loyaltyPoints = Math.max(0, m.loyaltyPoints + delta);
    if (dto.membershipTier) m.membershipTier = dto.membershipTier;
    if (delta !== 0) {
      this.fallbackTransactions.unshift({
        id: this.fallbackTransactions.length + 1,
        userId,
        orderId: null,
        type: PointTransactionType.ADJUST,
        points: delta,
        balanceAfter: m.loyaltyPoints,
        description: dto.reason,
        createdAt: new Date(),
      });
    }
    await this.auditService?.log({
      userId: adminId,
      action: 'LOYALTY_ADJUST_MEMBER',
      resource: 'User',
      resourceId: userId,
      details: { pointsDelta: delta, membershipTier: m.membershipTier, reason: dto.reason },
    });
    return { userId, loyaltyPoints: m.loyaltyPoints, membershipTier: m.membershipTier };
  }

  /**
   * Cron chạy mỗi 15 phút: tự động tích điểm cho các đơn PAID đã qua giờ kết thúc suất chiếu
   */
  @Cron('*/15 * * * *')
  async awardPastShowtimeOrders() {
    if (!this.prisma.isConnected()) return;
    try {
      const orders = await this.prisma.order.findMany({
        where: {
          status: OrderStatus.PAID,
          pointsAwardedAt: null,
          showtime: { endTime: { lte: new Date() } },
        },
        select: { id: true },
        take: 100,
      });
      for (const o of orders) {
        await this.awardPointsForCompletedOrder(o.id);
      }
      if (orders.length > 0) {
        this.logger.log(`Đã tự động tích điểm cho ${orders.length} đơn đã kết thúc suất chiếu.`);
      }
    } catch (err: any) {
      this.logger.warn(`Lỗi Cron tích điểm Loyalty: ${err.message}`);
    }
  }
}
