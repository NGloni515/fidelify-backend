import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import { CurrentStaff } from '../auth/current-staff.decorator.js';
import { OwnerGuard } from '../auth/owner.guard.js';
import { StaffAuthGuard } from '../auth/staff-auth.guard.js';
import type { StaffSession } from '../auth/staff-session.js';
import { BirthdayCouponsService } from './birthday-coupons.service.js';
import { CouponsService } from './coupons.service.js';
import { CreateCouponDto } from './dto/create-coupon.dto.js';
import { UpdateBirthdayCouponDto } from './dto/update-birthday-coupon.dto.js';

@Controller('coupons')
@UseGuards(StaffAuthGuard, OwnerGuard)
export class CouponsController {
  constructor(
    private readonly service: CouponsService,
    private readonly birthdays: BirthdayCouponsService,
  ) {}

  @Get()
  overview(@CurrentStaff() staff: StaffSession) {
    return this.service.overview(staff);
  }

  @Get('birthday')
  birthday(@CurrentStaff() staff: StaffSession) {
    return this.birthdays.settings(staff);
  }

  @Put('birthday')
  updateBirthday(
    @Body() dto: UpdateBirthdayCouponDto,
    @CurrentStaff() staff: StaffSession,
  ) {
    return this.birthdays.update(staff, dto);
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
