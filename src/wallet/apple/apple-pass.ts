import {
  couponsLabel,
  couponsSummary,
  couponsText,
  hexToRgb,
  messageText,
  rewardsText,
  stampsText,
  type WalletPass,
} from '../wallet-pass.js';

export interface ApplePassIdentity {
  passTypeIdentifier: string;
  teamIdentifier: string;
  // Absent when the API has no public HTTPS URL: the card installs but never updates.
  webServiceURL?: string;
}

export function buildApplePassProps(
  identity: ApplePassIdentity,
  pass: WalletPass,
) {
  const { colors } = pass.business;
  return {
    passTypeIdentifier: identity.passTypeIdentifier,
    teamIdentifier: identity.teamIdentifier,
    serialNumber: pass.serialNumber,
    organizationName: pass.business.name,
    description: `${pass.program.name} de ${pass.business.name}`,
    logoText: pass.business.name,
    backgroundColor: hexToRgb(colors.background),
    foregroundColor: hexToRgb(colors.foreground),
    labelColor: hexToRgb(colors.label),
    ...(pass.voided && { voided: true }),
    ...(identity.webServiceURL && {
      webServiceURL: identity.webServiceURL,
      authenticationToken: pass.authToken,
    }),
  };
}

// changeMessage is what iOS shows on the lock screen when the value changes.
export function buildApplePassFields(pass: WalletPass) {
  const hasCoupons = pass.coupons.length > 0;
  return {
    headerFields: [
      {
        key: 'stamps',
        label: 'SELLOS',
        value: stampsText(pass),
        changeMessage: 'Ahora tienes %@ sellos',
      },
    ],
    primaryFields: [
      { key: 'reward', label: 'AL COMPLETAR', value: pass.program.rewardText },
    ],
    secondaryFields: [
      ...(pass.customerName
        ? [{ key: 'customer', label: 'CLIENTE', value: pass.customerName }]
        : []),
      {
        key: 'rewards',
        label: 'PREMIOS',
        value: rewardsText(pass.rewardsReady),
        changeMessage: 'Premios: %@',
      },
    ],
    // No changeMessage: a new coupon updates every card at once, and only a
    // message, with its limit, may make the phones ring.
    auxiliaryFields: hasCoupons
      ? [
          {
            key: 'coupon-summary',
            label: couponsLabel(pass.coupons).toUpperCase(),
            value: couponsSummary(pass.coupons),
          },
        ]
      : [],
    backFields: [
      // On every active card: iOS rings when a field's value changes, so the
      // field has to be there before the first message. Off a voided one, or
      // losing its last message would ring the phone.
      ...(pass.voided
        ? []
        : [
            {
              key: 'message',
              label: 'Mensajes',
              value: messageText(pass),
              changeMessage: '%@',
            },
          ]),
      ...(hasCoupons
        ? [
            {
              key: 'coupons',
              label: couponsLabel(pass.coupons),
              value: couponsText(pass.coupons),
            },
          ]
        : []),
      {
        key: 'how',
        label: 'Cómo funciona',
        value: `Muestra esta tarjeta en cada compra para recibir un sello. Al juntar ${pass.program.stampsRequired} te llevas ${pass.program.rewardText}.`,
      },
      { key: 'code', label: 'Código de tu tarjeta', value: pass.serialNumber },
      { key: 'fidelify', value: 'Tarjeta digital por Fidelify' },
    ],
    barcode: {
      message: pass.serialNumber,
      format: 'PKBarcodeFormatQR' as const,
      messageEncoding: 'iso-8859-1',
      altText: pass.serialNumber,
    },
  };
}
