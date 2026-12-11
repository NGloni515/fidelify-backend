import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { TIME_ZONE } from '../src/common/time-zone.js';
import { BirthdayCouponsService } from '../src/coupons/birthday-coupons.service.js';
import { addDays, dayStart } from '../src/coupons/coupon-rules.js';
import { DAY_MS, localDay } from '../src/dashboard/dashboard-rules.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createTestApp } from './helpers/app.js';
import {
  createBusiness,
  createOwner,
  resetDatabase,
  STAFF_PASSWORD,
} from './helpers/fixtures.js';

describe('Birthday coupons (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let birthdays: BirthdayCouponsService;
  let less: Awaited<ReturnType<typeof createBusiness>>;
  let otro: Awaited<ReturnType<typeof createBusiness>>;
  let ownerToken: string;
  let cashierToken: string;

  const today = () => localDay(new Date(), TIME_ZONE);
  const daysAgo = (days: number) => new Date(Date.now() - days * DAY_MS);
  // A birthday on that day, some years back.
  const bornOn = (day: string) =>
    new Date(`${Number(day.slice(0, 4)) - 25}${day.slice(4)}T00:00:00Z`);
  const server = () => app.getHttpServer();
  const login = async (email: string) =>
    (
      await request(server())
        .post('/api/auth/login')
        .send({ email, password: STAFF_PASSWORD })
        .expect(200)
    ).body.accessToken as string;
  const settings = (token = ownerToken) =>
    request(server())
      .get('/api/coupons/birthday')
      .set('Authorization', `Bearer ${token}`);
  const save = (body: object, token = ownerToken) =>
    request(server())
      .put('/api/coupons/birthday')
      .set('Authorization', `Bearer ${token}`)
      .send({ active: true, title: '1 cono gratis', ...body });
  const card = (serial: string) =>
    request(server())
      .get(`/api/passes/${serial}`)
      .set('Authorization', `Bearer ${cashierToken}`);
  const redeem = (serial: string, couponId: string) =>
    request(server())
      .post(`/api/passes/${serial}/coupons/${couponId}/redeem`)
      .set('Authorization', `Bearer ${cashierToken}`);

  async function addCustomer(
    fixture: typeof less,
    name: string,
    birthDate: Date | null,
    joined: Date,
  ) {
    const customer = await prisma.customer.create({
      data: {
        businessId: fixture.business.id,
        name,
        phone: `0990${String(Math.random()).slice(2, 8)}`,
        birthDate,
        consentAt: joined,
        consentText: 'Acepto',
        createdAt: joined,
      },
    });
    const pass = await prisma.pass.create({
      data: {
        programId: fixture.program.id,
        customerId: customer.id,
        serialNumber: `FL-${name.toUpperCase()}`,
        authToken: `secret-token-${name}`,
      },
    });
    return { customer, pass };
  }

  async function birthdayToday(fixture = less) {
    await prisma.customer.update({
      where: { id: fixture.customer.id },
      data: { birthDate: bornOn(today()), createdAt: daysAgo(60) },
    });
  }

  beforeAll(async () => {
    app = await createTestApp();
    prisma = app.get(PrismaService);
    birthdays = app.get(BirthdayCouponsService);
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

  it('lets only the owner see and set the birthday coupon', async () => {
    await request(server()).get('/api/coupons/birthday').expect(401);
    await settings(cashierToken).expect(403);
    await save({}, cashierToken).expect(403);

    expect((await settings().expect(200)).body).toEqual({
      active: false,
      title: null,
      details: null,
      validDays: 7,
      minDaysJoined: 30,
      greetingHour: 9,
      customers: 1,
      withBirthday: 0,
      lastYear: { given: 0, used: 0 },
    });
  });

  it('saves what the owner gives, for that business only', async () => {
    await birthdayToday();

    const res = await save({
      title: '  1 cono gratis ',
      details: 'Cualquier sabor',
    }).expect(200);

    expect(res.body).toMatchObject({
      active: true,
      title: '1 cono gratis',
      details: 'Cualquier sabor',
      customers: 1,
      withBirthday: 1,
    });
    const otroOwner = await login((await createOwner(prisma, otro)).email);
    expect((await settings(otroOwner).expect(200)).body).toMatchObject({
      active: false,
      title: null,
    });

    const off = await save({ active: false, details: '' }).expect(200);
    expect(off.body).toMatchObject({
      active: false,
      title: '1 cono gratis',
      details: null,
    });
  });

  it('refuses a gift without a name or a state', async () => {
    const message = async (body: object) =>
      (await save(body).expect(400)).body.message;

    expect(await message({ title: ' ' })).toEqual([
      'Escribe qué le regalas al cliente',
    ]);
    expect(await message({ title: 'x'.repeat(41) })).toEqual([
      'El regalo no puede pasar de 40 caracteres',
    ]);
    expect(await message({ active: 'yes' })).toEqual([
      'Indica si el regalo de cumpleaños está activo',
    ]);
  });

  it('gives it on the birthday to whoever joined 30 days before, once', async () => {
    await save({ details: 'Cualquier sabor' }).expect(200);
    await birthdayToday();
    await addCustomer(less, 'nueva', bornOn(today()), daysAgo(10));
    await addCustomer(less, 'manana', bornOn(addDays(today(), 1)), daysAgo(60));
    await addCustomer(less, 'sinfecha', null, daysAgo(60));
    await addCustomer(otro, 'ajena', bornOn(today()), daysAgo(60));

    expect(await birthdays.giveAll()).toBe(1);
    expect(await birthdays.giveAll()).toBe(0);

    const { coupons } = (await card('FL-LESS').expect(200)).body;
    expect(coupons).toEqual([
      {
        id: expect.any(String),
        title: '1 cono gratis',
        details: 'Cualquier sabor',
        endsOn: addDays(today(), 6),
        birthday: true,
      },
    ]);
    for (const serial of ['FL-NUEVA', 'FL-MANANA', 'FL-SINFECHA'])
      expect((await card(serial).expect(200)).body.coupons).toEqual([]);
    expect(await prisma.coupon.count()).toBe(1);
    const pass = await prisma.pass.findUniqueOrThrow({
      where: { id: less.pass.id },
    });
    expect(pass.lastMessage).toMatch(
      /^¡Feliz cumpleaños, Cliente! Tu regalo: 1 cono gratis\. Muestra tu tarjeta en la caja hasta el /,
    );
    const list = await request(server())
      .get('/api/coupons')
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    expect(list.body.coupons).toEqual([]);
    expect((await settings().expect(200)).body.lastYear).toEqual({
      given: 1,
      used: 0,
    });
  });

  it('is used once, and only by its customer', async () => {
    await save({}).expect(200);
    await birthdayToday();
    const other = await addCustomer(less, 'otra', null, daysAgo(60));
    await birthdays.giveAll();
    const [coupon] = (await card('FL-LESS').expect(200)).body.coupons;

    const foreign = await redeem(other.pass.serialNumber, coupon.id).expect(
      404,
    );
    expect(foreign.body.message).toBe('Cupón no encontrado');
    await request(server())
      .post(`/api/coupons/${coupon.id}/end`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(404);

    await redeem('FL-LESS', coupon.id).expect(201);
    const again = await redeem('FL-LESS', coupon.id).expect(400);
    expect(again.body.message).toBe('Este cliente ya usó este cupón');
    expect((await card('FL-LESS').expect(200)).body.coupons).toEqual([]);
    expect((await settings().expect(200)).body.lastYear).toEqual({
      given: 1,
      used: 1,
    });
  });

  it('gives nothing while it is off, or to a voided card', async () => {
    await save({ active: false }).expect(200);
    await birthdayToday();
    expect(await birthdays.giveAll()).toBe(0);

    await save({ active: true }).expect(200);
    await prisma.pass.update({
      where: { id: less.pass.id },
      data: { status: 'VOIDED' },
    });
    expect(await birthdays.giveAll()).toBe(0);
    expect(await prisma.coupon.count()).toBe(0);
  });

  it('celebrates February 29 on the 28th of a common year', async () => {
    await save({}).expect(200);
    await prisma.customer.update({
      where: { id: less.customer.id },
      data: {
        birthDate: new Date('2000-02-29T00:00:00Z'),
        createdAt: new Date('2026-01-01T12:00:00Z'),
      },
    });
    const noonOf28 = new Date('2027-02-28T17:00:00Z');

    expect(await birthdays.giveAll(noonOf28)).toBe(1);
    const coupon = await prisma.coupon.findFirstOrThrow();
    expect(coupon.startsAt).toEqual(dayStart('2027-02-28', TIME_ZONE));
    expect(coupon.expiresAt).toEqual(dayStart('2027-03-07', TIME_ZONE));
  });

  it('gives a birthday once when two runs overlap', async () => {
    await save({}).expect(200);
    await birthdayToday();
    // Opens a connection for each in advance, as a busy server has them:
    // otherwise the first one is done before the other gets to connect.
    await Promise.all(
      [1, 2].map(() => prisma.$executeRaw`SELECT pg_sleep(0.05)`),
    );

    const given = await Promise.all([birthdays.giveAll(), birthdays.giveAll()]);

    expect(given[0] + given[1]).toBe(1);
    expect(await prisma.coupon.count()).toBe(1);
  });

  it('erases a customer who used it, and the coupon with them', async () => {
    await save({}).expect(200);
    await birthdayToday();
    await birthdays.giveAll();
    const [coupon] = (await card('FL-LESS').expect(200)).body.coupons;
    await redeem('FL-LESS', coupon.id).expect(201);

    await request(server())
      .delete(`/api/customers/${less.customer.id}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(204);

    expect(await prisma.coupon.count()).toBe(0);
    expect(await prisma.couponRedemption.count()).toBe(0);
  });
});
