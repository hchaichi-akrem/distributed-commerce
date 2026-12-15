import { ForbiddenException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';

import { PrismaService } from '../prisma/prisma.service.js';
import { QueryUsersDto } from './dto/query-users.dto.js';
import { UpdateUserDto } from './dto/update-user.dto.js';
import { ChangeUserRoleDto } from './dto/change-user-role.dto.js';
import { UserRole } from '../generated/prisma/enums.js';
import { UsersService } from './users.service.js';

describe('UsersService', () => {
  let service: UsersService;
  let module: TestingModule;

  const user = {
    id: 1,
    email: 'john@example.com',
    firstName: 'John',
    lastName: 'Doe',
    role: 'CUSTOMER',
    isActive: true,
    createdAt: new Date('2026-12-15T08:00:00.000Z'),
  };
  const userDetails = {
    ...user,
    updatedAt: new Date('2026-12-15T08:30:00.000Z'),
  };

  const prisma = {
    user: {
      findMany: vi.fn(),
      count: vi.fn(),
      findUnique: vi.fn(),
      update: vi.fn(),
    },
  };

  beforeEach(async () => {
    vi.resetAllMocks();

    module = await Test.createTestingModule({
      providers: [
        UsersService,
        {
          provide: PrismaService,
          useValue: prisma,
        },
      ],
    }).compile();

    service = module.get<UsersService>(UsersService);
  });

  afterEach(async () => {
    await module.close();
  });

  it('returns paginated, safely selected users with total metadata', async () => {
    prisma.user.findMany.mockResolvedValue([user]);
    prisma.user.count.mockResolvedValue(21);
    const query = Object.assign(new QueryUsersDto(), {
      page: 2,
      limit: 10,
      sortBy: 'email' as const,
      order: 'asc' as const,
    });

    const result = await service.findAll(query);

    expect(prisma.user.findMany).toHaveBeenCalledWith({
      where: {},
      skip: 10,
      take: 10,
      orderBy: { email: 'asc' },
      select: {
        id: true,
        email: true,
        firstName: true,
        lastName: true,
        role: true,
        isActive: true,
        createdAt: true,
      },
    });
    expect(prisma.user.count).toHaveBeenCalledWith({ where: {} });
    expect(result).toEqual({
      data: [user],
      meta: { total: 21, page: 2, limit: 10, totalPages: 3 },
    });
    expect(prisma.user.findMany.mock.calls[0][0].select).not.toHaveProperty(
      'password',
    );
  });

  it('searches all name and email fields and applies optional filters', async () => {
    prisma.user.findMany.mockResolvedValue([user]);
    prisma.user.count.mockResolvedValue(1);
    const query = Object.assign(new QueryUsersDto(), {
      search: 'john',
      role: 'CUSTOMER' as const,
      isActive: false,
    });

    await service.findAll(query);

    const expectedWhere = {
      OR: [
        { email: { contains: 'john', mode: 'insensitive' } },
        { firstName: { contains: 'john', mode: 'insensitive' } },
        { lastName: { contains: 'john', mode: 'insensitive' } },
      ],
      role: 'CUSTOMER',
      isActive: false,
    };
    expect(prisma.user.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: expectedWhere }),
    );
    expect(prisma.user.count).toHaveBeenCalledWith({ where: expectedWhere });
  });

  it('returns an empty result and zero total pages when no users match', async () => {
    prisma.user.findMany.mockResolvedValue([]);
    prisma.user.count.mockResolvedValue(0);

    await expect(service.findAll(new QueryUsersDto())).resolves.toEqual({
      data: [],
      meta: { total: 0, page: 1, limit: 10, totalPages: 0 },
    });
  });

  it('returns user details with updatedAt and never selects password', async () => {
    prisma.user.findUnique.mockResolvedValue(userDetails);

    await expect(service.findOne(1)).resolves.toEqual({ data: userDetails });

    expect(prisma.user.findUnique).toHaveBeenCalledWith({
      where: { id: 1 },
      select: {
        id: true,
        email: true,
        firstName: true,
        lastName: true,
        role: true,
        isActive: true,
        createdAt: true,
        updatedAt: true,
      },
    });
    expect(prisma.user.findUnique.mock.calls[0][0].select).not.toHaveProperty(
      'password',
    );
    expect(userDetails).not.toHaveProperty('password');
  });

  it('throws NotFoundException when the user does not exist', async () => {
    prisma.user.findUnique.mockResolvedValue(null);

    await expect(service.findOne(999)).rejects.toThrow(
      'User with ID 999 not found',
    );
  });

  it('preserves the profile response fields used by GET /users/me', async () => {
    prisma.user.findUnique.mockResolvedValue(user);

    await expect(service.findProfile(1)).resolves.toEqual({ data: user });

    expect(prisma.user.findUnique).toHaveBeenCalledWith({
      where: { id: 1 },
      select: {
        id: true,
        email: true,
        firstName: true,
        lastName: true,
        role: true,
        isActive: true,
        createdAt: true,
      },
    });
  });

  it.each([
    {
      dto: { firstName: 'Jane' },
      expectedData: { firstName: 'Jane' },
      updatedUser: { ...userDetails, firstName: 'Jane' },
    },
    {
      dto: { lastName: 'Smith' },
      expectedData: { lastName: 'Smith' },
      updatedUser: { ...userDetails, lastName: 'Smith' },
    },
    {
      dto: { firstName: 'Jane', lastName: 'Smith' },
      expectedData: { firstName: 'Jane', lastName: 'Smith' },
      updatedUser: {
        ...userDetails,
        firstName: 'Jane',
        lastName: 'Smith',
      },
    },
  ])(
    'updates only the supplied name fields',
    async ({ dto, expectedData, updatedUser }) => {
      prisma.user.findUnique.mockResolvedValue({ id: 1 });
      prisma.user.update.mockResolvedValue(updatedUser);

      const result = await service.update(
        1,
        Object.assign(new UpdateUserDto(), dto),
      );

      expect(prisma.user.findUnique).toHaveBeenCalledWith({
        where: { id: 1 },
        select: { id: true },
      });
      expect(prisma.user.update).toHaveBeenCalledWith({
        where: { id: 1 },
        data: expectedData,
        select: {
          id: true,
          email: true,
          firstName: true,
          lastName: true,
          role: true,
          isActive: true,
          createdAt: true,
          updatedAt: true,
        },
      });
      expect(prisma.user.update.mock.calls[0][0].select).not.toHaveProperty(
        'password',
      );
      expect(result).toEqual({ data: updatedUser });
    },
  );

  it('throws NotFoundException and does not update an unknown user', async () => {
    prisma.user.findUnique.mockResolvedValue(null);

    await expect(
      service.update(
        999,
        Object.assign(new UpdateUserDto(), { firstName: 'Jane' }),
      ),
    ).rejects.toThrow('User with ID 999 not found');
    expect(prisma.user.update).not.toHaveBeenCalled();
  });

  it('updates only the authenticated user profile fields', async () => {
    const dto = Object.assign(new UpdateUserDto(), { firstName: 'Jane' });
    const updatedUser = { ...userDetails, firstName: 'Jane' };
    prisma.user.findUnique.mockResolvedValue({ id: 1 });
    prisma.user.update.mockResolvedValue(updatedUser);

    await expect(service.updateOwnProfile(1, dto)).resolves.toEqual({
      data: updatedUser,
    });

    expect(prisma.user.findUnique).toHaveBeenCalledWith({
      where: { id: 1 },
      select: { id: true },
    });
    expect(prisma.user.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 1 },
        data: { firstName: 'Jane' },
      }),
    );
    expect(prisma.user.update.mock.calls[0][0].select).not.toHaveProperty(
      'password',
    );
  });

  it.each([
    { currentRole: UserRole.CUSTOMER, requestedRole: UserRole.ADMIN },
    { currentRole: UserRole.ADMIN, requestedRole: UserRole.CUSTOMER },
  ])(
    'changes the role from $currentRole to $requestedRole only',
    async ({ currentRole, requestedRole }) => {
      const existingUser = { ...userDetails, role: currentRole };
      const updatedUser = { ...existingUser, role: requestedRole };
      prisma.user.findUnique.mockResolvedValue(existingUser);
      prisma.user.update.mockResolvedValue(updatedUser);

      const result = await service.changeRole(
        1,
        Object.assign(new ChangeUserRoleDto(), { role: requestedRole }),
      );

      const safeFields = {
        id: true,
        email: true,
        firstName: true,
        lastName: true,
        role: true,
        isActive: true,
        createdAt: true,
        updatedAt: true,
      };
      expect(prisma.user.findUnique).toHaveBeenCalledWith({
        where: { id: 1 },
        select: safeFields,
      });
      expect(prisma.user.update).toHaveBeenCalledWith({
        where: { id: 1 },
        data: { role: requestedRole },
        select: safeFields,
      });
      expect(prisma.user.update.mock.calls[0][0].select).not.toHaveProperty(
        'password',
      );
      expect(result).toEqual({ data: updatedUser });
    },
  );

  it('returns the current user without updating when the role is unchanged', async () => {
    const existingUser = { ...userDetails, role: UserRole.ADMIN };
    prisma.user.findUnique.mockResolvedValue(existingUser);

    await expect(
      service.changeRole(
        1,
        Object.assign(new ChangeUserRoleDto(), { role: UserRole.ADMIN }),
      ),
    ).resolves.toEqual({ data: existingUser });

    expect(prisma.user.update).not.toHaveBeenCalled();
  });

  it('throws NotFoundException for an unknown role-change user', async () => {
    prisma.user.findUnique.mockResolvedValue(null);

    await expect(
      service.changeRole(
        999,
        Object.assign(new ChangeUserRoleDto(), { role: UserRole.ADMIN }),
      ),
    ).rejects.toThrow('User with ID 999 not found');
    expect(prisma.user.update).not.toHaveBeenCalled();
  });

  it.each([
    { requestedStatus: true, currentStatus: false },
    { requestedStatus: false, currentStatus: true },
  ])(
    'changes account status from $currentStatus to $requestedStatus',
    async ({ requestedStatus, currentStatus }) => {
      const existingUser = {
        ...userDetails,
        id: 2,
        isActive: currentStatus,
      };
      const updatedUser = { ...existingUser, isActive: requestedStatus };
      prisma.user.findUnique.mockResolvedValue(existingUser);
      prisma.user.update.mockResolvedValue(updatedUser);

      const result = await service.updateStatus(2, requestedStatus, 1);

      const safeFields = {
        id: true,
        email: true,
        firstName: true,
        lastName: true,
        role: true,
        isActive: true,
        createdAt: true,
        updatedAt: true,
      };
      expect(prisma.user.findUnique).toHaveBeenCalledWith({
        where: { id: 2 },
        select: safeFields,
      });
      expect(prisma.user.update).toHaveBeenCalledWith({
        where: { id: 2 },
        data: { isActive: requestedStatus },
        select: safeFields,
      });
      expect(prisma.user.update.mock.calls[0][0].select).not.toHaveProperty(
        'password',
      );
      expect(result).toEqual({ data: updatedUser });
    },
  );

  it('returns the existing user without an update when status is unchanged', async () => {
    const existingUser = { ...userDetails, id: 2, isActive: true };
    prisma.user.findUnique.mockResolvedValue(existingUser);

    await expect(service.updateStatus(2, true, 1)).resolves.toEqual({
      data: existingUser,
    });
    expect(prisma.user.update).not.toHaveBeenCalled();
  });

  it('prevents self-deactivation regardless of the user role', async () => {
    const existingUser = {
      ...userDetails,
      role: 'CUSTOMER',
      isActive: true,
    };
    prisma.user.findUnique.mockResolvedValue(existingUser);

    await expect(service.updateStatus(1, false, 1)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(prisma.user.update).not.toHaveBeenCalled();
  });

  it('allows the current user to activate their own account', async () => {
    const existingUser = {
      ...userDetails,
      role: 'ADMIN',
      isActive: false,
    };
    const updatedUser = { ...existingUser, isActive: true };
    prisma.user.findUnique.mockResolvedValue(existingUser);
    prisma.user.update.mockResolvedValue(updatedUser);

    await expect(service.updateStatus(1, true, 1)).resolves.toEqual({
      data: updatedUser,
    });
    expect(prisma.user.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { isActive: true } }),
    );
  });

  it('throws NotFoundException for an unknown status-change user', async () => {
    prisma.user.findUnique.mockResolvedValue(null);

    await expect(service.updateStatus(999, true, 1)).rejects.toThrow(
      'User with ID 999 not found',
    );
    expect(prisma.user.update).not.toHaveBeenCalled();
  });
});
