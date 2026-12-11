export interface BrandColors {
  background: string;
  foreground: string;
  label: string;
}

export interface WalletPass {
  id: string;
  serialNumber: string;
  authToken: string;
  balance: number;
  rewardsReady: number;
  updatedAt: Date;
  voided: boolean;
  customerName: string | null;
  lastMessage: string | null;
  coupons: WalletCoupon[];
  program: {
    id: string;
    name: string;
    stampsRequired: number;
    rewardText: string;
  };
  business: {
    id: string;
    name: string;
    logoUrl: string | null; // absolute https, for Google to fetch
    colors: BrandColors;
  };
}

// Days as YYYY-MM-DD in the business's time zone.
export interface WalletCoupon {
  title: string;
  details: string | null;
  startsOn: string | null; // null once it started
  endsOn: string;
  maxUses: number | null;
  birthday: boolean;
}

export interface WalletMessage {
  id: string;
  header: string;
  body: string;
}

// Fidelify's accent: the fallback for a business that has not set its colors.
export const DEFAULT_COLORS: BrandColors = {
  background: '#C2185B',
  foreground: '#FFFFFF',
  label: '#FCE4EC',
};

const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;

export function parseBrandColors(value: unknown): BrandColors {
  const colors = (value ?? {}) as Partial<Record<keyof BrandColors, unknown>>;
  const pick = (key: keyof BrandColors) => {
    const color = colors[key];
    return typeof color === 'string' && HEX_COLOR.test(color)
      ? color
      : DEFAULT_COLORS[key];
  };
  return {
    background: pick('background'),
    foreground: pick('foreground'),
    label: pick('label'),
  };
}

export function hexToRgb(hex: string): string {
  const value = Number.parseInt(hex.slice(1), 16);
  return `rgb(${value >> 16}, ${(value >> 8) & 0xff}, ${value & 0xff})`;
}

export const VOIDED_TEXT = 'Tarjeta anulada';

export function stampsText(pass: WalletPass): string {
  return `${pass.balance} de ${pass.program.stampsRequired}`;
}

export function messageText(pass: WalletPass): string {
  return (
    pass.lastMessage ?? `Aquí verás los mensajes de ${pass.business.name}.`
  );
}

export function rewardsText(rewardsReady: number): string {
  if (rewardsReady === 0) return 'Ninguno todavía';
  return rewardsReady === 1 ? '1 por canjear' : `${rewardsReady} por canjear`;
}

// A calendar day, so printed in UTC: no time zone can move it.
const calendarDay = new Intl.DateTimeFormat('es-EC', {
  day: 'numeric',
  month: 'long',
  timeZone: 'UTC',
});
const dayText = (day: string) =>
  calendarDay.format(new Date(`${day}T00:00:00Z`));

function couponPeriodText({
  startsOn,
  endsOn,
  maxUses,
  birthday,
}: WalletCoupon) {
  if (birthday) return `Por tu cumpleaños, hasta el ${dayText(endsOn)}.`;
  const days =
    startsOn === null
      ? `Hasta el ${dayText(endsOn)}`
      : startsOn === endsOn
        ? `Solo el ${dayText(endsOn)}`
        : `Del ${dayText(startsOn)} al ${dayText(endsOn)}`;
  if (maxUses === null) return `${days}.`;
  return maxUses === 1
    ? `${days}, solo para el primer cliente.`
    : `${days}, para los primeros ${maxUses.toLocaleString('es-EC')} clientes.`;
}

export function couponsLabel(coupons: WalletCoupon[]): string {
  return coupons.length === 1 ? 'Cupón' : 'Cupones';
}

export function couponsSummary(coupons: WalletCoupon[]): string {
  return coupons.length === 1 ? coupons[0].title : `${coupons.length} cupones`;
}

export function couponsText(coupons: WalletCoupon[]): string {
  return [
    ...coupons.map((coupon) =>
      [coupon.title, coupon.details, couponPeriodText(coupon)]
        .filter(Boolean)
        .join('\n'),
    ),
    `Muestra esta tarjeta en la caja para ${coupons.length === 1 ? 'usarlo' : 'usarlos'}.`,
  ].join('\n\n');
}

export function birthdayGreeting(
  customerName: string,
  title: string,
  endsOn: string,
): string {
  const [firstName] = customerName.trim().split(/\s+/);
  return `¡Feliz cumpleaños, ${firstName}! Tu regalo: ${title}. Muestra tu tarjeta en la caja hasta el ${dayText(endsOn)}.`;
}
