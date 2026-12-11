export const MAX_PROGRAM_NAME_LENGTH = 30;
export const MAX_REWARD_LENGTH = 40;
export const MIN_STAMPS = 1;
export const MAX_STAMPS = 20;
export const MAX_LOGO_BYTES = 500 * 1024;
export const MIN_LOGO_SIDE = 100;

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const PROVISIONAL_HOSTS = ['localhost', '127.0.0.1'];
const PROVISIONAL_DOMAINS = ['.vercel.app', '.workers.dev', '.railway.app'];

const stampsLabel = (stamps: number) =>
  stamps === 1 ? '1 sello' : `${stamps} sellos`;

// IHDR is always the first chunk, so the size is at a fixed offset.
export function pngSize(
  bytes: Uint8Array,
): { width: number; height: number } | null {
  if (bytes.length < 24) return null;
  if (!PNG_SIGNATURE.every((byte, i) => bytes[i] === byte)) return null;
  if (String.fromCharCode(...bytes.subarray(12, 16)) !== 'IHDR') return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

export function checkLogo(bytes: Uint8Array) {
  const size = pngSize(bytes);
  if (!size) throw new Error('El logo tiene que ser una imagen PNG');
  if (bytes.length > MAX_LOGO_BYTES)
    throw new Error(
      `El logo no puede pasar de ${MAX_LOGO_BYTES / 1024} KB. Prueba con una versión más liviana`,
    );
  if (size.width < MIN_LOGO_SIDE || size.height < MIN_LOGO_SIDE)
    throw new Error(
      `El logo tiene que medir al menos ${MIN_LOGO_SIDE} × ${MIN_LOGO_SIDE} píxeles`,
    );
}

export function stampsTooLowMessage(stamps: number, cards: number) {
  return cards === 1
    ? `No puedes bajar a ${stampsLabel(stamps)}: 1 tarjeta ya tiene ${stamps} o más. Tiene que completar su premio primero`
    : `No puedes bajar a ${stampsLabel(stamps)}: ${cards} tarjetas ya tienen ${stamps} o más. Tienen que completar su premio primero`;
}

export function joinUrl(webUrl: string, slug: string) {
  return `${webUrl.replace(/\/+$/, '')}/join/${encodeURIComponent(slug)}`;
}

// A QR printed with a platform's own domain stops working when the page moves
// to the final one.
export function isPrintable(url: string) {
  const { protocol, hostname } = new URL(url);
  return (
    protocol === 'https:' &&
    !PROVISIONAL_HOSTS.includes(hostname) &&
    !PROVISIONAL_DOMAINS.some((domain) => hostname.endsWith(domain))
  );
}

export function logoUrl(apiUrl: string | null, slug: string, version: Date) {
  const origin = apiUrl?.replace(/\/+$/, '') ?? '';
  return `${origin}/api/public/businesses/${encodeURIComponent(slug)}/logo.png?v=${version.getTime()}`;
}
