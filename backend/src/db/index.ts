import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import * as schema from './schema.js';

const pool = new pg.Pool({
  connectionString: process.env['DATABASE_URL'],
  max: 20,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 5000,
  ssl: process.env['NODE_ENV'] === 'production' ? { rejectUnauthorized: true } : false,
});

export const db = drizzle(pool, { schema });
export type DB = typeof db;
