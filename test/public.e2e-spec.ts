import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { PublicService } from '../src/public/public.service.js';
import { createTestApp } from './helpers/app.js';
import { createBusiness, resetDatabase } from './helpers/fixtures.js';

const ALREADY_JOINED =
  'Ese celular ya tiene una tarjeta. Acércate al mostrador y te ayudan a guardarla otra vez.';

describe('Public join (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let less: Awaited<ReturnType<typeof createBusiness>>;

  const join = (slug: string, body: object) =>
    request(app.getHttpServer())
      .post(`/api/public/businesses/${slug}/join`)
      .send({ name: 'Ana Torres', consent: true, ...body });

  beforeAll(async () => {
    app = await createTestApp();
    prisma = app.get(PrismaService);
  });

  beforeEach(async () => {
    await resetDatabase(prisma);
    less = await createBusiness(prisma, 'less');
  });

  afterAll(async () => {
    await app.close();
  });

  it('gives a new customer an empty card, with no link to a wallet that is off', async () => {
    const res = await join('less', {
      phone: '0990000001',
      email: 'ana@correo.test',
      birthDate: '1990-03-07',
    }).expect(201);

    expect(res.body).toEqual({
      serialNumber: expect.stringMatching(/^FL-[A-Z2-9]{12}$/),
      balance: 0,
      stampsRequired: 3,
      appleWalletUrl: null,
      googleWalletUrl: null,
    });
    const customer = await prisma.customer.findFirstOrThrow({
      where: { phone: '0990000001' },
      include: { passes: true },
    });
    expect(customer).toMatchObject({
      businessId: less.business.id,
      name: 'Ana Torres',
      email: 'ana@correo.test',
      birthDate: new Date('1990-03-07'),
      consentText: expect.stringContaining('Acepto que el negocio guarde'),
    });
    expect(customer.passes).toHaveLength(1);
    expect(customer.passes[0]).toMatchObject({
      programId: less.program.id,
      serialNumber: res.body.serialNumber,
    });
  });

  it('neither hands out nor changes the card of a phone that already joined', async () => {
    await prisma.pass.update({
      where: { id: less.pass.id },
      data: { balance: 2, rewardsReady: 1 },
    });

    const res = await join('less', {
      name: 'Otra persona',
      phone: '0991234567',
      email: 'otra@correo.test',
      birthDate: '1990-03-07',
    }).expect(409);

    expect(res.body.message).toBe(ALREADY_JOINED);
    expect(JSON.stringify(res.body)).not.toContain('FL-');
    const customers = await prisma.customer.findMany({
      include: { passes: true },
    });
    expect(customers).toHaveLength(1);
    expect(customers[0]).toMatchObject({
      name: 'Cliente less',
      email: null,
      birthDate: null,
    });
    expect(customers[0].passes).toHaveLength(1);
    expect(customers[0].passes[0].serialNumber).toBe('FL-LESS');
  });

  it('gives the same phone its own card in another business', async () => {
    const otro = await createBusiness(prisma, 'otro');
    await join('less', { phone: '0990000001' }).expect(201);

    const res = await join('otro', { phone: '0990000001' }).expect(201);

    const pass = await prisma.pass.findUniqueOrThrow({
      where: { serialNumber: res.body.serialNumber },
    });
    expect(pass.programId).toBe(otro.program.id);
    expect(
      await prisma.customer.count({ where: { phone: '0990000001' } }),
    ).toBe(2);
  });

  it('creates one card when the same phone joins twice at once', async () => {
    const service = app.get(PublicService);
    const dto = { name: 'Ana Torres', phone: '0990000001', consent: true };
    // Two connections open before they compete: otherwise the first one is done
    // before the other gets to connect.
    await Promise.all(
      [1, 2].map(() => prisma.$executeRaw`SELECT pg_sleep(0.05)`),
    );

    const results = await Promise.allSettled([
      service.join('less', dto),
      service.join('less', dto),
    ]);

    expect(results.map(({ status }) => status).sort()).toEqual([
      'fulfilled',
      'rejected',
    ]);
    const rejected = results.find((r) => r.status === 'rejected');
    expect(rejected?.reason).toMatchObject({
      status: 409,
      message: ALREADY_JOINED,
    });
    expect(
      await prisma.customer.count({ where: { phone: '0990000001' } }),
    ).toBe(1);
  });

  it('creates nobody without consent', async () => {
    const res = await join('less', {
      phone: '0990000001',
      consent: false,
    }).expect(400);

    expect(res.body.message).toEqual([
      'Debes aceptar el uso de tus datos para inscribirte',
    ]);
    expect(await prisma.customer.count()).toBe(1);
  });
});
