import { Module } from '@nestjs/common';
import { BookingsService } from './bookings.service';
import { BookingsController } from './bookings.controller';
import { QrTokenService } from './qr-token.service';
import { SeatValidationService } from './seat-validation.service';
import { PricingModule } from '../pricing/pricing.module';
import { ConcessionsModule } from '../concessions/concessions.module';
import { LoyaltyModule } from '../loyalty/loyalty.module';
import { PosShiftsModule } from '../pos-shifts/pos-shifts.module';

@Module({
  imports: [PricingModule, ConcessionsModule, LoyaltyModule, PosShiftsModule],
  controllers: [BookingsController],
  providers: [BookingsService, QrTokenService, SeatValidationService],
  exports: [BookingsService, QrTokenService, SeatValidationService],
})
export class BookingsModule {}
