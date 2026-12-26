import { eq } from 'drizzle-orm';
import bcrypt from 'bcryptjs';
import type { Database } from './index.js';
import { matches, users } from './schema.js';
import type { AppConfig } from '../config.js';
import { MONSOON_XI, HEATWAVE_XI } from '../sim/teams.js';

export const DEMO_MATCH_ID = 'demo';

export async function seedInitialData(db: Database, config: AppConfig): Promise<void> {
  // Seed demo match (idempotent).
  const existingMatch = await db
    .select({ id: matches.id })
    .from(matches)
    .where(eq(matches.id, DEMO_MATCH_ID))
    .limit(1);

  if (existingMatch.length === 0) {
    await db
      .insert(matches)
      .values({
        id: DEMO_MATCH_ID,
        title: `${MONSOON_XI.name} vs ${HEATWAVE_XI.name}`,
        teamA: MONSOON_XI.name,
        teamB: HEATWAVE_XI.name,
        formatOvers: config.DEMO_OVERS,
        status: 'live',
        isSimulated: true,
        config: {
          teamAPlayers: MONSOON_XI.players.map((p) => p.name),
          teamBPlayers: HEATWAVE_XI.players.map((p) => p.name),
          seed: config.SIM_SEED,
        },
        liveCycle: 1,
        liveInnings: 1,
        liveOver: 0,
        liveOverStarted: false,
        lastSeq: 0,
      })
      .onConflictDoNothing();
  }

  // A public deploy must never promote a pre-existing fan or reuse the demo admin.
  const adminEmail = config.ADMIN_EMAIL.toLowerCase();
  const publicDeploy =
    (config.NODE_ENV === 'production' || config.FLY_MACHINE_ID) && !config.KB_LOCAL_DEMO;
  if (publicDeploy) {
    const demo = await db
      .select({ role: users.role })
      .from(users)
      .where(eq(users.email, 'admin@krikbuzz.local'))
      .limit(1);
    if (demo[0]?.role === 'admin') {
      throw new Error('Local demo admin detected. Use a dedicated production database.');
    }
  }
  const existingAdmin = await db
    .select({ id: users.id, role: users.role })
    .from(users)
    .where(eq(users.email, adminEmail))
    .limit(1);

  if (existingAdmin.length === 0) {
    const passwordHash = await bcrypt.hash(config.ADMIN_PASSWORD, 10);
    await db
      .insert(users)
      .values({
        email: adminEmail,
        passwordHash,
        name: config.ADMIN_NAME,
        role: 'admin',
      })
      .onConflictDoNothing();
  } else if (existingAdmin[0]?.role !== 'admin') {
    if (publicDeploy)
      throw new Error('ADMIN_EMAIL already belongs to a fan. Choose a separate admin email.');
    await db.update(users).set({ role: 'admin' }).where(eq(users.email, adminEmail));
  }
}
