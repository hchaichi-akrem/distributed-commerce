import {
  ForbiddenException,
  INestApplication,
  NotFoundException,
  ValidationPipe,
} from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import { JwtModule } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import request from 'supertest';

import { RolesGuard } from '../auth/guards/roles.guard.js';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { JwtStrategy } from '../auth/strategies/jwt.strategy.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { UsersController } from './users.controller.js';
import { UsersService } from './users.service.js';

const TEST_JWT_SECRET = 'users-controller-test-secret';

describe('UsersController', () => {
  let app: INestApplication;
  let module: TestingModule;

  const usersService = {
    findAll: vi.fn(),
    findOne: vi.fn(),
    findProfile: vi.fn(),
    updateOwnProfile: vi.fn(),
    update: vi.fn(),
    changeRole: vi.fn(),
    updateStatus: vi.fn(),
  };
  const authenticatedUser: {
    id: number;
    email: string;
    role: 'ADMIN' | 'CUSTOMER';
    isActive: boolean;
  } = {
    id: 1,
    email: 'user@example.com',
    role: 'CUSTOMER',
    isActive: true,
  };
  const prismaMock = {
    user: {
      findUnique: vi.fn(),
    },
  };

  beforeEach(async () => {
    vi.resetAllMocks();
    vi.stubEnv('JWT_SECRET', TEST_JWT_SECRET);
    authenticatedUser.role = 'CUSTOMER';
    authenticatedUser.isActive = true;
    prismaMock.user.findUnique.mockImplementation(() => ({
      ...authenticatedUser,
    }));

    module = await Test.createTestingModule({
      imports: [
        PassportModule,
        JwtModule.register({ secret: TEST_JWT_SECRET }),
      ],
      controllers: [UsersController],
      providers: [
        { provide: UsersService, useValue: usersService },
        { provide: PrismaService, useValue: prismaMock },
        JwtStrategy,
        JwtAuthGuard,
        RolesGuard,
      ],
    }).compile();

    app = module.createNestApplication();
    app.useGlobalGuards(module.get(JwtAuthGuard), module.get(RolesGuard));
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        transform: true,
        forbidNonWhitelisted: true,
      }),
    );
    await app.init();
  });

  afterEach(async () => {
    await app.close();
    vi.unstubAllEnvs();
  });

  async function tokenFor(role: 'ADMIN' | 'CUSTOMER') {
    authenticatedUser.role = role;
    return module.get(JwtService).signAsync({
      sub: 1,
      email: 'user@example.com',
      role,
    });
  }

  it('should be defined', () => {
    expect(module.get<UsersController>(UsersController)).toBeDefined();
  });

  it('allows ADMIN users to list users and transforms query parameters', async () => {
    usersService.findAll.mockResolvedValue({
      data: [],
      meta: { total: 0, page: 2, limit: 5, totalPages: 0 },
    });
    const token = await tokenFor('ADMIN');

    await request(app.getHttpServer())
      .get(
        '/users?search=john&role=ADMIN&isActive=false&page=2&limit=5&sortBy=email&order=asc',
      )
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(usersService.findAll).toHaveBeenCalledWith(
      expect.objectContaining({
        search: 'john',
        role: 'ADMIN',
        isActive: false,
        page: 2,
        limit: 5,
        sortBy: 'email',
        order: 'asc',
      }),
    );
  });

  it('rejects CUSTOMER users with 403', async () => {
    const token = await tokenFor('CUSTOMER');

    await request(app.getHttpServer())
      .get('/users')
      .set('Authorization', `Bearer ${token}`)
      .expect(403);

    expect(usersService.findAll).not.toHaveBeenCalled();
  });

  it('rejects unauthenticated requests with 401', async () => {
    await request(app.getHttpServer()).get('/users').expect(401);

    expect(usersService.findAll).not.toHaveBeenCalled();
  });

  it('immediately rejects an access token after its account is deactivated', async () => {
    const token = await tokenFor('ADMIN');
    authenticatedUser.isActive = false;

    await request(app.getHttpServer())
      .get('/users')
      .set('Authorization', `Bearer ${token}`)
      .expect(401);

    expect(usersService.findAll).not.toHaveBeenCalled();
  });

  it('uses the current database role instead of a stale JWT role', async () => {
    const token = await tokenFor('ADMIN');
    authenticatedUser.role = 'CUSTOMER';

    await request(app.getHttpServer())
      .get('/users')
      .set('Authorization', `Bearer ${token}`)
      .expect(403);

    expect(usersService.findAll).not.toHaveBeenCalled();
  });

  it('preserves the GET /users/me response shape', async () => {
    const profile = {
      id: 1,
      email: 'john@example.com',
      firstName: 'John',
      lastName: 'Doe',
      role: 'CUSTOMER',
      isActive: true,
      createdAt: '2026-12-15T08:00:00.000Z',
    };
    usersService.findProfile.mockResolvedValue({ data: profile });
    const token = await tokenFor('CUSTOMER');

    await request(app.getHttpServer())
      .get('/users/me')
      .set('Authorization', `Bearer ${token}`)
      .expect(200, { data: profile });

    expect(usersService.findProfile).toHaveBeenCalledWith(1);
  });

  it('allows an authenticated user to update only their own profile', async () => {
    const dto = { firstName: 'Jane' };
    const user = {
      id: 1,
      email: 'john@example.com',
      firstName: 'Jane',
      lastName: 'Doe',
      role: 'CUSTOMER',
      isActive: true,
      createdAt: '2026-12-15T08:00:00.000Z',
      updatedAt: '2026-12-15T08:30:00.000Z',
    };
    usersService.updateOwnProfile.mockResolvedValue({ data: user });
    const token = await tokenFor('CUSTOMER');

    await request(app.getHttpServer())
      .patch('/users/me')
      .set('Authorization', `Bearer ${token}`)
      .send(dto)
      .expect(200, { data: user });

    expect(usersService.updateOwnProfile).toHaveBeenCalledWith(1, dto);
  });

  it('rejects unauthenticated own-profile updates with 401', async () => {
    await request(app.getHttpServer())
      .patch('/users/me')
      .send({ firstName: 'Jane' })
      .expect(401);

    expect(usersService.updateOwnProfile).not.toHaveBeenCalled();
  });

  it('rejects attempts to provide a target user ID in the body', async () => {
    const token = await tokenFor('CUSTOMER');

    await request(app.getHttpServer())
      .patch('/users/me')
      .set('Authorization', `Bearer ${token}`)
      .send({ firstName: 'Jane', id: 2 })
      .expect(400);

    expect(usersService.updateOwnProfile).not.toHaveBeenCalled();
  });

  it('allows ADMIN users to get details by ID', async () => {
    const user = {
      id: 1,
      email: 'john@example.com',
      firstName: 'John',
      lastName: 'Doe',
      role: 'CUSTOMER',
      isActive: true,
      createdAt: '2026-12-15T08:00:00.000Z',
      updatedAt: '2026-12-15T08:30:00.000Z',
    };
    usersService.findOne.mockResolvedValue({ data: user });
    const token = await tokenFor('ADMIN');

    await request(app.getHttpServer())
      .get('/users/1')
      .set('Authorization', `Bearer ${token}`)
      .expect(200, { data: user });

    expect(usersService.findOne).toHaveBeenCalledWith(1);
  });

  it('rejects CUSTOMER users from user details with 403', async () => {
    const token = await tokenFor('CUSTOMER');

    await request(app.getHttpServer())
      .get('/users/1')
      .set('Authorization', `Bearer ${token}`)
      .expect(403);

    expect(usersService.findOne).not.toHaveBeenCalled();
  });

  it('rejects unauthenticated user detail requests with 401', async () => {
    await request(app.getHttpServer()).get('/users/1').expect(401);

    expect(usersService.findOne).not.toHaveBeenCalled();
  });

  it('returns 400 for an invalid user ID', async () => {
    const token = await tokenFor('ADMIN');

    await request(app.getHttpServer())
      .get('/users/not-a-number')
      .set('Authorization', `Bearer ${token}`)
      .expect(400);

    expect(usersService.findOne).not.toHaveBeenCalled();
  });

  it('returns 404 when the requested user does not exist', async () => {
    usersService.findOne.mockRejectedValue(
      new NotFoundException('User with ID 999 not found'),
    );
    const token = await tokenFor('ADMIN');

    await request(app.getHttpServer())
      .get('/users/999')
      .set('Authorization', `Bearer ${token}`)
      .expect(404);
  });

  it('allows ADMIN users to update first and last names', async () => {
    const dto = { firstName: 'Jane', lastName: 'Smith' };
    const user = {
      id: 1,
      email: 'john@example.com',
      ...dto,
      role: 'CUSTOMER',
      isActive: true,
      createdAt: '2026-12-15T08:00:00.000Z',
      updatedAt: '2026-12-15T08:30:00.000Z',
    };
    usersService.update.mockResolvedValue({ data: user });
    const token = await tokenFor('ADMIN');

    await request(app.getHttpServer())
      .patch('/users/1')
      .set('Authorization', `Bearer ${token}`)
      .send(dto)
      .expect(200, { data: user });

    expect(usersService.update).toHaveBeenCalledWith(
      1,
      expect.objectContaining(dto),
    );
  });

  it('rejects CUSTOMER users from updating users with 403', async () => {
    const token = await tokenFor('CUSTOMER');

    await request(app.getHttpServer())
      .patch('/users/1')
      .set('Authorization', `Bearer ${token}`)
      .send({ firstName: 'Jane' })
      .expect(403);

    expect(usersService.update).not.toHaveBeenCalled();
  });

  it('rejects unauthenticated user updates with 401', async () => {
    await request(app.getHttpServer())
      .patch('/users/1')
      .send({ firstName: 'Jane' })
      .expect(401);

    expect(usersService.update).not.toHaveBeenCalled();
  });

  it('returns 400 for an invalid user ID', async () => {
    const token = await tokenFor('ADMIN');

    await request(app.getHttpServer())
      .patch('/users/not-a-number')
      .set('Authorization', `Bearer ${token}`)
      .send({ firstName: 'Jane' })
      .expect(400);

    expect(usersService.update).not.toHaveBeenCalled();
  });

  it('returns 404 when updating an unknown user', async () => {
    usersService.update.mockRejectedValue(
      new NotFoundException('User with ID 999 not found'),
    );
    const token = await tokenFor('ADMIN');

    await request(app.getHttpServer())
      .patch('/users/999')
      .set('Authorization', `Bearer ${token}`)
      .send({ lastName: 'Smith' })
      .expect(404);
  });

  it('rejects empty and unknown update properties over HTTP', async () => {
    const token = await tokenFor('ADMIN');
    const endpoint = request(app.getHttpServer())
      .patch('/users/1')
      .set('Authorization', `Bearer ${token}`);

    await endpoint.send({}).expect(400);
    await request(app.getHttpServer())
      .patch('/users/1')
      .set('Authorization', `Bearer ${token}`)
      .send({ email: 'new@example.com' })
      .expect(400);

    expect(usersService.update).not.toHaveBeenCalled();
  });

  it('allows ADMIN users to change a user role', async () => {
    const dto = { role: 'ADMIN' };
    const user = {
      id: 1,
      email: 'john@example.com',
      firstName: 'John',
      lastName: 'Doe',
      role: 'ADMIN',
      isActive: true,
      createdAt: '2026-12-15T08:00:00.000Z',
      updatedAt: '2026-12-15T08:30:00.000Z',
    };
    usersService.changeRole.mockResolvedValue({ data: user });
    const token = await tokenFor('ADMIN');

    await request(app.getHttpServer())
      .patch('/users/1/role')
      .set('Authorization', `Bearer ${token}`)
      .send(dto)
      .expect(200, { data: user });

    expect(usersService.changeRole).toHaveBeenCalledWith(
      1,
      expect.objectContaining(dto),
    );
  });

  it('rejects CUSTOMER users from changing roles with 403', async () => {
    const token = await tokenFor('CUSTOMER');

    await request(app.getHttpServer())
      .patch('/users/1/role')
      .set('Authorization', `Bearer ${token}`)
      .send({ role: 'ADMIN' })
      .expect(403);

    expect(usersService.changeRole).not.toHaveBeenCalled();
  });

  it('rejects unauthenticated role changes with 401', async () => {
    await request(app.getHttpServer())
      .patch('/users/1/role')
      .send({ role: 'ADMIN' })
      .expect(401);

    expect(usersService.changeRole).not.toHaveBeenCalled();
  });

  it('returns 400 for an invalid role-change user ID', async () => {
    const token = await tokenFor('ADMIN');

    await request(app.getHttpServer())
      .patch('/users/not-a-number/role')
      .set('Authorization', `Bearer ${token}`)
      .send({ role: 'ADMIN' })
      .expect(400);

    expect(usersService.changeRole).not.toHaveBeenCalled();
  });

  it('returns 400 for an invalid role', async () => {
    const token = await tokenFor('ADMIN');

    await request(app.getHttpServer())
      .patch('/users/1/role')
      .set('Authorization', `Bearer ${token}`)
      .send({ role: 'SUPERADMIN' })
      .expect(400);

    expect(usersService.changeRole).not.toHaveBeenCalled();
  });

  it('returns 404 when changing the role of an unknown user', async () => {
    usersService.changeRole.mockRejectedValue(
      new NotFoundException('User with ID 999 not found'),
    );
    const token = await tokenFor('ADMIN');

    await request(app.getHttpServer())
      .patch('/users/999/role')
      .set('Authorization', `Bearer ${token}`)
      .send({ role: 'ADMIN' })
      .expect(404);
  });

  it.each([true, false])(
    'allows ADMIN users to set another user active to %s',
    async (isActive) => {
      const user = {
        id: 2,
        email: 'jane@example.com',
        firstName: 'Jane',
        lastName: 'Smith',
        role: 'CUSTOMER',
        isActive,
        createdAt: '2026-12-15T08:00:00.000Z',
        updatedAt: '2026-12-15T08:30:00.000Z',
      };
      usersService.updateStatus.mockResolvedValue({ data: user });
      const token = await tokenFor('ADMIN');

      await request(app.getHttpServer())
        .patch('/users/2/status')
        .set('Authorization', `Bearer ${token}`)
        .send({ isActive })
        .expect(200, { data: user });

      expect(usersService.updateStatus).toHaveBeenCalledWith(2, isActive, 1);
    },
  );

  it('rejects ADMIN self-deactivation with 403', async () => {
    usersService.updateStatus.mockRejectedValue(
      new ForbiddenException('You cannot deactivate your own account'),
    );
    const token = await tokenFor('ADMIN');

    await request(app.getHttpServer())
      .patch('/users/1/status')
      .set('Authorization', `Bearer ${token}`)
      .send({ isActive: false })
      .expect(403);

    expect(usersService.updateStatus).toHaveBeenCalledWith(1, false, 1);
  });

  it('rejects CUSTOMER users from changing user status with 403', async () => {
    const token = await tokenFor('CUSTOMER');

    await request(app.getHttpServer())
      .patch('/users/2/status')
      .set('Authorization', `Bearer ${token}`)
      .send({ isActive: true })
      .expect(403);

    expect(usersService.updateStatus).not.toHaveBeenCalled();
  });

  it('rejects unauthenticated status changes with 401', async () => {
    await request(app.getHttpServer())
      .patch('/users/2/status')
      .send({ isActive: true })
      .expect(401);

    expect(usersService.updateStatus).not.toHaveBeenCalled();
  });

  it('returns 400 for an invalid status-change user ID', async () => {
    const token = await tokenFor('ADMIN');

    await request(app.getHttpServer())
      .patch('/users/not-a-number/status')
      .set('Authorization', `Bearer ${token}`)
      .send({ isActive: true })
      .expect(400);

    expect(usersService.updateStatus).not.toHaveBeenCalled();
  });

  it('returns 404 when changing status for an unknown user', async () => {
    usersService.updateStatus.mockRejectedValue(
      new NotFoundException('User with ID 999 not found'),
    );
    const token = await tokenFor('ADMIN');

    await request(app.getHttpServer())
      .patch('/users/999/status')
      .set('Authorization', `Bearer ${token}`)
      .send({ isActive: false })
      .expect(404);
  });

  it('rejects string values for isActive', async () => {
    const token = await tokenFor('ADMIN');

    await request(app.getHttpServer())
      .patch('/users/2/status')
      .set('Authorization', `Bearer ${token}`)
      .send({ isActive: 'false' })
      .expect(400);

    expect(usersService.updateStatus).not.toHaveBeenCalled();
  });
});
