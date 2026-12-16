import { getIsolatedTestDatabaseTarget } from './database-test-safety.js';

describe('database test target validation', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('rejects a test URL pointing at the development database', () => {
    vi.stubEnv(
      'DATABASE_URL',
      'postgresql://user:secret@localhost:5432/distributed_commerce?schema=public',
    );

    expect(() =>
      getIsolatedTestDatabaseTarget(
        'postgresql://user:secret@localhost:5432/distributed_commerce?schema=orders_test',
        'ORDERS_TEST_DATABASE_URL',
      ),
    ).toThrow('must not target the development database');
  });

  it('requires a separate test-named database', () => {
    vi.stubEnv(
      'DATABASE_URL',
      'postgresql://user:secret@localhost:5432/distributed_commerce',
    );

    expect(() =>
      getIsolatedTestDatabaseTarget(
        'postgresql://user:secret@localhost:5432/another_database',
        'ORDERS_TEST_DATABASE_URL',
      ),
    ).toThrow('test-only name');
  });

  it('accepts a separate test-named database', () => {
    vi.stubEnv(
      'DATABASE_URL',
      'postgresql://user:secret@localhost:5432/distributed_commerce',
    );
    const target = getIsolatedTestDatabaseTarget(
      'postgresql://test:secret@localhost:5432/distributed_commerce_test',
      'ORDERS_TEST_DATABASE_URL',
    );

    expect(target).toEqual({
      connectionString:
        'postgresql://test:secret@localhost:5432/distributed_commerce_test',
      databaseName: 'distributed_commerce_test',
    });
  });
});
