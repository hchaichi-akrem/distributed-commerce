import { Test, TestingModule } from '@nestjs/testing';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../app.module.js';
import { PrismaService } from '../prisma/prisma.service.js';

describe('AuthController', () => {
  let controller: AuthController;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [AuthController],
      providers: [{ provide: AuthService, useValue: {} }],
    }).compile();

    controller = module.get<AuthController>(AuthController);
  });

  describe('Password management HTTP boundary', () => {
    let app: INestApplication<App>;
    let accessToken: string;
    const auth = {
      changePassword: vi.fn(),
      forgotPassword: vi.fn(),
      resetPassword: vi.fn(),
    };
    const passwords = {
      currentPassword: 'Current-password-123',
      newPassword: 'New-password-123',
      confirmPassword: 'New-password-123',
    };

    beforeAll(async () => {
      vi.stubEnv('JWT_SECRET', 'password-management-http-test-secret');
      const module = await Test.createTestingModule({ imports: [AppModule] })
        .overrideProvider(PrismaService)
        .useValue({
          user: {
            findUnique: vi.fn((args: { where: { id: number } }) => ({
              id: args.where.id,
              email: 'customer@example.com',
              role: 'CUSTOMER',
              isActive: true,
            })),
          },
        })
        .overrideProvider(AuthService)
        .useValue(auth)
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
      accessToken = await module
        .get(JwtService)
        .signAsync(
          { sub: 17, email: 'customer@example.com', role: 'CUSTOMER' },
          { secret: process.env.JWT_SECRET },
        );
    });

    beforeEach(() => {
      vi.clearAllMocks();
      auth.changePassword.mockResolvedValue({
        data: { message: 'Password changed successfully' },
      });
      auth.forgotPassword.mockResolvedValue({
        data: { message: 'Generic instructions response' },
      });
      auth.resetPassword.mockResolvedValue({
        data: { message: 'Password reset successfully' },
      });
    });

    afterAll(async () => {
      await app.close();
      vi.unstubAllEnvs();
    });

    it('requires JWT for change-password', async () => {
      await request(app.getHttpServer())
        .patch('/auth/change-password')
        .send(passwords)
        .expect(401);
      expect(auth.changePassword).not.toHaveBeenCalled();
    });

    it('uses the JWT subject and rejects a body-supplied userId', async () => {
      await request(app.getHttpServer())
        .patch('/auth/change-password')
        .auth(accessToken, { type: 'bearer' })
        .send(passwords)
        .expect(200);
      expect(auth.changePassword).toHaveBeenCalledWith(17, passwords);

      await request(app.getHttpServer())
        .patch('/auth/change-password')
        .auth(accessToken, { type: 'bearer' })
        .send({ ...passwords, userId: 99 })
        .expect(400);
      expect(auth.changePassword).toHaveBeenCalledOnce();
    });

    it('allows forgot-password and reset-password without a JWT', async () => {
      await request(app.getHttpServer())
        .post('/auth/forgot-password')
        .send({ email: 'customer@example.com' })
        .expect(200);
      expect(auth.forgotPassword).toHaveBeenCalledWith({
        email: 'customer@example.com',
      });

      const reset = {
        token: 'ab'.repeat(32),
        newPassword: passwords.newPassword,
        confirmPassword: passwords.confirmPassword,
      };
      await request(app.getHttpServer())
        .post('/auth/reset-password')
        .send(reset)
        .expect(200);
      expect(auth.resetPassword).toHaveBeenCalledWith(reset);
    });

    it('rejects invalid passwords through the global ValidationPipe', async () => {
      await request(app.getHttpServer())
        .patch('/auth/change-password')
        .auth(accessToken, { type: 'bearer' })
        .send({
          ...passwords,
          newPassword: '\u00e9'.repeat(37),
          confirmPassword: '\u00e9'.repeat(37),
        })
        .expect(400);
      expect(auth.changePassword).not.toHaveBeenCalled();
    });
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });
});
