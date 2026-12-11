import { HttpException, INestApplication } from '@nestjs/common';
import request from 'supertest';
import { TIME_ZONE } from '../src/common/time-zone.js';
import { addDays } from '../src/coupons/coupon-rules.js';
import { CouponsService } from '../src/coupons/coupons.service.js';
import { localDay } from '../src/dashboard/dashboard-rules.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createTestApp } from './helpers/app.js';
import {
  createBusiness,
  createOwner,
  resetDatabase,
  STAFF_PASSWORD,
} from './helpers/fixtures.js';

describe('Coupons (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let less: Awaited<ReturnType<typeof createBusiness>>;
  let otro: Awaited<ReturnType<typeof createBusiness>>;
  let ownerToken: string;
  let cashierToken: string;

  const today = () => localDay(new Date(), TIME_ZONE);
  const inDays = (days: number) => addDays(today(), days);
  const server = () => app.getHttpServer();
  const login = async (email: string) =>
    (
      await request(server())
        .post('/api/auth/login')
        .send({ email, password: STAFF_PASSWORD })
        .expect(200)
    ).body.accessToken as string;
  const overview = (token = ownerToken) =>
    request(server())
      .get('/api/coupons')
      .set('Authorization', `Bearer ${token}`);
  const create = (body: object, token = ownerToken) =>
    request(server())
      .post('/api/coupons')
      .set('Authorization', `Bearer ${token}`)
      .send({ startsOn: today(), endsOn: inDays(7), ...body });
  const end = (id: string, token = ownerToken) =>
    request(server())
      .post(`/api/coupons/${id}/end`)
      .set('Authorization', `Bearer ${token}`);
  const card = (serial: string, token = cashierToken) =>
    request(server())
      .get(`/api/passes/${serial}`)
      .set('Authorization', `Bearer ${token}`);
  const redeem = (serial: string, couponId: string, token = cashierToken) =>
    request(server())
      .post(`/api/passes/${serial}/coupons/${couponId}/redeem`)
      .set('Authorization', `Bearer ${token}`);

  async function addCustomer(name: string) {
    const customer = await prisma.customer.create({
      data: {
        businessId: less.business.id,
        name,
        phone: `0990${String(Math.random()).slice(2, 8)}`,
        consentAt: new Date(),
        consentText: 'Acepto',
      },
    });
    const pass = await prisma.pass.create({
      data: {
        programId: less.program.id,
        customerId: customer.id,
        serialNumber: `FL-${name.toUpperCase()}`,
        authToken: `secret-token-${name}`,
      },
    });
    return { customer, pass };
  }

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

  it('lets only the owner see, create and end coupons', async () => {
    await request(server()).get('/api/coupons').expect(401);
    await overview(cashierToken).expect(403);
    await create({ title: '2x1 en conos' }, cashierToken).expect(403);
    const { body } = await create({ title: '2x1 en conos' }).expect(201);
    await end(body.id, cashierToken).expect(403);

    await redeem('FL-LESS', body.id, cashierToken).expect(201);
  });

  it('creates a coupon over whole days, and lists it with its uses', async () => {
    const res = await create({
      title: '  2x1 en conos ',
      details: 'Pide dos conos de una bola y paga uno.',
      maxUses: 50,
    }).expect(201);

    expect(res.body).toEqual({
      id: expect.any(String),
      title: '2x1 en conos',
      details: 'Pide dos conos de una bola y paga uno.',
      startsOn: today(),
      endsOn: inDays(7),
      maxUses: 50,
      uses: 0,
      status: 'ACTIVE',
    });
    const list = await overview().expect(200);
    expect(list.body).toEqual({
      maxTitleLength: 40,
      maxDetailsLength: 120,
      maxUses: 10000,
      today: today(),
      latestEnd: inDays(365),
      coupons: [res.body],
    });
  });

  it('keeps a coupon that starts later out of the cashier until it starts', async () => {
    const later = await create({
      title: 'Día del Niño',
      startsOn: inDays(3),
      endsOn: inDays(3),
      details: '',
    }).expect(201);

    expect(later.body).toMatchObject({ status: 'SCHEDULED', details: null });
    expect((await card('FL-LESS').expect(200)).body.coupons).toEqual([]);
    const res = await redeem('FL-LESS', later.body.id).expect(400);
    expect(res.body.message).toBe('Este cupón todavía no empieza');
  });

  it('refuses dates and limits that make no sense', async () => {
    const message = async (body: object) =>
      (await create(body).expect(400)).body.message;

    expect(await message({ title: '' })).toEqual([
      'Escribe el nombre del cupón',
    ]);
    expect(await message({ title: 'x'.repeat(41) })).toEqual([
      'El nombre del cupón no puede pasar de 40 caracteres',
    ]);
    expect(await message({ title: 'Conos', startsOn: inDays(-1) })).toBe(
      'El cupón no puede empezar en un día que ya pasó',
    );
    expect(
      await message({ title: 'Conos', startsOn: inDays(2), endsOn: inDays(1) }),
    ).toBe('El cupón tiene que terminar el mismo día en que empieza o después');
    expect(await message({ title: 'Conos', endsOn: inDays(366) })).toBe(
      'El cupón puede durar hasta un año desde hoy',
    );
    expect(await message({ title: 'Conos', endsOn: '2099-02-30' })).toBe(
      'Esa fecha no existe',
    );
    expect(await message({ title: 'Conos', startsOn: 'mañana' })).toEqual([
      'Elige desde qué día vale el cupón',
    ]);
    expect(await message({ title: 'Conos', maxUses: 0 })).toEqual([
      'El límite de usos tiene que ser de al menos 1',
    ]);
    expect(await prisma.coupon.count()).toBe(0);
  });

  it('shows the cashier what the customer can use, once per customer', async () => {
    const conos = await create({
      title: '2x1 en conos',
      details: 'Solo conos de una bola',
    }).expect(201);
    const ana = await addCustomer('ana');

    expect((await card('FL-LESS').expect(200)).body.coupons).toEqual([
      {
        id: conos.body.id,
        title: '2x1 en conos',
        details: 'Solo conos de una bola',
        endsOn: inDays(7),
        birthday: false,
      },
    ]);

    const used = await redeem('FL-LESS', conos.body.id).expect(201);

    expect(used.body).toEqual({ id: conos.body.id, title: '2x1 en conos' });
    expect((await card('FL-LESS').expect(200)).body.coupons).toEqual([]);
    const again = await redeem('FL-LESS', conos.body.id).expect(400);
    expect(again.body.message).toBe('Este cliente ya usó este cupón');
    await redeem(ana.pass.serialNumber, conos.body.id).expect(201);
    const redemption = await prisma.couponRedemption.findFirstOrThrow({
      where: { customerId: less.customer.id },
    });
    expect(redemption.staffId).toBe(less.cashier.id);
    expect((await overview().expect(200)).body.coupons[0].uses).toBe(2);
  });

  it('runs out at its limit of uses', async () => {
    const conos = await create({ title: '2x1 en conos', maxUses: 1 }).expect(
      201,
    );
    const ana = await addCustomer('ana');
    await redeem('FL-LESS', conos.body.id).expect(201);

    const res = await redeem(ana.pass.serialNumber, conos.body.id).expect(400);

    expect(res.body.message).toBe('Este cupón ya se agotó');
    expect(
      (await card(ana.pass.serialNumber).expect(200)).body.coupons,
    ).toEqual([]);
    expect((await overview().expect(200)).body.coupons[0]).toMatchObject({
      uses: 1,
      status: 'SOLD_OUT',
    });
  });

  it('lets only one customer take the last use when several try at once', async () => {
    // Straight to the service: over HTTP each request arrives after the one
    // before is saved, and they never overlap.
    const conos = await create({ title: '2x1 en conos', maxUses: 1 }).expect(
      201,
    );
    const serials = ['FL-LESS'];
    for (const name of ['ana', 'bruno', 'carla', 'diego'])
      serials.push((await addCustomer(name)).pass.serialNumber);
    const staff = {
      ...less.cashier,
      business: { id: less.business.id, name: 'Less', slug: 'less' },
    };
    const service = app.get(CouponsService);
    // Opens a connection for each in advance, as a busy server has them:
    // otherwise the first one is done before the rest get to connect.
    await Promise.all(
      serials.map(() => prisma.$executeRaw`SELECT pg_sleep(0.05)`),
    );

    const results = await Promise.allSettled(
      serials.map((serial) => service.redeem(staff, serial, conos.body.id)),
    );

    const statuses = results.map((result) =>
      result.status === 'fulfilled'
        ? 201
        : (result.reason as HttpException).getStatus(),
    );
    // The rest saw it sold out, or lost every retry to the others.
    expect(
      statuses.filter((status) => status !== 400 && status !== 409),
    ).toEqual([201]);
    expect(await prisma.couponRedemption.count()).toBe(1);
  });

  it('ends a running coupon now, keeping its uses, and drops one that never started', async () => {
    const running = await create({ title: '2x1 en conos' }).expect(201);
    const later = await create({
      title: 'Día del Niño',
      startsOn: inDays(3),
    }).expect(201);
    await redeem('FL-LESS', running.body.id).expect(201);

    await end(running.body.id).expect(204);
    await end(later.body.id).expect(204);
    await end(running.body.id).expect(204);

    const { coupons } = (await overview().expect(200)).body;
    expect(coupons).toEqual([
      expect.objectContaining({
        id: running.body.id,
        endsOn: today(),
        uses: 1,
        status: 'ENDED',
      }),
    ]);
    const ana = await addCustomer('ana');
    const res = await redeem(ana.pass.serialNumber, running.body.id).expect(
      400,
    );
    expect(res.body.message).toBe('Este cupón ya terminó');
  });

  it('keeps counting a use after the customer is erased', async () => {
    const conos = await create({ title: '2x1 en conos', maxUses: 1 }).expect(
      201,
    );
    await redeem('FL-LESS', conos.body.id).expect(201);

    await request(server())
      .delete(`/api/customers/${less.customer.id}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(204);

    const redemption = await prisma.couponRedemption.findFirstOrThrow();
    expect(redemption.customerId).toBeNull();
    expect((await overview().expect(200)).body.coupons[0]).toMatchObject({
      uses: 1,
      status: 'SOLD_OUT',
    });
  });

  it("never shows or touches another business's coupons", async () => {
    const otroOwner = await login((await createOwner(prisma, otro)).email);
    const ajeno = await create(
      { title: 'Cupón ajeno', maxUses: 1 },
      otroOwner,
    ).expect(201);
    const conos = await create({ title: '2x1 en conos' }).expect(201);

    expect((await overview().expect(200)).body.coupons).toEqual([
      expect.objectContaining({ id: conos.body.id }),
    ]);
    expect((await card('FL-LESS').expect(200)).body.coupons).toEqual([
      expect.objectContaining({ id: conos.body.id }),
    ]);
    const res = await redeem('FL-LESS', ajeno.body.id).expect(404);
    expect(res.body.message).toBe('Cupón no encontrado');
    await end(ajeno.body.id).expect(404);
    await redeem('FL-OTRO', conos.body.id).expect(404);
    expect(await prisma.couponRedemption.count()).toBe(0);
    expect(
      (
        await prisma.coupon.findUniqueOrThrow({ where: { id: ajeno.body.id } })
      ).expiresAt.getTime(),
    ).toBeGreaterThan(Date.now());
  });
});
