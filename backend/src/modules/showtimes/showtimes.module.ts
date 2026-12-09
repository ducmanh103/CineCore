import { forwardRef, Module } from '@nestjs/common';
import { ShowtimesService } from './showtimes.service';
import { ShowtimesController } from './showtimes.controller';
import { PricingModule } from '../pricing/pricing.module';
import { ConcessionsModule } from '../concessions/concessions.module';
import { LoyaltyModule } from '../loyalty/loyalty.module';
import { BookingsModule } from '../bookings/bookings.module';

@Module({
  imports: [
    PricingModule,
    ConcessionsModule,
    LoyaltyModule,
    forwardRef(() => BookingsModule),
  ],
  controllers: [ShowtimesController],
  providers: [ShowtimesService],
  exports: [ShowtimesService],
})
export class ShowtimesModule {}
