import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { Client, createClient } from '@libsql/client';
import {
  BoulderPositionPhase,
  KlepsydraEvaluation,
  KlepsydraOutcome,
  SUMMIT_ALTITUDE_MM,
  SideWagerEvaluation,
  evaluateKlepsydra,
  evaluateSideWager,
  roundXi,
  transitionBoulderPosition,
} from '../../domain/klepsydra-engine';
import { GambleMode, WagerStance } from '../../domain/models/value-objects';
import {
  ChargedLaunchOutcome,
  computeCashOutPayoutXi,
  rollChargedLaunchOutcome,
} from '../../domain/tapper-run-engine';

export const DEFAULT_INITIAL_CREDITS_XI = 25;

export type AuthProviderKind = 'guest' | 'appwrite';

export interface UserBalanceRecord {
  userId: string;
  credits: number;
  altitudeMm: number;
  progressRatio: number;
  phase: BoulderPositionPhase;
  streakCount: number;
  authProvider: AuthProviderKind;
  email: string | null;
  displayName: string | null;
  updatedAt: string;
}

export interface PushHistoryEntry {
  id: number;
  userId: string;
  tributeAmount: number;
  outcome: KlepsydraOutcome;
  creditDelta: number;
  balanceAfter: number;
  reprieveProbability: number;
  stance: WagerStance;
  altitudeBeforeMm: number;
  altitudeAfterMm: number;
  phaseAfter: string;
  reflection: string;
  createdAt: string;
}

export interface PushAttemptResult {
  id: number;
  userId: string;
  outcome: KlepsydraOutcome;
  stance: WagerStance;
  multiplier: number;
  reels: [string, string, string];
  reelOutcomeLabel: string;
  tribute: number;
  creditDelta: number;
  newBalance: number;
  reprieveProbability: number;
  slipProbability: number;
  altitudeBeforeMm: number;
  altitudeMm: number;
  altitudeDeltaMm: number;
  progressRatio: number;
  phase: BoulderPositionPhase;
  streakCount: number;
  reflection: string;
  createdAt: string;
}

export interface SideWagerAttemptResult {
  id: number;
  userId: string;
  mode: GambleMode;
  won: boolean;
  multiplier: number;
  wager: number;
  creditDelta: number;
  newBalance: number;
  winProbability: number;
  reflection: string;
  createdAt: string;
}

export class InsufficientCreditsError extends Error {
  constructor(userId: string, balance: number, required: number) {
    super(
      `User ${userId} has ${balance.toFixed(2)} Ξ, below tribute ${required.toFixed(2)} Ξ.`
    );
    this.name = 'InsufficientCreditsError';
  }
}

export function createLibsqlClient(databaseUrl?: string): Client {
  const resolvedUrl =
    databaseUrl ?? process.env['LIBSQL_URL'] ?? 'file:./data/sisyphus.db';

  if (resolvedUrl.startsWith('file:') && resolvedUrl !== 'file::memory:') {
    const filePath = resolvedUrl.slice('file:'.length);
    const absoluteDir = dirname(resolve(process.cwd(), filePath));
    mkdirSync(absoluteDir, { recursive: true });
  }

  return createClient({ url: resolvedUrl });
}

