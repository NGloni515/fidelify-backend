import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { logoUrl } from '../card/card-rules.js';
import { newAuthToken, newSerialNumber } from '../common/serial.js';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { WalletLinksService } from '../wallet/wallet-links.service.js';
import { JoinDto } from './join.dto.js';

export const CONSENT_TEXT =
  'Acepto que el negocio guarde mi nombre y datos de contacto para administrar mi tarjeta de fidelidad y enviarme promociones. Puedo pedir que se eliminen en cualquier momento.';

const ALREADY_JOINED =
  'Ese celular ya tiene una tarjeta. Acércate al mostrador y te ayudan a guardarla otra vez.';

@Injectable()
export class PublicService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly walletLinks: WalletLinksService,
  ) {}

  async getProgramBySlug(slug: string) {
    const business = await this.prisma.business.findFirst({
      where: { slug, active: true },
      select: {
        name: true,
        slug: true,
        colors: true,
        logo: { select: { updatedAt: true } },
        programs: {
          where: { active: true },
          orderBy: { createdAt: 'asc' },
          take: 1,
          select: {
            id: true,
            name: true,
            type: true,
            stampsRequired: true,
            rewardText: true,
          },
        },
      },
    });
    const program = business?.programs[0];
    if (!business || !program)
      throw new NotFoundException('Negocio no encontrado');
    const apiUrl = this.config.get<string>('PUBLIC_API_URL') ?? null;
    return {
      business: {
        name: business.name,
        slug: business.slug,
        logoUrl: business.logo
          ? logoUrl(apiUrl, business.slug, business.logo.updatedAt)
          : null,
        colors: business.colors,
      },
      program,
      consentText: CONSENT_TEXT,
    };
  }

  async logo(slug: string): Promise<Buffer> {
    const logo = await this.prisma.businessLogo.findFirst({
      where: { business: { slug, active: true } },
      select: { png: true },
    });
    if (!logo) throw new NotFoundException('Logo no encontrado');
    return Buffer.from(logo.png);
  }

  async join(slug: string, dto: JoinDto) {
    const { program } = await this.getProgramBySlug(slug);
    const business = await this.prisma.business.findUniqueOrThrow({
      where: { slug },
      select: { id: true },
    });

    // The phone proves nothing about who typed it: a card that already exists
    // is never handed out or changed here, only by the owner from the panel.
    try {
      const { passes } = await this.prisma.customer.create({
        data: {
          businessId: business.id,
          name: dto.name,
          phone: dto.phone,
          email: dto.email,
          birthDate: dto.birthDate ? new Date(dto.birthDate) : undefined,
          consentAt: new Date(),
          consentText: CONSENT_TEXT,
          passes: {
            create: {
              programId: program.id,
              serialNumber: newSerialNumber(),
              authToken: newAuthToken(),
            },
          },
        },
        select: { passes: { select: { serialNumber: true, balance: true } } },
      });
      const [pass] = passes;
      const links = this.walletLinks.paths(pass.serialNumber);
      return {
        serialNumber: pass.serialNumber,
        balance: pass.balance,
        stampsRequired: program.stampsRequired,
        appleWalletUrl: links.apple,
        googleWalletUrl: links.google,
      };
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      )
        throw new ConflictException(ALREADY_JOINED);
      throw error;
    }
  }
}
