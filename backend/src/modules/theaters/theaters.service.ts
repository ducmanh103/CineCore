import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { FALLBACK_THEATERS } from '../../common/constants/fallback-catalogue.constant';
import { AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { assertTheaterScope } from '../../common/utils/theater-scope.util';
import { RoleName, RoomStatus, SeatStatus, SeatType, TicketStatus } from '@prisma/client';
import {
  CreateRoomDto,
  CreateTheaterDto,
  UpdateRoomDto,
  UpdateRoomSeatMapDto,
  UpdateTheaterDto,
} from './dto/theater.dto';

function toSlug(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

@Injectable()
export class TheatersService {
  private readonly logger = new Logger(TheatersService.name);
  private fallbackTheaters: any[];
  private readonly fallbackRoomSeats = new Map<number, any[]>();
  private nextFallbackTheaterId = 100;
  private nextFallbackRoomId = 100;
  private nextFallbackSeatId = 5000;

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly auditService?: AuditService,
  ) {
    this.fallbackTheaters = FALLBACK_THEATERS.map((t) => ({
      ...t,
      isActive: true,
      openTime: '08:00',
      closeTime: '23:30',
      rooms: (t.rooms || []).map((r) => {
        const total = r.totalSeats || 40;
        const colsCount = 10;
        const rowsCount = Math.max(2, Math.ceil(total / colsCount));
        return {
          ...r,
          theaterId: t.id,
          status: RoomStatus.ACTIVE,
          rowsCount,
          colsCount,
          cleaningBufferMinutes: 20,
        };
      }),
    }));
  }

  private buildDefaultSeatsForRoom(
    roomId: number,
    rowsCount: number,
    colsCount: number,
    coupleLastRow = false,
  ) {
    const seats: any[] = [];
    for (let r = 0; r < rowsCount; r++) {
      const seatRow = String.fromCharCode(65 + r);
      const isLastRow = r === rowsCount - 1;
      const isVipRow =
        !isLastRow && rowsCount >= 4 ? r >= rowsCount - 2 : rowsCount >= 3 && isLastRow && !coupleLastRow;
      for (let num = 1; num <= colsCount; num++) {
        let seatType: SeatType = SeatType.STANDARD;
        let coupleGroupId: string | null = null;
        if (coupleLastRow && isLastRow) {
          seatType = SeatType.COUPLE;
          const pairStart = num % 2 === 1 ? num : num - 1;
          const pairEnd = Math.min(colsCount, pairStart + 1);
          if (pairStart < pairEnd) {
            coupleGroupId = `${seatRow}-${pairStart}-${pairEnd}`;
          }
        } else if (isVipRow || (isLastRow && !coupleLastRow && rowsCount >= 2)) {
          seatType = SeatType.VIP;
        }

        seats.push({
          roomId,
          seatRow,
          seatNumber: num,
          seatType,
          status: SeatStatus.ACTIVE,
          isAisleAfter: false,
          coupleGroupId,
        });
      }
    }
    return seats;
  }

  private getOrInitFallbackSeats(room: { id: number; rowsCount?: number; colsCount?: number; totalSeats?: number }) {
    let existing = this.fallbackRoomSeats.get(room.id);
    if (!existing) {
      const cols = room.colsCount || 10;
      const rows = room.rowsCount || Math.max(2, Math.ceil((room.totalSeats || 40) / cols));
      existing = this.buildDefaultSeatsForRoom(room.id, rows, cols, false).map((s) => ({
        id: this.nextFallbackSeatId++,
        ...s,
      }));
      this.fallbackRoomSeats.set(room.id, existing);
    }
    return existing;
  }

  async findAll(includeInactive = false) {
    if (this.prisma.isConnected()) {
      try {
        const theaters = await this.prisma.theater.findMany({
          where: includeInactive ? {} : { isActive: true },
          include: {
            rooms: {
              include: {
                _count: {
                  select: { seats: true },
                },
              },
              orderBy: { id: 'asc' },
            },
          },
          orderBy: { id: 'asc' },
        });

        if (theaters.length > 0 || includeInactive) return theaters;
      } catch (err: any) {
        this.logger.warn(`PostgreSQL chưa bật, trả về danh sách rạp dự phòng: ${err.message}`);
      }
    }

    return includeInactive
      ? this.fallbackTheaters
      : this.fallbackTheaters.filter((t) => t.isActive !== false);
  }

  async findById(id: number) {
    if (this.prisma.isConnected()) {
      try {
        const theater = await this.prisma.theater.findUnique({
          where: { id },
          include: {
            rooms: {
              include: {
                seats: {
                  orderBy: [{ seatRow: 'asc' }, { seatNumber: 'asc' }],
                },
              },
              orderBy: { id: 'asc' },
            },
          },
        });

        if (theater) return theater;
        throw new NotFoundException('Không tìm thấy cụm rạp.');
      } catch (err: any) {
        if (err instanceof NotFoundException) throw err;
      }
    }

    return (
      this.fallbackTheaters.find((t) => t.id === id) ||
      this.fallbackTheaters[0]
    );
  }

  async createTheater(dto: CreateTheaterDto, actor?: AuthenticatedUser) {
    if (actor && actor.role !== RoleName.ADMIN) {
      throw new ForbiddenException('Chỉ ADMIN mới có quyền thêm hoặc xóa cụm rạp.');
    }
    assertTheaterScope(actor, null, 'tạo cụm rạp mới');
    const baseSlug = toSlug(dto.name) || `theater-${Date.now()}`;

    if (this.prisma.isConnected()) {
      const slugExists = await this.prisma.theater.findUnique({ where: { slug: baseSlug } });
      const slug = slugExists ? `${baseSlug}-${Date.now().toString().slice(-4)}` : baseSlug;

      const created = await this.prisma.$transaction(async (tx) => {
        const theater = await tx.theater.create({
          data: {
            name: dto.name.trim(),
            slug,
            address: dto.address.trim(),
            city: dto.city.trim(),
            phone: dto.phone?.trim() || null,
            openTime: dto.openTime || '08:00',
            closeTime: dto.closeTime || '23:30',
            isActive: dto.isActive ?? true,
          },
          include: { rooms: true },
        });

        // Auto-seed concession stocks for all active items
        const items = await tx.concessionItem.findMany({ select: { id: true } });
        if (items.length > 0) {
          await tx.theaterConcessionStock.createMany({
            data: items.map((item) => ({
              theaterId: theater.id,
              itemId: item.id,
              stockQuantity: 100,
              isAvailable: true,
            })),
            skipDuplicates: true,
          });
        }
        return theater;
      });

      await this.auditService?.log({
        userId: actor?.id,
        action: 'CREATE_THEATER',
        resource: 'Theater',
        resourceId: created.id,
        details: { name: created.name, city: created.city },
      });
      return created;
    }

    const createdFallback = {
      id: this.nextFallbackTheaterId++,
      name: dto.name.trim(),
      slug: `${baseSlug}-${this.nextFallbackTheaterId}`,
      address: dto.address.trim(),
      city: dto.city.trim(),
      phone: dto.phone?.trim() || null,
      openTime: dto.openTime || '08:00',
      closeTime: dto.closeTime || '23:30',
      isActive: dto.isActive ?? true,
      rooms: [],
    };
    this.fallbackTheaters.push(createdFallback);
    await this.auditService?.log({
      userId: actor?.id,
      action: 'CREATE_THEATER',
      resource: 'Theater',
      resourceId: createdFallback.id,
      details: { name: createdFallback.name, city: createdFallback.city },
    });
    return createdFallback;
  }

  async updateTheater(id: number, dto: UpdateTheaterDto, actor?: AuthenticatedUser) {
    assertTheaterScope(actor, id, 'cập nhật thông tin cụm rạp');

    if (this.prisma.isConnected()) {
      const existing = await this.prisma.theater.findUnique({ where: { id } });
      if (!existing) throw new NotFoundException('Không tìm thấy cụm rạp.');

      const updated = await this.prisma.theater.update({
        where: { id },
        data: {
          name: dto.name?.trim() ?? existing.name,
          address: dto.address?.trim() ?? existing.address,
          city: dto.city?.trim() ?? existing.city,
          phone: dto.phone !== undefined ? dto.phone?.trim() || null : existing.phone,
          openTime: dto.openTime ?? existing.openTime,
          closeTime: dto.closeTime ?? existing.closeTime,
          isActive: dto.isActive !== undefined ? dto.isActive : existing.isActive,
        },
        include: { rooms: { include: { _count: { select: { seats: true } } } } },
      });

      await this.auditService?.log({
        userId: actor?.id,
        action: 'UPDATE_THEATER',
        resource: 'Theater',
        resourceId: id,
        details: dto,
      });
      return updated;
    }

    const idx = this.fallbackTheaters.findIndex((t) => t.id === id);
    if (idx === -1) throw new NotFoundException('Không tìm thấy cụm rạp.');
    this.fallbackTheaters[idx] = {
      ...this.fallbackTheaters[idx],
      ...dto,
    };
    await this.auditService?.log({
      userId: actor?.id,
      action: 'UPDATE_THEATER',
      resource: 'Theater',
      resourceId: id,
      details: dto,
    });
    return this.fallbackTheaters[idx];
  }

  async deleteTheater(id: number, actor?: AuthenticatedUser) {
    if (actor && actor.role !== RoleName.ADMIN) {
      throw new ForbiddenException('Chỉ ADMIN mới có quyền thêm hoặc xóa cụm rạp.');
    }
    assertTheaterScope(actor, id, 'xóa hoặc ngừng hoạt động cụm rạp');

    if (this.prisma.isConnected()) {
      const existing = await this.prisma.theater.findUnique({
        where: { id },
        include: { rooms: { select: { id: true } } },
      });
      if (!existing) throw new NotFoundException('Không tìm thấy cụm rạp.');

      const roomIds = existing.rooms.map((r) => r.id);
      const hasShowtimesOrTickets =
        roomIds.length > 0
          ? await this.prisma.showtime.count({ where: { roomId: { in: roomIds } } })
          : 0;

      if (hasShowtimesOrTickets > 0) {
        const deactivated = await this.prisma.theater.update({
          where: { id },
          data: { isActive: false },
        });
        await this.auditService?.log({
          userId: actor?.id,
          action: 'DEACTIVATE_THEATER',
          resource: 'Theater',
          resourceId: id,
          details: { reason: 'has_existing_showtimes' },
        });
        return {
          softDeleted: true,
          theater: deactivated,
          message: 'Cụm rạp đã có lịch chiếu nên được chuyển sang trạng thái tạm ngưng.',
        };
      }

      await this.prisma.theater.delete({ where: { id } });
      await this.auditService?.log({
        userId: actor?.id,
        action: 'DELETE_THEATER',
        resource: 'Theater',
        resourceId: id,
      });
      return { softDeleted: false, message: 'Đã xóa cụm rạp thành công.' };
    }

    const theater = this.fallbackTheaters.find((t) => t.id === id);
    if (!theater) throw new NotFoundException('Không tìm thấy cụm rạp.');
    theater.isActive = false;
    await this.auditService?.log({
      userId: actor?.id,
      action: 'DEACTIVATE_THEATER',
      resource: 'Theater',
      resourceId: id,
    });
    return {
      softDeleted: true,
      theater,
      message: 'Đã chuyển cụm rạp sang trạng thái tạm ngưng.',
    };
  }

  async createRoom(theaterId: number, dto: CreateRoomDto, actor?: AuthenticatedUser) {
    assertTheaterScope(actor, theaterId, 'tạo phòng chiếu mới');
    const rowsCount = dto.rowsCount ?? 5;
    const colsCount = dto.colsCount ?? 10;
    const cleaningBufferMinutes = dto.cleaningBufferMinutes ?? 20;

    if (this.prisma.isConnected()) {
      const theater = await this.prisma.theater.findUnique({ where: { id: theaterId } });
      if (!theater) throw new NotFoundException('Không tìm thấy cụm rạp.');

      const created = await this.prisma.$transaction(async (tx) => {
        const totalSeats = rowsCount * colsCount;
        const room = await tx.room.create({
          data: {
            theaterId,
            name: dto.name.trim(),
            screenType: dto.screenType?.trim() || '2D Digital',
            rowsCount,
            colsCount,
            totalSeats,
            cleaningBufferMinutes,
            status: RoomStatus.ACTIVE,
          },
        });

        const seatsData = this.buildDefaultSeatsForRoom(
          room.id,
          rowsCount,
          colsCount,
          Boolean(dto.coupleLastRow),
        );
        await tx.seat.createMany({ data: seatsData });

        return tx.room.findUnique({
          where: { id: room.id },
          include: {
            _count: { select: { seats: true } },
            seats: { orderBy: [{ seatRow: 'asc' }, { seatNumber: 'asc' }] },
          },
        });
      });

      await this.auditService?.log({
        userId: actor?.id,
        action: 'CREATE_ROOM',
        resource: 'Room',
        resourceId: created!.id,
        details: { theaterId, name: dto.name, rowsCount, colsCount },
      });
      return created;
    }

    const theater = this.fallbackTheaters.find((t) => t.id === theaterId);
    if (!theater) throw new NotFoundException('Không tìm thấy cụm rạp.');

    const roomId = this.nextFallbackRoomId++;
    const totalSeats = rowsCount * colsCount;
    const seats = this.buildDefaultSeatsForRoom(
      roomId,
      rowsCount,
      colsCount,
      Boolean(dto.coupleLastRow),
    ).map((s) => ({
      id: this.nextFallbackSeatId++,
      ...s,
    }));
    this.fallbackRoomSeats.set(roomId, seats);

    const newRoom = {
      id: roomId,
      theaterId,
      name: dto.name.trim(),
      screenType: dto.screenType?.trim() || '2D Digital',
      rowsCount,
      colsCount,
      totalSeats,
      cleaningBufferMinutes,
      status: RoomStatus.ACTIVE,
      _count: { seats: totalSeats },
    };
    theater.rooms.push(newRoom);
    await this.auditService?.log({
      userId: actor?.id,
      action: 'CREATE_ROOM',
      resource: 'Room',
      resourceId: roomId,
      details: { theaterId, name: dto.name, rowsCount, colsCount },
    });
    return { ...newRoom, seats };
  }

  async updateRoom(roomId: number, dto: UpdateRoomDto, actor?: AuthenticatedUser) {
    if (this.prisma.isConnected()) {
      const existing = await this.prisma.room.findUnique({ where: { id: roomId } });
      if (!existing) throw new NotFoundException('Không tìm thấy phòng chiếu.');
      assertTheaterScope(actor, existing.theaterId, 'cập nhật phòng chiếu');

      const updated = await this.prisma.room.update({
        where: { id: roomId },
        data: {
          name: dto.name?.trim() ?? existing.name,
          screenType: dto.screenType?.trim() ?? existing.screenType,
          status: dto.status ?? existing.status,
          cleaningBufferMinutes:
            dto.cleaningBufferMinutes ?? existing.cleaningBufferMinutes,
        },
        include: { _count: { select: { seats: true } } },
      });

      await this.auditService?.log({
        userId: actor?.id,
        action: 'UPDATE_ROOM',
        resource: 'Room',
        resourceId: roomId,
        details: dto,
      });
      return updated;
    }

    for (const theater of this.fallbackTheaters) {
      const room = theater.rooms.find((r: any) => r.id === roomId);
      if (room) {
        assertTheaterScope(actor, theater.id, 'cập nhật phòng chiếu');
        Object.assign(room, {
          ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
          ...(dto.screenType !== undefined ? { screenType: dto.screenType.trim() } : {}),
          ...(dto.status !== undefined ? { status: dto.status } : {}),
          ...(dto.cleaningBufferMinutes !== undefined
            ? { cleaningBufferMinutes: dto.cleaningBufferMinutes }
            : {}),
        });
        await this.auditService?.log({
          userId: actor?.id,
          action: 'UPDATE_ROOM',
          resource: 'Room',
          resourceId: roomId,
          details: dto,
        });
        return room;
      }
    }
    throw new NotFoundException('Không tìm thấy phòng chiếu.');
  }

  async getRoomSeatMap(roomId: number, actor?: AuthenticatedUser) {
    if (this.prisma.isConnected()) {
      const room = await this.prisma.room.findUnique({
        where: { id: roomId },
        include: {
          theater: { select: { id: true, name: true, city: true } },
          seats: { orderBy: [{ seatRow: 'asc' }, { seatNumber: 'asc' }] },
        },
      });
      if (!room) throw new NotFoundException('Không tìm thấy phòng chiếu.');
      assertTheaterScope(actor, room.theaterId, 'xem sơ đồ ghế phòng chiếu');

      const ticketSeats = await this.prisma.ticket.findMany({
        where: {
          seat: { roomId },
          status: { in: [TicketStatus.BOOKED, TicketStatus.CHECKED_IN, TicketStatus.PENDING] },
        },
        select: { seatId: true },
        distinct: ['seatId'],
      });

      return {
        room: {
          id: room.id,
          theaterId: room.theaterId,
          name: room.name,
          screenType: room.screenType,
          status: room.status,
          rowsCount: room.rowsCount,
          colsCount: room.colsCount,
          totalSeats: room.totalSeats,
          cleaningBufferMinutes: room.cleaningBufferMinutes,
          theater: room.theater,
        },
        seats: room.seats,
        lockedSeatIds: ticketSeats.map((t) => t.seatId),
      };
    }

    for (const theater of this.fallbackTheaters) {
      const room = theater.rooms.find((r: any) => r.id === roomId);
      if (room) {
        assertTheaterScope(actor, theater.id, 'xem sơ đồ ghế phòng chiếu');
        const seats = this.getOrInitFallbackSeats(room);
        return {
          room: {
            ...room,
            theater: { id: theater.id, name: theater.name, city: theater.city },
          },
          seats,
          lockedSeatIds: [],
        };
      }
    }
    throw new NotFoundException('Không tìm thấy phòng chiếu.');
  }

  async updateRoomSeatMap(
    roomId: number,
    dto: UpdateRoomSeatMapDto,
    actor?: AuthenticatedUser,
  ) {
    const coordKeys = new Set<string>();
    for (const cell of dto.seats) {
      const key = `${cell.seatRow.trim().toUpperCase()}-${cell.seatNumber}`;
      if (coordKeys.has(key)) {
        throw new BadRequestException(`Tọa độ ghế bị trùng lặp: ${key}.`);
      }
      coordKeys.add(key);
    }

    const activeSeatCount = dto.seats.filter((s) => s.status !== SeatStatus.DISABLED).length;
    const distinctRows = new Set(dto.seats.map((s) => s.seatRow.trim().toUpperCase())).size;
    const maxCols = Math.max(...dto.seats.map((s) => s.seatNumber), 1);
    const rowsCount = dto.rowsCount ?? distinctRows;
    const colsCount = dto.colsCount ?? maxCols;

    if (this.prisma.isConnected()) {
      const room = await this.prisma.room.findUnique({
        where: { id: roomId },
        include: { seats: true },
      });
      if (!room) throw new NotFoundException('Không tìm thấy phòng chiếu.');
      assertTheaterScope(actor, room.theaterId, 'thiết kế sơ đồ ghế phòng chiếu');

      const existingByCoord = new Map(
        room.seats.map((s) => [`${s.seatRow.toUpperCase()}-${s.seatNumber}`, s]),
      );

      // Protect seats that already have tickets from being turned into DISABLED walkways
      const disabledCandidateIds = dto.seats
        .filter((cell) => cell.status === SeatStatus.DISABLED)
        .map((cell) => existingByCoord.get(`${cell.seatRow.trim().toUpperCase()}-${cell.seatNumber}`)?.id)
        .filter((id): id is number => Boolean(id));

      if (disabledCandidateIds.length > 0) {
        const ticketHit = await this.prisma.ticket.findFirst({
          where: {
            seatId: { in: disabledCandidateIds },
            status: { in: [TicketStatus.BOOKED, TicketStatus.CHECKED_IN, TicketStatus.PENDING] },
          },
          include: { seat: true },
        });
        if (ticketHit) {
          throw new BadRequestException(
            `Ghế ${ticketHit.seat.seatRow}${ticketHit.seat.seatNumber} đã có lịch sử vé đặt/đang giữ, không thể đặt DISABLED (chỉ có thể đặt MAINTENANCE).`,
          );
        }
      }

      const updatedResult = await this.prisma.$transaction(async (tx) => {
        for (const cell of dto.seats) {
          const row = cell.seatRow.trim().toUpperCase();
          const key = `${row}-${cell.seatNumber}`;
          const existing = existingByCoord.get(key);
          if (existing) {
            await tx.seat.update({
              where: { id: existing.id },
              data: {
                seatType: cell.seatType,
                status: cell.status,
                isAisleAfter: Boolean(cell.isAisleAfter),
                coupleGroupId: cell.coupleGroupId ?? null,
              },
            });
          } else {
            await tx.seat.create({
              data: {
                roomId,
                seatRow: row,
                seatNumber: cell.seatNumber,
                seatType: cell.seatType,
                status: cell.status,
                isAisleAfter: Boolean(cell.isAisleAfter),
                coupleGroupId: cell.coupleGroupId ?? null,
              },
            });
          }
        }

        const updatedRoom = await tx.room.update({
          where: { id: roomId },
          data: {
            totalSeats: activeSeatCount,
            rowsCount,
            colsCount,
          },
        });
        const seats = await tx.seat.findMany({
          where: { roomId },
          orderBy: [{ seatRow: 'asc' }, { seatNumber: 'asc' }],
        });
        return { room: updatedRoom, seats };
      });

      await this.auditService?.log({
        userId: actor?.id,
        action: 'UPDATE_ROOM_SEAT_MAP',
        resource: 'Room',
        resourceId: roomId,
        details: {
          rowsCount,
          colsCount,
          totalSeats: activeSeatCount,
          maintenanceCount: dto.seats.filter((s) => s.status === SeatStatus.MAINTENANCE).length,
          disabledCount: dto.seats.filter((s) => s.status === SeatStatus.DISABLED).length,
        },
      });

      return updatedResult;
    }

    for (const theater of this.fallbackTheaters) {
      const room = theater.rooms.find((r: any) => r.id === roomId);
      if (room) {
        assertTheaterScope(actor, theater.id, 'thiết kế sơ đồ ghế phòng chiếu');
        const currentSeats = this.getOrInitFallbackSeats(room);
        const currentMap = new Map(
          currentSeats.map((s) => [`${s.seatRow}-${s.seatNumber}`, s]),
        );

        const nextSeats = dto.seats.map((cell) => {
          const row = cell.seatRow.trim().toUpperCase();
          const prev = currentMap.get(`${row}-${cell.seatNumber}`);
          return {
            id: prev?.id ?? cell.id ?? this.nextFallbackSeatId++,
            roomId,
            seatRow: row,
            seatNumber: cell.seatNumber,
            seatType: cell.seatType,
            status: cell.status,
            isAisleAfter: Boolean(cell.isAisleAfter),
            coupleGroupId: cell.coupleGroupId ?? null,
          };
        });

        this.fallbackRoomSeats.set(roomId, nextSeats);
        room.totalSeats = activeSeatCount;
        room.rowsCount = rowsCount;
        room.colsCount = colsCount;
        room._count = { seats: nextSeats.length };

        await this.auditService?.log({
          userId: actor?.id,
          action: 'UPDATE_ROOM_SEAT_MAP',
          resource: 'Room',
          resourceId: roomId,
          details: { rowsCount, colsCount, totalSeats: activeSeatCount },
        });
        return { room, seats: nextSeats };
      }
    }

    throw new NotFoundException('Không tìm thấy phòng chiếu.');
  }
}
