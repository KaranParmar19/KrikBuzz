import pg from 'pg';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import * as schema from './schema.js';

const { Pool } = pg;

export type Database = NodePgDatabase<typeof schema>;

export interface DbHandle {
  pool: pg.Pool;
  db: Database;
  close: () => Promise<void>;
}

export function createDb(databaseUrl: string): DbHandle {
  const pool = new Pool({
    connectionString: databaseUrl,
    max: 20,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
  });
  pool.on('error', (err) => {
    console.error('[db-pool] Unexpected idle client error:', err.message);
  });
  const db = drizzle(pool, { schema });
  return {
    pool,
    db,
    close: async () => {
      await pool.end();
    },
  };
}

const MIGRATION_LOCK_KEY = 88421001;

export async function runMigrations(pool: pg.Pool): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query('SELECT pg_advisory_lock($1)', [MIGRATION_LOCK_KEY]);
    await client.query(`
    DO $$ BEGIN
      CREATE TYPE user_role AS ENUM ('fan', 'admin');
    EXCEPTION
      WHEN duplicate_object THEN NULL;
      WHEN unique_violation THEN NULL;
    END $$;

    CREATE TABLE IF NOT EXISTS users (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      email text NOT NULL UNIQUE,
      password_hash text NOT NULL,
      name text NOT NULL,
      role user_role NOT NULL DEFAULT 'fan',
      created_at timestamptz NOT NULL DEFAULT now()
    );

    CREATE TABLE IF NOT EXISTS matches (
      id text PRIMARY KEY,
      title text NOT NULL,
      team_a text NOT NULL,
      team_b text NOT NULL,
      format_overs integer NOT NULL DEFAULT 10,
      status text NOT NULL DEFAULT 'live',
      is_simulated boolean NOT NULL DEFAULT true,
      config jsonb NOT NULL,
      live_cycle integer NOT NULL DEFAULT 1,
      live_innings smallint NOT NULL DEFAULT 1,
      live_over smallint NOT NULL DEFAULT 0,
      live_over_started boolean NOT NULL DEFAULT false,
      last_seq bigint NOT NULL DEFAULT 0,
      created_at timestamptz NOT NULL DEFAULT now()
    );

    CREATE TABLE IF NOT EXISTS balls (
      match_id text NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
      seq bigint NOT NULL,
      cycle integer NOT NULL,
      innings smallint NOT NULL,
      over smallint NOT NULL,
      ball smallint NOT NULL,
      legal boolean NOT NULL,
      batter text NOT NULL,
      non_striker text NOT NULL,
      bowler text NOT NULL,
      bat_runs smallint NOT NULL,
      extras smallint NOT NULL,
      extra_type text,
      wicket_kind text,
      player_out text,
      fielder text,
      free_hit boolean NOT NULL DEFAULT false,
      score jsonb NOT NULL,
      commentary text,
      commentary_source text,
      created_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (match_id, seq)
    );
    CREATE INDEX IF NOT EXISTS balls_match_cycle_innings_over_idx
      ON balls (match_id, cycle, innings, over);

    CREATE TABLE IF NOT EXISTS predictions (
      id bigserial PRIMARY KEY,
      match_id text NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
      cycle integer NOT NULL,
      innings smallint NOT NULL,
      over smallint NOT NULL,
      user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      bucket text NOT NULL,
      points integer,
      scored_at timestamptz,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE UNIQUE INDEX IF NOT EXISTS predictions_unique_user_over_idx
      ON predictions (match_id, cycle, innings, over, user_id);
    CREATE INDEX IF NOT EXISTS predictions_match_points_idx
      ON predictions (match_id, points);

    CREATE TABLE IF NOT EXISTS chat_messages (
      id bigserial PRIMARY KEY,
      match_id text NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
      user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      text text NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS chat_messages_match_id_idx
      ON chat_messages (match_id, id DESC);

    CREATE TABLE IF NOT EXISTS innings_summaries (
      match_id text NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
      cycle integer NOT NULL,
      innings smallint NOT NULL,
      headline text NOT NULL,
      highlights jsonb NOT NULL,
      source text NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (match_id, cycle, innings)
    );

    CREATE TABLE IF NOT EXISTS push_subscriptions (
      id bigserial PRIMARY KEY,
      user_id uuid REFERENCES users(id) ON DELETE SET NULL,
      match_id text NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
      endpoint text NOT NULL UNIQUE,
      p256dh text NOT NULL,
      auth text NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now()
    );
  `);
  } finally {
    try {
      await client.query('SELECT pg_advisory_unlock($1)', [MIGRATION_LOCK_KEY]);
    } finally {
      client.release();
    }
  }
}
