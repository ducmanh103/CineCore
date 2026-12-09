import { Injectable, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as crypto from 'crypto';

@Injectable()
export class QrTokenService {
  private readonly secret: string;

  constructor(@Optional() private readonly configService?: ConfigService) {
    this.secret =
      this.configService?.get<string>('QR_SIGNING_SECRET') ||
      process.env.QR_SIGNING_SECRET ||
      this.configService?.get<string>('JWT_SECRET') ||
      process.env.JWT_SECRET ||
      'cinecore_qr_hmac_signing_secret_2026_secure!';
  }

  private computeSignature(ticketId: number, bookingCode: string): string {
    return crypto
      .createHmac('sha256', this.secret)
      .update(`${ticketId}:${bookingCode}`)
      .digest('hex')
      .slice(0, 24);
  }

  signTicketToken(ticketId: number, bookingCode: string): string {
    const sig = this.computeSignature(ticketId, bookingCode);
    return `CC1.${ticketId}.${bookingCode}.${sig}`;
  }

  verifyTicketToken(token: string): {
    valid: boolean;
    ticketId?: number;
    bookingCode?: string;
  } {
    if (!token || typeof token !== 'string') {
      return { valid: false };
    }

    const parts = token.trim().split('.');
    if (parts.length !== 4 || parts[0] !== 'CC1') {
      return { valid: false };
    }

    const ticketId = Number(parts[1]);
    const bookingCode = parts[2];
    const providedSig = parts[3];

    if (!Number.isInteger(ticketId) || ticketId <= 0 || !bookingCode || !providedSig) {
      return { valid: false };
    }

    const expectedSig = this.computeSignature(ticketId, bookingCode);
    const providedBuf = Buffer.from(providedSig, 'utf8');
    const expectedBuf = Buffer.from(expectedSig, 'utf8');

    if (providedBuf.length !== expectedBuf.length) {
      return { valid: false };
    }

    if (!crypto.timingSafeEqual(providedBuf, expectedBuf)) {
      return { valid: false };
    }

    return { valid: true, ticketId, bookingCode };
  }
}
