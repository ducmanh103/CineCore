import { Controller, Post, Get, Body, Query, Req, Res, UseGuards } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { PaymentsService } from './payments.service';
import { CreateVnpayUrlDto } from './dto/payment.dto';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { Public } from '../../common/decorators/public.decorator';
import { CurrentUser, AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { Request, Response } from 'express';

@ApiTags('Payments')
@Controller('payments')
export class PaymentsController {
  constructor(private readonly paymentsService: PaymentsService) {}

  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @Post('create-vnpay-url')
  @ApiOperation({ summary: 'Tạo URL chuyển hướng thanh toán VNPay' })
  async createUrl(
    @Body() dto: CreateVnpayUrlDto,
    @CurrentUser() user: AuthenticatedUser,
    @Req() req: Request,
  ) {
    const forwarded = req.headers['x-forwarded-for'];
    const forwardedIp = Array.isArray(forwarded)
      ? forwarded[0]
      : typeof forwarded === 'string'
        ? forwarded.split(',')[0]
        : undefined;
    const ip = forwardedIp?.trim() || req.ip || req.socket?.remoteAddress || '127.0.0.1';
    return this.paymentsService.createVnpayUrl(dto.bookingCode, ip, user);
  }

  @Public()
  @Get('vnpay-return')
  @ApiOperation({ summary: 'Xác thực và cập nhật kết quả thanh toán từ VNPay Return URL' })
  async vnpayReturn(@Query() query: Record<string, string>) {
    return this.paymentsService.processVnpayReturn(query);
  }

  @Public()
  @Get('vnpay-ipn')
  @ApiOperation({ summary: 'VNPay IPN Server-to-Server Webhook (Chuẩn RspCode/Message)' })
  async vnpayIpn(
    @Query() query: Record<string, string>,
    @Res() res: Response,
  ) {
    const result = await this.paymentsService.processVnpayIpn(query);
    return res.status(200).json(result);
  }
}
