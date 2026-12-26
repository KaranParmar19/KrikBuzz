import {
  bigint,
  bigserial,
  boolean,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import type { CommentarySource, ExtraType, ScoreSnapshot, WicketKind } from '@krikbuzz/shared';

export const userRoleEnum = pgEnum('user_role', ['fan', 'admin']);

export const users = pgTable('users', {
  id: uuid('id').defaultRandom().primaryKey(),
  email: text('email').notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  name: text('name').notNull(),
  role: userRoleEnum('role').notNull().default('fan'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export interface MatchConfig {
  teamAPlayers: string[];
  teamBPlayers: string[];
  teamACode?: string;
  teamBCode?: string;
  series?: string;
  venue?: string;
  seed?: number;
}

export const matches = pgTable('matches', {
  id: text('id').primaryKey(),
  title: text('title').notNull(),
  teamA: text('team_a').notNull(),
  teamB: text('team_b').notNull(),
  formatOvers: integer('format_overs').notNull().default(10),
  status: text('status').notNull().default('live'),
  isSimulated: boolean('is_simulated').notNull().default(true),
  config: jsonb('config').$type<MatchConfig>().notNull(),
  liveCycle: integer('live_cycle').notNull().default(1),
  liveInnings: smallint('live_innings').notNull().default(1),
  liveOver: smallint('live_over').notNull().default(0),
  liveOverStarted: boolean('live_over_started').notNull().default(false),
  lastSeq: bigint('last_seq', { mode: 'number' }).notNull().default(0),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const balls = pgTable(
  'balls',
  {
    matchId: text('match_id')
      .notNull()
      .references(() => matches.id, { onDelete: 'cascade' }),
    seq: bigint('seq', { mode: 'number' }).notNull(),
    cycle: integer('cycle').notNull(),
    innings: smallint('innings').notNull(),
    over: smallint('over').notNull(),
    ball: smallint('ball').notNull(),
    legal: boolean('legal').notNull(),
    batter: text('batter').notNull(),
    nonStriker: text('non_striker').notNull(),
    bowler: text('bowler').notNull(),
    batRuns: smallint('bat_runs').notNull(),
    extras: smallint('extras').notNull(),
    extraType: text('extra_type').$type<ExtraType | null>(),
    wicketKind: text('wicket_kind').$type<WicketKind | null>(),
    playerOut: text('player_out'),
    fielder: text('fielder'),
    freeHit: boolean('free_hit').notNull().default(false),
    score: jsonb('score').$type<ScoreSnapshot>().notNull(),
    commentary: text('commentary'),
    commentarySource: text('commentary_source').$type<CommentarySource | null>(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.matchId, table.seq] }),
    index('balls_match_cycle_innings_over_idx').on(
      table.matchId,
      table.cycle,
      table.innings,
      table.over,
    ),
  ],
);

export const predictions = pgTable(
  'predictions',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    matchId: text('match_id')
      .notNull()
      .references(() => matches.id, { onDelete: 'cascade' }),
    cycle: integer('cycle').notNull(),
    innings: smallint('innings').notNull(),
    over: smallint('over').notNull(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    bucket: text('bucket').notNull(),
    points: integer('points'),
    scoredAt: timestamp('scored_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('predictions_unique_user_over_idx').on(
      table.matchId,
      table.cycle,
      table.innings,
      table.over,
      table.userId,
    ),
    index('predictions_match_points_idx').on(table.matchId, table.points),
  ],
);

export const chatMessages = pgTable(
  'chat_messages',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    matchId: text('match_id')
      .notNull()
      .references(() => matches.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    text: text('text').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('chat_messages_match_id_idx').on(table.matchId, table.id)],
);

export const inningsSummaries = pgTable(
  'innings_summaries',
  {
    matchId: text('match_id')
      .notNull()
      .references(() => matches.id, { onDelete: 'cascade' }),
    cycle: integer('cycle').notNull(),
    innings: smallint('innings').notNull(),
    headline: text('headline').notNull(),
    highlights: jsonb('highlights').$type<string[]>().notNull(),
    source: text('source').$type<CommentarySource>().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.matchId, table.cycle, table.innings] })],
);

export const pushSubscriptions = pgTable('push_subscriptions', {
  id: bigserial('id', { mode: 'number' }).primaryKey(),
  userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
  matchId: text('match_id')
    .notNull()
    .references(() => matches.id, { onDelete: 'cascade' }),
  endpoint: text('endpoint').notNull().unique(),
  p256dh: text('p256dh').notNull(),
  auth: text('auth').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});
