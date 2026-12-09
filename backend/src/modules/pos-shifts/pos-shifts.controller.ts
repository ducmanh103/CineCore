import {
  Body,
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { PosShiftsService } from './pos-shifts.service';
import { ClosePosShiftDto, OpenPosShiftDto } from './dto/pos-shift.dto';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser, AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { RoleName, ShiftStatus } from '@prisma/client';

@ApiTags('POS Shifts')
@Controller('pos-shifts')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(RoleName.ADMIN, RoleName.THEATER_MANAGER, RoleName.STAFF)
@ApiBearerAuth()
export class PosShiftsController {
  constructor(private readonly posShiftsService: PosShiftsService) {}

  @Get('current')
  @ApiOperation({ summary: 'Lấy ca thu ngân POS đang mở của nhân viên hiện tại' })
  async getCurrent(@CurrentUser() user: AuthenticatedUser) {
    return this.posShiftsService.getCurrentShift(user);
  }

  @Post('open')
  @ApiOperation({ summary: 'Mở ca thu ngân POS mới với số tiền đầu ca' })
  async openShift(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: OpenPosShiftDto,
  ) {
    return this.posShiftsService.openShift(user, dto);
  }

  @Post(':id/close')
  @ApiOperation({ summary: 'Chốt ca thu ngân POS và tính chênh lệch két tiền mặt' })
  async closeShift(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: ClosePosShiftDto,
  ) {
    return this.posShiftsService.closeShift(id, user, dto);
  }

  @Get()
  @ApiOperation({ summary: 'Danh sách ca làm việc POS (phân quyền theo cụm rạp)' })
  @ApiQuery({ name: 'theaterId', required: false, type: Number })
  @ApiQuery({ name: 'status', required: false, enum: ShiftStatus })
  async listShifts(
    @CurrentUser() user: AuthenticatedUser,
    @Query('theaterId') theaterId?: number,
    @Query('status') status?: ShiftStatus,
  ) {
    return this.posShiftsService.listShifts(user, {
      theaterId: theaterId ? Number(theaterId) : undefined,
      status,
    });
  }
}
