import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { WalletModule } from '../wallet/wallet.module.js';
import { BirthdayCouponsService } from './birthday-coupons.service.js';
import { CouponsController } from './coupons.controller.js';
import { CouponsService } from './coupons.service.js';
import { PassCouponsController } from './pass-coupons.controller.js';

@Module({
  imports: [AuthModule, WalletModule],
  controllers: [CouponsController, PassCouponsController],
  providers: [CouponsService, BirthdayCouponsService],
})
export class CouponsModule {}
