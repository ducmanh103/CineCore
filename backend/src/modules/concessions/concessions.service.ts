import {
  Injectable,
  BadRequestException,
  ConflictException,
  NotFoundException,
  Optional,
  Logger,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { PiiCryptoService } from '../../common/crypto/pii-crypto.service';
import { AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { assertTheaterScope } from '../../common/utils/theater-scope.util';
import { ConcessionCategory, ConcessionPickupStatus, RoleName } from '@prisma/client';
import {
  CreateConcessionItemDto,
  UpdateConcessionItemDto,
  UpsertTheaterStockDto,
} from './dto/concessions.dto';
import { FALLBACK_THEATERS } from '../../common/constants/fallback-catalogue.constant';

export interface PricedConcessionLine {
  itemId: number;
  itemName: string;
  quantity: number;
  unitPrice: number;
  totalPrice: number;
}

@Injectable()
export class ConcessionsService {
  private readonly logger = new Logger(ConcessionsService.name);

  private readonly fallbackItems: Array<{
    id: number;
    name: string;
    slug: string;
    description: string;
    category: ConcessionCategory;
    imageUrl: string | null;
    price: number;
    isActive: boolean;
    sortOrder: number;
  }> = [
    {
      id: 1,
      name: 'Combo Solo Điện Ảnh',
      slug: 'combo-solo-dien-anh',
      description: '01 Bắp Rang Bơ Lớn (Ngọt/Mặn) + 01 Nước Ngọt Cỡ Lớn 32oz',
      category: ConcessionCategory.COMBO,
      imageUrl: null,
      price: 79000,
      isActive: true,
      sortOrder: 1,
    },
    {
      id: 2,
      name: 'Combo Couple Ngọt Ngào',
      slug: 'combo-couple-ngot-ngao',
      description: '01 Bắp Caramel Phô Mai Lớn + 02 Nước Ngọt Cỡ Lớn 32oz',
      category: ConcessionCategory.COMBO,
      imageUrl: null,
      price: 109000,
      isActive: true,
      sortOrder: 2,
    },
    {
      id: 3,
      name: 'Combo Gia Đình & Nhóm Bạn',
      slug: 'combo-gia-dinh-nhom-ban',
      description: '02 Bắp Lớn Mix 2 Vị + 04 Nước Ngọt 32oz + 01 Snack Khoai Tây',
      category: ConcessionCategory.COMBO,
      imageUrl: null,
      price: 189000,
      isActive: true,
      sortOrder: 3,
    },
    {
      id: 4,
      name: 'Nước Ngọt Coca-Cola / Sprite Lớn 32oz',
      slug: 'nuoc-ngot-lon-32oz',
      description: '01 Ly nước ngọt mát lạnh cỡ lớn 32oz',
      category: ConcessionCategory.DRINK,
      imageUrl: null,
      price: 35000,
      isActive: true,
      sortOrder: 4,
    },
  ];

  // Key: `${theaterId}:${itemId}`
  private readonly fallbackStocks = new Map<
    string,
    { theaterId: number; itemId: number; stockQuantity: number; isAvailable: boolean }
  >();

  // Fallback pickup orders registered by BookingsService
  private readonly fallbackPickupOrders = new Map<string, any>();

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly auditService?: AuditService,
    @Optional() private readonly piiCrypto?: PiiCryptoService,
  ) {
    for (const th of FALLBACK_THEATERS) {
      for (const item of this.fallbackItems) {
        this.fallbackStocks.set(`${th.id}:${item.id}`, {
          theaterId: th.id,
          itemId: item.id,
          stockQuantity: 100,
          isAvailable: true,
        });
      }
    }
  }

  private slugify(text: string): string {
    return text
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9\s-]/g, '')
      .replace(/[\s_-]+/g, '-')
      .replace(/^-+|-+$/g, '');
  }

  private getFallbackStock(theaterId: number, itemId: number) {
    const key = `${theaterId}:${itemId}`;
    let entry = this.fallbackStocks.get(key);
    if (!entry) {
      entry = { theaterId, itemId, stockQuantity: 100, isAvailable: true };
      this.fallbackStocks.set(key, entry);
    }
    return entry;
  }

  async findAvailableForTheater(theaterId?: number) {
    if (this.prisma.isConnected()) {
      try {
        const items = await this.prisma.concessionItem.findMany({
          where: { isActive: true },
          include: theaterId
            ? {
                stocks: {
                  where: { theaterId },
                },
              }
            : undefined,
          orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
        });

        return items.map((item: any) => {
          const stock = theaterId ? item.stocks?.[0] : null;
          return {
            id: item.id,
            name: item.name,
            slug: item.slug,
            description: item.description,
            category: item.category,
            imageUrl: item.imageUrl,
            price: Number(item.price),
            isActive: item.isActive,
            sortOrder: item.sortOrder,
            stockQuantity: stock ? stock.stockQuantity : 100,
            isAvailable: stock ? stock.isAvailable && stock.stockQuantity > 0 : true,
          };
        });
      } catch (err: any) {
        this.logger.warn(`Lỗi truy vấn concessions từ DB: ${err.message}`);
      }
    }

    return this.fallbackItems
      .filter((i) => i.isActive)
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .map((item) => {
        const stock = theaterId ? this.getFallbackStock(theaterId, item.id) : null;
        return {
          ...item,
          stockQuantity: stock ? stock.stockQuantity : 100,
          isAvailable: stock ? stock.isAvailable && stock.stockQuantity > 0 : true,
        };
      });
  }

  async getAdminCatalog(theaterId?: number) {
    if (this.prisma.isConnected()) {
      try {
        const [items, theaters] = await Promise.all([
          this.prisma.concessionItem.findMany({
            include: { stocks: true },
            orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
          }),
          this.prisma.theater.findMany({
            select: { id: true, name: true },
            orderBy: { id: 'asc' },
          }),
        ]);
        return {
          items: items.map((i) => ({
            ...i,
            price: Number(i.price),
          })),
          theaters,
          selectedTheaterId: theaterId || theaters[0]?.id || 1,
        };
      } catch {}
    }

    return {
      items: this.fallbackItems.map((item) => ({
        ...item,
        stocks: FALLBACK_THEATERS.map((th) => this.getFallbackStock(th.id, item.id)),
      })),
      theaters: FALLBACK_THEATERS.map((t) => ({ id: t.id, name: t.name })),
      selectedTheaterId: theaterId || FALLBACK_THEATERS[0].id,
    };
  }

  async createItem(dto: CreateConcessionItemDto, actorUserId?: number) {
    const slug = `${this.slugify(dto.name)}-${Date.now().toString().slice(-4)}`;
    if (this.prisma.isConnected()) {
      const created = await this.prisma.concessionItem.create({
        data: {
          name: dto.name,
          slug,
          description: dto.description || null,
          category: dto.category,
          imageUrl: dto.imageUrl || null,
          price: dto.price,
          isActive: dto.isActive ?? true,
          sortOrder: dto.sortOrder ?? 0,
        },
      });
      const theaters = await this.prisma.theater.findMany({ select: { id: true } });
      await Promise.all(
        theaters.map((th) =>
          this.prisma.theaterConcessionStock.upsert({
            where: { theaterId_itemId: { theaterId: th.id, itemId: created.id } },
            update: {},
            create: {
              theaterId: th.id,
              itemId: created.id,
              stockQuantity: 100,
              isAvailable: true,
            },
          }),
        ),
      );
      await this.auditService?.log({
        userId: actorUserId,
        action: 'CREATE_CONCESSION_ITEM',
        resource: 'ConcessionItem',
        resourceId: created.id,
        details: { name: created.name, price: Number(created.price) },
      });
      return { ...created, price: Number(created.price) };
    }

    const newItem = {
      id: this.fallbackItems.length + 1,
      name: dto.name,
      slug,
      description: dto.description || '',
      category: dto.category,
      imageUrl: dto.imageUrl || null,
      price: Number(dto.price),
      isActive: dto.isActive ?? true,
      sortOrder: dto.sortOrder ?? 0,
    };
    this.fallbackItems.push(newItem);
    await this.auditService?.log({
      userId: actorUserId,
      action: 'CREATE_CONCESSION_ITEM',
      resource: 'ConcessionItem',
      resourceId: newItem.id,
      details: { name: newItem.name, price: newItem.price },
    });
    return newItem;
  }

  async updateItem(id: number, dto: UpdateConcessionItemDto, actorUserId?: number) {
    if (this.prisma.isConnected()) {
      const existing = await this.prisma.concessionItem.findUnique({ where: { id } });
      if (!existing) throw new NotFoundException('Không tìm thấy sản phẩm bắp nước.');
      const updated = await this.prisma.concessionItem.update({
        where: { id },
        data: {
          name: dto.name ?? existing.name,
          description: dto.description !== undefined ? dto.description : existing.description,
          category: dto.category ?? existing.category,
          imageUrl: dto.imageUrl !== undefined ? dto.imageUrl : existing.imageUrl,
          price: dto.price !== undefined ? dto.price : existing.price,
          isActive: dto.isActive !== undefined ? dto.isActive : existing.isActive,
          sortOrder: dto.sortOrder !== undefined ? dto.sortOrder : existing.sortOrder,
        },
      });
      await this.auditService?.log({
        userId: actorUserId,
        action: 'UPDATE_CONCESSION_ITEM',
        resource: 'ConcessionItem',
        resourceId: id,
        details: dto as any,
      });
      return { ...updated, price: Number(updated.price) };
    }

    const item = this.fallbackItems.find((i) => i.id === id);
    if (!item) throw new NotFoundException('Không tìm thấy sản phẩm bắp nước.');
    Object.assign(item, dto);
    await this.auditService?.log({
      userId: actorUserId,
      action: 'UPDATE_CONCESSION_ITEM',
      resource: 'ConcessionItem',
      resourceId: id,
      details: dto as any,
    });
    return item;
  }

  async deleteItem(id: number, actorUserId?: number) {
    if (this.prisma.isConnected()) {
      const existing = await this.prisma.concessionItem.findUnique({ where: { id } });
      if (!existing) throw new NotFoundException('Không tìm thấy sản phẩm bắp nước.');
      const usedCount = await this.prisma.orderConcessionItem.count({ where: { itemId: id } });
      if (usedCount > 0) {
        await this.prisma.concessionItem.update({
          where: { id },
          data: { isActive: false },
        });
        await this.auditService?.log({
          userId: actorUserId,
          action: 'DEACTIVATE_CONCESSION_ITEM',
          resource: 'ConcessionItem',
          resourceId: id,
        });
        return { message: 'Sản phẩm đã phát sinh đơn nên được chuyển sang ngừng kinh doanh.' };
      }
      await this.prisma.concessionItem.delete({ where: { id } });
      await this.auditService?.log({
        userId: actorUserId,
        action: 'DELETE_CONCESSION_ITEM',
        resource: 'ConcessionItem',
        resourceId: id,
      });
      return { message: 'Đã xóa sản phẩm bắp nước.' };
    }

    const idx = this.fallbackItems.findIndex((i) => i.id === id);
    if (idx === -1) throw new NotFoundException('Không tìm thấy sản phẩm bắp nước.');
    this.fallbackItems.splice(idx, 1);
    return { message: 'Đã xóa sản phẩm bắp nước.' };
  }

  async upsertTheaterStock(
    dto: UpsertTheaterStockDto,
    actorOrId?: number | AuthenticatedUser,
  ) {
    const actorUserId = typeof actorOrId === 'number' ? actorOrId : actorOrId?.id;
    if (typeof actorOrId === 'object' && actorOrId) {
      assertTheaterScope(actorOrId, dto.theaterId, 'cập nhật tồn kho bắp nước');
    }
    const isAvailable = dto.isAvailable ?? dto.stockQuantity > 0;
    if (this.prisma.isConnected()) {
      const stock = await this.prisma.theaterConcessionStock.upsert({
        where: {
          theaterId_itemId: { theaterId: dto.theaterId, itemId: dto.itemId },
        },
        update: {
          stockQuantity: dto.stockQuantity,
          isAvailable,
        },
        create: {
          theaterId: dto.theaterId,
          itemId: dto.itemId,
          stockQuantity: dto.stockQuantity,
          isAvailable,
        },
      });
      await this.auditService?.log({
        userId: actorUserId,
        action: 'UPDATE_CONCESSION_STOCK',
        resource: 'TheaterConcessionStock',
        resourceId: `${dto.theaterId}:${dto.itemId}`,
        details: { stockQuantity: dto.stockQuantity, isAvailable },
      });
      return stock;
    }

    const entry = {
      theaterId: dto.theaterId,
      itemId: dto.itemId,
      stockQuantity: dto.stockQuantity,
      isAvailable,
    };
    this.fallbackStocks.set(`${dto.theaterId}:${dto.itemId}`, entry);
    await this.auditService?.log({
      userId: actorUserId,
      action: 'UPDATE_CONCESSION_STOCK',
      resource: 'TheaterConcessionStock',
      resourceId: `${dto.theaterId}:${dto.itemId}`,
      details: { stockQuantity: dto.stockQuantity, isAvailable },
    });
    return entry;
  }

  /**
   * Kiểm tra và tính giá danh sách combo bắp nước cho 1 cụm rạp
   */
  async validateAndPriceItems(
    theaterId: number,
    rawItems: Array<{ itemId: number; quantity: number }>,
  ): Promise<{ lines: PricedConcessionLine[]; concessionSubtotal: number }> {
    if (!rawItems?.length) {
      return { lines: [], concessionSubtotal: 0 };
    }

    // Gộp trùng itemId nếu client gửi trùng
    const mergedMap = new Map<number, number>();
    for (const row of rawItems) {
      const id = Number(row.itemId);
      const qty = Number(row.quantity);
      if (!Number.isInteger(id) || id <= 0 || !Number.isInteger(qty) || qty <= 0) {
        throw new BadRequestException('Thông tin số lượng sản phẩm bắp nước không hợp lệ.');
      }
      const nextQty = (mergedMap.get(id) || 0) + qty;
      if (nextQty > 10) {
        throw new BadRequestException('Mỗi loại combo/sản phẩm chỉ được đặt tối đa 10 phần/đơn.');
      }
      mergedMap.set(id, nextQty);
    }

    const itemIds = Array.from(mergedMap.keys());
    const lines: PricedConcessionLine[] = [];
    let concessionSubtotal = 0;

    if (this.prisma.isConnected()) {
      const items = await this.prisma.concessionItem.findMany({
        where: { id: { in: itemIds }, isActive: true },
        include: { stocks: { where: { theaterId } } },
      });
      const itemMap = new Map(items.map((i) => [i.id, i]));

      for (const [itemId, quantity] of mergedMap) {
        const item = itemMap.get(itemId);
        if (!item) {
          throw new BadRequestException(`Sản phẩm bắp nước #${itemId} không tồn tại hoặc đã ngừng bán.`);
        }
        const stock = item.stocks[0];
        if (stock && (!stock.isAvailable || stock.stockQuantity < quantity)) {
          throw new ConflictException(
            `Sản phẩm "${item.name}" tại rạp hiện chỉ còn ${stock.isAvailable ? stock.stockQuantity : 0} phần.`,
          );
        }
        const unitPrice = Number(item.price);
        const totalPrice = unitPrice * quantity;
        concessionSubtotal += totalPrice;
        lines.push({
          itemId,
          itemName: item.name,
          quantity,
          unitPrice,
          totalPrice,
        });
      }
      return { lines, concessionSubtotal };
    }

    for (const [itemId, quantity] of mergedMap) {
      const item = this.fallbackItems.find((i) => i.id === itemId && i.isActive);
      if (!item) {
        throw new BadRequestException(`Sản phẩm bắp nước #${itemId} không tồn tại.`);
      }
      const stock = this.getFallbackStock(theaterId, itemId);
      if (!stock.isAvailable || stock.stockQuantity < quantity) {
        throw new ConflictException(
          `Sản phẩm "${item.name}" tại rạp hiện chỉ còn ${stock.isAvailable ? stock.stockQuantity : 0} phần.`,
        );
      }
      const unitPrice = Number(item.price);
      const totalPrice = unitPrice * quantity;
      concessionSubtotal += totalPrice;
      lines.push({
        itemId,
        itemName: item.name,
        quantity,
        unitPrice,
        totalPrice,
      });
    }

    return { lines, concessionSubtotal };
  }

  /**
   * Trừ tồn kho nguyên tử trong PostgreSQL Transaction
   */
  async reserveStockInTx(tx: any, theaterId: number, lines: PricedConcessionLine[]): Promise<void> {
    for (const line of lines) {
      await tx.theaterConcessionStock.upsert({
        where: { theaterId_itemId: { theaterId, itemId: line.itemId } },
        update: {},
        create: {
          theaterId,
          itemId: line.itemId,
          stockQuantity: 100,
          isAvailable: true,
        },
      });

      const updated = await tx.theaterConcessionStock.updateMany({
        where: {
          theaterId,
          itemId: line.itemId,
          isAvailable: true,
          stockQuantity: { gte: line.quantity },
        },
        data: {
          stockQuantity: { decrement: line.quantity },
        },
      });

      if (updated.count === 0) {
        throw new ConflictException(
          `Sản phẩm "${line.itemName}" vừa hết hàng tại rạp. Vui lòng điều chỉnh lại.`,
        );
      }
    }
  }

  /**
   * Trừ tồn kho trên Fallback memory (có rollback nếu 1 món không đủ)
   */
  reserveFallbackStock(theaterId: number, lines: PricedConcessionLine[]): void {
    const deducted: PricedConcessionLine[] = [];
    for (const line of lines) {
      const stock = this.getFallbackStock(theaterId, line.itemId);
      if (!stock.isAvailable || stock.stockQuantity < line.quantity) {
        this.restoreFallbackStock(theaterId, deducted);
        throw new ConflictException(
          `Sản phẩm "${line.itemName}" tại rạp hiện chỉ còn ${stock.isAvailable ? stock.stockQuantity : 0} phần.`,
        );
      }
      stock.stockQuantity -= line.quantity;
      deducted.push(line);
    }
  }

  async restoreStock(
    theaterId: number,
    lines: Array<{ itemId: number; quantity: number }>,
    tx?: any,
  ): Promise<void> {
    if (!lines.length) return;
    if (!this.prisma.isConnected()) {
      this.restoreFallbackStock(theaterId, lines);
      return;
    }
    const client = tx || this.prisma;
    for (const line of lines) {
      await client.theaterConcessionStock.updateMany({
        where: { theaterId, itemId: line.itemId },
        data: { stockQuantity: { increment: line.quantity } },
      });
    }
  }

  restoreFallbackStock(
    theaterId: number,
    lines: Array<{ itemId: number; quantity: number }>,
  ): void {
    for (const line of lines) {
      const stock = this.getFallbackStock(theaterId, line.itemId);
      stock.stockQuantity += line.quantity;
    }
  }

  registerFallbackPickupOrder(order: any): void {
    if (order?.concessionItems?.length) {
      this.fallbackPickupOrders.set(order.bookingCode, order);
    }
  }

  syncFallbackPickupStatus(bookingCode: string, status: ConcessionPickupStatus): void {
    const ord = this.fallbackPickupOrders.get(bookingCode);
    if (ord) {
      ord.concessionPickupStatus = status;
      for (const ci of ord.concessionItems || []) {
        ci.pickupStatus = status;
      }
    }
  }

  async getPickupQueue(
    theaterId?: number,
    status?: ConcessionPickupStatus,
    actor?: AuthenticatedUser,
  ) {
    let resolvedTheaterId = theaterId;
    if (actor && actor.role !== RoleName.ADMIN) {
      assertTheaterScope(actor, theaterId ?? actor.theaterId, 'xem hàng đợi bắp nước');
      resolvedTheaterId = actor.theaterId ?? undefined;
    }

    if (this.prisma.isConnected()) {
      try {
        const where: any = {
          status: 'PAID',
          concessionPickupStatus: status
            ? status
            : {
                in: [
                  ConcessionPickupStatus.PENDING,
                  ConcessionPickupStatus.PREPARING,
                  ConcessionPickupStatus.PICKED_UP,
                ],
              },
        };
        if (resolvedTheaterId) {
          where.showtime = { room: { theaterId: resolvedTheaterId } };
        }

        const orders = await this.prisma.order.findMany({
          where,
          include: {
            user: { select: { id: true, username: true, fullName: true } },
            showtime: {
              include: {
                movie: { select: { id: true, title: true } },
                room: { include: { theater: true } },
              },
            },
            concessionItems: true,
          },
          orderBy: [{ concessionPickupStatus: 'asc' }, { showtime: { startTime: 'asc' } }],
          take: 100,
        });

        return orders.map((o) => ({
          id: o.id,
          bookingCode: o.bookingCode,
          channel: o.channel,
          concessionPickupStatus: o.concessionPickupStatus,
          concessionSubtotal: Number(o.concessionSubtotal),
          customerName: o.user?.fullName
            ? this.piiCrypto?.decrypt(o.user.fullName) || o.user.username
            : 'Khách hàng',
          movieTitle: o.showtime.movie.title,
          theaterId: o.showtime.room.theater.id,
          theaterName: o.showtime.room.theater.name,
          roomName: o.showtime.room.name,
          startTime: o.showtime.startTime,
          items: o.concessionItems.map((ci) => ({
            id: ci.id,
            itemId: ci.itemId,
            itemName: ci.itemName,
            quantity: ci.quantity,
            unitPrice: Number(ci.unitPrice),
            totalPrice: Number(ci.totalPrice),
            pickupStatus: ci.pickupStatus,
            pickedUpAt: ci.pickedUpAt,
          })),
        }));
      } catch (err: any) {
        this.logger.warn(`Lỗi lấy hàng đợi bắp nước: ${err.message}`);
      }
    }

    return Array.from(this.fallbackPickupOrders.values())
      .filter((o) => {
        if (o.status !== 'PAID') return false;
        if (
          ![
            ConcessionPickupStatus.PENDING,
            ConcessionPickupStatus.PREPARING,
            ConcessionPickupStatus.PICKED_UP,
          ].includes(o.concessionPickupStatus)
        ) {
          return false;
        }
        if (status && o.concessionPickupStatus !== status) return false;
        if (resolvedTheaterId && o.theaterId && o.theaterId !== resolvedTheaterId) return false;
        return true;
      })
      .map((o) => ({
        id: o.id,
        bookingCode: o.bookingCode,
        channel: o.channel,
        concessionPickupStatus: o.concessionPickupStatus,
        concessionSubtotal: Number(o.concessionSubtotal || 0),
        customerName: o.customerName || 'Khách hàng',
        movieTitle: o.movieTitle,
        theaterId: o.theaterId || 1,
        theaterName: o.theaterName,
        roomName: o.roomName,
        startTime: o.startTime,
        items: o.concessionItems || [],
      }));
  }

  async updateOrderPickupStatus(
    bookingCode: string,
    status: ConcessionPickupStatus,
    staffOrId: number | AuthenticatedUser,
  ) {
    const staffId = typeof staffOrId === 'number' ? staffOrId : staffOrId.id;
    const actor = typeof staffOrId === 'object' ? staffOrId : undefined;
    const allowed: ConcessionPickupStatus[] = [
      ConcessionPickupStatus.PENDING,
      ConcessionPickupStatus.PREPARING,
      ConcessionPickupStatus.PICKED_UP,
    ];
    if (!allowed.includes(status)) {
      throw new BadRequestException('Trạng thái giao nhận bắp nước không hợp lệ.');
    }

    const now = new Date();
    if (this.prisma.isConnected()) {
      const order = await this.prisma.order.findUnique({
        where: { bookingCode },
        include: {
          concessionItems: true,
          showtime: { include: { room: { select: { theaterId: true } } } },
        },
      });
      if (!order) throw new NotFoundException('Không tìm thấy đơn đặt vé.');
      if (actor) {
        assertTheaterScope(
          actor,
          order.showtime?.room?.theaterId,
          'cập nhật giao bắp nước tại quầy',
        );
      }
      if (!order.concessionItems.length) {
        throw new BadRequestException('Đơn hàng này không có sản phẩm bắp nước.');
      }

      await this.prisma.$transaction([
        this.prisma.order.update({
          where: { id: order.id },
          data: { concessionPickupStatus: status },
        }),
        this.prisma.orderConcessionItem.updateMany({
          where: { orderId: order.id },
          data: {
            pickupStatus: status,
            pickedUpAt: status === ConcessionPickupStatus.PICKED_UP ? now : null,
            pickedUpBy: status === ConcessionPickupStatus.PICKED_UP ? staffId : null,
          },
        }),
      ]);

      await this.auditService?.log({
        userId: staffId,
        action: 'CONCESSION_PICKUP_UPDATE',
        resource: 'Order',
        resourceId: bookingCode,
        details: { status },
      });

      return { bookingCode, concessionPickupStatus: status };
    }

    const ord = this.fallbackPickupOrders.get(bookingCode);
    if (!ord) throw new NotFoundException('Không tìm thấy đơn bắp nước.');
    if (actor) {
      assertTheaterScope(actor, ord.theaterId, 'cập nhật giao bắp nước tại quầy');
    }
    ord.concessionPickupStatus = status;
    for (const ci of ord.concessionItems || []) {
      ci.pickupStatus = status;
      if (status === ConcessionPickupStatus.PICKED_UP) {
        ci.pickedUpAt = now;
        ci.pickedUpBy = staffId;
      }
    }
    await this.auditService?.log({
      userId: staffId,
      action: 'CONCESSION_PICKUP_UPDATE',
      resource: 'Order',
      resourceId: bookingCode,
      details: { status },
    });
    return { bookingCode, concessionPickupStatus: status };
  }
}
