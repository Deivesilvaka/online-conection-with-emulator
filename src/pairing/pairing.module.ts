import { Module } from '@nestjs/common';
import { PairingGateway } from './pairing.gateway';
import { PairingService } from './pairing.service';

@Module({
  providers: [PairingGateway, PairingService],
})
export class PairingModule {}
