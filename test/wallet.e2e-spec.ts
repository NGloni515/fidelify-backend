import { INestApplication } from '@nestjs/common';
import { execFileSync } from 'node:child_process';
import { createVerify, generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { TIME_ZONE } from '../src/common/time-zone.js';
import { BirthdayCouponsService } from '../src/coupons/birthday-coupons.service.js';
import { addDays } from '../src/coupons/coupon-rules.js';
import { localDay } from '../src/dashboard/dashboard-rules.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { ApnsClient } from '../src/wallet/apple/apns-client.js';
import {
  createBusiness,
  createOwner,
  resetDatabase,
  STAFF_PASSWORD,
} from './helpers/fixtures.js';
import { WALLET_ENV } from './test-env.js';

const ISSUER_ID = '3388000000000000001';
const today = () => localDay(new Date(), TIME_ZONE);
const PASS_TYPE_ID = 'pass.test.fidelify.loyalty';

function png(width: number, height: number) {
  const bytes = Buffer.alloc(33);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  bytes.set([0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52], 8);
  bytes.writeUInt32BE(width, 16);
  bytes.writeUInt32BE(height, 20);
  return bytes;
}

const binary = (
  res: request.Response,
  callback: (e: null, b: Buffer) => void,
) => {
  const chunks: Buffer[] = [];
  res.on('data', (chunk: Buffer) => chunks.push(chunk));
  res.on('end', () => callback(null, Buffer.concat(chunks)));
};

describe('Wallet (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let less: Awaited<ReturnType<typeof createBusiness>>;
  let workdir: string;
  let googlePublicKey: string;
  let token: string;
  let ownerToken: string;
  const fetchMock = vi.fn();
  const apns = {
    statusFor: {} as Record<string, number>,
    pushes: [] as { topic: string; pushTokens: string[] }[],
    async push(_credentials: unknown, topic: string, pushTokens: string[]) {
      this.pushes.push({ topic, pushTokens });
      return pushTokens.map((pushToken) => ({
        pushToken,
        status: this.statusFor[pushToken] ?? 200,
      }));
    },
  };

  const server = () => app.getHttpServer();
  const applePass = `ApplePass secret-token-less`;
  const registration = `/api/wallet/apple/v1/devices/device-1/registrations/${PASS_TYPE_ID}/FL-LESS`;
  const register = (pushToken = 'push-token-1') =>
    request(server())
      .post(registration)
      .set('Authorization', applePass)
      .send({ pushToken });
  const stamp = (count = 1) =>
    request(server())
      .post('/api/passes/FL-LESS/stamp')
      .set('Authorization', `Bearer ${token}`)
      .send({ count });
  const erase = () =>
    request(server())
      .delete(`/api/customers/${less.customer.id}`)
      .set('Authorization', `Bearer ${ownerToken}`);
  const sendMessage = (message = 'Hoy 2x1 en conos') =>
    request(server())
      .post('/api/notifications')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ message, audience: 'ALL' });
  const createCoupon = () =>
    request(server())
      .post('/api/coupons')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        title: '2x1 en conos',
        details: 'Pide dos conos y paga uno.',
        startsOn: today(),
        endsOn: addDays(today(), 7),
        maxUses: 50,
      });
  const editCard = (body: object) =>
    request(server())
      .patch('/api/card')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send(body);
  const uploadLogo = (file: Buffer) =>
    request(server())
      .put('/api/card/logo')
      .set('Authorization', `Bearer ${ownerToken}`)
      .attach('logo', file, { filename: 'logo.png', contentType: 'image/png' });
  const couponText = () =>
    `2x1 en conos\nPide dos conos y paga uno.\nHasta el ${new Intl.DateTimeFormat(
      'es-EC',
      { day: 'numeric', month: 'long', timeZone: 'UTC' },
    ).format(
      new Date(`${addDays(today(), 7)}T00:00:00Z`),
    )}, para los primeros 50 clientes.\n\nMuestra esta tarjeta en la caja para usarlo.`;
  // Every object call answers 404: the card is in no Google Wallet.
  const googleHasNoCard = () =>
    fetchMock.mockImplementation(async (url: string) =>
      String(url).includes('oauth2.googleapis.com')
        ? Response.json({ access_token: 'google-token', expires_in: 3600 })
        : new Response(null, { status: 404 }),
    );
  const googleCalls = () =>
    fetchMock.mock.calls
      .map(([url, init]) => ({
        url: String(url),
        method: init?.method as string,
        body: init?.body,
      }))
      .filter(({ url }) => url.includes('walletobjects.googleapis.com'));
  const dayText = (day: string) =>
    new Intl.DateTimeFormat('es-EC', {
      day: 'numeric',
      month: 'long',
      timeZone: 'UTC',
    }).format(new Date(`${day}T00:00:00Z`));
  const greeting = () =>
    `¡Feliz cumpleaños, Cliente! Tu regalo: 1 cono gratis. Muestra tu tarjeta en la caja hasta el ${dayText(addDays(today(), 6))}.`;
  const giveBirthdayCoupon = async () => {
    await prisma.birthdayCoupon.create({
      data: {
        businessId: less.business.id,
        title: '1 cono gratis',
        active: true,
      },
    });
    await prisma.customer.update({
      where: { id: less.customer.id },
      data: {
        birthDate: new Date(`2000${today().slice(4)}T00:00:00Z`),
        createdAt: new Date(Date.now() - 60 * 24 * 60 * 60 * 1000),
      },
    });
    expect(await app.get(BirthdayCouponsService).giveAll()).toBe(1);
  };
  const readPass = (pkpass: Buffer, entry: string) => {
    const file = join(workdir, 'downloaded.pkpass');
    writeFileSync(file, pkpass);
    return execFileSync('unzip', ['-p', file, entry]);
  };

  beforeAll(async () => {
    workdir = mkdtempSync(join(tmpdir(), 'fidelify-wallet-'));

    const google = generateKeyPairSync('rsa', {
      modulusLength: 2048,
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    });
    googlePublicKey = google.publicKey;
    process.env.GOOGLE_WALLET_ISSUER_ID = ISSUER_ID;
    process.env.GOOGLE_WALLET_SERVICE_ACCOUNT = JSON.stringify({
      client_email: 'fidelify@test.iam.gserviceaccount.com',
      private_key: google.privateKey,
    });

    // A self-signed certificate stands in for Apple's: it exercises the real
    // signing path, though a phone would reject the result.
    const cert = join(workdir, 'cert.pem');
    const key = join(workdir, 'key.pem');
    execFileSync(
      'openssl',
      // prettier-ignore
      ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', cert, '-days', '1', '-subj', '/CN=Pass Type ID: test/OU=TEAM123456/O=Fidelify Test'],
      { stdio: 'ignore' },
    );
    process.env.APPLE_PASS_TYPE_ID = PASS_TYPE_ID;
    process.env.APPLE_TEAM_ID = 'TEAM123456';
    process.env.APPLE_PASS_CERT = cert;
    process.env.APPLE_PASS_KEY = key;
    process.env.APPLE_WWDR_CERT = cert;
    process.env.PUBLIC_API_URL = 'https://api.fidelify.test';

    // Imported here, not at the top: the config module reads the environment
    // when the app module loads, so the credentials above must already be set.
    const { createTestApp } = await import('./helpers/app.js');
    app = await createTestApp((builder) =>
      builder.overrideProvider(ApnsClient).useValue(apns),
    );
    prisma = app.get(PrismaService);
  });

  beforeEach(async () => {
    await resetDatabase(prisma);
    less = await createBusiness(prisma, 'less');
    await prisma.business.update({
      where: { id: less.business.id },
      data: {
        colors: {
          background: '#591223',
          foreground: '#EDE7AB',
          label: '#91CBFB',
        },
      },
    });
    const login = await request(server())
      .post('/api/auth/login')
      .send({ email: less.cashier.email, password: STAFF_PASSWORD })
      .expect(200);
    token = login.body.accessToken;
    const owner = await createOwner(prisma, less);
    ownerToken = (
      await request(server())
        .post('/api/auth/login')
        .send({ email: owner.email, password: STAFF_PASSWORD })
        .expect(200)
    ).body.accessToken;

    apns.pushes = [];
    apns.statusFor = {};
    fetchMock.mockReset();
    fetchMock.mockImplementation(async (url: string) =>
      String(url).includes('oauth2.googleapis.com')
        ? Response.json({ access_token: 'google-token', expires_in: 3600 })
        : Response.json({}),
    );
    vi.stubGlobal('fetch', fetchMock);
  });

  afterAll(async () => {
    vi.unstubAllGlobals();
    await app.close();
    for (const key of WALLET_ENV) process.env[key] = '';
    rmSync(workdir, { recursive: true, force: true });
  });

  it('links a new customer to both wallets', async () => {
    const res = await request(server())
      .post('/api/public/businesses/less/join')
      .send({ name: 'Ana Torres', phone: '0990000001', consent: true })
      .expect(201);

    const { serialNumber } = res.body;
    expect(res.body).toMatchObject({
      appleWalletUrl: `/api/wallet/apple/${serialNumber}`,
      googleWalletUrl: `/api/wallet/google/${serialNumber}`,
    });
  });

  it('gives the owner the links to save a card again, ready for a QR', async () => {
    const res = await request(server())
      .get(`/api/customers/${less.customer.id}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);

    expect(res.body.passes[0].walletLinks).toEqual({
      apple: 'https://api.fidelify.test/api/wallet/apple/FL-LESS',
      google: 'https://api.fidelify.test/api/wallet/google/FL-LESS',
    });
  });

  describe('Google Wallet', () => {
    it('redirects to a save link signed by the service account', async () => {
      const res = await request(server())
        .get('/api/wallet/google/FL-LESS')
        .expect(302);

      const location = res.headers.location as string;
      expect(location.startsWith('https://pay.google.com/gp/v/save/')).toBe(
        true,
      );
      const [header, payload, signature] = location
        .split('/')
        .pop()!
        .split('.');
      const verified = createVerify('RSA-SHA256')
        .update(`${header}.${payload}`)
        .verify(googlePublicKey, signature, 'base64url');
      expect(verified).toBe(true);

      const claims = JSON.parse(Buffer.from(payload, 'base64url').toString());
      expect(claims).toMatchObject({
        iss: 'fidelify@test.iam.gserviceaccount.com',
        aud: 'google',
        typ: 'savetowallet',
      });
      const [object] = claims.payload.genericObjects;
      expect(object).toMatchObject({
        id: `${ISSUER_ID}.fidelify_pass_${less.pass.id}`,
        classId: `${ISSUER_ID}.fidelify_program_${less.program.id}`,
        state: 'ACTIVE',
        hexBackgroundColor: '#591223',
        barcode: { type: 'QR_CODE', value: 'FL-LESS' },
      });
      expect(object.cardTitle.defaultValue.value).toBe('Negocio less');
      expect(object.header.defaultValue.value).toBe('Cliente less');
      expect(object.textModulesData[0]).toEqual({
        id: 'stamps',
        header: 'Sellos',
        body: '0 de 3',
      });
      expect(claims.payload.genericClasses[0].id).toBe(object.classId);
      expect(JSON.stringify(claims)).not.toContain('secret-token');
      expect(JSON.stringify(claims)).not.toContain('0991234567');
    });

    it('answers 404 for a card that does not exist', async () => {
      await request(server()).get('/api/wallet/google/FL-NADIE').expect(404);
    });

    it('updates the saved card after a stamp', async () => {
      await stamp().expect(201);

      const [patch, ...rest] = googleCalls();
      expect(rest).toEqual([]);
      expect(patch.method).toBe('PATCH');
      expect(patch.url).toBe(
        `https://walletobjects.googleapis.com/walletobjects/v1/genericobject/${ISSUER_ID}.fidelify_pass_${less.pass.id}`,
      );
      expect(JSON.parse(patch.body)).toMatchObject({
        state: 'ACTIVE',
        header: { defaultValue: { value: 'Cliente less' } },
      });
      expect(JSON.parse(patch.body).textModulesData[0].body).toBe('1 de 3');
    });

    it('expires the saved card, without the name, when the customer is erased', async () => {
      await erase().expect(204);

      const [patch, ...rest] = googleCalls();
      expect(rest).toEqual([]);
      expect(patch.method).toBe('PATCH');
      expect(JSON.parse(patch.body)).toMatchObject({
        state: 'INACTIVE',
        messages: [],
        header: { defaultValue: { value: 'Tarjeta anulada' } },
      });
      expect(patch.body).not.toContain('Cliente less');
      await request(server()).get('/api/wallet/google/FL-LESS').expect(404);
    });

    it('notifies the customer when the card is completed', async () => {
      await stamp(3).expect(201);

      const [, message] = googleCalls();
      expect(message.method).toBe('POST');
      expect(message.url.endsWith('/addMessage')).toBe(true);
      expect(JSON.parse(message.body).message).toMatchObject({
        header: 'Negocio less',
        body: '¡Completaste tu tarjeta! Te espera 1 helado gratis.',
        messageType: 'TEXT_AND_NOTIFY',
      });
    });

    it('rings the saved card with a message from the owner', async () => {
      const res = await sendMessage().expect(201);

      const [message, ...rest] = googleCalls();
      expect(rest).toEqual([]);
      expect(message.method).toBe('POST');
      expect(message.url).toBe(
        `https://walletobjects.googleapis.com/walletobjects/v1/genericobject/${ISSUER_ID}.fidelify_pass_${less.pass.id}/addMessage`,
      );
      expect(JSON.parse(message.body).message).toEqual({
        id: `message-${res.body.id}`,
        header: 'Negocio less',
        body: 'Hoy 2x1 en conos',
        messageType: 'TEXT_AND_NOTIFY',
      });
      expect(res.body.reached).toBe(1);
    });

    it('shows a new coupon on the saved card without ringing it', async () => {
      await createCoupon().expect(201);

      const [patch, ...rest] = googleCalls();
      expect(rest).toEqual([]);
      expect(patch.method).toBe('PATCH');
      expect(patch.url).toBe(
        `https://walletobjects.googleapis.com/walletobjects/v1/genericobject/${ISSUER_ID}.fidelify_pass_${less.pass.id}`,
      );
      expect(JSON.parse(patch.body).textModulesData).toContainEqual({
        id: 'coupons',
        header: 'Cupón',
        body: couponText(),
      });
    });

    it('shows the birthday coupon on the saved card and rings it with a greeting', async () => {
      await giveBirthdayCoupon();

      const [patch, message, ...rest] = googleCalls();
      expect(rest).toEqual([]);
      expect(patch.method).toBe('PATCH');
      expect(JSON.parse(patch.body).textModulesData).toContainEqual({
        id: 'coupons',
        header: 'Cupón',
        body: `1 cono gratis\nPor tu cumpleaños, hasta el ${dayText(addDays(today(), 6))}.\n\nMuestra esta tarjeta en la caja para usarlo.`,
      });
      const coupon = await prisma.coupon.findFirstOrThrow();
      expect(message.url).toBe(
        `https://walletobjects.googleapis.com/walletobjects/v1/genericobject/${ISSUER_ID}.fidelify_pass_${less.pass.id}/addMessage`,
      );
      expect(JSON.parse(message.body).message).toEqual({
        id: `birthday-${coupon.id}`,
        header: 'Negocio less',
        body: greeting(),
        messageType: 'TEXT_AND_NOTIFY',
      });
    });

    it('carries a new name, color and logo of the card to the saved card', async () => {
      await editCard({
        programName: 'Tarjeta Less',
        rewardText: '1 yogurt gratis',
        backgroundColor: '#000000',
      }).expect(200);

      const [patch, ...rest] = googleCalls();
      expect(rest).toEqual([]);
      expect(patch.method).toBe('PATCH');
      const body = JSON.parse(patch.body);
      expect(body).toMatchObject({
        cardTitle: { defaultValue: { value: 'Negocio less' } },
        subheader: { defaultValue: { value: 'Tarjeta Less' } },
        hexBackgroundColor: '#000000',
      });
      expect(body.textModulesData).toContainEqual({
        id: 'reward',
        header: 'Al completar',
        body: '1 yogurt gratis',
      });
      expect(body.logo).toBeUndefined();

      fetchMock.mockClear();
      const { body: card } = await uploadLogo(png(100, 100)).expect(200);

      const [withLogo] = googleCalls();
      expect(JSON.parse(withLogo.body).logo).toEqual({
        sourceUri: { uri: `https://api.fidelify.test${card.logoUrl}` },
        contentDescription: {
          defaultValue: { language: 'es', value: 'Negocio less' },
        },
      });
    });

    it('does not count a card that is in no Google Wallet', async () => {
      googleHasNoCard();

      const res = await sendMessage().expect(201);

      expect(res.body.reached).toBe(0);
    });

    it('skips the message when the customer never saved the card', async () => {
      googleHasNoCard();

      await stamp(3).expect(201);

      expect(googleCalls().map(({ method }) => method)).toEqual(['PATCH']);
    });

    it('still gives the stamp when Google is down', async () => {
      fetchMock.mockRejectedValue(new Error('network down'));

      const res = await stamp().expect(201);

      expect(res.body.balance).toBe(1);
    });
  });

  describe('Apple Wallet', () => {
    it('serves a signed card with the brand of the business', async () => {
      const res = await request(server())
        .get('/api/wallet/apple/FL-LESS')
        .buffer(true)
        .parse(binary)
        .expect(200);

      expect(res.headers['content-type']).toBe('application/vnd.apple.pkpass');
      const pass = JSON.parse(readPass(res.body, 'pass.json').toString());
      expect(pass).toMatchObject({
        passTypeIdentifier: PASS_TYPE_ID,
        teamIdentifier: 'TEAM123456',
        serialNumber: 'FL-LESS',
        organizationName: 'Negocio less',
        backgroundColor: 'rgb(89, 18, 35)',
        foregroundColor: 'rgb(237, 231, 171)',
        labelColor: 'rgb(145, 203, 251)',
        webServiceURL: 'https://api.fidelify.test/api/wallet/apple/',
        authenticationToken: 'secret-token-less',
      });
      expect(pass.storeCard.headerFields[0]).toMatchObject({
        key: 'stamps',
        value: '0 de 3',
      });
      expect(pass.barcodes[0]).toMatchObject({
        message: 'FL-LESS',
        format: 'PKBarcodeFormatQR',
      });
      expect(pass.storeCard.secondaryFields[0]).toMatchObject({
        key: 'customer',
        value: 'Cliente less',
      });
      expect(pass.voided).toBeUndefined();
      expect(JSON.stringify(pass)).not.toContain('0991234567');
      expect(readPass(res.body, 'manifest.json').length).toBeGreaterThan(0);
      expect(readPass(res.body, 'signature').length).toBeGreaterThan(0);
      expect(readPass(res.body, 'icon.png').length).toBeGreaterThan(0);
    });

    it('puts the uploaded logo on the card and pushes it to the phone', async () => {
      await register().expect(201);
      const logo = png(320, 100);

      await uploadLogo(logo).expect(200);

      expect(apns.pushes).toEqual([
        { topic: PASS_TYPE_ID, pushTokens: ['push-token-1'] },
      ]);
      const res = await request(server())
        .get('/api/wallet/apple/FL-LESS')
        .buffer(true)
        .parse(binary)
        .expect(200);
      expect(Buffer.compare(readPass(res.body, 'logo.png'), logo)).toBe(0);
      expect(Buffer.compare(readPass(res.body, 'logo@2x.png'), logo)).toBe(0);
    });

    it('registers a device only with the token of that card', async () => {
      await request(server())
        .post(registration)
        .send({ pushToken: 'push-token-1' })
        .expect(401);
      await request(server())
        .post(registration)
        .set('Authorization', 'ApplePass secret-token-otro')
        .send({ pushToken: 'push-token-1' })
        .expect(401);

      await register().expect(201);
      await register('push-token-2').expect(200);

      const registrations = await prisma.appleDeviceRegistration.findMany();
      expect(registrations).toHaveLength(1);
      expect(registrations[0]).toMatchObject({
        deviceLibraryId: 'device-1',
        pushToken: 'push-token-2',
        passId: less.pass.id,
      });
      const pass = await prisma.pass.findUniqueOrThrow({
        where: { id: less.pass.id },
      });
      expect(pass.platform).toBe('APPLE');
    });

    it('rejects a pass type that is not ours', async () => {
      await request(server())
        .post(registration.replace(PASS_TYPE_ID, 'pass.com.otro'))
        .set('Authorization', applePass)
        .send({ pushToken: 'push-token-1' })
        .expect(404);
    });

    it('tells a device which cards changed since its last visit', async () => {
      const list = `/api/wallet/apple/v1/devices/device-1/registrations/${PASS_TYPE_ID}`;
      await request(server()).get(list).expect(204);

      await register().expect(201);
      const first = await request(server()).get(list).expect(200);
      expect(first.body.serialNumbers).toEqual(['FL-LESS']);

      await request(server())
        .get(list)
        .query({ passesUpdatedSince: first.body.lastUpdated })
        .expect(204);

      await stamp().expect(201);
      const afterStamp = await request(server())
        .get(list)
        .query({ passesUpdatedSince: first.body.lastUpdated })
        .expect(200);
      expect(afterStamp.body.serialNumbers).toEqual(['FL-LESS']);
    });

    it('serves the latest card to a registered device, or 304 if unchanged', async () => {
      const latest = `/api/wallet/apple/v1/passes/${PASS_TYPE_ID}/FL-LESS`;
      await request(server()).get(latest).expect(401);

      await stamp(2).expect(201);
      const res = await request(server())
        .get(latest)
        .set('Authorization', applePass)
        .buffer(true)
        .parse(binary)
        .expect(200);
      const pass = JSON.parse(readPass(res.body, 'pass.json').toString());
      expect(pass.storeCard.headerFields[0].value).toBe('2 de 3');

      await request(server())
        .get(latest)
        .set('Authorization', applePass)
        .set('If-Modified-Since', res.headers['last-modified'])
        .expect(304);
    });

    it('pushes to every registered device after a stamp', async () => {
      await register().expect(201);

      await stamp().expect(201);

      expect(apns.pushes).toEqual([
        { topic: PASS_TYPE_ID, pushTokens: ['push-token-1'] },
      ]);
    });

    it('voids the card in the phone, without the name, when the customer is erased', async () => {
      const list = `/api/wallet/apple/v1/devices/device-1/registrations/${PASS_TYPE_ID}`;
      await register().expect(201);
      await giveBirthdayCoupon();
      apns.pushes = [];
      const before = await request(server()).get(list).expect(200);

      await erase().expect(204);

      expect(apns.pushes).toEqual([
        { topic: PASS_TYPE_ID, pushTokens: ['push-token-1'] },
      ]);
      const changed = await request(server())
        .get(list)
        .query({ passesUpdatedSince: before.body.lastUpdated })
        .expect(200);
      expect(changed.body.serialNumbers).toEqual(['FL-LESS']);
      const res = await request(server())
        .get(`/api/wallet/apple/v1/passes/${PASS_TYPE_ID}/FL-LESS`)
        .set('Authorization', applePass)
        .buffer(true)
        .parse(binary)
        .expect(200);
      const pass = JSON.parse(readPass(res.body, 'pass.json').toString());
      expect(pass.voided).toBe(true);
      // "Cliente" is the first name the birthday greeting carries.
      expect(JSON.stringify(pass)).not.toContain('Cliente');
      // Without its last message the field would change, and ring the phone.
      expect(pass.storeCard.backFields).not.toContainEqual(
        expect.objectContaining({ key: 'message' }),
      );
      await request(server()).get('/api/wallet/apple/FL-LESS').expect(404);
    });

    it('rings the phone with a message from the owner, and keeps it on the back', async () => {
      const list = `/api/wallet/apple/v1/devices/device-1/registrations/${PASS_TYPE_ID}`;
      const latest = () =>
        request(server())
          .get(`/api/wallet/apple/v1/passes/${PASS_TYPE_ID}/FL-LESS`)
          .set('Authorization', applePass)
          .buffer(true)
          .parse(binary)
          .expect(200);
      const backMessage = (res: request.Response) =>
        JSON.parse(readPass(res.body, 'pass.json').toString()).storeCard
          .backFields[0];
      await register().expect(201);
      expect(backMessage(await latest())).toEqual({
        key: 'message',
        label: 'Mensajes',
        value: 'Aquí verás los mensajes de Negocio less.',
        changeMessage: '%@',
      });
      const before = await request(server()).get(list).expect(200);
      // Whatever reached counts is Apple's.
      googleHasNoCard();

      const res = await sendMessage().expect(201);

      expect(res.body.reached).toBe(1);
      expect(apns.pushes).toEqual([
        { topic: PASS_TYPE_ID, pushTokens: ['push-token-1'] },
      ]);
      const changed = await request(server())
        .get(list)
        .query({ passesUpdatedSince: before.body.lastUpdated })
        .expect(200);
      expect(changed.body.serialNumbers).toEqual(['FL-LESS']);
      expect(backMessage(await latest()).value).toBe('Hoy 2x1 en conos');
    });

    it('rings the phone with a birthday greeting and puts the gift on the card', async () => {
      await register().expect(201);
      googleHasNoCard();

      await giveBirthdayCoupon();

      expect(apns.pushes).toEqual([
        { topic: PASS_TYPE_ID, pushTokens: ['push-token-1'] },
      ]);
      const res = await request(server())
        .get(`/api/wallet/apple/v1/passes/${PASS_TYPE_ID}/FL-LESS`)
        .set('Authorization', applePass)
        .buffer(true)
        .parse(binary)
        .expect(200);
      const card = JSON.parse(
        readPass(res.body, 'pass.json').toString(),
      ).storeCard;
      expect(card.auxiliaryFields).toEqual([
        { key: 'coupon-summary', label: 'CUPÓN', value: '1 cono gratis' },
      ]);
      expect(card.backFields[0]).toEqual({
        key: 'message',
        label: 'Mensajes',
        value: greeting(),
        changeMessage: '%@',
      });
    });

    it('puts a new coupon on the card without ringing, and takes it off once used', async () => {
      const list = `/api/wallet/apple/v1/devices/device-1/registrations/${PASS_TYPE_ID}`;
      const latest = async () =>
        JSON.parse(
          readPass(
            (
              await request(server())
                .get(`/api/wallet/apple/v1/passes/${PASS_TYPE_ID}/FL-LESS`)
                .set('Authorization', applePass)
                .buffer(true)
                .parse(binary)
                .expect(200)
            ).body,
            'pass.json',
          ).toString(),
        ).storeCard;
      await register().expect(201);
      expect((await latest()).auxiliaryFields ?? []).toEqual([]);
      const before = await request(server()).get(list).expect(200);

      const coupon = await createCoupon().expect(201);

      expect(apns.pushes).toEqual([
        { topic: PASS_TYPE_ID, pushTokens: ['push-token-1'] },
      ]);
      const changed = await request(server())
        .get(list)
        .query({ passesUpdatedSince: before.body.lastUpdated })
        .expect(200);
      expect(changed.body.serialNumbers).toEqual(['FL-LESS']);
      const card = await latest();
      expect(card.auxiliaryFields).toEqual([
        { key: 'coupon-summary', label: 'CUPÓN', value: '2x1 en conos' },
      ]);
      expect(card.backFields).toContainEqual({
        key: 'coupons',
        label: 'Cupón',
        value: couponText(),
      });

      await request(server())
        .post(`/api/passes/FL-LESS/coupons/${coupon.body.id}/redeem`)
        .set('Authorization', `Bearer ${token}`)
        .expect(201);

      expect(apns.pushes).toHaveLength(2);
      const used = await latest();
      expect(used.auxiliaryFields ?? []).toEqual([]);
      expect(JSON.stringify(used)).not.toContain('2x1 en conos');
    });

    it('does not count a phone that no longer has the card', async () => {
      await register().expect(201);
      apns.statusFor['push-token-1'] = 410;
      googleHasNoCard();

      const res = await sendMessage().expect(201);

      expect(res.body.reached).toBe(0);
      expect(await prisma.appleDeviceRegistration.count()).toBe(0);
    });

    it('forgets a device Apple reports as gone', async () => {
      await register().expect(201);
      apns.statusFor['push-token-1'] = 410;

      await stamp().expect(201);

      expect(await prisma.appleDeviceRegistration.count()).toBe(0);
    });

    it('unregisters a device', async () => {
      await register().expect(201);
      await request(server()).delete(registration).expect(401);

      await request(server())
        .delete(registration)
        .set('Authorization', applePass)
        .expect(200);

      expect(await prisma.appleDeviceRegistration.count()).toBe(0);
    });

    it('accepts the logs Apple Wallet reports', async () => {
      await request(server())
        .post('/api/wallet/apple/v1/log')
        .send({ logs: ['algo falló en el dispositivo'] })
        .expect(200);
    });
  });
});
