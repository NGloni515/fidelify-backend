import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createTestApp } from './helpers/app.js';
import {
  createBusiness,
  createOwner,
  resetDatabase,
  STAFF_PASSWORD,
} from './helpers/fixtures.js';

function png(width: number, height: number, padding = 0) {
  const bytes = Buffer.alloc(33 + padding);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  bytes.set([0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52], 8);
  bytes.writeUInt32BE(width, 16);
  bytes.writeUInt32BE(height, 20);
  return bytes;
}

describe('Card (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let less: Awaited<ReturnType<typeof createBusiness>>;
  let otro: Awaited<ReturnType<typeof createBusiness>>;
  let ownerToken: string;
  let cashierToken: string;

  const server = () => app.getHttpServer();
  const login = async (email: string) =>
    (
      await request(server())
        .post('/api/auth/login')
        .send({ email, password: STAFF_PASSWORD })
        .expect(200)
    ).body.accessToken as string;
  const get = (token = ownerToken) =>
    request(server()).get('/api/card').set('Authorization', `Bearer ${token}`);
  const update = (body: object, token = ownerToken) =>
    request(server())
      .patch('/api/card')
      .set('Authorization', `Bearer ${token}`)
      .send(body);
  const upload = (file: Buffer, token = ownerToken) =>
    request(server())
      .put('/api/card/logo')
      .set('Authorization', `Bearer ${token}`)
      .attach('logo', file, { filename: 'logo.png', contentType: 'image/png' });
  const removeLogo = (token = ownerToken) =>
    request(server())
      .delete('/api/card/logo')
      .set('Authorization', `Bearer ${token}`);
  const cardUpdatedAt = async (serialNumber: string) =>
    (
      await prisma.pass.findUniqueOrThrow({
        where: { serialNumber },
        select: { updatedAt: true },
      })
    ).updatedAt.getTime();

  beforeAll(async () => {
    app = await createTestApp();
    prisma = app.get(PrismaService);
  });

  beforeEach(async () => {
    await resetDatabase(prisma);
    less = await createBusiness(prisma, 'less');
    otro = await createBusiness(prisma, 'otro');
    ownerToken = await login((await createOwner(prisma, less)).email);
    cashierToken = await login(less.cashier.email);
  });

  afterAll(async () => {
    await app.close();
  });

  it('lets only the owner see and change the card', async () => {
    await request(server()).get('/api/card').expect(401);
    await get(cashierToken).expect(403);
    await update({ rewardText: '1 yogurt gratis' }, cashierToken).expect(403);
    await upload(png(100, 100), cashierToken).expect(403);
    await removeLogo(cashierToken).expect(403);
  });

  it('shows the card with its sign-up link, not yet printable', async () => {
    const { body } = await get().expect(200);
    expect(body).toEqual({
      business: { name: 'Negocio less', slug: 'less' },
      program: {
        name: 'Tarjeta de sellos',
        stampsRequired: 3,
        rewardText: '1 helado gratis',
      },
      colors: {
        background: '#C2185B',
        foreground: '#FFFFFF',
        label: '#FCE4EC',
      },
      logoUrl: null,
      joinUrl: 'http://localhost:5174/join/less',
      printable: false,
      limits: {
        maxProgramNameLength: 30,
        maxRewardLength: 40,
        minStamps: 1,
        maxStamps: 20,
        maxLogoBytes: 512_000,
        minLogoSide: 100,
      },
    });
  });

  it('changes the name, reward and colors, and refreshes only its own cards', async () => {
    const lessBefore = await cardUpdatedAt('FL-LESS');
    const otroBefore = await cardUpdatedAt('FL-OTRO');

    const { body } = await update({
      programName: '  Tarjeta Less ',
      rewardText: '1 yogurt gratis',
      backgroundColor: '#591223',
      foregroundColor: '#ede7ab',
      labelColor: '#91cbfb',
    }).expect(200);

    expect(body.program).toEqual({
      name: 'Tarjeta Less',
      stampsRequired: 3,
      rewardText: '1 yogurt gratis',
    });
    expect(body.colors).toEqual({
      background: '#591223',
      foreground: '#EDE7AB',
      label: '#91CBFB',
    });
    expect(await cardUpdatedAt('FL-LESS')).toBeGreaterThan(lessBefore);
    expect(await cardUpdatedAt('FL-OTRO')).toBe(otroBefore);
    const other = await prisma.program.findUniqueOrThrow({
      where: { id: otro.program.id },
    });
    expect(other.name).toBe('Tarjeta de sellos');
    expect(other.rewardText).toBe('1 helado gratis');

    const onlyLabel = await update({ labelColor: '#FFFFFF' }).expect(200);
    expect(onlyLabel.body.colors).toEqual({
      background: '#591223',
      foreground: '#EDE7AB',
      label: '#FFFFFF',
    });
  });

  it('says what is wrong with each field', async () => {
    const message = async (body: object) =>
      (await update(body).expect(400)).body.message;

    expect(await message({ programName: ' ' })).toEqual([
      'Escribe el nombre de la tarjeta',
    ]);
    expect(await message({ rewardText: 'x'.repeat(41) })).toEqual([
      'El premio no puede pasar de 40 caracteres',
    ]);
    expect(await message({ stampsRequired: 0 })).toEqual([
      'La tarjeta tiene que pedir al menos 1 sello',
    ]);
    expect(await message({ stampsRequired: 21 })).toEqual([
      'La tarjeta puede pedir hasta 20 sellos',
    ]);
    expect(await message({ backgroundColor: 'rojo' })).toEqual([
      'Cada color tiene que ser un código como #591223',
    ]);
    await update({ slug: 'otro-slug' }).expect(400);
  });

  it('raises the stamps, and lowers them only if no card holds that many', async () => {
    await prisma.pass.update({
      where: { id: less.pass.id },
      data: { balance: 2 },
    });
    await prisma.pass.create({
      data: {
        programId: less.program.id,
        serialNumber: 'FL-ANULADA',
        authToken: 'secret-token-anulada',
        status: 'VOIDED',
        balance: 2,
      },
    });

    const refused = await update({
      rewardText: '1 yogurt gratis',
      stampsRequired: 2,
    }).expect(400);
    expect(refused.body.message).toBe(
      'No puedes bajar a 2 sellos: 1 tarjeta ya tiene 2 o más. Tiene que completar su premio primero',
    );
    expect((await get()).body.program).toEqual({
      name: 'Tarjeta de sellos',
      stampsRequired: 3,
      rewardText: '1 helado gratis',
    });

    expect(
      (await update({ stampsRequired: 5 }).expect(200)).body.program
        .stampsRequired,
    ).toBe(5);

    await prisma.pass.update({
      where: { id: less.pass.id },
      data: { balance: 1 },
    });
    expect(
      (await update({ stampsRequired: 2 }).expect(200)).body.program
        .stampsRequired,
    ).toBe(2);
  });

  it('stores the logo and serves it to everyone, changing its URL each time', async () => {
    const first = png(100, 100);
    const { body } = await upload(first).expect(200);
    expect(body.logoUrl).toMatch(
      /^\/api\/public\/businesses\/less\/logo\.png\?v=\d+$/,
    );

    const served = await request(server()).get(body.logoUrl).expect(200);
    expect(served.headers['content-type']).toBe('image/png');
    expect(served.headers['cache-control']).toBe(
      'public, max-age=31536000, immutable',
    );
    expect(served.headers['x-content-type-options']).toBe('nosniff');
    expect(Buffer.compare(served.body as Buffer, first)).toBe(0);
    const unversioned = await request(server())
      .get('/api/public/businesses/less/logo.png')
      .expect(200);
    expect(unversioned.headers['cache-control']).toBe('no-cache');

    const publicPage = await request(server())
      .get('/api/public/businesses/less')
      .expect(200);
    expect(publicPage.body.business.logoUrl).toBe(body.logoUrl);

    const second = await upload(png(200, 200)).expect(200);
    expect(second.body.logoUrl).not.toBe(body.logoUrl);

    await request(server())
      .get('/api/public/businesses/otro/logo.png')
      .expect(404);
    await prisma.business.update({
      where: { id: less.business.id },
      data: { active: false },
    });
    await request(server())
      .get('/api/public/businesses/less/logo.png')
      .expect(404);
  });

  it('refuses what is not a usable PNG', async () => {
    const message = async (req: request.Test) =>
      (await req.expect(400)).body.message;

    expect(
      await message(
        request(server())
          .put('/api/card/logo')
          .set('Authorization', `Bearer ${ownerToken}`),
      ),
    ).toBe('Elige una imagen PNG');
    expect(await message(upload(Buffer.from('GIF89a and more bytes')))).toBe(
      'El logo tiene que ser una imagen PNG',
    );
    expect(await message(upload(png(400, 400, 512_001 - 33)))).toBe(
      'El logo no puede pasar de 500 KB. Prueba con una versión más liviana',
    );
    expect(await message(upload(png(320, 50)))).toBe(
      'El logo tiene que medir al menos 100 × 100 píxeles',
    );
    expect((await get()).body.logoUrl).toBeNull();
  });

  it('removes the logo', async () => {
    await upload(png(100, 100)).expect(200);
    const before = await cardUpdatedAt('FL-LESS');

    expect((await removeLogo().expect(200)).body.logoUrl).toBeNull();
    expect(await cardUpdatedAt('FL-LESS')).toBeGreaterThan(before);
    await request(server())
      .get('/api/public/businesses/less/logo.png')
      .expect(404);
    await removeLogo().expect(200);
  });
});
