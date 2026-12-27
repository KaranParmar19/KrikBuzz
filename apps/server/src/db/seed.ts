import { eq } from 'drizzle-orm';
import bcrypt from 'bcryptjs';
import { computeScorecard, type BallMessage } from '@krikbuzz/shared';
import type { Database } from './index.js';
import { balls, inningsSummaries, matches, users } from './schema.js';
import type { AppConfig } from '../config.js';
import {
  AUSTRALIA_XI,
  CSK_XI,
  INDIA_XI,
  MI_XI,
  SOUTH_AFRICA_XI,
  type TeamDefinition,
} from '../sim/teams.js';
import { createInitialSimState, nextBall } from '../sim/engine.js';
import { createRng } from '../sim/rng.js';
import { templateCommentary } from '../ai/commentary.js';

export const DEMO_MATCH_ID = 'demo';

async function seedCompletedOrInProgressMatch(
  db: Database,
  spec: {
    id: string;
    series: string;
    venue: string;
    teamA: TeamDefinition;
    teamB: TeamDefinition;
    formatOvers: number;
    seed: number;
    maxBalls: number;
  },
): Promise<void> {
  const existing = await db
    .select({ id: matches.id })
    .from(matches)
    .where(eq(matches.id, spec.id))
    .limit(1);
  if (existing.length > 0) return;

  const rng = createRng(spec.seed);
  let state = createInitialSimState(1, spec.formatOvers, rng, spec.teamA, spec.teamB);
  const generatedBalls: BallMessage[] = [];
  const baseTime = Date.now() - spec.maxBalls * 15_000;

  for (let i = 1; i <= spec.maxBalls; i++) {
    const res = nextBall(state, rng);
    state = res.newState;
    const msg: BallMessage = {
      type: 'ball',
      matchId: spec.id,
      seq: i,
      cycle: 1,
      innings: res.delivery.innings,
      over: res.delivery.over,
      ball: res.delivery.ball,
      legal: res.delivery.legal,
      batter: res.delivery.batter,
      nonStriker: res.delivery.nonStriker,
      bowler: res.delivery.bowler,
      runs: res.delivery.runs,
      wicket: res.delivery.wicket,
      event: res.delivery.event,
      freeHit: res.delivery.freeHit,
      score: res.scoreAfter,
      commentary: null,
      commentarySource: 'template',
      ts: new Date(baseTime + i * 15_000).toISOString(),
    };
    msg.commentary = templateCommentary(msg);
    generatedBalls.push(msg);
    if (res.matchEnded) break;
  }

  const finalStatus = state.matchComplete ? 'completed' : 'live';

  await db
    .insert(matches)
    .values({
      id: spec.id,
      title: `${spec.teamA.name} vs ${spec.teamB.name}`,
      teamA: spec.teamA.name,
      teamB: spec.teamB.name,
      formatOvers: spec.formatOvers,
      status: finalStatus,
      isSimulated: true,
      config: {
        teamAPlayers: spec.teamA.players.map((p) => p.name),
        teamBPlayers: spec.teamB.players.map((p) => p.name),
        teamACode: spec.teamA.code,
        teamBCode: spec.teamB.code,
        series: spec.series,
        venue: spec.venue,
        seed: spec.seed,
      },
      liveCycle: 1,
      liveInnings: state.innings,
      liveOver: state.over,
      liveOverStarted: state.overStarted,
      lastSeq: generatedBalls.length,
    })
    .onConflictDoNothing();

  if (generatedBalls.length > 0) {
    await db
      .insert(balls)
      .values(
        generatedBalls.map((b) => ({
          matchId: b.matchId,
          seq: b.seq,
          cycle: b.cycle,
          innings: b.innings,
          over: b.over,
          ball: b.ball,
          legal: b.legal,
          batter: b.batter,
          nonStriker: b.nonStriker,
          bowler: b.bowler,
          batRuns: b.runs.bat,
          extras: b.runs.extras,
          extraType: b.runs.extraType,
          wicketKind: b.wicket?.kind ?? null,
          playerOut: b.wicket?.playerOut ?? null,
          fielder: b.wicket?.fielder ?? null,
          freeHit: b.freeHit,
          score: b.score,
          commentary: b.commentary,
          commentarySource: b.commentarySource,
          createdAt: new Date(b.ts),
        })),
      )
      .onConflictDoNothing();

    // Seed innings summaries for completed innings.
    const inn1Balls = generatedBalls.filter((b) => b.innings === 1);
    const inn2Balls = generatedBalls.filter((b) => b.innings === 2);
    if (inn1Balls.length > 0 && (inn2Balls.length > 0 || state.inningsComplete)) {
      const card1 = computeScorecard(
        generatedBalls,
        1,
        spec.teamA.name,
        spec.teamB.name,
        spec.formatOvers,
      );
      const topBat = [...card1.batters].sort((a, b) => b.runs - a.runs)[0];
      const topBowl = [...card1.bowlers].sort((a, b) => b.wickets - a.wickets || a.runs - b.runs)[0];
      await db
        .insert(inningsSummaries)
        .values({
          matchId: spec.id,
          cycle: 1,
          innings: 1,
          headline: `${spec.teamA.name} post ${card1.score.runs}/${card1.score.wickets} in ${card1.score.overs} overs`,
          highlights: [
            `${spec.teamA.name} finished their innings on ${card1.score.runs}/${card1.score.wickets} at ${card1.score.runRate.toFixed(2)} RPO.`,
            topBat
              ? `${topBat.name} top-scored with ${topBat.runs} off ${topBat.balls} balls (${topBat.fours}x4, ${topBat.sixes}x6).`
              : 'Steady batting contributions through the order.',
            topBowl
              ? `${topBowl.name} led the attack with ${topBowl.wickets}/${topBowl.runs} in ${topBowl.overs} overs.`
              : 'Disciplined bowling across the innings.',
          ],
          source: 'template',
        })
        .onConflictDoNothing();
    }
  }
}

