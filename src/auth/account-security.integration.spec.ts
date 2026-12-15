import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';
import request from 'supertest';

import { AppModule } from '../app.module.js';
import { PrismaService } from '../prisma/prisma.service.js';

type TestUser = {
  id: number;
  email: string;
  password: string;
  firstName: string;
  lastName: string;
  role: 'ADMIN' | 'CUSTOMER';
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
  [key: string]: unknown;
};

type UserSelection = Record<string, boolean>;
type RefreshToken = {
  id: number;
  tokenHash: string;
  userId: number;
  expiresAt: Date;
  revokedAt: Date | null;
  createdAt: Date;
};

const password = 'Password123!';
const users = new Map<number, TestUser>();
const refreshTokens = new Map<string, RefreshToken>();

function selectUser(user: TestUser, select?: UserSelection) {
  if (!select) return { ...user };

  return Object.fromEntries(
    Object.keys(select)
      .filter((field) => select[field])
      .map((field) => [field, user[field]]),
  );
}

const prismaMock = {
  user: {
    findUnique: vi.fn(
      async (args: {
        where: { id?: number; email?: string };
        select?: UserSelection;
      }) => {
        const user =
          args.where.id !== undefined
            ? users.get(args.where.id)
            : [...users.values()].find(
                (record) => record.email === args.where.email,
              );
        return user ? selectUser(user, args.select) : null;
      },
    ),
    findMany: vi.fn(
      async (args: { skip?: number; take?: number; select?: UserSelection }) =>
        [...users.values()]
          .slice(args.skip ?? 0, (args.skip ?? 0) + (args.take ?? 10))
          .map((user) => selectUser(user, args.select)),
    ),
    count: vi.fn(async () => users.size),
    update: vi.fn(
      async (args: {
        where: { id: number };
        data: Partial<TestUser>;
        select?: UserSelection;
      }) => {
        const user = users.get(args.where.id);
        if (!user) return null;
        Object.assign(user, args.data, { updatedAt: new Date() });
        return selectUser(user, args.select);
      },
    ),
  },
  refreshToken: {
    create: vi.fn(
      async (args: {
        data: Omit<RefreshToken, 'id' | 'createdAt' | 'revokedAt'>;
      }) => {
        const token: RefreshToken = {
          ...args.data,
          id: refreshTokens.size + 1,
          revokedAt: null,
          createdAt: new Date(),
        };
        refreshTokens.set(token.tokenHash, token);
        return token;
      },
    ),
    findUnique: vi.fn(async (args: { where: { tokenHash: string } }) => {
      const token = refreshTokens.get(args.where.tokenHash);
      const user = token ? users.get(token.userId) : undefined;
      return token && user ? { ...token, user: { ...user } } : null;
    }),
    updateMany: vi.fn(
      async (args: {
        where: {
          tokenHash?: string;
          userId?: number;
          id?: number;
          revokedAt?: null;
        };
        data: { revokedAt: Date };
      }) => {
        let count = 0;
        for (const token of refreshTokens.values()) {
          if (
            (args.where.tokenHash === undefined ||
              token.tokenHash === args.where.tokenHash) &&
            (args.where.userId === undefined ||
              token.userId === args.where.userId) &&
            (args.where.id === undefined || token.id === args.where.id) &&
            (args.where.revokedAt === undefined || token.revokedAt === null)
          ) {
            token.revokedAt = args.data.revokedAt;
            count += 1;
          }
        }
        return { count };
      },
    ),
  },
  $transaction: vi.fn(),
};

