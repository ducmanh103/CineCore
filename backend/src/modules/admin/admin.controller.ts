import {
  Controller,
  Get,
  Patch,
  Param,
  ParseIntPipe,
  Body,
  UseGuards,
  Query,
  Res,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth, ApiQuery } from '@nestjs/swagger';
import { Response } from 'express';
import { AdminService } from './admin.service';
import { ProcessRefundDto, UpdateUserAssignmentDto, UpdateUserStatusDto } from './dto/admin.dto';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser, AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { RoleName } from '@prisma/client';

@ApiTags('Admin')
@Controller('admin')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(RoleName.ADMIN, RoleName.THEATER_MANAGER, RoleName.STAFF)
@ApiBearerAuth()
export class AdminController {
  constructor(private readonly adminService: AdminService) {}

  @Get('dashboard')
  @ApiOperation({ summary: 'Lấy các chỉ số KPI thống kê tổng quan hệ thống / theo cụm rạp' })
  @ApiQuery({ name: 'theaterId', required: false, type: Number })
  async getDashboard(
    @CurrentUser() user: AuthenticatedUser,
    @Query('theaterId') theaterId?: number,
  ) {
    return this.adminService.getDashboardKpis(
      user,
      theaterId ? Number(theaterId) : undefined,
    );
  }

  @Get('revenue')
  @ApiOperation({ summary: 'Báo cáo doanh thu đa chiều theo tháng, phim, rạp, khung giờ và ca POS' })
  @ApiQuery({ name: 'year', required: false, type: Number })
  @ApiQuery({ name: 'from', required: false, type: String })
  @ApiQuery({ name: 'to', required: false, type: String })
  @ApiQuery({ name: 'theaterId', required: false, type: Number })
  async getRevenue(
    @CurrentUser() user: AuthenticatedUser,
    @Query('year') year?: number,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('theaterId') theaterId?: number,
  ) {
    return this.adminService.getRevenueAnalytics(
      {
        year: year ? Number(year) : undefined,
        from,
        to,
        theaterId: theaterId ? Number(theaterId) : undefined,
      },
      user,
    );
  }

  @Get('occupancy')
  @ApiOperation({ summary: 'Phân tích tỷ lệ lấp đầy phòng chiếu và doanh thu trên mỗi ghế (RevPAS)' })
  @ApiQuery({ name: 'from', required: false, type: String })
  @ApiQuery({ name: 'to', required: false, type: String })
  @ApiQuery({ name: 'theaterId', required: false, type: Number })
  @ApiQuery({ name: 'movieId', required: false, type: Number })
  async getOccupancy(
    @CurrentUser() user: AuthenticatedUser,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('theaterId') theaterId?: number,
    @Query('movieId') movieId?: number,
  ) {
    return this.adminService.getOccupancyAnalytics(
      {
        from,
        to,
        theaterId: theaterId ? Number(theaterId) : undefined,
        movieId: movieId ? Number(movieId) : undefined,
      },
      user,
    );
  }

  @Get('reports/export')
  @Roles(RoleName.ADMIN, RoleName.THEATER_MANAGER)
  @ApiOperation({ summary: 'Xuất báo cáo doanh thu & vận hành ra CSV hoặc Excel (.xls)' })
  @ApiQuery({ name: 'format', required: false, enum: ['csv', 'excel'] })
  @ApiQuery({ name: 'section', required: false, enum: ['overview', 'movies', 'theaters', 'occupancy', 'shifts'] })
  @ApiQuery({ name: 'year', required: false, type: Number })
  @ApiQuery({ name: 'from', required: false, type: String })
  @ApiQuery({ name: 'to', required: false, type: String })
  @ApiQuery({ name: 'theaterId', required: false, type: Number })
  async exportReport(
    @CurrentUser() user: AuthenticatedUser,
    @Res() res: Response,
    @Query('format') format: 'csv' | 'excel' = 'csv',
    @Query('section') section: 'overview' | 'movies' | 'theaters' | 'occupancy' | 'shifts' = 'overview',
    @Query('year') year?: number,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('theaterId') theaterId?: number,
  ) {
    const file = await this.adminService.exportReport(
      {
        format,
        section,
        year: year ? Number(year) : undefined,
        from,
        to,
        theaterId: theaterId ? Number(theaterId) : undefined,
      },
      user,
    );
    res.setHeader('Content-Type', file.contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
    return res.send(file.content);
  }

  @Get('users')
  @Roles(RoleName.ADMIN)
  @ApiOperation({ summary: 'Quản lý danh sách người dùng' })
  async getUsers() {
    return this.adminService.getUsers();
  }

  @Patch('users/:id/status')
  @Roles(RoleName.ADMIN)
  @ApiOperation({ summary: 'Khóa / Mở khóa người dùng' })
  async updateStatus(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateUserStatusDto,
    @CurrentUser() admin: AuthenticatedUser,
  ) {
    return this.adminService.updateUserStatus(id, dto.status, admin?.id);
  }

  @Patch('users/:id/assignment')
  @Roles(RoleName.ADMIN)
  @ApiOperation({ summary: 'Phân công vai trò và cụm rạp phụ trách cho nhân sự (Admin Only)' })
  async updateAssignment(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateUserAssignmentDto,
    @CurrentUser() admin: AuthenticatedUser,
  ) {
    return this.adminService.updateUserAssignment(id, dto, admin.id);
  }

  @Get('audit-logs')
  @Roles(RoleName.ADMIN)
  @ApiOperation({ summary: 'Tra cứu nhật ký kiểm toán hệ thống (Admin Only)' })
  @ApiQuery({ name: 'action', required: false })
  @ApiQuery({ name: 'resource', required: false })
  @ApiQuery({ name: 'page', required: false, type: Number })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  async getAuditLogs(
    @Query('action') action?: string,
    @Query('resource') resource?: string,
    @Query('page') page?: number,
    @Query('limit') limit?: number,
  ) {
    return this.adminService.getAuditLogs({
      action,
      resource,
      page: page ? Number(page) : 1,
      limit: limit ? Number(limit) : 25,
    });
  }

  @Get('refunds')
  @Roles(RoleName.ADMIN)
  @ApiOperation({ summary: 'Danh sách yêu cầu hoàn tiền / giao dịch cần rà soát (Admin Only)' })
  async getRefunds() {
    return this.adminService.getRefundRequests();
  }

  @Patch('refunds/:id')
  @Roles(RoleName.ADMIN)
  @ApiOperation({ summary: 'Duyệt / Từ chối / Hoàn tất yêu cầu hoàn tiền (Admin Only)' })
  async processRefund(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: ProcessRefundDto,
    @CurrentUser() admin: AuthenticatedUser,
  ) {
    return this.adminService.processRefundRequest(id, dto.status, admin.id, dto.note);
  }
}
