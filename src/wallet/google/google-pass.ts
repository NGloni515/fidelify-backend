import {
  couponsLabel,
  couponsText,
  rewardsText,
  stampsText,
  VOIDED_TEXT,
  type WalletPass,
} from '../wallet-pass.js';

const LANGUAGE = 'es';

const localized = (value: string) => ({
  defaultValue: { language: LANGUAGE, value },
});

export function googleClassId(issuerId: string, programId: string) {
  return `${issuerId}.fidelify_program_${programId}`;
}

export function googleObjectId(issuerId: string, passId: string) {
  return `${issuerId}.fidelify_pass_${passId}`;
}

export function buildGoogleClass(issuerId: string, pass: WalletPass) {
  const field = (id: string) => ({
    firstValue: {
      fields: [{ fieldPath: `object.textModulesData['${id}']` }],
    },
  });
  return {
    id: googleClassId(issuerId, pass.program.id),
    classTemplateInfo: {
      cardTemplateOverride: {
        cardRowTemplateInfos: [
          {
            twoItems: { startItem: field('stamps'), endItem: field('rewards') },
          },
        ],
      },
    },
  };
}

// The part of the object that can change once saved; also the PATCH body.
// INACTIVE moves a voided card to the expired passes of the wallet.
export function buildGoogleUpdate(pass: WalletPass) {
  return {
    state: pass.voided ? 'INACTIVE' : 'ACTIVE',
    // Google keeps every message it was sent, and one can be a birthday
    // greeting, with the name in it.
    ...(pass.voided && { messages: [] }),
    cardTitle: localized(pass.business.name),
    subheader: localized(pass.program.name),
    hexBackgroundColor: pass.business.colors.background,
    ...(pass.business.logoUrl && {
      logo: {
        sourceUri: { uri: pass.business.logoUrl },
        contentDescription: localized(pass.business.name),
      },
    }),
    header: localized(pass.customerName ?? VOIDED_TEXT),
    textModulesData: [
      { id: 'stamps', header: 'Sellos', body: stampsText(pass) },
      {
        id: 'rewards',
        header: 'Premios',
        body: rewardsText(pass.rewardsReady),
      },
      { id: 'reward', header: 'Al completar', body: pass.program.rewardText },
      ...(pass.coupons.length > 0
        ? [
            {
              id: 'coupons',
              header: couponsLabel(pass.coupons),
              body: couponsText(pass.coupons),
            },
          ]
        : []),
    ],
  };
}

export function buildGoogleObject(issuerId: string, pass: WalletPass) {
  return {
    id: googleObjectId(issuerId, pass.id),
    classId: googleClassId(issuerId, pass.program.id),
    barcode: {
      type: 'QR_CODE',
      value: pass.serialNumber,
      alternateText: pass.serialNumber,
    },
    ...buildGoogleUpdate(pass),
  };
}
