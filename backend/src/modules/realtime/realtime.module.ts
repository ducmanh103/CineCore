import { Global, Module } from '@nestjs/common';
import { SeatsGateway } from './seats.gateway';

@Global()
@Module({
  providers: [SeatsGateway],
  exports: [SeatsGateway],
})
export class RealtimeModule {}
