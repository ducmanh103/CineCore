import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationChannel, NotificationStatus } from '@prisma/client';
import * as nodemailer from 'nodemailer';
import * as QRCode from 'qrcode';

export interface TicketEmailItem {
  id: number;
  seatLabel: string;
  seatType: string;
  price: number;
  qrToken: string;
}

export interface ConcessionEmailItem {
  itemName: string;
  quantity: number;
  totalPrice: number;
}

export interface SendOrderTicketsEmailPayload {
  orderId?: number | null;
  userId?: number | null;
  bookingCode: string;
  recipientEmail: string;
  customerName: string;
  movieTitle: string;
  ageRating?: string;
  theaterName: string;
  theaterAddress?: string;
  roomName: string;
  startTime: Date | string;
  totalAmount: number;
  pointsDiscount?: number;
  concessions?: ConcessionEmailItem[];
  tickets: TicketEmailItem[];
  forceResend?: boolean;
}

export interface SendCancellationEmailPayload {
  orderId?: number | null;
  userId?: number | null;
  bookingCode: string;
  recipientEmail: string;
  customerName: string;
  movieTitle: string;
  reason?: string;
  refundAmount?: number;
}

@Injectable()
export class EmailService {
  private readonly logger = new Logger(EmailService.name);
  private transporter: nodemailer.Transporter | null = null;
  private readonly smtpUser: string;
  private readonly smtpPass: string;
  private readonly mailFrom: string;

  constructor(
    private readonly configService: ConfigService,
    private readonly prisma: PrismaService,
  ) {
    const host = this.configService.get<string>('SMTP_HOST') || 'smtp.gmail.com';
    const port = Number(this.configService.get<number>('SMTP_PORT') || 587);
    this.smtpUser = this.configService.get<string>('SMTP_USER') || '';
    this.smtpPass = this.configService.get<string>('SMTP_PASS') || '';
    this.mailFrom =
      this.configService.get<string>('MAIL_FROM') ||
      (this.smtpUser ? `CineCore Cinema <${this.smtpUser}>` : 'CineCore Cinema <no-reply@cinecore.vn>');

    if (this.smtpUser && this.smtpPass) {
      this.transporter = nodemailer.createTransport({
        host,
        port,
        secure: port === 465,
        auth: {
          user: this.smtpUser,
          pass: this.smtpPass,
        },
      });
    }
  }

  private maskEmail(email: string): string {
    const parts = email.split('@');
    if (parts.length !== 2) return '***';
    const local = parts[0];
    const prefix = local.length > 2 ? local.slice(0, 2) : local.slice(0, 1);
    return `${prefix}***@${parts[1]}`;
  }

  private formatVnDateTime(value: Date | string): string {
    const date = new Date(value);
    return new Intl.DateTimeFormat('vi-VN', {
      timeZone: 'Asia/Ho_Chi_Minh',
      hour: '2-digit',
      minute: '2-digit',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    }).format(date);
  }

