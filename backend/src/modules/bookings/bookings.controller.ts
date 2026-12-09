import {
  Controller,
  Post,
  Get,
  Body,
  Param,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth, ApiQuery } from '@nestjs/swagger';
import { BookingsService } from './bookings.service';
import {
  CancelBookingDto,
  CheckInTicketDto,
  CreateBookingDto,
  CreatePosBookingDto,
} from './dto/create-booking.dto';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser, AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { RoleName } from '@prisma/client';
import { Request } from 'express';

@ApiTags('Bookings')
@Controller('bookings')
@UseGuards(JwtAuthGuard)
@ApiBearerAuth()
export class BookingsController {
  constructor(private readonly bookingsService: BookingsService) {}

  private extractMeta(req: Request) {
    return {
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
    };
  }

  @Post()
  @ApiOperation({
    summary:
      'Tạo đơn đặt vé Online (Khóa ghế 6 phút tại Checkout, kiểm tra 3 luật ghế lẻ, 1 User = 1 Pending)',
  })
  async create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateBookingDto,
    @Req() req: Request,
  ) {
    return this.bookingsService.createBooking(user.id, dto, this.extractMeta(req));
  }

  @Post('pos')
  @UseGuards(RolesGuard)
  @Roles(RoleName.ADMIN, RoleName.THEATER_MANAGER, RoleName.STAFF)
  @ApiOperation({
    summary:
      'Bán vé tại quầy POS (Admin/Staff — được phép bỏ qua luật ghế lẻ để bán vét ghế đơn)',
  })
  async createPos(
    @CurrentUser() staff: AuthenticatedUser,
    @Body() dto: CreatePosBookingDto,
    @Req() req: Request,
  ) {
    return this.bookingsService.createPosBooking(staff, dto, this.extractMeta(req));
  }

  @Get('my-tickets')
  @ApiOperation({ summary: 'Lấy lịch sử và danh sách vé của người dùng hiện tại' })
  async getMyTickets(@CurrentUser() user: AuthenticatedUser) {
    return this.bookingsService.getUserTickets(user.id);
  }

  @Post(':bookingCode/cancel-hold')
  @ApiOperation({ summary: 'Hủy đơn giữ chỗ đang PENDING để trả ghế ngay lập tức' })
  async cancelPendingHold(
    @CurrentUser() user: AuthenticatedUser,
    @Param('bookingCode') bookingCode: string,
    @Req() req: Request,
  ) {
    return this.bookingsService.cancelPendingHold(user.id, bookingCode, this.extractMeta(req));
  }

  @Post(':bookingCode/cancel')
  @ApiOperation({ summary: 'Hủy vé đã thanh toán trước giờ chiếu và tạo yêu cầu hoàn tiền' })
  async cancelPaidBooking(
    @CurrentUser() user: AuthenticatedUser,
    @Param('bookingCode') bookingCode: string,
    @Body() dto: CancelBookingDto,
    @Req() req: Request,
  ) {
    return this.bookingsService.cancelPaidBooking(
      user.id,
      user.role,
      bookingCode,
      dto,
      this.extractMeta(req),
    );
  }

  @Post(':bookingCode/resend-email')
  @ApiOperation({ summary: 'Gửi lại vé điện tử QR về Gmail người dùng' })
  async resendEmail(
    @CurrentUser() user: AuthenticatedUser,
    @Param('bookingCode') bookingCode: string,
  ) {
    return this.bookingsService.resendTicketEmail(user.id, bookingCode);
  }

  @Get('verify-qr')
  @UseGuards(RolesGuard)
  @Roles(RoleName.ADMIN, RoleName.THEATER_MANAGER, RoleName.STAFF)
  @ApiOperation({ summary: 'Kiểm tra tính hợp lệ của mã QR soát vé tại cổng rạp (Admin/Staff)' })
  @ApiQuery({ name: 'qrToken', required: false })
  @ApiQuery({ name: 'bookingCode', required: false })
  @ApiQuery({ name: 'ticketId', required: false, type: Number })
  async verifyQr(
    @CurrentUser() staff: AuthenticatedUser,
    @Query('qrToken') qrToken?: string,
    @Query('bookingCode') bookingCode?: string,
    @Query('ticketId') ticketId?: number,
  ) {
    return this.bookingsService.verifyQrTicket(
      {
        qrToken,
        bookingCode,
        ticketId: ticketId ? Number(ticketId) : undefined,
      },
      staff,
    );
  }

  @Post('check-in')
  @UseGuards(RolesGuard)
  @Roles(RoleName.ADMIN, RoleName.THEATER_MANAGER, RoleName.STAFF)
  @ApiOperation({ summary: 'Xác nhận soát vé vào phòng chiếu (Admin/Staff)' })
  async checkIn(
    @CurrentUser() staff: AuthenticatedUser,
    @Body() dto: CheckInTicketDto,
    @Req() req: Request,
  ) {
    return this.bookingsService.checkInTicket(staff, dto, this.extractMeta(req));
  }
}
