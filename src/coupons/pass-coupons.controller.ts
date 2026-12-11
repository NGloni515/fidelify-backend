import { Controller, Param, Post, UseGuards } from '@nestjs/common';
import { CurrentStaff } from '../auth/current-staff.decorator.js';
import { StaffAuthGuard } from '../auth/staff-auth.guard.js';
import type { StaffSession } from '../auth/staff-session.js';
import { CouponsService } from './coupons.service.js';

@Controller('passes')
@UseGuards(StaffAuthGuard)
export class PassCouponsController {
  constructor(private readonly service: CouponsService) {}

  @Post(':serial/coupons/:couponId/redeem')
  redeem(
    @Param('serial') serial: string,
    @Param('couponId') couponId: string,
    @CurrentStaff() staff: StaffSession,
  ) {
    return this.service.redeem(staff, serial, couponId);
  }
}
