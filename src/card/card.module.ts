import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { WalletModule } from '../wallet/wallet.module.js';
import { CardController } from './card.controller.js';
import { CardService } from './card.service.js';

@Module({
  imports: [AuthModule, WalletModule],
  controllers: [CardController],
  providers: [CardService],
})
export class CardModule {}
