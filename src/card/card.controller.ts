import {
  Body,
  Controller,
  Delete,
  Get,
  Patch,
  Put,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { CurrentStaff } from '../auth/current-staff.decorator.js';
import { OwnerGuard } from '../auth/owner.guard.js';
import { StaffAuthGuard } from '../auth/staff-auth.guard.js';
import type { StaffSession } from '../auth/staff-session.js';
import { CardService, type UploadedLogo } from './card.service.js';
import { UpdateCardDto } from './dto/update-card.dto.js';

// Multer's own cap, only to keep a huge upload out of memory. The real limit,
// with its message in Spanish, is checkLogo's.
const UPLOAD_CAP_BYTES = 5 * 1024 * 1024;

@Controller('card')
@UseGuards(StaffAuthGuard, OwnerGuard)
export class CardController {
  constructor(private readonly service: CardService) {}

  @Get()
  get(@CurrentStaff() staff: StaffSession) {
    return this.service.get(staff);
  }

  @Patch()
  update(@CurrentStaff() staff: StaffSession, @Body() dto: UpdateCardDto) {
    return this.service.update(staff, dto);
  }

  @Put('logo')
  @UseInterceptors(
    FileInterceptor('logo', { limits: { fileSize: UPLOAD_CAP_BYTES } }),
  )
  setLogo(
    @CurrentStaff() staff: StaffSession,
    @UploadedFile() file: UploadedLogo | undefined,
  ) {
    return this.service.setLogo(staff, file);
  }

  @Delete('logo')
  removeLogo(@CurrentStaff() staff: StaffSession) {
    return this.service.removeLogo(staff);
  }
}