async function addColumnIfMissing(
  client: Client,
  table: string,
  column: string,
  definition: string
): Promise<void> {
  const colsRes = await client.execute(`PRAGMA table_info(${table})`);
  const exists = colsRes.rows.some((row) => String(row['name']) === column);
  if (!exists) {
    await client.execute(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

export async function ensureUserCreditSchema(client: Client): Promise<void> {
  await client.batch(
    [
      `CREATE TABLE IF NOT EXISTS users (
        userId TEXT PRIMARY KEY,
        credits REAL NOT NULL,
        updatedAt TEXT NOT NULL
      )`,
      `CREATE TABLE IF NOT EXISTS pushHistory (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        userId TEXT NOT NULL,
        tributeAmount REAL NOT NULL,
        outcome TEXT NOT NULL CHECK(outcome IN ('reprieve', 'slip')),
        creditDelta REAL NOT NULL,
        balanceAfter REAL NOT NULL,
        reprieveProbability REAL NOT NULL,
        createdAt TEXT NOT NULL
      )`,
      `CREATE INDEX IF NOT EXISTS idx_push_history_user ON pushHistory(userId, id DESC)`,
      `CREATE TABLE IF NOT EXISTS activeLaunches (
        userId TEXT PRIMARY KEY,
        betXi REAL NOT NULL,
        peakRatio REAL NOT NULL,
        potentialJackpotXi REAL NOT NULL,
        tierPayoutXi REAL NOT NULL,
        tierLabel TEXT NOT NULL,
        isJackpot INTEGER NOT NULL,
        status TEXT NOT NULL CHECK(status IN ('pending', 'cashed_out', 'settled')),
        updatedAt TEXT NOT NULL
      )`,
    ],
    'write'
  );

  await addColumnIfMissing(client, 'users', 'altitudeMm', 'INTEGER NOT NULL DEFAULT 0');
  await addColumnIfMissing(client, 'users', 'phase', `TEXT NOT NULL DEFAULT 'IDLE'`);
  await addColumnIfMissing(client, 'users', 'streakCount', 'INTEGER NOT NULL DEFAULT 0');
  await addColumnIfMissing(client, 'users', 'authProvider', `TEXT NOT NULL DEFAULT 'guest'`);
  await addColumnIfMissing(client, 'users', 'email', 'TEXT');
  await addColumnIfMissing(client, 'users', 'displayName', 'TEXT');

  await addColumnIfMissing(client, 'pushHistory', 'stance', `TEXT NOT NULL DEFAULT 'steady'`);
  await addColumnIfMissing(client, 'pushHistory', 'altitudeBeforeMm', 'INTEGER NOT NULL DEFAULT 0');
  await addColumnIfMissing(client, 'pushHistory', 'altitudeAfterMm', 'INTEGER NOT NULL DEFAULT 0');
  await addColumnIfMissing(client, 'pushHistory', 'phaseAfter', `TEXT NOT NULL DEFAULT 'IDLE'`);
  await addColumnIfMissing(client, 'pushHistory', 'reflection', `TEXT NOT NULL DEFAULT ''`);
}

function mapUserBalanceRow(row: Record<string, unknown>): UserBalanceRecord {
  const altitudeMm = Math.max(0, Math.round(Number(row['altitudeMm'] ?? 0)));
  const phaseRaw = String(row['phase'] ?? 'IDLE') as BoulderPositionPhase;
  const authRaw = String(row['authProvider'] ?? 'guest');
  return {
    userId: String(row['userId']),
    credits: roundXi(Number(row['credits'])),
    altitudeMm,
    progressRatio: Math.round((altitudeMm / SUMMIT_ALTITUDE_MM) * 10_000) / 10_000,
    phase: phaseRaw,
    streakCount: Math.max(0, Math.floor(Number(row['streakCount'] ?? 0))),
    authProvider: authRaw === 'appwrite' ? 'appwrite' : 'guest',
    email: typeof row['email'] === 'string' && row['email'].length > 0 ? row['email'] : null,
    displayName:
      typeof row['displayName'] === 'string' && row['displayName'].length > 0
        ? row['displayName']
        : null,
    updatedAt: String(row['updatedAt']),
  };
}

export async function getUserBalance(
  client: Client,
  userId: string,
  initialCredits = DEFAULT_INITIAL_CREDITS_XI
): Promise<UserBalanceRecord> {
  await ensureUserCreditSchema(client);
  const now = new Date().toISOString();
  await client.execute({
    sql: `INSERT OR IGNORE INTO users (userId, credits, updatedAt) VALUES (?, ?, ?)`,
    args: [userId, roundXi(initialCredits), now],
  });

  const res = await client.execute({
    sql: `SELECT userId, credits, altitudeMm, phase, streakCount, authProvider, email, displayName, updatedAt
          FROM users WHERE userId = ? LIMIT 1`,
    args: [userId],
  });

  return mapUserBalanceRow(res.rows[0] as unknown as Record<string, unknown>);
}

export async function getUserAuthProvider(
  client: Client,
  userId: string
): Promise<AuthProviderKind | null> {
  await ensureUserCreditSchema(client);
  const res = await client.execute({
    sql: `SELECT authProvider FROM users WHERE userId = ? LIMIT 1`,
    args: [userId],
  });
  if (res.rows.length === 0) return null;
  return String(res.rows[0]['authProvider'] ?? 'guest') === 'appwrite' ? 'appwrite' : 'guest';
}

export async function upsertAppwriteUser(
  client: Client,
  params: {
    userId: string;
    email: string;
    name: string;
    initialCredits?: number;
  }
): Promise<UserBalanceRecord> {
  await ensureUserCreditSchema(client);
  const now = new Date().toISOString();
  const seedBalance = roundXi(params.initialCredits ?? DEFAULT_INITIAL_CREDITS_XI);

  await client.execute({
    sql: `INSERT INTO users (userId, credits, updatedAt, authProvider, email, displayName)
          VALUES (?, ?, ?, 'appwrite', ?, ?)
          ON CONFLICT(userId) DO UPDATE SET
            authProvider = 'appwrite',
            email = excluded.email,
            displayName = excluded.displayName,
            updatedAt = excluded.updatedAt`,
    args: [params.userId, seedBalance, now, params.email, params.name],
  });

  const res = await client.execute({
    sql: `SELECT userId, credits, altitudeMm, phase, streakCount, authProvider, email, displayName, updatedAt
          FROM users WHERE userId = ? LIMIT 1`,
    args: [params.userId],
  });

  return mapUserBalanceRow(res.rows[0] as unknown as Record<string, unknown>);
}

export async function updateUserCreditsAndLogPush(
  client: Client,
  params: {
    userId: string;
    tributeAmount: number;
    stance?: WagerStance;
    evaluate?: (tributeXi: number) => KlepsydraEvaluation;
    initialCredits?: number;
  }
): Promise<PushAttemptResult> {
  await ensureUserCreditSchema(client);
  const tribute = roundXi(params.tributeAmount);
  if (!Number.isFinite(tribute) || tribute <= 0) {
    throw new Error('Tribute amount must be a positive number.');
  }

  const now = new Date().toISOString();
  const seedBalance = roundXi(params.initialCredits ?? DEFAULT_INITIAL_CREDITS_XI);
  const tx = await client.transaction('write');

  try {
    await tx.execute({
      sql: `INSERT OR IGNORE INTO users (userId, credits, updatedAt) VALUES (?, ?, ?)`,
      args: [params.userId, seedBalance, now],
    });

    const userRes = await tx.execute({
      sql: `SELECT credits, altitudeMm, phase, streakCount FROM users WHERE userId = ? LIMIT 1`,
      args: [params.userId],
    });

    const currentCredits = roundXi(Number(userRes.rows[0]?.['credits'] ?? 0));
    if (currentCredits < tribute) {
      throw new InsufficientCreditsError(params.userId, currentCredits, tribute);
    }

    const currentAltMm = Math.max(0, Math.round(Number(userRes.rows[0]?.['altitudeMm'] ?? 0)));
    const currentPhase = String(userRes.rows[0]?.['phase'] ?? 'IDLE') as BoulderPositionPhase;
    const currentStreak = Math.max(0, Math.floor(Number(userRes.rows[0]?.['streakCount'] ?? 0)));

    const stance: WagerStance = params.stance ?? 'steady';
    const currentPos = {
      altitudeMm: currentAltMm,
      progressRatio: Math.round((currentAltMm / SUMMIT_ALTITUDE_MM) * 10_000) / 10_000,
      phase: currentPhase,
      streakCount: currentStreak,
    };

    const transition = params.evaluate
      ? (() => {
          const customEval = params.evaluate(tribute);
          return transitionBoulderPosition(currentPos, tribute, {
            stance: customEval.stance,
            randomFn: () => customEval.roll,
          });
        })()
      : transitionBoulderPosition(currentPos, tribute, { stance });

    const evaluation = params.evaluate ? params.evaluate(tribute) : transition.evaluation;
    const nextPos = transition.nextPosition;
    const newBalance = Math.max(0, roundXi(currentCredits + evaluation.creditDelta));

    await tx.execute({
      sql: `UPDATE users
            SET credits = ?, altitudeMm = ?, phase = ?, streakCount = ?, updatedAt = ?
            WHERE userId = ?`,
      args: [
        newBalance,
        nextPos.altitudeMm,
        nextPos.phase,
        nextPos.streakCount,
        now,
        params.userId,
      ],
    });

    const insertRes = await tx.execute({
      sql: `INSERT INTO pushHistory (
              userId, tributeAmount, outcome, creditDelta, balanceAfter, reprieveProbability,
              stance, altitudeBeforeMm, altitudeAfterMm, phaseAfter, reflection, createdAt
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [
        params.userId,
        tribute,
        evaluation.outcome,
        evaluation.creditDelta,
        newBalance,
        evaluation.reprieveProbability,
        evaluation.stance,
        currentAltMm,
        nextPos.altitudeMm,
        nextPos.phase,
        evaluation.reflection,
        now,
      ],
    });

    await tx.commit();

    return {
      id: Number(insertRes.lastInsertRowid ?? 0),
      userId: params.userId,
      outcome: evaluation.outcome,
      stance: evaluation.stance,
      multiplier: evaluation.multiplier,
      reels: evaluation.reels,
      reelOutcomeLabel: evaluation.reelOutcomeLabel,
      tribute,
      creditDelta: evaluation.creditDelta,
      newBalance,
      reprieveProbability: evaluation.reprieveProbability,
      slipProbability: transition.slipProbability,
      altitudeBeforeMm: currentAltMm,
      altitudeMm: nextPos.altitudeMm,
      altitudeDeltaMm: transition.altitudeDeltaMm,
      progressRatio: nextPos.progressRatio,
      phase: nextPos.phase,
      streakCount: nextPos.streakCount,
      reflection: evaluation.reflection,
      createdAt: now,
    };
  } catch (err) {
    await tx.rollback();
    throw err;
  }
}

export async function updateUserCreditsAndLogGamble(
  client: Client,
  params: {
    userId: string;
    wagerAmount: number;
    mode: GambleMode;
    evaluate?: (wagerXi: number, mode: GambleMode) => SideWagerEvaluation;
    initialCredits?: number;
  }
): Promise<SideWagerAttemptResult> {
  await ensureUserCreditSchema(client);
  const wager = roundXi(params.wagerAmount);
  if (!Number.isFinite(wager) || wager <= 0) {
    throw new Error('Wager amount must be a positive number.');
  }

  const now = new Date().toISOString();
  const seedBalance = roundXi(params.initialCredits ?? DEFAULT_INITIAL_CREDITS_XI);
  const tx = await client.transaction('write');

  try {
    await tx.execute({
      sql: `INSERT OR IGNORE INTO users (userId, credits, updatedAt) VALUES (?, ?, ?)`,
      args: [params.userId, seedBalance, now],
    });

    const userRes = await tx.execute({
      sql: `SELECT credits FROM users WHERE userId = ? LIMIT 1`,
      args: [params.userId],
    });

    const currentCredits = roundXi(Number(userRes.rows[0]?.['credits'] ?? 0));
    if (currentCredits < wager) {
      throw new InsufficientCreditsError(params.userId, currentCredits, wager);
    }

    const evaluation = (params.evaluate ?? evaluateSideWager)(wager, params.mode);
    const newBalance = Math.max(0, roundXi(currentCredits + evaluation.creditDelta));
    const outcome: KlepsydraOutcome = evaluation.won ? 'reprieve' : 'slip';

    await tx.execute({
      sql: `UPDATE users SET credits = ?, updatedAt = ? WHERE userId = ?`,
      args: [newBalance, now, params.userId],
    });

    const insertRes = await tx.execute({
      sql: `INSERT INTO pushHistory (
              userId, tributeAmount, outcome, creditDelta, balanceAfter, reprieveProbability, createdAt
            ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      args: [
        params.userId,
        wager,
        outcome,
        evaluation.creditDelta,
        newBalance,
        evaluation.winProbability,
        now,
      ],
    });

    await tx.commit();

    return {
      id: Number(insertRes.lastInsertRowid ?? 0),
      userId: params.userId,
      mode: evaluation.mode,
      won: evaluation.won,
      multiplier: evaluation.multiplier,
      wager,
      creditDelta: evaluation.creditDelta,
      newBalance,
      winProbability: evaluation.winProbability,
      reflection: evaluation.reflection,
      createdAt: now,
    };
  } catch (err) {
    await tx.rollback();
    throw err;
  }
}

export async function getRecentPushHistory(
  client: Client,
  userId: string,
  limit = 25
): Promise<PushHistoryEntry[]> {
  await ensureUserCreditSchema(client);
  const safeLimit = Math.max(1, Math.min(100, Math.floor(limit)));
  const res = await client.execute({
    sql: `SELECT id, userId, tributeAmount, outcome, creditDelta, balanceAfter, reprieveProbability,
                 stance, altitudeBeforeMm, altitudeAfterMm, phaseAfter, reflection, createdAt
          FROM pushHistory
          WHERE userId = ?
          ORDER BY id DESC
          LIMIT ?`,
    args: [userId, safeLimit],
  });

  return res.rows.map((row) => ({
    id: Number(row['id']),
    userId: String(row['userId']),
    tributeAmount: roundXi(Number(row['tributeAmount'])),
    outcome: String(row['outcome']) as KlepsydraOutcome,
    creditDelta: roundXi(Number(row['creditDelta'])),
    balanceAfter: roundXi(Number(row['balanceAfter'])),
    reprieveProbability: Number(row['reprieveProbability']),
    stance: (String(row['stance'] ?? 'steady') as WagerStance),
    altitudeBeforeMm: Math.max(0, Math.round(Number(row['altitudeBeforeMm'] ?? 0))),
    altitudeAfterMm: Math.max(0, Math.round(Number(row['altitudeAfterMm'] ?? 0))),
    phaseAfter: String(row['phaseAfter'] ?? 'IDLE'),
    reflection: String(row['reflection'] ?? ''),
    createdAt: String(row['createdAt']),
  }));
}

export interface LeaderboardEntry {
  rank: number;
  userId: string;
  displayName: string | null;
  credits: number;
  totalPushes: number;
  reprieveCount: number;
  updatedAt: string;
}

export async function getTopLeaderboard(
  client: Client,
  limit = 10
): Promise<LeaderboardEntry[]> {
  await ensureUserCreditSchema(client);
  const safeLimit = Math.max(1, Math.min(50, Math.floor(limit)));
  const res = await client.execute({
    sql: `SELECT u.userId,
                 u.displayName,
                 u.credits,
                 u.updatedAt,
                 COUNT(p.id) AS totalPushes,
                 COALESCE(SUM(CASE WHEN p.outcome = 'reprieve' THEN 1 ELSE 0 END), 0) AS reprieveCount
          FROM users u
          LEFT JOIN pushHistory p ON p.userId = u.userId
          GROUP BY u.userId, u.displayName, u.credits, u.updatedAt
          ORDER BY u.credits DESC, reprieveCount DESC, u.updatedAt DESC
          LIMIT ?`,
    args: [safeLimit],
  });

  return res.rows.map((row, idx) => ({
    rank: idx + 1,
    userId: String(row['userId']),
    displayName:
      typeof row['displayName'] === 'string' && row['displayName'].length > 0
        ? row['displayName']
        : null,
    credits: roundXi(Number(row['credits'])),
    totalPushes: Number(row['totalPushes'] ?? 0),
    reprieveCount: Number(row['reprieveCount'] ?? 0),
    updatedAt: String(row['updatedAt']),
  }));
}

export async function syncAscentPushToHistory(
  client: Client,
  params: {
    userId: string;
    tributeAmount: number;
    outcome: KlepsydraOutcome;
    creditDelta: number;
    balanceAfter: number;
    reprieveProbability?: number;
    stance?: WagerStance;
    altitudeBeforeMm?: number;
    altitudeAfterMm?: number;
    phaseAfter?: string;
    reflection?: string;
  }
): Promise<void> {
  await ensureUserCreditSchema(client);
  const now = new Date().toISOString();
  await client.batch(
    [
      {
        sql: `INSERT INTO users (userId, credits, updatedAt) VALUES (?, ?, ?)
              ON CONFLICT(userId) DO UPDATE SET
                credits = excluded.credits,
                updatedAt = excluded.updatedAt`,
        args: [params.userId, roundXi(params.balanceAfter), now],
      },
      {
        sql: `INSERT INTO pushHistory (
                userId, tributeAmount, outcome, creditDelta, balanceAfter, reprieveProbability,
                stance, altitudeBeforeMm, altitudeAfterMm, phaseAfter, reflection, createdAt
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        args: [
          params.userId,
          roundXi(params.tributeAmount),
          params.outcome,
          roundXi(params.creditDelta),
          roundXi(params.balanceAfter),
          params.reprieveProbability ?? 0.58,
          params.stance ?? 'steady',
          Math.max(0, Math.round(params.altitudeBeforeMm ?? 0)),
          Math.max(0, Math.round(params.altitudeAfterMm ?? 0)),
          params.phaseAfter ?? (params.outcome === 'reprieve' ? 'REPRIEVE_CONFERRED' : 'SLIP_OCCURRED'),
          params.reflection ?? '',
          now,
        ],
      },
    ],
    'write'
  );
}

export async function removeLastPushFromHistory(
  client: Client,
  userId: string
): Promise<void> {
  await ensureUserCreditSchema(client);
  await client.execute({
    sql: `DELETE FROM pushHistory
          WHERE id = (
            SELECT id FROM pushHistory WHERE userId = ? ORDER BY id DESC LIMIT 1
          )`,
    args: [userId],
  });
}

export interface ChargedLaunchPersistResult {
  userId: string;
  settled: boolean;
  newBalance: number;
  netDelta: number;
  outcome: ChargedLaunchOutcome;
}

export async function executeChargedLaunch(
  client: Client,
  params: {
    userId: string;
    chargePower: number;
    forcedMode?: 'jackpot' | 'tease_99';
    randomFn?: () => number;
    initialCredits?: number;
  }
): Promise<ChargedLaunchPersistResult> {
  await ensureUserCreditSchema(client);
  if (!Number.isFinite(params.chargePower) || params.chargePower <= 0 || params.chargePower > 1) {
    throw new Error('chargePower must be between 0 (exclusive) and 1 (inclusive).');
  }

  const outcome = rollChargedLaunchOutcome(params.chargePower, {
    randomFn: params.randomFn,
    forcedMode: params.forcedMode,
  });

  const now = new Date().toISOString();
  const seedBalance = roundXi(params.initialCredits ?? DEFAULT_INITIAL_CREDITS_XI);
  const tx = await client.transaction('write');

  try {
    await tx.execute({
      sql: `INSERT OR IGNORE INTO users (userId, credits, updatedAt) VALUES (?, ?, ?)`,
      args: [params.userId, seedBalance, now],
    });

    const userRes = await tx.execute({
      sql: `SELECT credits FROM users WHERE userId = ? LIMIT 1`,
      args: [params.userId],
    });
    const currentCredits = roundXi(Number(userRes.rows[0]?.['credits'] ?? 0));
    if (currentCredits < outcome.betXi) {
      throw new InsufficientCreditsError(params.userId, currentCredits, outcome.betXi);
    }

    const settlesImmediately = outcome.isJackpot || outcome.peakRatio <= 0.85;
    if (settlesImmediately) {
      const netDelta = roundXi(outcome.payoutXi - outcome.betXi);
      const newBalance = Math.max(0, roundXi(currentCredits + netDelta));
      await tx.execute({
        sql: `UPDATE users SET credits = ?, updatedAt = ? WHERE userId = ?`,
        args: [newBalance, now, params.userId],
      });
      await tx.execute({
        sql: `INSERT INTO activeLaunches (
                userId, betXi, peakRatio, potentialJackpotXi, tierPayoutXi, tierLabel, isJackpot, status, updatedAt
              ) VALUES (?, ?, ?, ?, ?, ?, ?, 'settled', ?)
              ON CONFLICT(userId) DO UPDATE SET
                betXi = excluded.betXi,
                peakRatio = excluded.peakRatio,
                potentialJackpotXi = excluded.potentialJackpotXi,
                tierPayoutXi = excluded.tierPayoutXi,
                tierLabel = excluded.tierLabel,
                isJackpot = excluded.isJackpot,
                status = 'settled',
                updatedAt = excluded.updatedAt`,
        args: [
          params.userId,
          outcome.betXi,
          outcome.peakRatio,
          outcome.potentialJackpotXi,
          outcome.payoutXi,
          outcome.tierLabel,
          outcome.isJackpot ? 1 : 0,
          now,
        ],
      });
      await tx.execute({
        sql: `INSERT INTO pushHistory (
                userId, tributeAmount, outcome, creditDelta, balanceAfter, reprieveProbability, createdAt
              ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        args: [
          params.userId,
          outcome.betXi,
          outcome.isJackpot || outcome.payoutXi >= outcome.betXi ? 'reprieve' : 'slip',
          netDelta,
          newBalance,
          outcome.jackpotProbability,
          now,
        ],
      });
      await tx.commit();
      return {
        userId: params.userId,
        settled: true,
        newBalance,
        netDelta,
        outcome,
      };
    }

    const balanceAfterStake = Math.max(0, roundXi(currentCredits - outcome.betXi));
    await tx.execute({
      sql: `UPDATE users SET credits = ?, updatedAt = ? WHERE userId = ?`,
      args: [balanceAfterStake, now, params.userId],
    });
    await tx.execute({
      sql: `INSERT INTO activeLaunches (
              userId, betXi, peakRatio, potentialJackpotXi, tierPayoutXi, tierLabel, isJackpot, status, updatedAt
            ) VALUES (?, ?, ?, ?, ?, ?, 0, 'pending', ?)
            ON CONFLICT(userId) DO UPDATE SET
              betXi = excluded.betXi,
              peakRatio = excluded.peakRatio,
              potentialJackpotXi = excluded.potentialJackpotXi,
              tierPayoutXi = excluded.tierPayoutXi,
              tierLabel = excluded.tierLabel,
              isJackpot = 0,
              status = 'pending',
              updatedAt = excluded.updatedAt`,
      args: [
        params.userId,
        outcome.betXi,
        outcome.peakRatio,
        outcome.potentialJackpotXi,
        outcome.payoutXi,
        outcome.tierLabel,
        now,
      ],
    });
    await tx.commit();
    return {
      userId: params.userId,
      settled: false,
      newBalance: balanceAfterStake,
      netDelta: roundXi(-outcome.betXi),
      outcome,
    };
  } catch (err) {
    await tx.rollback();
    throw err;
  }
}

export async function executeCashOutLaunch(
  client: Client,
  params: {
    userId: string;
    peakRatio?: number;
    potentialJackpotXi?: number;
  }
): Promise<{
  userId: string;
  cashOutXi: number;
  newBalance: number;
  peakRatio: number;
}> {
  await ensureUserCreditSchema(client);
  const now = new Date().toISOString();
  const tx = await client.transaction('write');

  try {
    await tx.execute({
      sql: `INSERT OR IGNORE INTO users (userId, credits, updatedAt) VALUES (?, ?, ?)`,
      args: [params.userId, DEFAULT_INITIAL_CREDITS_XI, now],
    });

    const userRes = await tx.execute({
      sql: `SELECT credits FROM users WHERE userId = ? LIMIT 1`,
      args: [params.userId],
    });
    const currentCredits = roundXi(Number(userRes.rows[0]?.['credits'] ?? 0));

    const launchRes = await tx.execute({
      sql: `SELECT betXi, peakRatio, potentialJackpotXi, status FROM activeLaunches WHERE userId = ? LIMIT 1`,
      args: [params.userId],
    });
    const pending = launchRes.rows[0];

    if (params.peakRatio !== undefined && (!Number.isFinite(params.peakRatio) || params.peakRatio <= 0.85)) {
      throw new Error('Cash Out requires boulder elevation strictly above 85%.');
    }

    if (!pending || String(pending['status']) !== 'pending') {
      throw new Error('No active >85% launch is pending Cash Out.');
    }

    const effectivePeak = Number(pending['peakRatio'] ?? 0);
    const effectivePotential = Number(pending['potentialJackpotXi'] ?? 50);
    const betBasis = roundXi(Number(pending['betXi'] ?? 1));
    if (effectivePeak <= 0.85) {
      throw new Error('Cash Out is only allowed when elevation is above 85%.');
    }

    await tx.execute({
      sql: `UPDATE activeLaunches SET status = 'cashed_out', updatedAt = ? WHERE userId = ?`,
      args: [now, params.userId],
    });

    const cashOutXi = computeCashOutPayoutXi(effectivePeak, effectivePotential);
    const netDelta = roundXi(cashOutXi - betBasis);
    const newBalance = roundXi(currentCredits + cashOutXi);

    await tx.execute({
      sql: `UPDATE users SET credits = ?, updatedAt = ? WHERE userId = ?`,
      args: [newBalance, now, params.userId],
    });

    await tx.execute({
      sql: `INSERT INTO pushHistory (
              userId, tributeAmount, outcome, creditDelta, balanceAfter, reprieveProbability, createdAt
            ) VALUES (?, ?, 'reprieve', ?, ?, 0.9, ?)`,
      args: [params.userId, betBasis, netDelta, newBalance, now],
    });

    await tx.commit();
    return {
      userId: params.userId,
      cashOutXi,
      newBalance,
      peakRatio: effectivePeak,
    };
  } catch (err) {
    await tx.rollback();
    throw err;
  }
}

export async function settlePendingLaunch(
  client: Client,
  userId: string
): Promise<{
  userId: string;
  settled: boolean;
  payoutXi: number;
  newBalance: number;
}> {
  await ensureUserCreditSchema(client);
  const now = new Date().toISOString();
  const tx = await client.transaction('write');

  try {
    const userRes = await tx.execute({
      sql: `SELECT credits FROM users WHERE userId = ? LIMIT 1`,
      args: [userId],
    });
    const currentCredits = roundXi(Number(userRes.rows[0]?.['credits'] ?? DEFAULT_INITIAL_CREDITS_XI));

    const launchRes = await tx.execute({
      sql: `SELECT betXi, tierPayoutXi, status FROM activeLaunches WHERE userId = ? LIMIT 1`,
      args: [userId],
    });
    const row = launchRes.rows[0];
    if (!row || String(row['status']) !== 'pending') {
      await tx.commit();
      return {
        userId,
        settled: false,
        payoutXi: 0,
        newBalance: currentCredits,
      };
    }

    const betXi = roundXi(Number(row['betXi'] ?? 0));
    const payoutXi = roundXi(Number(row['tierPayoutXi'] ?? 0));
    const netDelta = roundXi(payoutXi - betXi);
    const newBalance = roundXi(currentCredits + payoutXi);

    await tx.execute({
      sql: `UPDATE activeLaunches SET status = 'settled', updatedAt = ? WHERE userId = ?`,
      args: [now, userId],
    });
    await tx.execute({
      sql: `UPDATE users SET credits = ?, updatedAt = ? WHERE userId = ?`,
      args: [newBalance, now, userId],
    });
    await tx.execute({
      sql: `INSERT INTO pushHistory (
              userId, tributeAmount, outcome, creditDelta, balanceAfter, reprieveProbability, createdAt
            ) VALUES (?, ?, ?, ?, ?, 0.35, ?)`,
      args: [
        userId,
        betXi,
        payoutXi >= betXi ? 'reprieve' : 'slip',
        netDelta,
        newBalance,
        now,
      ],
    });

    await tx.commit();
    return {
      userId,
      settled: true,
      payoutXi,
      newBalance,
    };
  } catch (err) {
    await tx.rollback();
    throw err;
  }
}