export async function seedInitialData(db: Database, config: AppConfig): Promise<void> {
  // Seed primary live match (India vs Australia).
  const existingMatch = await db
    .select({ id: matches.id, teamA: matches.teamA })
    .from(matches)
    .where(eq(matches.id, DEMO_MATCH_ID))
    .limit(1);

  const demoConfig = {
    teamAPlayers: INDIA_XI.players.map((p) => p.name),
    teamBPlayers: AUSTRALIA_XI.players.map((p) => p.name),
    teamACode: INDIA_XI.code,
    teamBCode: AUSTRALIA_XI.code,
    series: 'Border-Gavaskar T20I Series',
    venue: 'Wankhede Stadium, Mumbai',
    seed: config.SIM_SEED,
  };

  if (existingMatch.length === 0) {
    await db
      .insert(matches)
      .values({
        id: DEMO_MATCH_ID,
        title: `${INDIA_XI.name} vs ${AUSTRALIA_XI.name}`,
        teamA: INDIA_XI.name,
        teamB: AUSTRALIA_XI.name,
        formatOvers: config.DEMO_OVERS,
        status: 'live',
        isSimulated: true,
        config: demoConfig,
        liveCycle: 1,
        liveInnings: 1,
        liveOver: 0,
        liveOverStarted: false,
        lastSeq: 0,
      })
      .onConflictDoNothing();
  } else if (existingMatch[0]?.teamA === 'Monsoon XI') {
    // Upgrade legacy local fictional match to real India vs Australia rosters cleanly.
    await db.delete(balls).where(eq(balls.matchId, DEMO_MATCH_ID));
    await db.delete(inningsSummaries).where(eq(inningsSummaries.matchId, DEMO_MATCH_ID));
    await db
      .update(matches)
      .set({
        title: `${INDIA_XI.name} vs ${AUSTRALIA_XI.name}`,
        teamA: INDIA_XI.name,
        teamB: AUSTRALIA_XI.name,
        config: demoConfig,
        liveCycle: 1,
        liveInnings: 1,
        liveOver: 0,
        liveOverStarted: false,
        lastSeq: 0,
      })
      .where(eq(matches.id, DEMO_MATCH_ID));
  }

  // Seed additional real-squad match centres in non-test environments so /matches feels complete.
  if (config.NODE_ENV !== 'test') {
    await seedCompletedOrInProgressMatch(db, {
      id: 'ind-sa',
      series: 'T20 World Cup Classic',
      venue: 'Kensington Oval, Barbados',
      teamA: INDIA_XI,
      teamB: SOUTH_AFRICA_XI,
      formatOvers: 10,
      seed: 20240629,
      maxBalls: 140,
    });
    await seedCompletedOrInProgressMatch(db, {
      id: 'mi-csk',
      series: 'IPL El Clasico',
      venue: 'M. A. Chidambaram Stadium, Chennai',
      teamA: MI_XI,
      teamB: CSK_XI,
      formatOvers: 10,
      seed: 20250414,
      maxBalls: 96,
    });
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

  // Seed dedicated Demo Tester account in non-production / local demo environments
  // so testers can sign in to view the simulated Demo Sandbox without affecting public real-data users.
  if (!publicDeploy && config.NODE_ENV !== 'test') {
    const demoEmail = 'demo@krikbuzz.local';
    const existingDemo = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, demoEmail))
      .limit(1);
    if (existingDemo.length === 0) {
      const demoHash = await bcrypt.hash('demo-test-1234', 10);
      await db
        .insert(users)
        .values({
          email: demoEmail,
          passwordHash: demoHash,
          name: 'Demo Tester',
          role: 'fan',
        })
        .onConflictDoNothing();
    }
  }
}
