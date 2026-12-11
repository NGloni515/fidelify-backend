import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { StaffSession } from '../auth/staff-session.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { touchActiveCards } from '../wallet/touch-cards.js';
import { WalletNotifierService } from '../wallet/wallet-notifier.service.js';
import { parseBrandColors } from '../wallet/wallet-pass.js';
import {
  checkLogo,
  isPrintable,
  joinUrl,
  logoUrl,
  MAX_LOGO_BYTES,
  MAX_PROGRAM_NAME_LENGTH,
  MAX_REWARD_LENGTH,
  MAX_STAMPS,
  MIN_LOGO_SIDE,
  MIN_STAMPS,
  stampsTooLowMessage,
} from './card-rules.js';
import type { UpdateCardDto } from './dto/update-card.dto.js';

export interface UploadedLogo {
  buffer: Buffer;
}

@Injectable()
export class CardService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly wallet: WalletNotifierService,
    private readonly config: ConfigService,
  ) {}

  async get(staff: StaffSession) {
    const businessId = staff.business.id;
    const [business, program] = await Promise.all([
      this.prisma.business.findUniqueOrThrow({
        where: { id: businessId },
        select: {
          name: true,
          slug: true,
          colors: true,
          logo: { select: { updatedAt: true } },
        },
      }),
      this.activeProgram(businessId),
    ]);
    const webUrl = this.config.get<string>('PUBLIC_WEB_URL');
    const link = webUrl ? joinUrl(webUrl, business.slug) : null;
    return {
      business: { name: business.name, slug: business.slug },
      program: {
        name: program.name,
        stampsRequired: program.stampsRequired,
        rewardText: program.rewardText,
      },
      colors: parseBrandColors(business.colors),
      // Relative: the panel reaches the API through its own origin.
      logoUrl: business.logo
        ? logoUrl(null, business.slug, business.logo.updatedAt)
        : null,
      joinUrl: link,
      printable: link ? isPrintable(link) : false,
      limits: {
        maxProgramNameLength: MAX_PROGRAM_NAME_LENGTH,
        maxRewardLength: MAX_REWARD_LENGTH,
        minStamps: MIN_STAMPS,
        maxStamps: MAX_STAMPS,
        maxLogoBytes: MAX_LOGO_BYTES,
        minLogoSide: MIN_LOGO_SIDE,
      },
    };
  }

  // Lowering the stamps is refused while a card already holds that many. The
  // check and the update are one statement, but a stamp committing at that
  // same instant can still leave a card at the new limit: applyStamp works
  // modulo stampsRequired, so its next stamp turns it into a reward.
  async update(staff: StaffSession, dto: UpdateCardDto) {
    const businessId = staff.business.id;
    const {
      programName,
      rewardText,
      stampsRequired,
      backgroundColor,
      foregroundColor,
      labelColor,
    } = dto;
    const colorsChanged = [backgroundColor, foregroundColor, labelColor].some(
      (value) => value !== undefined,
    );
    const programChanges = { name: programName, rewardText, stampsRequired };
    const programChanged = Object.values(programChanges).some(
      (value) => value !== undefined,
    );
    if (!colorsChanged && !programChanged) return this.get(staff);

    const program = await this.activeProgram(businessId);
    const lowerTo =
      stampsRequired !== undefined && stampsRequired < program.stampsRequired
        ? stampsRequired
        : null;
    await this.prisma.$transaction(async (db) => {
      if (colorsChanged) {
        const { colors } = await db.business.findUniqueOrThrow({
          where: { id: businessId },
          select: { colors: true },
        });
        const current = parseBrandColors(colors);
        await db.business.update({
          where: { id: businessId },
          data: {
            colors: {
              background: backgroundColor ?? current.background,
              foreground: foregroundColor ?? current.foreground,
              label: labelColor ?? current.label,
            },
          },
        });
      }
      if (programChanged) {
        const { count } = await db.program.updateMany({
          where: {
            id: program.id,
            ...(lowerTo !== null && {
              passes: {
                none: { status: 'ACTIVE', balance: { gte: lowerTo } },
              },
            }),
          },
          data: programChanges,
        });
        if (count === 0 && lowerTo !== null) {
          const cards = await db.pass.count({
            where: {
              programId: program.id,
              status: 'ACTIVE',
              balance: { gte: lowerTo },
            },
          });
          throw new BadRequestException(stampsTooLowMessage(lowerTo, cards));
        }
      }
      await touchActiveCards(db, businessId, new Date());
    });
    await this.wallet.businessChanged(businessId);
    return this.get(staff);
  }

  async setLogo(staff: StaffSession, file: UploadedLogo | undefined) {
    if (!file) throw new BadRequestException('Elige una imagen PNG');
    try {
      checkLogo(file.buffer);
    } catch (error) {
      throw new BadRequestException((error as Error).message);
    }
    const businessId = staff.business.id;
    const png = new Uint8Array(file.buffer);
    await this.prisma.$transaction(async (db) => {
      await db.businessLogo.upsert({
        where: { businessId },
        create: { businessId, png },
        update: { png },
      });
      await touchActiveCards(db, businessId, new Date());
    });
    await this.wallet.businessChanged(businessId);
    return this.get(staff);
  }

  async removeLogo(staff: StaffSession) {
    const businessId = staff.business.id;
    const removed = await this.prisma.$transaction(async (db) => {
      const { count } = await db.businessLogo.deleteMany({
        where: { businessId },
      });
      if (count > 0) await touchActiveCards(db, businessId, new Date());
      return count > 0;
    });
    if (removed) await this.wallet.businessChanged(businessId);
    return this.get(staff);
  }

  private async activeProgram(businessId: string) {
    const program = await this.prisma.program.findFirst({
      where: { businessId, active: true },
      orderBy: { createdAt: 'asc' },
      select: {
        id: true,
        name: true,
        stampsRequired: true,
        rewardText: true,
      },
    });
    if (!program)
      throw new NotFoundException('Este negocio no tiene una tarjeta activa');
    return program;
  }
}
