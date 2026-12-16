import 'dotenv/config';
import type { Client } from 'pg';

export interface IsolatedTestDatabaseTarget {
  connectionString: string;
  databaseName: string;
}

function parseDatabaseName(connectionString: string, envName: string): string {
  let url: URL;
  try {
    url = new URL(connectionString);
  } catch {
    throw new Error(`${envName} must be a valid PostgreSQL connection URL`);
  }
  if (url.protocol !== 'postgresql:' && url.protocol !== 'postgres:') {
    throw new Error(`${envName} must use PostgreSQL`);
  }
  const databaseName = decodeURIComponent(url.pathname.replace(/^\/+/, ''));
  if (!databaseName) {
    throw new Error(`${envName} must specify a database name`);
  }
  return databaseName;
}

export function getIsolatedTestDatabaseTarget(
  connectionString: string | undefined,
  envName: string,
): IsolatedTestDatabaseTarget | undefined {
  if (!connectionString) return undefined;

  const databaseName = parseDatabaseName(connectionString, envName);
  const developmentUrl = process.env.DATABASE_URL;
  if (!developmentUrl) {
    throw new Error('DATABASE_URL must be set to validate database isolation');
  }
  const developmentDatabase = parseDatabaseName(developmentUrl, 'DATABASE_URL');
  if (databaseName.toLowerCase() === developmentDatabase.toLowerCase()) {
    throw new Error(`${envName} must not target the development database`);
  }
  if (!/(^|[_-])test([_-]|$)/i.test(databaseName)) {
    throw new Error(`${envName} must target a database with a test-only name`);
  }

  return { connectionString, databaseName };
}

export async function assertIsolatedTestDatabaseConnection(
  client: Client,
  target: IsolatedTestDatabaseTarget,
  expectedSchema?: string,
): Promise<void> {
  const result = await client.query(
    'SELECT current_database() AS database, current_schema() AS schema',
  );
  const database = result.rows[0]?.database;
  const schema = result.rows[0]?.schema;
  const developmentUrl = process.env.DATABASE_URL;
  const developmentDatabase = developmentUrl
    ? parseDatabaseName(developmentUrl, 'DATABASE_URL')
    : undefined;

  if (
    database !== target.databaseName ||
    database === developmentDatabase ||
    (expectedSchema !== undefined && schema !== expectedSchema)
  ) {
    throw new Error(
      'Refusing to run database tests outside the isolated test database',
    );
  }
}
