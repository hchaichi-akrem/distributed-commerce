import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { PrismaService } from './../src/prisma/prisma.service.js';

describe('AppController (e2e)', () => {
  let app: INestApplication<App>;
  let adminToken: string;

  const prismaMock = {
    user: {
      findUnique: vi.fn((args: { where: { id: number } }) => ({
        id: args.where.id,
        email: 'admin@example.com',
        role: 'ADMIN',
        isActive: true,
      })),
    },
  };

  beforeEach(async () => {
    vi.stubEnv('JWT_SECRET', 'app-e2e-test-secret');
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(PrismaService)
      .useValue(prismaMock)
      .compile();

    app = moduleFixture.createNestApplication();
    await app.init();
    adminToken = await moduleFixture
      .get(JwtService)
      .signAsync(
        { sub: 1, email: 'admin@example.com', role: 'ADMIN' },
        { secret: process.env.JWT_SECRET },
      );
  });

  it('/ (GET)', () => {
    return request(app.getHttpServer())
      .get('/')
      .auth(adminToken, { type: 'bearer' })
      .expect(200)
      .expect('Hello World!');
  });

  afterEach(async () => {
    await app.close();
    vi.unstubAllEnvs();
  });
});
