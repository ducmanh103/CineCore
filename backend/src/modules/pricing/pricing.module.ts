import { Module } from '@nestjs/common';
import { PricingService } from './pricing.service';
import { PricingController } from './pricing.controller';
import { ConcessionsModule } from '../concessions/concessions.module';
import { LoyaltyModule } from '../loyalty/loyalty.module';

@Module({
  imports: [ConcessionsModule, LoyaltyModule],
  controllers: [PricingController],
  providers: [PricingService],
  exports: [PricingService],
})
export class PricingModule {}
