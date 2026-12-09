import {
  Injectable,
  NotFoundException,
  ConflictException,
  BadRequestException,
  Optional,
  Inject,
  forwardRef,
  Logger,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { AuditService } from '../audit/audit.service';
import { PricingService } from '../pricing/pricing.service';
import { ConcessionsService } from '../concessions/concessions.service';
import { LoyaltyService } from '../loyalty/loyalty.service';
import { SeatsGateway } from '../realtime/seats.gateway';
import { EmailService } from '../notifications/email.service';
import { NotificationsService } from '../notifications/notifications.service';
import { PiiCryptoService } from '../../common/crypto/pii-crypto.service';
import { BookingsService } from '../bookings/bookings.service';
import { AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { assertTheaterScope } from '../../common/utils/theater-scope.util';
import {
  ConcessionPickupStatus,
  OrderStatus,
  PaymentStatus,
  RefundStatus,
  RoomStatus,
  SeatStatus,
  SeatType,
  ShowtimeStatus,
  TicketStatus,
} from '@prisma/client';
import {
  BulkCreateShowtimeDto,
  CreateShowtimeDto,
  EmergencyCancelShowtimeDto,
} from './dto/showtime.dto';
import {
  FALLBACK_MOVIES,
  FALLBACK_SHOWTIMES,
  FALLBACK_THEATERS,
} from '../../common/constants/fallback-catalogue.constant';

@Injectable()
export class ShowtimesService {
  private readonly logger = new Logger(ShowtimesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    @Optional() private readonly configService?: ConfigService,
    @Optional() private readonly auditService?: AuditService,
    @Optional() private readonly pricingService?: PricingService,
    @Optional() private readonly concessionsService?: ConcessionsService,
    @Optional() private readonly loyaltyService?: LoyaltyService,
    @Optional() private readonly seatsGateway?: SeatsGateway,
    @Optional() private readonly emailService?: EmailService,
    @Optional() private readonly notificationsService?: NotificationsService,
    @Optional() private readonly piiCrypto?: PiiCryptoService,
    @Optional() @Inject(forwardRef(() => BookingsService)) private readonly bookingsService?: BookingsService,
  ) {}

  private normalizeActor(
    actorOrId?: number | AuthenticatedUser,
  ): { userId?: number; actor?: AuthenticatedUser } {
    if (typeof actorOrId === 'number') {
      return { userId: actorOrId };
    }
    return { userId: actorOrId?.id, actor: actorOrId };
  }

  private async buildPriceBySeatType(
    basePrice: number,
    screenType: string,
    startTime: Date | string,
    theaterId?: number | null,
  ) {
    const priceByType = new Map<string, number>();
    let pricingMeta: { dayType: string; timeSlot: string; isHoliday: boolean } | null = null;

    for (const st of [SeatType.STANDARD, SeatType.VIP, SeatType.COUPLE]) {
      if (this.pricingService) {
        const calc = await this.pricingService.calculateSeatPrice({
          basePrice,
          theaterId,
          screenType,
          startTime,
          seatType: st,
        });
        priceByType.set(st, calc.finalPrice);
        if (!pricingMeta) {
          pricingMeta = {
            dayType: calc.dayType,
            timeSlot: calc.timeSlot,
            isHoliday: calc.isHoliday,
          };
        }
      } else {
        const surcharge = st === SeatType.VIP ? 15000 : st === SeatType.COUPLE ? 30000 : 0;
        priceByType.set(st, basePrice + surcharge);
      }
    }
    return {
      priceByType,
      pricingMeta,
      seatTypePrices: {
        STANDARD: priceByType.get(SeatType.STANDARD) ?? basePrice,
        VIP: priceByType.get(SeatType.VIP) ?? basePrice + 15000,
        COUPLE: priceByType.get(SeatType.COUPLE) ?? basePrice + 30000,
      },
    };
  }

  private getHoldTtlSeconds(): number {
    const raw = Number(this.configService?.get('BOOKING_HOLD_TTL_SECONDS') || 360);
    if (!Number.isFinite(raw)) return 360;
    return Math.min(420, Math.max(300, raw));
  }

  private findFallbackRoomAndTheater(roomId: number) {
    for (const theater of FALLBACK_THEATERS) {
      const room = (theater.rooms || []).find((r) => r.id === roomId);
      if (room) {
        return {
          room: {
            ...room,
            theaterId: theater.id,
            status: RoomStatus.ACTIVE,
            cleaningBufferMinutes: (room as any).cleaningBufferMinutes ?? 20,
            theater,
          },
          theater,
        };
      }
    }
    const fallbackRoom = FALLBACK_SHOWTIMES[0].room;
    return {
      room: {
        ...fallbackRoom,
        id: roomId,
        theaterId: fallbackRoom.theater.id,
        status: RoomStatus.ACTIVE,
        cleaningBufferMinutes: 20,
      },
      theater: fallbackRoom.theater,
    };
  }

  async findAll(params: {
    movieId?: number;
    theaterId?: number;
    date?: string; // YYYY-MM-DD
    includeCancelled?: boolean;
  }) {
    const { movieId, theaterId, date, includeCancelled } = params;

    if (this.prisma.isConnected()) {
      try {
        const where: any = {};

        if (!includeCancelled) {
          where.status = ShowtimeStatus.SCHEDULED;
        }
        if (movieId) where.movieId = movieId;
        if (theaterId) where.room = { theaterId };

        if (date) {
          const startOfDay = new Date(`${date}T00:00:00.000+07:00`);
          const endOfDay = new Date(`${date}T23:59:59.999+07:00`);
          const now = new Date();
          if (!includeCancelled && endOfDay <= now) {
            return [];
          }
          const lowerBound = !includeCancelled && now > startOfDay ? now : startOfDay;
          where.startTime = { gte: lowerBound, lte: endOfDay };
        } else if (!includeCancelled) {
          where.startTime = { gte: new Date() };
        }

        const showtimes = await this.prisma.showtime.findMany({
          where,
          include: {
            movie: {
              select: { id: true, title: true, posterUrl: true, duration: true, ageRating: true },
            },
            room: {
              include: { theater: true },
            },
          },
          orderBy: { startTime: 'asc' },
        });

        if (this.pricingService) {
          return this.pricingService.enrichShowtimesWithEffectivePrice(showtimes);
        }
        return showtimes;
      } catch (err: any) {
        this.logger.warn(`Lỗi truy vấn DB: ${err.message}`);
      }
    }

    const fallbackList = (FALLBACK_SHOWTIMES as any[]).filter((st) => {
      if (!includeCancelled && st.status === ShowtimeStatus.CANCELLED) return false;
      if (movieId && st.movieId !== movieId) return false;
      if (theaterId && st.room?.theater?.id !== theaterId) return false;
      if (date) {
        const stDate = new Date(st.startTime).toISOString().slice(0, 10);
        const targetStart = new Date(`${date}T00:00:00.000+07:00`);
        const targetEnd = new Date(`${date}T23:59:59.999+07:00`);
        const stTime = new Date(st.startTime);
        if ((stTime < targetStart || stTime > targetEnd) && stDate !== date) return false;
      }
      return true;
    });

    if (this.pricingService) {
      return this.pricingService.enrichShowtimesWithEffectivePrice(fallbackList);
    }
    return fallbackList;
  }

  async getShowtimeWithSeats(showtimeId: number, currentUserId?: number) {
    if (this.prisma.isConnected()) {
      try {
        const showtime = await this.prisma.showtime.findUnique({
          where: { id: showtimeId },
          include: {
            movie: true,
            room: {
              include: {
                theater: true,
                seats: {
                  orderBy: [{ seatRow: 'asc' }, { seatNumber: 'asc' }],
                },
              },
            },
          },
        });

        if (!showtime) {
          throw new NotFoundException('Không tìm thấy suất chiếu.');
        }

        if (showtime.status === ShowtimeStatus.CANCELLED) {
          throw new BadRequestException(
            `Suất chiếu này đã bị hủy${showtime.cancelReason ? `: ${showtime.cancelReason}` : '.'}`,
          );
        }

        if (showtime && showtime.room?.seats?.length > 0) {
          const activeTickets = await this.prisma.ticket.findMany({
            where: {
              showtimeId,
              OR: [
                { status: { in: [TicketStatus.BOOKED, TicketStatus.CHECKED_IN] } },
                { status: TicketStatus.PENDING, heldUntil: { gt: new Date() } },
              ],
            },
          });

          const ticketMap = new Map<
            number,
            { status: TicketStatus; userId: number; heldUntil: Date | null }
          >();
          activeTickets.forEach((t) => {
            ticketMap.set(t.seatId, {
              status: t.status,
              userId: t.userId,
              heldUntil: t.heldUntil,
            });
          });

          const { priceByType, pricingMeta, seatTypePrices } = await this.buildPriceBySeatType(
            Number(showtime.price),
            showtime.room.screenType,
            showtime.startTime,
            showtime.room.theaterId,
          );

          const seatsWithStatus = await Promise.all(
            showtime.room.seats.map(async (seat) => {
              const computedPrice = priceByType.get(seat.seatType) ?? Number(showtime.price);
              if (
                seat.status === SeatStatus.MAINTENANCE ||
                seat.status === SeatStatus.DISABLED
              ) {
                return {
                  ...seat,
                  computedPrice,
                  physicalStatus: seat.status,
                  status: seat.status,
                  heldUntil: null,
                };
              }

              const ticket = ticketMap.get(seat.id);
              let seatStatus = 'AVAILABLE';
              let heldUntil: Date | null = null;

              if (ticket) {
                if (
                  ticket.status === TicketStatus.BOOKED ||
                  ticket.status === TicketStatus.CHECKED_IN
                ) {
                  seatStatus = 'BOOKED';
                } else if (ticket.status === TicketStatus.PENDING) {
                  seatStatus =
                    currentUserId && ticket.userId === currentUserId
                      ? 'MY_PENDING'
                      : 'PENDING';
                  heldUntil = ticket.heldUntil;
                }
              } else {
                const lockedBy = await this.redis.getSeatLockOwner(showtimeId, seat.id);
                if (lockedBy) {
                  seatStatus =
                    currentUserId && lockedBy === currentUserId.toString()
                      ? 'MY_PENDING'
                      : 'PENDING';
                }
              }

              return {
                ...seat,
                computedPrice,
                physicalStatus: seat.status,
                status: seatStatus,
                heldUntil,
              };
            }),
          );

          return {
            holdTtlSeconds: this.getHoldTtlSeconds(),
            pricingMeta,
            seatTypePrices,
            showtime: {
              id: showtime.id,
              status: showtime.status,
              startTime: showtime.startTime,
              endTime: showtime.endTime,
              price: showtime.price,
              effectivePrice: seatTypePrices.STANDARD,
              movie: showtime.movie,
              theater: showtime.room.theater,
              room: {
                id: showtime.room.id,
                name: showtime.room.name,
                screenType: showtime.room.screenType,
                theater: showtime.room.theater,
              },
            },
            seats: seatsWithStatus,
          };
        }
      } catch (err: any) {
        if (err instanceof BadRequestException || err instanceof NotFoundException) throw err;
        this.logger.warn(`Lỗi khi lấy sơ đồ ghế từ DB: ${err.message}. Sử dụng phòng chiếu mẫu.`);
      }
    }

    const fallbackSeatState =
      (await this.redis.getCache<
        Record<string, { status: string; userId?: number; heldUntil?: string | null }>
      >(`fallback:showtime:seats:${showtimeId}`)) || {};

    const st: any = FALLBACK_SHOWTIMES.find((s) => s.id === showtimeId) || FALLBACK_SHOWTIMES[0];
    if (st?.status === ShowtimeStatus.CANCELLED) {
      throw new BadRequestException(
        `Suất chiếu này đã bị hủy${st.cancelReason ? `: ${st.cancelReason}` : '.'}`,
      );
    }

    const { priceByType, pricingMeta, seatTypePrices } = await this.buildPriceBySeatType(
      Number(st.price),
      st.room.screenType,
      st.startTime,
      st.room.theater.id,
    );

    const rows = ['A', 'B', 'C', 'D', 'E', 'F'];
    const sampleSeats: any[] = [];
    let idCounter = 1;
    for (const r of rows) {
      for (let num = 1; num <= 8; num++) {
        const seatId = idCounter++;
        const isVip = r === 'E' || r === 'F';
        const seatType = isVip ? SeatType.VIP : SeatType.STANDARD;
        const stateEntry = fallbackSeatState[String(seatId)];
        let seatStatus = 'AVAILABLE';
        let heldUntil: string | null = null;

        if (stateEntry?.status === 'BOOKED') {
          seatStatus = 'BOOKED';
        } else if (
          stateEntry?.status === 'PENDING' &&
          (!stateEntry.heldUntil || new Date(stateEntry.heldUntil) > new Date())
        ) {
          seatStatus =
            currentUserId && stateEntry.userId === currentUserId
              ? 'MY_PENDING'
              : 'PENDING';
          heldUntil = stateEntry.heldUntil || null;
        } else {
          const lockedBy = await this.redis.getSeatLockOwner(showtimeId, seatId);
          if (lockedBy) {
            seatStatus =
              currentUserId && lockedBy === currentUserId.toString()
                ? 'MY_PENDING'
                : 'PENDING';
          }
        }

        sampleSeats.push({
          id: seatId,
          roomId: 1,
          seatRow: r,
          seatNumber: num,
          seatType,
          computedPrice: priceByType.get(seatType) ?? Number(st.price),
          physicalStatus: 'ACTIVE',
          isAisleAfter: false,
          coupleGroupId: null,
          status: seatStatus,
          heldUntil,
        });
      }
    }

    return {
      holdTtlSeconds: this.getHoldTtlSeconds(),
      pricingMeta,
      seatTypePrices,
      showtime: {
        id: st.id,
        status: st.status || ShowtimeStatus.SCHEDULED,
        startTime: st.startTime,
        endTime: st.endTime,
        price: st.price,
        effectivePrice: seatTypePrices.STANDARD,
        movie: st.movie,
        theater: st.room.theater,
        room: {
          id: st.room.id,
          name: st.room.name,
          screenType: st.room.screenType,
          theater: st.room.theater,
        },
      },
      seats: sampleSeats,
    };
  }

  /**
   * Tạo suất chiếu mới có kiểm tra chống trùng giờ phòng chiếu & phân quyền theo rạp
   */
  async createShowtime(dto: CreateShowtimeDto, actorOrId?: number | AuthenticatedUser) {
    const { userId, actor } = this.normalizeActor(actorOrId);
    const movieId = Number(dto.movieId);
    const roomId = Number(dto.roomId);
    const price = Number(dto.price) || 95000;
    const start = new Date(dto.startTime);

    if (isNaN(start.getTime())) {
      throw new BadRequestException('Thời gian bắt đầu chiếu không hợp lệ.');
    }

    if (this.prisma.isConnected()) {
      const [movie, room] = await Promise.all([
        this.prisma.movie.findUnique({ where: { id: movieId } }),
        this.prisma.room.findUnique({ where: { id: roomId }, include: { theater: true } }),
      ]);

      if (!movie) throw new NotFoundException('Không tìm thấy phim.');
      if (!room) throw new NotFoundException('Không tìm thấy phòng chiếu.');
      if (actor) {
        assertTheaterScope(actor, room.theaterId, 'tạo suất chiếu');
      }
      if (room.status !== RoomStatus.ACTIVE) {
        throw new BadRequestException(`Phòng ${room.name} đang ở trạng thái ${room.status}, không thể xếp lịch chiếu.`);
      }

      const cleaningBuffer = room.cleaningBufferMinutes ?? 20;
      const end = new Date(start.getTime() + (movie.duration + cleaningBuffer) * 60 * 1000);

      const overlapping = await this.prisma.showtime.findFirst({
        where: {
          roomId,
          status: ShowtimeStatus.SCHEDULED,
          startTime: { lt: end },
          endTime: { gt: start },
        },
        include: { movie: true },
      });

      if (overlapping) {
        throw new ConflictException(
          `Phòng ${room.name} đã có lịch chiếu phim "${overlapping.movie.title}" từ ${overlapping.startTime.toLocaleTimeString('vi-VN')} đến ${overlapping.endTime.toLocaleTimeString('vi-VN')}.`,
        );
      }

      const created = await this.prisma.showtime.create({
        data: {
          movieId,
          roomId,
          startTime: start,
          endTime: end,
          price,
          status: ShowtimeStatus.SCHEDULED,
        },
        include: {
          movie: { select: { id: true, title: true, posterUrl: true, duration: true, ageRating: true } },
          room: { include: { theater: true } },
        },
      });
      await this.auditService?.log({
        userId,
        action: 'CREATE_SHOWTIME',
        resource: 'Showtime',
        resourceId: created.id,
        details: { movieId, roomId, startTime: start.toISOString(), price, cleaningBuffer },
      });
      return created;
    }

    const { room, theater } = this.findFallbackRoomAndTheater(roomId);
    if (actor) {
      assertTheaterScope(actor, theater.id, 'tạo suất chiếu');
    }

    const movie =
      FALLBACK_MOVIES.find((m) => m.id === movieId) || FALLBACK_SHOWTIMES[0].movie;
    const cleaningBuffer = room.cleaningBufferMinutes ?? 20;
    const durationMin = movie?.duration || 105;
    const end = new Date(start.getTime() + (durationMin + cleaningBuffer) * 60 * 1000);

    const overlapping = (FALLBACK_SHOWTIMES as any[]).find(
      (s) =>
        s.roomId === roomId &&
        s.status !== ShowtimeStatus.CANCELLED &&
        new Date(s.startTime) < end &&
        new Date(s.endTime) > start,
    );
    if (overlapping) {
      throw new ConflictException(
        `Phòng ${room.name} đã có lịch chiếu phim "${overlapping.movie?.title || 'khác'}" bị trùng khung giờ.`,
      );
    }

    const nextId =
      FALLBACK_SHOWTIMES.reduce((max, s) => Math.max(max, Number(s.id) || 0), 0) + 1;
    const newShowtime: any = {
      id: nextId,
      movieId,
      roomId,
      startTime: start.toISOString(),
      endTime: end.toISOString(),
      price,
      status: ShowtimeStatus.SCHEDULED,
      movie,
      room,
    };
    FALLBACK_SHOWTIMES.unshift(newShowtime);
    await this.auditService?.log({
      userId,
      action: 'CREATE_SHOWTIME',
      resource: 'Showtime',
      resourceId: newShowtime.id,
      details: { movieId, roomId, startTime: start.toISOString(), price, cleaningBuffer },
    });
    return newShowtime;
  }

  /**
   * Xếp lịch chiếu hàng loạt theo ma trận Ngày x Khung giờ, tự bỏ qua các ca trùng giờ + dọn rạp
   */
  async bulkCreateShowtimes(
    dto: BulkCreateShowtimeDto,
    actorOrId?: number | AuthenticatedUser,
  ) {
    const { userId, actor } = this.normalizeActor(actorOrId);
    const movieId = Number(dto.movieId);
    const roomId = Number(dto.roomId);
    const price = Number(dto.price) || 95000;

    let durationMin = 105;
    let cleaningBuffer = 20;
    let fallbackMovie: any = FALLBACK_SHOWTIMES[0].movie;
    let fallbackRoom: any = FALLBACK_SHOWTIMES[0].room;

    if (this.prisma.isConnected()) {
      const [movie, room] = await Promise.all([
        this.prisma.movie.findUnique({ where: { id: movieId } }),
        this.prisma.room.findUnique({ where: { id: roomId }, include: { theater: true } }),
      ]);
      if (!movie) throw new NotFoundException('Không tìm thấy phim.');
      if (!room) throw new NotFoundException('Không tìm thấy phòng chiếu.');
      if (actor) {
        assertTheaterScope(actor, room.theaterId, 'xếp lịch chiếu hàng loạt');
      }
      if (room.status !== RoomStatus.ACTIVE) {
        throw new BadRequestException(`Phòng ${room.name} đang ${room.status}, không thể xếp lịch.`);
      }
      durationMin = movie.duration;
      cleaningBuffer = room.cleaningBufferMinutes ?? 20;
    } else {
      const { room, theater } = this.findFallbackRoomAndTheater(roomId);
      if (actor) {
        assertTheaterScope(actor, theater.id, 'xếp lịch chiếu hàng loạt');
      }
      fallbackRoom = room;
      fallbackMovie = FALLBACK_MOVIES.find((m) => m.id === movieId) || FALLBACK_SHOWTIMES[0].movie;
      durationMin = fallbackMovie?.duration || 105;
      cleaningBuffer = room.cleaningBufferMinutes ?? 20;
    }

    const totalSlotMs = (durationMin + cleaningBuffer) * 60 * 1000;
    const created: any[] = [];
    const skipped: Array<{ date: string; timeSlot: string; startTime: string; reason: string }> = [];
    const queuedIntervals: Array<{ start: Date; end: Date; label: string }> = [];

    const uniqueDates = Array.from(new Set(dto.dates.map((d) => d.trim()).filter(Boolean)));
    const uniqueSlots = Array.from(new Set(dto.timeSlots.map((t) => t.trim()).filter(Boolean)));

    for (const dateStr of uniqueDates) {
      for (const slot of uniqueSlots) {
        const normalizedSlot = /^\d{2}:\d{2}$/.test(slot) ? `${slot}:00` : slot;
        const start = new Date(`${dateStr}T${normalizedSlot}+07:00`);
        if (isNaN(start.getTime())) {
          skipped.push({
            date: dateStr,
            timeSlot: slot,
            startTime: `${dateStr} ${slot}`,
            reason: 'Định dạng ngày/giờ không hợp lệ',
          });
          continue;
        }

        const end = new Date(start.getTime() + totalSlotMs);
        const batchConflict = queuedIntervals.find((q) => q.start < end && q.end > start);
        if (batchConflict) {
          skipped.push({
            date: dateStr,
            timeSlot: slot,
            startTime: start.toISOString(),
            reason: `Trùng giờ (bao gồm ${cleaningBuffer} phút dọn rạp) với ca ${batchConflict.label}`,
          });
          continue;
        }

        if (this.prisma.isConnected()) {
          const overlapping = await this.prisma.showtime.findFirst({
            where: {
              roomId,
              status: ShowtimeStatus.SCHEDULED,
              startTime: { lt: end },
              endTime: { gt: start },
            },
            include: { movie: true },
          });
          if (overlapping) {
            skipped.push({
              date: dateStr,
              timeSlot: slot,
              startTime: start.toISOString(),
              reason: `Phòng đã có phim "${overlapping.movie.title}" từ ${overlapping.startTime.toLocaleTimeString('vi-VN')} đến ${overlapping.endTime.toLocaleTimeString('vi-VN')}`,
            });
            continue;
          }

          const row = await this.prisma.showtime.create({
            data: {
              movieId,
              roomId,
              startTime: start,
              endTime: end,
              price,
              status: ShowtimeStatus.SCHEDULED,
            },
            include: {
              movie: { select: { id: true, title: true, posterUrl: true, duration: true, ageRating: true } },
              room: { include: { theater: true } },
            },
          });
          created.push(row);
          queuedIntervals.push({ start, end, label: `${dateStr} ${slot}` });
        } else {
          const overlapping = (FALLBACK_SHOWTIMES as any[]).find(
            (s) =>
              s.roomId === roomId &&
              s.status !== ShowtimeStatus.CANCELLED &&
              new Date(s.startTime) < end &&
              new Date(s.endTime) > start,
          );
          if (overlapping) {
            skipped.push({
              date: dateStr,
              timeSlot: slot,
              startTime: start.toISOString(),
              reason: `Trùng giờ với suất #${overlapping.id}`,
            });
            continue;
          }

          const nextId =
            FALLBACK_SHOWTIMES.reduce((max, s) => Math.max(max, Number(s.id) || 0), 0) + 1;
          const row: any = {
            id: nextId,
            movieId,
            roomId,
            startTime: start.toISOString(),
            endTime: end.toISOString(),
            price,
            status: ShowtimeStatus.SCHEDULED,
            movie: fallbackMovie,
            room: fallbackRoom,
          };
          FALLBACK_SHOWTIMES.unshift(row);
          created.push(row);
          queuedIntervals.push({ start, end, label: `${dateStr} ${slot}` });
        }
      }
    }

    await this.auditService?.log({
      userId,
      action: 'BULK_CREATE_SHOWTIMES',
      resource: 'Showtime',
      resourceId: roomId,
      details: {
        movieId,
        roomId,
        cleaningBufferMinutes: cleaningBuffer,
        createdCount: created.length,
        skippedCount: skipped.length,
      },
    });

    return {
      createdCount: created.length,
      skippedCount: skipped.length,
      cleaningBufferMinutes: cleaningBuffer,
      created,
      skipped,
    };
  }

  /**
   * Hủy suất chiếu khẩn cấp (mất điện, lỗi máy chiếu):
   * - Đánh dấu Showtime = CANCELLED
   * - Đơn PENDING -> CANCELLED, trả tồn kho + điểm
   * - Đơn PAID -> REFUND_PENDING + tạo RefundRequest + trả tồn kho + trả điểm + Email + Telegram + WebSocket
   */
  async emergencyCancelShowtime(
    showtimeId: number,
    dto: EmergencyCancelShowtimeDto,
    actorOrId?: number | AuthenticatedUser,
  ) {
    const { userId, actor } = this.normalizeActor(actorOrId);
    const reason = dto.reason.trim();
    const now = new Date();

    if (this.prisma.isConnected()) {
      const showtime = await this.prisma.showtime.findUnique({
        where: { id: showtimeId },
        include: {
          movie: true,
          room: { include: { theater: true } },
        },
      });
      if (!showtime) throw new NotFoundException('Không tìm thấy suất chiếu.');
      if (actor) {
        assertTheaterScope(actor, showtime.room.theaterId, 'hủy suất chiếu khẩn cấp');
      }
      if (showtime.status === ShowtimeStatus.CANCELLED) {
        throw new BadRequestException('Suất chiếu này đã bị hủy trước đó.');
      }

      const affectedOrders = await this.prisma.order.findMany({
        where: {
          showtimeId,
          status: { in: [OrderStatus.PENDING, OrderStatus.PAID] },
        },
        include: {
          tickets: true,
          concessionItems: true,
          payment: true,
          user: { select: { id: true, email: true, fullName: true } },
        },
      });

      let cancelledPendingOrders = 0;
      let refundPendingOrders = 0;
      const releasedSeatIds: number[] = [];
      const paidEmailsToNotify: Array<{
        orderId: number;
        userId: number;
        bookingCode: string;
        recipientEmail: string;
        customerName: string;
        refundAmount: number;
      }> = [];

      await this.prisma.$transaction(async (tx) => {
        await tx.showtime.update({
          where: { id: showtimeId },
          data: {
            status: ShowtimeStatus.CANCELLED,
            cancelReason: reason,
            cancelledAt: now,
          },
        });

        for (const order of affectedOrders) {
          if (
            order.concessionItems.length > 0 &&
            order.concessionPickupStatus !== ConcessionPickupStatus.CANCELLED
          ) {
            await this.concessionsService?.restoreStock(
              showtime.room.theaterId,
              order.concessionItems,
              tx,
            );
            await tx.orderConcessionItem.updateMany({
              where: { orderId: order.id },
              data: { pickupStatus: ConcessionPickupStatus.CANCELLED },
            });
          }

          if (order.pointsUsed > 0) {
            await this.loyaltyService?.refundRedeemedPoints(
              {
                userId: order.userId,
                orderId: order.id,
                bookingCode: order.bookingCode,
                pointsUsed: order.pointsUsed,
                reason: `Hủy suất chiếu khẩn cấp: ${reason}`,
              },
              tx,
            );
          }

          await tx.ticket.updateMany({
            where: { orderId: order.id },
            data: { status: TicketStatus.CANCELLED, heldUntil: null },
          });

          for (const t of order.tickets) {
            releasedSeatIds.push(t.seatId);
          }

          if (order.status === OrderStatus.PENDING) {
            cancelledPendingOrders++;
            await tx.order.update({
              where: { id: order.id },
              data: {
                status: OrderStatus.CANCELLED,
                cancelReason: `SHOWTIME_EMERGENCY_CANCEL: ${reason}`,
                cancelledAt: now,
                concessionPickupStatus:
                  order.concessionItems.length > 0
                    ? ConcessionPickupStatus.CANCELLED
                    : order.concessionPickupStatus,
              },
            });
            if (order.payment && order.payment.status === PaymentStatus.PENDING) {
              await tx.payment.update({
                where: { id: order.payment.id },
                data: { status: PaymentStatus.FAILED },
              });
            }
          } else if (order.status === OrderStatus.PAID) {
            refundPendingOrders++;
            await tx.order.update({
              where: { id: order.id },
              data: {
                status: OrderStatus.REFUND_PENDING,
                cancelReason: `SHOWTIME_EMERGENCY_CANCEL: ${reason}`,
                cancelledAt: now,
                concessionPickupStatus:
                  order.concessionItems.length > 0
                    ? ConcessionPickupStatus.CANCELLED
                    : order.concessionPickupStatus,
              },
            });
            await tx.refundRequest.create({
              data: {
                orderId: order.id,
                userId: order.userId,
                reason: `[Hủy suất chiếu] ${reason}`,
                amount: order.totalAmount,
                status: RefundStatus.PENDING,
              },
            });

            const rawEmail = order.customerEmail || order.user?.email;
            const decryptedEmail = rawEmail ? this.piiCrypto?.decrypt(rawEmail) || rawEmail : '';
            if (decryptedEmail) {
              const customerName = order.user?.fullName
                ? this.piiCrypto?.decrypt(order.user.fullName) || 'Quý khách'
                : 'Quý khách';
              paidEmailsToNotify.push({
                orderId: order.id,
                userId: order.userId,
                bookingCode: order.bookingCode,
                recipientEmail: decryptedEmail,
                customerName,
                refundAmount: Number(order.totalAmount),
              });
            }
          }
        }
      });

      if (releasedSeatIds.length > 0) {
        await this.redis.releaseSeatLocks(showtimeId, releasedSeatIds);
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
      this.seatsGateway?.emitShowtimeCancelled(showtimeId, reason);

      for (const mail of paidEmailsToNotify) {
        void this.emailService?.sendCancellationEmail({
          ...mail,
          movieTitle: showtime.movie.title,
          reason: `Rạp buộc phải hủy suất chiếu khẩn cấp: ${reason}`,
        });
      }

      await this.notificationsService?.sendTelegramAlert(
        `🚨 <b>HỦY SUẤT CHIẾU KHẨN CẤP #${showtimeId}</b>\n` +
          `🎬 Phim: <b>${showtime.movie.title}</b>\n` +
          `📍 Rạp: ${showtime.room.theater.name} (${showtime.room.name})\n` +
          `📝 Lý do: ${reason}\n` +
          `💳 Đơn chờ hoàn tiền: <b>${refundPendingOrders}</b> | Đơn giữ chỗ đã hủy: <b>${cancelledPendingOrders}</b>`,
      );

      await this.auditService?.log({
        userId,
        action: 'EMERGENCY_CANCEL_SHOWTIME',
        resource: 'Showtime',
        resourceId: showtimeId,
        details: {
          reason,
          cancelledPendingOrders,
          refundPendingOrders,
        },
      });

      return {
        showtimeId,
        status: ShowtimeStatus.CANCELLED,
        reason,
        cancelledPendingOrders,
        refundPendingOrders,
        refundsCreated: refundPendingOrders,
      };
    }

    // FALLBACK MODE
    const st: any = FALLBACK_SHOWTIMES.find((s) => s.id === showtimeId);
    if (!st) throw new NotFoundException('Không tìm thấy suất chiếu.');
    if (actor) {
      assertTheaterScope(actor, st.room?.theater?.id, 'hủy suất chiếu khẩn cấp');
    }
    if (st.status === ShowtimeStatus.CANCELLED) {
      throw new BadRequestException('Suất chiếu này đã bị hủy trước đó.');
    }

    st.status = ShowtimeStatus.CANCELLED;
    st.cancelReason = reason;
    st.cancelledAt = now.toISOString();

    const fallbackResult = (await this.bookingsService?.handleEmergencyCancelFallbackOrders(
      showtimeId,
      reason,
      userId,
      st.movie?.title || 'Suất chiếu CineCore',
    )) || { cancelledPendingOrders: 0, refundPendingOrders: 0 };

    this.seatsGateway?.emitShowtimeCancelled(showtimeId, reason);
    await this.notificationsService?.sendTelegramAlert(
      `🚨 <b>HỦY SUẤT CHIẾU KHẨN CẤP #${showtimeId}</b> (${reason})`,
    );
    await this.auditService?.log({
      userId,
      action: 'EMERGENCY_CANCEL_SHOWTIME',
      resource: 'Showtime',
      resourceId: showtimeId,
      details: { reason, ...fallbackResult },
    });

    return {
      showtimeId,
      status: ShowtimeStatus.CANCELLED,
      reason,
      ...fallbackResult,
      refundsCreated: fallbackResult.refundPendingOrders,
    };
  }

  async deleteShowtime(id: number, actorOrId?: number | AuthenticatedUser) {
    const { userId, actor } = this.normalizeActor(actorOrId);

    if (this.prisma.isConnected()) {
      const existing = await this.prisma.showtime.findUnique({
        where: { id },
        include: { room: { select: { theaterId: true } } },
      });
      if (!existing) throw new NotFoundException('Không tìm thấy suất chiếu.');
      if (actor) {
        assertTheaterScope(actor, existing.room.theaterId, 'xóa suất chiếu');
      }

      const ticketCount = await this.prisma.ticket.count({
        where: {
          showtimeId: id,
          status: { in: [TicketStatus.BOOKED, TicketStatus.CHECKED_IN] },
        },
      });
      if (ticketCount > 0) {
        throw new BadRequestException('Không thể xóa suất chiếu đã có khách hàng đặt vé.');
      }

      await this.prisma.ticket.deleteMany({ where: { showtimeId: id } });
      await this.prisma.showtime.delete({ where: { id } });
      await this.auditService?.log({
        userId,
        action: 'DELETE_SHOWTIME',
        resource: 'Showtime',
        resourceId: id,
      });
      return { message: 'Đã xóa suất chiếu thành công.' };
    }

    const idx = FALLBACK_SHOWTIMES.findIndex((s) => s.id === id);
    if (idx !== -1) {
      if (actor) {
        assertTheaterScope(actor, (FALLBACK_SHOWTIMES[idx] as any).room?.theater?.id, 'xóa suất chiếu');
      }
      FALLBACK_SHOWTIMES.splice(idx, 1);
    }
    await this.auditService?.log({
      userId,
      action: 'DELETE_SHOWTIME',
      resource: 'Showtime',
      resourceId: id,
    });
    return { message: 'Đã xóa suất chiếu thành công.' };
  }
}
