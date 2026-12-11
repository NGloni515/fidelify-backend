import { describe, expect, it } from 'vitest';
import {
  checkLogo,
  isPrintable,
  joinUrl,
  logoUrl,
  pngSize,
  stampsTooLowMessage,
} from './card-rules.js';

function png(width: number, height: number, padding = 0) {
  const bytes = new Uint8Array(33 + padding);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  bytes.set([0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52], 8);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width);
  view.setUint32(20, height);
  return bytes;
}

describe('pngSize', () => {
  it('reads the size from the header', () => {
    expect(pngSize(png(320, 100))).toEqual({ width: 320, height: 100 });
  });

  it('rejects what is not a PNG', () => {
    const jpeg = new Uint8Array(40);
    jpeg.set([0xff, 0xd8, 0xff, 0xe0]);
    expect(pngSize(jpeg)).toBeNull();
    expect(pngSize(png(320, 100).subarray(0, 20))).toBeNull();
  });
});

describe('checkLogo', () => {
  it('accepts a PNG of at least 100 × 100 up to 500 KB', () => {
    expect(() => checkLogo(png(100, 100))).not.toThrow();
    expect(() => checkLogo(png(660, 660, 512_000 - 33))).not.toThrow();
  });

  it('says what is wrong', () => {
    expect(() => checkLogo(new Uint8Array(40))).toThrow(
      'El logo tiene que ser una imagen PNG',
    );
    expect(() => checkLogo(png(660, 660, 512_001 - 33))).toThrow(
      'El logo no puede pasar de 500 KB. Prueba con una versión más liviana',
    );
    expect(() => checkLogo(png(320, 99))).toThrow(
      'El logo tiene que medir al menos 100 × 100 píxeles',
    );
  });
});

describe('stampsTooLowMessage', () => {
  it('counts the cards in the way', () => {
    expect(stampsTooLowMessage(6, 1)).toBe(
      'No puedes bajar a 6 sellos: 1 tarjeta ya tiene 6 o más. Tiene que completar su premio primero',
    );
    expect(stampsTooLowMessage(1, 3)).toBe(
      'No puedes bajar a 1 sello: 3 tarjetas ya tienen 1 o más. Tienen que completar su premio primero',
    );
  });
});

describe('joinUrl and isPrintable', () => {
  it('builds the link the counter QR points to', () => {
    expect(joinUrl('https://fidelifyec.com/', 'less')).toBe(
      'https://fidelifyec.com/join/less',
    );
  });

  it('only a final https domain can be printed', () => {
    expect(isPrintable('https://fidelifyec.com/join/less')).toBe(true);
    expect(isPrintable('https://fidelify-web.vercel.app/join/less')).toBe(
      false,
    );
    expect(isPrintable('http://localhost:5174/join/less')).toBe(false);
    expect(isPrintable('http://fidelifyec.com/join/less')).toBe(false);
  });
});

describe('logoUrl', () => {
  it('changes whenever the logo does', () => {
    const version = new Date('2027-02-10T05:00:00.000Z');
    expect(logoUrl('https://api.fidelifyec.com/', 'less', version)).toBe(
      'https://api.fidelifyec.com/api/public/businesses/less/logo.png?v=1802235600000',
    );
    expect(logoUrl(null, 'less', version)).toBe(
      '/api/public/businesses/less/logo.png?v=1802235600000',
    );
  });
});
