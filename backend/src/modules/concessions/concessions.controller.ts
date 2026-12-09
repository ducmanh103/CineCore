import {
  Controller,
  Get,
  Post,
  Patch,
  Put,
  Delete,
  Body,
  Param,
  Query,
  ParseIntPipe,
  UseGuards,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth, ApiQuery } from '@nestjs/swagger';
import { ConcessionsService } from './concessions.service';
import {
  CreateConcessionItemDto,
  UpdateConcessionItemDto,
  UpdatePickupStatusDto,
  UpsertTheaterStockDto,
} from './dto/concessions.dto';
import { Public } from '../../common/decorators/public.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser, AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { ConcessionPickupStatus, RoleName } from '@prisma/client';

@ApiTags('Concessions')
@Controller('concessions')
export class ConcessionsController {
  constructor(private readonly concessionsService: ConcessionsService) {}

  @Public()
  @Get()
  @ApiOperation({ summary: 'Lấy danh sách combo bắp nước khả dụng theo cụm rạp' })
  @ApiQuery({ name: 'theaterId', required: false, type: Number })
  async findPublic(@Query('theaterId') theaterId?: number) {
    return this.concessionsService.findAvailableForTheater(
      theaterId ? Number(theaterId) : undefined,
    );
  }

  @Get('admin')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(RoleName.ADMIN, RoleName.THEATER_MANAGER, RoleName.STAFF)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Danh mục bắp nước và tồn kho theo cụm rạp (Admin/Staff)' })
  async getAdminCatalog(
    @Query('theaterId') theaterId: number | undefined,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    const resolvedTheaterId =
      user.role !== RoleName.ADMIN ? (user.theaterId ?? undefined) : (theaterId ? Number(theaterId) : undefined);
    return this.concessionsService.getAdminCatalog(resolvedTheaterId);
  }

  @Post()
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(RoleName.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Tạo sản phẩm/combo bắp nước mới (Admin)' })
  async create(
    @Body() dto: CreateConcessionItemDto,
    @CurrentUser() admin: AuthenticatedUser,
  ) {
    return this.concessionsService.createItem(dto, admin.id);
  }

  @Patch(':id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(RoleName.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Cập nhật sản phẩm bắp nước (Admin)' })
  async update(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateConcessionItemDto,
    @CurrentUser() admin: AuthenticatedUser,
  ) {
    return this.concessionsService.updateItem(id, dto, admin.id);
  }

  @Delete(':id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(RoleName.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Xóa hoặc ngừng kinh doanh sản phẩm bắp nước (Admin)' })
  async remove(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() admin: AuthenticatedUser,
  ) {
    return this.concessionsService.deleteItem(id, admin.id);
  }

  @Put('stock')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(RoleName.ADMIN, RoleName.THEATER_MANAGER, RoleName.STAFF)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Cập nhật tồn kho bắp nước tại cụm rạp (Admin/Staff)' })
  async upsertStock(
    @Body() dto: UpsertTheaterStockDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.concessionsService.upsertTheaterStock(dto, user);
  }

  @Get('pickup-queue')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(RoleName.ADMIN, RoleName.THEATER_MANAGER, RoleName.STAFF)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Hàng đợi giao bắp nước tại quầy (Admin/Staff)' })
  @ApiQuery({ name: 'theaterId', required: false, type: Number })
  @ApiQuery({ name: 'status', required: false, enum: ConcessionPickupStatus })
  async getPickupQueue(
    @CurrentUser() user: AuthenticatedUser,
    @Query('theaterId') theaterId?: number,
    @Query('status') status?: ConcessionPickupStatus,
  ) {
    return this.concessionsService.getPickupQueue(
      theaterId ? Number(theaterId) : undefined,
      status,
      user,
    );
  }

  @Patch('orders/:bookingCode/pickup-status')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(RoleName.ADMIN, RoleName.THEATER_MANAGER, RoleName.STAFF)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Cập nhật trạng thái chuẩn bị / đã giao bắp nước (Admin/Staff)' })
  async updatePickupStatus(
    @Param('bookingCode') bookingCode: string,
    @Body() dto: UpdatePickupStatusDto,
    @CurrentUser() staff: AuthenticatedUser,
  ) {
    return this.concessionsService.updateOrderPickupStatus(bookingCode, dto.status, staff);
  }
}
