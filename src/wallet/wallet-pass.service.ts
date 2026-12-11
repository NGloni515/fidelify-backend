import { Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { logoUrl } from '../card/card-rules.js';
import { TIME_ZONE } from '../common/time-zone.js';
import { couponDays } from '../coupons/coupon-rules.js';
import { openCoupons, type OpenCoupon } from '../coupons/open-coupons.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  parseBrandColors,
  type WalletCoupon,
  type WalletPass,
} from './wallet-pass.js';

const SELECT = {
  id: true,
  serialNumber: true,
  authToken: true,
  balance: true,
  rewardsReady: true,
  status: true,
  lastMessage: true,
  updatedAt: true,
  customer: { select: { id: true, name: true } },
  program: {
    select: {
      id: true,
      name: true,
      stampsRequired: true,
      rewardText: true,
      business: {
        select: {
          id: true,
          name: true,
          slug: true,
          colors: true,
          logo: { select: { updatedAt: true } },
        },
      },
    },
  },
} satisfies Prisma.PassSelect;

type PassRow = Prisma.PassGetPayload<{ select: typeof SELECT }>;

function toWalletCoupon(coupon: OpenCoupon, now: Date): WalletCoupon {
  const { startsOn, endsOn } = couponDays(coupon, TIME_ZONE);
  return {
    title: coupon.title,
    details: coupon.details,
    startsOn: coupon.startsAt > now ? startsOn : null,
    endsOn,
    maxUses: coupon.maxUses,
    birthday: coupon.customerId !== null,
  };
}

@Injectable()
export class WalletPassService {
  private readonly apiUrl: string | null;

  constructor(
    private readonly prisma: PrismaService,
    config: ConfigService,
  ) {
    const apiUrl = config.get<string>('PUBLIC_API_URL')?.trim();
    // Google fetches the logo itself, so it only gets a public https URL.
    this.apiUrl = apiUrl?.startsWith('https://') ? apiUrl : null;
  }

  findBySerial(serialNumber: string): Promise<WalletPass> {
    return this.require({ serialNumber, status: 'ACTIVE' });
  }

  // Voided too: a card already saved in a wallet has to learn it was voided.
  findIssuedBySerial(serialNumber: string): Promise<WalletPass> {
    return this.require({ serialNumber });
  }

  async findById(id: string): Promise<WalletPass | null> {
    const [pass] = await this.load({ id });
    return pass ?? null;
  }

  findActiveOfBusiness(businessId: string): Promise<WalletPass[]> {
    return this.load({ status: 'ACTIVE', program: { businessId } });
  }

  private async require(where: Prisma.PassWhereInput): Promise<WalletPass> {
    const [pass] = await this.load(where);
    if (!pass) throw new NotFoundException('Tarjeta no encontrada');
    return pass;
  }

  private async load(where: Prisma.PassWhereInput): Promise<WalletPass[]> {
    const rows = await this.prisma.pass.findMany({
      where: { AND: [where, { program: { business: { active: true } } }] },
      select: SELECT,
    });
    const now = new Date();
    const couponsByBusiness = new Map<string, Map<string, OpenCoupon[]>>();
    for (const businessId of new Set(
      rows.map((row) => row.program.business.id),
    )) {
      const customerIds = rows
        .filter((row) => row.program.business.id === businessId)
        .flatMap((row) => (row.customer ? [row.customer.id] : []));
      couponsByBusiness.set(
        businessId,
        await openCoupons(this.prisma, businessId, customerIds, now),
      );
    }
    return rows.map((row) => {
      const coupons = row.customer
        ? (couponsByBusiness
            .get(row.program.business.id)
            ?.get(row.customer.id) ?? [])
        : [];
      return this.toWalletPass(
        row,
        coupons.map((coupon) => toWalletCoupon(coupon, now)),
      );
    });
  }

  private toWalletPass(pass: PassRow, coupons: WalletCoupon[]): WalletPass {
    const { business, ...program } = pass.program;
    return {
      id: pass.id,
      serialNumber: pass.serialNumber,
      authToken: pass.authToken,
      balance: pass.balance,
      rewardsReady: pass.rewardsReady,
      updatedAt: pass.updatedAt,
      voided: pass.status === 'VOIDED',
      customerName: pass.customer?.name ?? null,
      lastMessage: pass.lastMessage,
      coupons: pass.status === 'VOIDED' ? [] : coupons,
      program,
      business: {
        id: business.id,
        name: business.name,
        logoUrl:
          this.apiUrl && business.logo
            ? logoUrl(this.apiUrl, business.slug, business.logo.updatedAt)
            : null,
        colors: parseBrandColors(business.colors),
      },
    };
  }
}