describe('Account security integration', () => {
  let app: INestApplication;
  let module: TestingModule;
  let passwordHash: string;

  beforeAll(async () => {
    passwordHash = await bcrypt.hash(password, 4);
  });

  beforeEach(async () => {
    vi.stubEnv('JWT_SECRET', 'account-security-integration-secret');
    vi.clearAllMocks();
    users.clear();
    refreshTokens.clear();

    const now = new Date('2026-12-15T08:00:00.000Z');
    users.set(1, {
      id: 1,
      email: 'customer@example.com',
      password: passwordHash,
      firstName: 'Customer',
      lastName: 'One',
      role: 'CUSTOMER',
      isActive: true,
      createdAt: now,
      updatedAt: now,
    });
    users.set(2, {
      id: 2,
      email: 'inactive@example.com',
      password: passwordHash,
      firstName: 'Inactive',
      lastName: 'Customer',
      role: 'CUSTOMER',
      isActive: true,
      createdAt: now,
      updatedAt: now,
    });
    users.set(3, {
      id: 3,
      email: 'admin@example.com',
      password: passwordHash,
      firstName: 'Admin',
      lastName: 'User',
      role: 'ADMIN',
      isActive: true,
      createdAt: now,
      updatedAt: now,
    });

    module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService)
      .useValue(prismaMock)
      .compile();
    app = module.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        transform: true,
        forbidNonWhitelisted: true,
        forbidUnknownValues: true,
      }),
    );
    await app.init();
  });

  afterEach(async () => {
    await app.close();
    vi.unstubAllEnvs();
  });

  async function accessTokenFor(userId: number) {
    const user = users.get(userId);
    if (!user) throw new Error(`Test user ${userId} does not exist`);

    return module
      .get(JwtService)
      .signAsync(
        { sub: user.id, email: user.email, role: user.role },
        { secret: process.env.JWT_SECRET },
      );
  }

  async function loginAs(userId: number) {
    const user = users.get(userId);
    if (!user) throw new Error(`Test user ${userId} does not exist`);

    return request(app.getHttpServer())
      .post('/auth/login')
      .send({ email: user.email, password })
      .expect(200);
  }

  it('rejects inactive user login without issuing a refresh token', async () => {
    const inactiveUser = users.get(2);
    if (!inactiveUser) throw new Error('Missing inactive test user');
    inactiveUser.isActive = false;

    await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email: inactiveUser.email, password })
      .expect(401);

    expect(prismaMock.refreshToken.create).not.toHaveBeenCalled();
  });

  it('rejects refresh for an inactive account and preserves the unrevoked token record', async () => {
    const login = await loginAs(2);
    const refreshToken = login.body.data.refreshToken as string;
    const inactiveAccessToken = await accessTokenFor(2);
    const inactiveUser = users.get(2);
    if (!inactiveUser) throw new Error('Missing refresh-token test user');
    inactiveUser.isActive = false;

    await request(app.getHttpServer())
      .post('/auth/refresh')
      .auth(inactiveAccessToken, { type: 'bearer' })
      .send({ refreshToken })
      .expect(401);

    const activeAdminToken = await accessTokenFor(3);
    await request(app.getHttpServer())
      .post('/auth/refresh')
      .auth(activeAdminToken, { type: 'bearer' })
      .send({ refreshToken })
      .expect(401);

    const storedToken = [...refreshTokens.values()][0];
    expect(storedToken.revokedAt).toBeNull();
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
  });

  it('rejects protected access immediately after deactivation', async () => {
    const token = await accessTokenFor(1);
    const user = users.get(1);
    if (!user) throw new Error('Missing protected test user');
    user.isActive = false;

    await request(app.getHttpServer())
      .get('/users/me')
      .auth(token, { type: 'bearer' })
      .expect(401);
  });

  it('applies the current database role to already-issued access tokens', async () => {
    const adminToken = await accessTokenFor(3);
    const customerToken = await accessTokenFor(1);
    const admin = users.get(3);
    if (!admin) throw new Error('Missing admin test user');

    await request(app.getHttpServer())
      .patch('/users/1/role')
      .auth(adminToken, { type: 'bearer' })
      .send({ role: 'ADMIN' })
      .expect(200);
    await request(app.getHttpServer())
      .get('/users')
      .auth(customerToken, { type: 'bearer' })
      .expect(200);

    await request(app.getHttpServer())
      .patch('/users/3/role')
      .auth(adminToken, { type: 'bearer' })
      .send({ role: 'CUSTOMER' })
      .expect(200);
    expect(admin.role).toBe('CUSTOMER');

    await request(app.getHttpServer())
      .get('/users')
      .auth(adminToken, { type: 'bearer' })
      .expect(403);
  });

  it('prevents an ADMIN from deactivating their own account', async () => {
    const token = await accessTokenFor(3);

    await request(app.getHttpServer())
      .patch('/users/3/status')
      .auth(token, { type: 'bearer' })
      .send({ isActive: false })
      .expect(403);

    expect(users.get(3)?.isActive).toBe(true);
  });

  it('isolates profile updates to the authenticated user', async () => {
    const token = await accessTokenFor(1);
    const otherUser = users.get(2);
    if (!otherUser) throw new Error('Missing profile isolation test user');

    await request(app.getHttpServer())
      .patch('/users/me')
      .auth(token, { type: 'bearer' })
      .send({ firstName: 'Updated Customer' })
      .expect(200);

    expect(users.get(1)?.firstName).toBe('Updated Customer');
    expect(otherUser.firstName).toBe('Inactive');
    expect(prismaMock.user.update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 1 } }),
    );

    await request(app.getHttpServer())
      .patch('/users/me')
      .auth(token, { type: 'bearer' })
      .send({ firstName: 'No Target', id: 2 })
      .expect(400);
    expect(users.get(2)?.firstName).toBe('Inactive');
  });

  it('never returns password data from any user endpoint', async () => {
    const adminToken = await accessTokenFor(3);
    const responses = [
      await request(app.getHttpServer())
        .get('/users')
        .auth(adminToken, { type: 'bearer' })
        .expect(200),
      await request(app.getHttpServer())
        .get('/users/1')
        .auth(adminToken, { type: 'bearer' })
        .expect(200),
      await request(app.getHttpServer())
        .patch('/users/1')
        .auth(adminToken, { type: 'bearer' })
        .send({ firstName: 'Edited' })
        .expect(200),
      await request(app.getHttpServer())
        .patch('/users/1/role')
        .auth(adminToken, { type: 'bearer' })
        .send({ role: 'ADMIN' })
        .expect(200),
      await request(app.getHttpServer())
        .patch('/users/2/status')
        .auth(adminToken, { type: 'bearer' })
        .send({ isActive: false })
        .expect(200),
      await request(app.getHttpServer())
        .get('/users/me')
        .auth(adminToken, { type: 'bearer' })
        .expect(200),
      await request(app.getHttpServer())
        .patch('/users/me')
        .auth(adminToken, { type: 'bearer' })
        .send({ lastName: 'Edited' })
        .expect(200),
    ];

    for (const response of responses) {
      expect(JSON.stringify(response.body)).not.toMatch(/password/i);
      expect(JSON.stringify(response.body)).not.toContain(passwordHash);
    }
  });

  it('keeps logout and logout-all refresh token revocation working', async () => {
    const firstLogin = await loginAs(3);
    const secondLogin = await loginAs(3);
    const firstToken = firstLogin.body.data.refreshToken as string;
    const secondToken = secondLogin.body.data.refreshToken as string;
    const accessToken = await accessTokenFor(3);

    await request(app.getHttpServer())
      .post('/auth/logout')
      .auth(accessToken, { type: 'bearer' })
      .send({ refreshToken: firstToken })
      .expect(200);
    const userTokens = [...refreshTokens.values()].filter(
      (token) => token.userId === 3,
    );
    expect(userTokens[0].revokedAt).not.toBeNull();
    expect(userTokens[1].revokedAt).toBeNull();

    await request(app.getHttpServer())
      .post('/auth/logout-all')
      .auth(accessToken, { type: 'bearer' })
      .expect(200);
    expect(
      [...refreshTokens.values()]
        .filter((token) => token.userId === 3)
        .every((token) => token.revokedAt !== null),
    ).toBe(true);
    expect(secondToken).not.toBe(firstToken);
  });
});
