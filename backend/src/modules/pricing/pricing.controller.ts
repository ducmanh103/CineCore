import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Body,
  Param,
  ParseIntPipe,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { PricingService } from './pricing.service';
import {
  CreateHolidayDto,
  CreatePricingRuleDto,
  PricingQuoteDto,
  UpdatePricingRuleDto,
} from './dto/pricing.dto';
import { Public } from '../../common/decorators/public.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser, AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { RoleName } from '@prisma/client';
import { Request } from 'express';

@ApiTags('Pricing')
@Controller('pricing')
export class PricingController {
  constructor(private readonly pricingService: PricingService) {}

  @Public()
  @Post('quote')
  @ApiOperation({ summary: 'Tính báo giá động chi tiết (Vé + Combo Bắp nước + Đổi điểm Loyalty)' })
  async quote(@Body() dto: PricingQuoteDto, @Req() req: Request) {
    const user = (req as any).user;
    return this.pricingService.calculateQuote(dto, user?.id);
  }

  @Get('rules')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(RoleName.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Danh sách quy tắc bảng giá động (Admin)' })
  async getRules() {
    return this.pricingService.getAllRules();
  }

  @Post('rules')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(RoleName.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Tạo quy tắc bảng giá động mới (Admin)' })
  async createRule(
    @Body() dto: CreatePricingRuleDto,
    @CurrentUser() admin: AuthenticatedUser,
  ) {
    return this.pricingService.createRule(dto, admin.id);
  }

  @Patch('rules/:id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(RoleName.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Cập nhật quy tắc bảng giá động (Admin)' })
  async updateRule(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdatePricingRuleDto,
    @CurrentUser() admin: AuthenticatedUser,
  ) {
    return this.pricingService.updateRule(id, dto, admin.id);
  }

  @Delete('rules/:id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(RoleName.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Xóa quy tắc bảng giá động (Admin)' })
  async deleteRule(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() admin: AuthenticatedUser,
  ) {
    return this.pricingService.deleteRule(id, admin.id);
  }

  @Get('holidays')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(RoleName.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Danh sách lịch ngày lễ áp dụng giá lễ (Admin)' })
  async getHolidays() {
    return this.pricingService.getHolidays();
  }

  @Post('holidays')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(RoleName.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Thêm ngày lễ mới (Admin)' })
  async createHoliday(
    @Body() dto: CreateHolidayDto,
    @CurrentUser() admin: AuthenticatedUser,
  ) {
    return this.pricingService.createHoliday(dto, admin.id);
  }

  @Delete('holidays/:id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(RoleName.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Xóa ngày lễ (Admin)' })
  async deleteHoliday(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() admin: AuthenticatedUser,
  ) {
    return this.pricingService.deleteHoliday(id, admin.id);
  }
}
