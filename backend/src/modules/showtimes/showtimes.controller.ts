import {
  Controller,
  Get,
  Post,
  Delete,
  Body,
  Param,
  ParseIntPipe,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiQuery, ApiBearerAuth } from '@nestjs/swagger';
import { ShowtimesService } from './showtimes.service';
import {
  BulkCreateShowtimeDto,
  CreateShowtimeDto,
  EmergencyCancelShowtimeDto,
} from './dto/showtime.dto';
import { Public } from '../../common/decorators/public.decorator';
import { CurrentUser, AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { RoleName } from '@prisma/client';
import { Request } from 'express';

@ApiTags('Showtimes')
@Controller('showtimes')
export class ShowtimesController {
  constructor(private readonly showtimesService: ShowtimesService) {}

  @Public()
  @Get()
  @ApiOperation({ summary: 'Lọc lịch chiếu theo phim, rạp hoặc ngày' })
  @ApiQuery({ name: 'movieId', type: Number, required: false })
  @ApiQuery({ name: 'theaterId', type: Number, required: false })
  @ApiQuery({ name: 'date', type: String, required: false, description: 'Định dạng YYYY-MM-DD' })
  @ApiQuery({ name: 'includeCancelled', type: Boolean, required: false })
  async findAll(
    @Query('movieId') movieId?: number,
    @Query('theaterId') theaterId?: number,
    @Query('date') date?: string,
    @Query('includeCancelled') includeCancelled?: string,
  ) {
    return this.showtimesService.findAll({
      movieId: movieId ? Number(movieId) : undefined,
      theaterId: theaterId ? Number(theaterId) : undefined,
      date,
      includeCancelled: includeCancelled === 'true',
    });
  }

  @Public()
  @Get(':id/seats')
  @ApiOperation({ summary: 'Lấy sơ đồ và trạng thái ghế thời gian thực của suất chiếu' })
  async getSeats(
    @Param('id', ParseIntPipe) id: number,
    @Req() req: Request,
  ) {
    const user = (req as any).user;
    return this.showtimesService.getShowtimeWithSeats(id, user?.id);
  }

  @Post('bulk')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(RoleName.ADMIN, RoleName.THEATER_MANAGER)
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Xếp lịch chiếu hàng loạt theo nhiều ngày x nhiều khung giờ (tự động chừa phút dọn rạp)',
  })
  async bulkCreate(
    @Body() dto: BulkCreateShowtimeDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.showtimesService.bulkCreateShowtimes(dto, user);
  }

  @Post()
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(RoleName.ADMIN, RoleName.THEATER_MANAGER, RoleName.STAFF)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Thêm suất chiếu mới và kiểm tra chống trùng giờ phòng chiếu (Admin/Manager/Staff)' })
  async create(
    @Body() dto: CreateShowtimeDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.showtimesService.createShowtime(dto, user);
  }

  @Post(':id/emergency-cancel')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(RoleName.ADMIN, RoleName.THEATER_MANAGER)
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Hủy suất chiếu khẩn cấp & tự động hoàn tiền/tồn kho/điểm + gửi email cho khách đã mua vé',
  })
  async emergencyCancel(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: EmergencyCancelShowtimeDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.showtimesService.emergencyCancelShowtime(id, dto, user);
  }

  @Delete(':id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(RoleName.ADMIN, RoleName.THEATER_MANAGER, RoleName.STAFF)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Xóa suất chiếu (Admin/Manager/Staff)' })
  async remove(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.showtimesService.deleteShowtime(id, user);
  }
}
