import { Module } from '@nestjs/common';
import { WalletModule } from '../wallet/wallet.module.js';
import { PublicController } from './public.controller.js';
import { PublicService } from './public.service.js';

@Module({
  imports: [WalletModule],
  controllers: [PublicController],
  providers: [PublicService],
})
export class PublicModule {}
