import { getIsolatedTestDatabaseTarget } from '../src/common/testing/database-test-safety.js';

for (const envName of [
  'ORDERS_TEST_DATABASE_URL',
  'NOTIFICATIONS_TEST_DATABASE_URL',
  'SHIPPING_TEST_DATABASE_URL',
]) {
  const connectionString = process.env[envName];
  if (!connectionString) {
    throw new Error(`${envName} is required by the PostgreSQL test command`);
  }
  getIsolatedTestDatabaseTarget(connectionString, envName);
}
