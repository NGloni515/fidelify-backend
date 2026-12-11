import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { CurrentStaff } from '../auth/current-staff.decorator.js';
import { OwnerGuard } from '../auth/owner.guard.js';
import { StaffAuthGuard } from '../auth/staff-auth.guard.js';
import type { StaffSession } from '../auth/staff-session.js';
import { CouponsService } from './coupons.service.js';
import { CreateCouponDto } from './dto/create-coupon.dto.js';

@Controller('coupons')
@UseGuards(StaffAuthGuard, OwnerGuard)
export class CouponsController {
  constructor(private readonly service: CouponsService) {}

  @Get()
  overview(@CurrentStaff() staff: StaffSession) {
    return this.service.overview(staff);
  }

  @Post()
  create(@Body() dto: CreateCouponDto, @CurrentStaff() staff: StaffSession) {
    return this.service.create(staff, dto);
  }

  @Post(':id/end')
  @HttpCode(204)
  end(@Param('id') id: string, @CurrentStaff() staff: StaffSession) {
    return this.service.end(staff, id);
  }
}