  private escapeHtml(str: string): string {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  private async writeNotificationLog(params: {
    orderId?: number | null;
    userId?: number | null;
    type: string;
    status: NotificationStatus;
    errorMessage?: string;
  }) {
    if (!this.prisma.isConnected()) return;
    try {
      await this.prisma.notificationLog.create({
        data: {
          orderId: params.orderId ?? null,
          userId: params.userId ?? null,
          channel: NotificationChannel.EMAIL,
          type: params.type,
          status: params.status,
          errorMessage: params.errorMessage ?? null,
          sentAt: params.status === NotificationStatus.SENT ? new Date() : null,
        },
      });
    } catch (err: any) {
      this.logger.warn(`Không thể lưu NotificationLog: ${err.message}`);
    }
  }

  async sendOrderTicketsEmail(
    payload: SendOrderTicketsEmailPayload,
  ): Promise<{ sent: boolean; mode: 'SMTP' | 'DEV_PREVIEW' | 'ERROR'; error?: string }> {
    const recipient = payload.recipientEmail?.trim();
    if (!recipient) {
      return { sent: false, mode: 'ERROR', error: 'Thiếu địa chỉ email người nhận.' };
    }

    // Idempotency check if DB is connected and not a manual forceResend
    if (!payload.forceResend && payload.orderId && this.prisma.isConnected()) {
      try {
        const order = await this.prisma.order.findUnique({
          where: { id: payload.orderId },
          select: { ticketEmailSentAt: true },
        });
        if (order?.ticketEmailSentAt) {
          return { sent: true, mode: 'SMTP' };
        }
      } catch {}
    }

    const attachments: nodemailer.SendMailOptions['attachments'] = [];
    const ticketCardsHtml: string[] = [];

    for (const t of payload.tickets) {
      const cid = `qr-ticket-${t.id}@cinecore.vn`;
      try {
        const pngBuffer = await QRCode.toBuffer(t.qrToken, {
          width: 240,
          margin: 2,
          color: { dark: '#0B0D13', light: '#FFFFFF' },
        });
        attachments.push({
          filename: `ve-${payload.bookingCode}-${t.seatLabel}.png`,
          content: pngBuffer,
          cid,
        });
      } catch (err: any) {
        this.logger.warn(`Lỗi tạo ảnh QR cho vé ${t.id}: ${err.message}`);
      }

      ticketCardsHtml.push(`
        <div style="margin-top:16px;padding:16px;border-radius:12px;background:#121722;border:1px solid #262E3F;display:flex;justify-content:space-between;align-items:center;">
          <div>
            <div style="font-size:12px;color:#8B9BB4;text-transform:uppercase;letter-spacing:1px;">Ghế ngồi</div>
            <div style="font-size:20px;font-weight:800;color:#FF575F;margin:4px 0;">${this.escapeHtml(t.seatLabel)} <span style="font-size:12px;color:#CBD5E1;font-weight:600;">(${this.escapeHtml(t.seatType)})</span></div>
            <div style="font-size:13px;color:#E2E8F0;">Giá vé: <strong>${Number(t.price).toLocaleString('vi-VN')}đ</strong></div>
            <div style="font-size:11px;color:#64748B;margin-top:6px;font-family:monospace;">Mã soát vé: ${this.escapeHtml(t.qrToken)}</div>
          </div>
          <div style="background:#FFFFFF;padding:8px;border-radius:10px;margin-left:16px;text-align:center;">
            <img src="cid:${cid}" alt="QR Vé ${this.escapeHtml(t.seatLabel)}" width="120" height="120" style="display:block;" />
          </div>
        </div>
      `);
    }

    const concessionsHtml =
      payload.concessions && payload.concessions.length > 0
        ? `
          <div style="margin-top:16px;padding:14px 16px;border-radius:12px;background:#161C2A;border:1px solid #262E3F;">
            <div style="font-size:12px;color:#FBBF24;font-weight:700;text-transform:uppercase;letter-spacing:1px;margin-bottom:8px;">🍿 Combo Bắp Nước Đã Đặt</div>
            ${payload.concessions
              .map(
                (c) =>
                  `<div style="display:flex;justify-content:space-between;font-size:13px;color:#E2E8F0;margin:4px 0;">
                    <span>${this.escapeHtml(c.itemName)} × <strong>${c.quantity}</strong></span>
                    <span style="font-family:monospace;">${Number(c.totalPrice).toLocaleString('vi-VN')}đ</span>
                  </div>`,
              )
              .join('')}
          </div>
        `
        : '';

    const discountHtml =
      payload.pointsDiscount && payload.pointsDiscount > 0
        ? `<div style="font-size:12px;color:#38BDF8;margin-top:4px;">Đã áp dụng đổi điểm thưởng: -${Number(payload.pointsDiscount).toLocaleString('vi-VN')}đ</div>`
        : '';

    const html = `
      <div style="font-family:'Segoe UI',Arial,sans-serif;background:#080B11;color:#F8FAFC;padding:24px;">
        <div style="max-width:620px;margin:0 auto;background:#0F141F;border:1px solid #1E293B;border-radius:18px;overflow:hidden;">
          <div style="background:linear-gradient(135deg,#E11D48,#FF575F);padding:20px 24px;">
            <div style="font-size:12px;letter-spacing:2px;font-weight:700;color:#FFE4E6;text-transform:uppercase;">CINECORE E-TICKET</div>
            <h1 style="margin:6px 0 0;font-size:22px;color:#FFFFFF;">Xác Nhận Đặt Vé Thành Công</h1>
          </div>
          <div style="padding:24px;">
            <p style="margin:0 0 12px;font-size:14px;color:#E2E8F0;">Xin chào <strong>${this.escapeHtml(payload.customerName)}</strong>,</p>
            <p style="margin:0 0 18px;font-size:13px;color:#94A3B8;line-height:1.6;">
              Cảm ơn bạn đã đặt vé tại CineCore. Vui lòng xuất trình mã QR bên dưới cho nhân viên soát vé trước khi vào phòng chiếu.
            </p>
            <div style="padding:16px;border-radius:12px;background:#161C2A;border:1px solid #262E3F;">
              <div style="font-size:12px;color:#8B9BB4;">Mã đặt vé</div>
              <div style="font-size:18px;font-weight:800;font-family:monospace;color:#FFFFFF;margin-bottom:10px;">#${this.escapeHtml(payload.bookingCode)}</div>
              <div style="font-size:16px;font-weight:700;color:#FFFFFF;">${this.escapeHtml(payload.movieTitle)} ${payload.ageRating ? `(${this.escapeHtml(payload.ageRating)})` : ''}</div>
              <div style="font-size:13px;color:#CBD5E1;margin-top:6px;">📍 ${this.escapeHtml(payload.theaterName)}${payload.theaterAddress ? ` — ${this.escapeHtml(payload.theaterAddress)}` : ''}</div>
              <div style="font-size:13px;color:#CBD5E1;margin-top:4px;">🎬 ${this.escapeHtml(payload.roomName)} • 🕒 <strong>${this.formatVnDateTime(payload.startTime)}</strong></div>
              ${discountHtml}
              <div style="font-size:14px;color:#34D399;margin-top:10px;font-weight:700;">Tổng thanh toán: ${Number(payload.totalAmount).toLocaleString('vi-VN')}đ</div>
            </div>
            ${concessionsHtml}
            ${ticketCardsHtml.join('')}
            <p style="margin:20px 0 0;font-size:11px;color:#64748B;text-align:center;">
              Lưu ý: Vui lòng có mặt trước giờ chiếu 15 phút. Đối với phim phân loại T13/T16/T18, nhân viên có thể kiểm tra CCCD/giấy tờ tùy thân tại cửa rạp.
            </p>
          </div>
        </div>
      </div>
    `;

    if (!this.transporter) {
      this.logger.log(
        `[DEV_PREVIEW E-TICKET] Đơn #${payload.bookingCode} -> ${this.maskEmail(recipient)} (${payload.tickets.length} vé, QR CID sẵn sàng)`,
      );
      await this.writeNotificationLog({
        orderId: payload.orderId,
        userId: payload.userId,
        type: 'ORDER_E_TICKET',
        status: NotificationStatus.SKIPPED,
        errorMessage: 'SMTP chưa được cấu hình (Dev Preview)',
      });
      return { sent: false, mode: 'DEV_PREVIEW' };
    }

    try {
      await this.transporter.sendMail({
        from: this.mailFrom,
        to: recipient,
        subject: `[CineCore] Vé điện tử #${payload.bookingCode} — ${payload.movieTitle}`,
        html,
        attachments,
      });

      if (payload.orderId && this.prisma.isConnected()) {
        await this.prisma.order
          .update({
            where: { id: payload.orderId },
            data: { ticketEmailSentAt: new Date() },
          })
          .catch(() => {});
      }

      await this.writeNotificationLog({
        orderId: payload.orderId,
        userId: payload.userId,
        type: 'ORDER_E_TICKET',
        status: NotificationStatus.SENT,
      });

      this.logger.log(`Đã gửi vé điện tử #${payload.bookingCode} tới ${this.maskEmail(recipient)}`);
      return { sent: true, mode: 'SMTP' };
    } catch (err: any) {
      this.logger.error(`Lỗi gửi email vé #${payload.bookingCode}: ${err.message}`);
      await this.writeNotificationLog({
        orderId: payload.orderId,
        userId: payload.userId,
        type: 'ORDER_E_TICKET',
        status: NotificationStatus.FAILED,
        errorMessage: err.message,
      });
      return { sent: false, mode: 'ERROR', error: err.message };
    }
  }

  async sendCancellationEmail(payload: SendCancellationEmailPayload): Promise<void> {
    const recipient = payload.recipientEmail?.trim();
    if (!recipient) return;

    if (!this.transporter) {
      this.logger.log(
        `[DEV_PREVIEW CANCEL EMAIL] Đơn #${payload.bookingCode} -> ${this.maskEmail(recipient)}`,
      );
      await this.writeNotificationLog({
        orderId: payload.orderId,
        userId: payload.userId,
        type: 'ORDER_CANCELLATION',
        status: NotificationStatus.SKIPPED,
        errorMessage: 'SMTP chưa được cấu hình (Dev Preview)',
      });
      return;
    }

    try {
      await this.transporter.sendMail({
        from: this.mailFrom,
        to: recipient,
        subject: `[CineCore] Xác nhận hủy vé & yêu cầu hoàn tiền #${payload.bookingCode}`,
        html: `
          <div style="font-family:Arial,sans-serif;padding:24px;background:#080B11;color:#F8FAFC;">
            <div style="max-width:560px;margin:0 auto;background:#0F141F;border:1px solid #1E293B;border-radius:16px;padding:24px;">
              <h2 style="margin-top:0;color:#FF575F;">Xác nhận hủy vé #${this.escapeHtml(payload.bookingCode)}</h2>
              <p>Xin chào <strong>${this.escapeHtml(payload.customerName)}</strong>,</p>
              <p>Đơn vé phim <strong>${this.escapeHtml(payload.movieTitle)}</strong> của bạn đã được hủy thành công.</p>
              ${payload.refundAmount ? `<p>Số tiền chờ hoàn: <strong>${Number(payload.refundAmount).toLocaleString('vi-VN')}đ</strong> (bộ phận quản trị sẽ xử lý hoàn tiền trong thời gian sớm nhất).</p>` : ''}
              ${payload.reason ? `<p style="color:#94A3B8;font-size:13px;">Lý do: ${this.escapeHtml(payload.reason)}</p>` : ''}
            </div>
          </div>
        `,
      });
      await this.writeNotificationLog({
        orderId: payload.orderId,
        userId: payload.userId,
        type: 'ORDER_CANCELLATION',
        status: NotificationStatus.SENT,
      });
    } catch (err: any) {
      this.logger.warn(`Lỗi gửi email hủy vé #${payload.bookingCode}: ${err.message}`);
      await this.writeNotificationLog({
        orderId: payload.orderId,
        userId: payload.userId,
        type: 'ORDER_CANCELLATION',
        status: NotificationStatus.FAILED,
        errorMessage: err.message,
      });
    }
  }
}
