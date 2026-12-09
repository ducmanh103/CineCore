import { describe, it } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';
import { ForbiddenException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PaymentMethod, RoleName } from '@prisma/client';
import { QrTokenService } from '../qr-token.service';
import { SeatValidationService } from '../seat-validation.service';
import { BookingsService } from '../bookings.service';
import { PaymentsService } from '../../payments/payments.service';
import { RedisService } from '../../redis/redis.service';
import { PiiCryptoService } from '../../../common/crypto/pii-crypto.service';
import { StorageService } from '../../storage/storage.service';
import { HttpExceptionFilter } from '../../../common/filters/http-exception.filter';

function createHardeningContext() {
  const config = new ConfigService({
    BOOKING_HOLD_TTL_SECONDS: '360',
    CANCEL_BEFORE_SHOWTIME_HOURS: '2',
    QR_SIGNING_SECRET: 'test_qr_secret_cinecore_2026',
    VNPAY_TMN_CODE: '',
    VNPAY_HASH_SECRET: 'TEST_VNPAY_SECRET_2026',
    VNPAY_RETURN_URL: 'http://localhost:5173/booking/vnpay-return',
  });

  const prismaMock: any = {
    isConnected: () => false,
  };

  const redis = new RedisService(config);
  const qrTokenService = new QrTokenService(config);
  const seatValidation = new SeatValidationService();
  const piiCrypto = new PiiCryptoService(config);

  const bookingsService = new BookingsService(
    prismaMock,
    redis,
    qrTokenService,
    seatValidation,
    config,
  );

  const paymentsService = new PaymentsService(
    config,
    prismaMock,
    redis,
    bookingsService,
    qrTokenService,
  );

  return { bookingsService, paymentsService };
}

describe('Backend Security & Robustness Hardening', () => {
  it('PaymentsService.createVnpayUrl chặn Customer B lấy URL thanh toán của Customer A (IDOR)', async () => {
    const { bookingsService, paymentsService } = createHardeningContext();

    const booking = await bookingsService.createBooking(101, {
      showtimeId: 1,
      seatIds: [1, 2],
      paymentMethod: PaymentMethod.VNPAY,
    });

    await assert.rejects(
      () =>
        paymentsService.createVnpayUrl(booking.bookingCode, '127.0.0.1', {
          id: 202,
          username: 'customerB',
          role: RoleName.CUSTOMER,
          theaterId: null,
          securityStamp: 'test-stamp',
        }),
      ForbiddenException,
    );

    const ownerRes = await paymentsService.createVnpayUrl(booking.bookingCode, '127.0.0.1', {
      id: 101,
      username: 'customerA',
      role: RoleName.CUSTOMER,
      theaterId: null,
      securityStamp: 'test-stamp',
    });
    assert.ok(ownerRes.paymentUrl.includes(booking.bookingCode));
  });

  it('BookingsService.verifyQrTicket trả về WRONG_THEATER nếu nhân viên rạp khác quét xem trước QR', async () => {
    const { bookingsService } = createHardeningContext();

    const posBooking = await bookingsService.createPosBooking(
      {
        id: 1,
        username: 'staff_t1',
        role: RoleName.STAFF,
        theaterId: 1,
        securityStamp: 'test-stamp',
      },
      {
        showtimeId: 1,
        seatIds: [3],
        paymentMethod: PaymentMethod.CASH,
      },
    );
    posBooking.tickets[0].showtime = {
      ...posBooking.tickets[0].showtime,
      startTime: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
      endTime: new Date(Date.now() + 135 * 60 * 1000).toISOString(),
    };

    const token = posBooking.tickets[0].qrToken;
    const wrongTheaterVerify = await bookingsService.verifyQrTicket(
      { qrToken: token },
      {
        id: 2,
        username: 'staff_t2',
        role: RoleName.STAFF,
        theaterId: 2,
        securityStamp: 'test-stamp',
      },
    );

    assert.equal(wrongTheaterVerify.valid, false);
    assert.equal(wrongTheaterVerify.checkInState, 'WRONG_THEATER');

    const sameTheaterVerify = await bookingsService.verifyQrTicket(
      { qrToken: token },
      {
        id: 1,
        username: 'staff_t1',
        role: RoleName.STAFF,
        theaterId: 1,
        securityStamp: 'test-stamp',
      },
    );
    assert.equal(sameTheaterVerify.valid, true);
    assert.equal(sameTheaterVerify.checkInState, 'VALID');
  });

  it('HttpExceptionFilter ánh xạ mã lỗi Prisma P2002 -> 409, P2025 -> 404, P2003 -> 400', () => {
    const filter = new HttpExceptionFilter();

    const makeHost = (url = '/api/test') => {
      let capturedStatus = 0;
      let capturedBody: any = null;
      const host: any = {
        switchToHttp: () => ({
          getResponse: () => ({
            status: (code: number) => {
              capturedStatus = code;
              return {
                json: (body: any) => {
                  capturedBody = body;
                },
              };
            },
          }),
          getRequest: () => ({ url }),
        }),
      };
      return { host, getResult: () => ({ status: capturedStatus, body: capturedBody }) };
    };

    const h1 = makeHost('/api/bookings');
    filter.catch(
      Object.assign(new Error('Unique constraint failed on the fields: (UQ_Ticket_Showtime_Seat)'), {
        code: 'P2002',
      }),
      h1.host,
    );
    assert.equal(h1.getResult().status, 409);
    assert.equal(h1.getResult().body.errors, 'Conflict');

    const h2 = makeHost('/api/movies/999');
    filter.catch(Object.assign(new Error('Record not found'), { code: 'P2025' }), h2.host);
    assert.equal(h2.getResult().status, 404);
    assert.equal(h2.getResult().body.errors, 'Not Found');

    const h3 = makeHost('/api/showtimes');
    filter.catch(Object.assign(new Error('Foreign key failed'), { code: 'P2003' }), h3.host);
    assert.equal(h3.getResult().status, 400);
    assert.equal(h3.getResult().body.errors, 'Bad Request');
  });

  it('StorageService.saveFile ép đuôi tệp theo Magic Bytes (PNG giả danh evil.html -> .png)', async () => {
    const storageService = new StorageService();
    // Minimal PNG magic header (89 50 4E 47 0D 0A 1A 0A)
    const pngBuffer = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
    let savedUrl = '';

    try {
      savedUrl = await storageService.saveFile(pngBuffer, 'evil.html');
      assert.ok(savedUrl.startsWith('/uploads/'));
      assert.ok(savedUrl.endsWith('.png'));
    } finally {
      if (savedUrl) {
        const filename = path.basename(savedUrl);
        const targetPath = path.resolve(
          __dirname,
          '../../../../uploads',
          filename,
        );
        const rootUploadsPath = path.resolve(process.cwd(), 'uploads', filename);
        const backendUploadsPath = path.resolve(process.cwd(), 'backend', 'uploads', filename);
        for (const p of [targetPath, rootUploadsPath, backendUploadsPath]) {
          if (fs.existsSync(p)) {
            fs.unlinkSync(p);
          }
        }
      }
    }
  });
});
