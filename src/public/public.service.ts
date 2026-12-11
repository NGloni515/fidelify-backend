import { Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { logoUrl } from '../card/card-rules.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { newAuthToken, newSerialNumber } from '../common/serial.js';
import { JoinDto } from './join.dto.js';

export const CONSENT_TEXT =
  'Acepto que el negocio guarde mi nombre y datos de contacto para administrar mi tarjeta de fidelidad y enviarme promociones. Puedo pedir que se eliminen en cualquier momento.';

@Injectable()
export class PublicService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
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

    return this.prisma.$transaction(async (tx) => {
      const customer = await tx.customer.upsert({
        where: {
          businessId_phone: { businessId: business.id, phone: dto.phone },
        },
        update: { name: dto.name, email: dto.email ?? undefined },
        create: {
          businessId: business.id,
          name: dto.name,
          phone: dto.phone,
          email: dto.email,
          birthDate: dto.birthDate ? new Date(dto.birthDate) : undefined,
          consentAt: new Date(),
          consentText: CONSENT_TEXT,
        },
      });

      const pass = await tx.pass.upsert({
        where: {
          programId_customerId: {
            programId: program.id,
            customerId: customer.id,
          },
        },
        update: {},
        create: {
          programId: program.id,
          customerId: customer.id,
          serialNumber: newSerialNumber(),
          authToken: newAuthToken(),
        },
        select: { serialNumber: true, balance: true },
      });

      return {
        serialNumber: pass.serialNumber,
        balance: pass.balance,
        stampsRequired: program.stampsRequired,
        appleWalletUrl: `/api/wallet/apple/${pass.serialNumber}`,
        googleWalletUrl: `/api/wallet/google/${pass.serialNumber}`,
      };
    });
  }
}
