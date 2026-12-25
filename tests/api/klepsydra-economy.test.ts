import { afterEach, describe, expect, test } from 'bun:test';
import { evaluateKlepsydra } from '../../src/domain/klepsydra-engine';
import { createAscentApiApp } from '../../src/infrastructure/http/ascent-api-router';
import { LibsqlAscentRepository } from '../../src/infrastructure/persistence/libsql-ascent-repository';
import {
  InsufficientCreditsError,
  getRecentPushHistory,
  getUserBalance,
  updateUserCreditsAndLogPush,
} from '../../src/infrastructure/persistence/libsql-users-store';

describe('Klepsydra Engine & User Economy Hono + libSQL Endpoints', () => {
  const reposToClose: LibsqlAscentRepository[] = [];

  afterEach(async () => {
    while (reposToClose.length > 0) {
      const repo = reposToClose.pop();
      if (repo) await repo.close();
    }
  });

  function setupTestContext() {
    const repo = new LibsqlAscentRepository('file::memory:');
    reposToClose.push(repo);
    const app = createAscentApiApp(repo);
    return { repo, client: repo.getClient(), app };
  }

  test('evaluateKlepsydra returns deterministic reprieve or slip outcomes and scales hubris odds', () => {
    const smallOffering = evaluateKlepsydra(1, { randomFn: () => 0.1 });
    expect(smallOffering.outcome).toBe('reprieve');
    expect(smallOffering.creditDelta).toBe(0.5);
    expect(smallOffering.reprieveProbability).toBeGreaterThan(0.5);

    const largeOffering = evaluateKlepsydra(20, { randomFn: () => 0.9 });
    expect(largeOffering.outcome).toBe('slip');
    expect(largeOffering.creditDelta).toBe(-20);
    expect(largeOffering.reprieveProbability).toBeLessThan(smallOffering.reprieveProbability);

    expect(() => evaluateKlepsydra(0)).toThrow();
    expect(() => evaluateKlepsydra(-3)).toThrow();
  });

  test('libSQL users store creates user balance, updates credits atomically, and logs pushHistory', async () => {
    const { client } = setupTestContext();

    const initial = await getUserBalance(client, 'pilgrim-01');
    expect(initial.userId).toBe('pilgrim-01');
    expect(initial.credits).toBe(25);

    const reprieveAttempt = await updateUserCreditsAndLogPush(client, {
      userId: 'pilgrim-01',
      tributeAmount: 4,
      evaluate: (tribute) => evaluateKlepsydra(tribute, { randomFn: () => 0.05 }),
    });
    expect(reprieveAttempt.outcome).toBe('reprieve');
    expect(reprieveAttempt.creditDelta).toBe(2);
    expect(reprieveAttempt.newBalance).toBe(27);

    const slipAttempt = await updateUserCreditsAndLogPush(client, {
      userId: 'pilgrim-01',
      tributeAmount: 5,
      evaluate: (tribute) => evaluateKlepsydra(tribute, { randomFn: () => 0.99 }),
    });
    expect(slipAttempt.outcome).toBe('slip');
    expect(slipAttempt.creditDelta).toBe(-5);
    expect(slipAttempt.newBalance).toBe(22);

    const history = await getRecentPushHistory(client, 'pilgrim-01', 10);
    expect(history.length).toBe(2);
    expect(history[0].outcome).toBe('slip');
    expect(history[0].tributeAmount).toBe(5);
    expect(history[1].outcome).toBe('reprieve');
    expect(history[1].tributeAmount).toBe(4);

    await expect(
      updateUserCreditsAndLogPush(client, {
        userId: 'pilgrim-01',
        tributeAmount: 30,
      })
    ).rejects.toBeInstanceOf(InsufficientCreditsError);
  });

  test('Hono endpoints POST /push, GET /balance/:userId, and GET /history/:userId integrate end-to-end', async () => {
    const { app } = setupTestContext();

    const balBeforeRes = await app.request('/balance/sisyphus_test');
    expect(balBeforeRes.status).toBe(200);
    const balBefore = (await balBeforeRes.json()) as { userId: string; credits: number };
    expect(balBefore.userId).toBe('sisyphus_test');
    expect(balBefore.credits).toBe(25);

    const pushRes = await app.request('/push', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: 'sisyphus_test', tribute: 3 }),
    });
    expect(pushRes.status).toBe(200);
    const pushed = (await pushRes.json()) as {
      userId: string;
      outcome: 'reprieve' | 'slip';
      tribute: number;
      creditDelta: number;
      newBalance: number;
      credits: number;
    };
    expect(pushed.userId).toBe('sisyphus_test');
    expect(['reprieve', 'slip']).toContain(pushed.outcome);
    expect(Array.isArray((pushed as { reels?: string[] }).reels)).toBe(true);
    expect((pushed as { reels?: string[] }).reels?.length).toBe(3);
    expect(typeof (pushed as { reelOutcomeLabel?: string }).reelOutcomeLabel).toBe('string');
    expect(pushed.tribute).toBe(3);
    expect(pushed.newBalance).toBe(25 + pushed.creditDelta);
    expect(pushed.credits).toBe(pushed.newBalance);

    const balAfterRes = await app.request('/balance/sisyphus_test');
    expect(balAfterRes.status).toBe(200);
    const balAfter = (await balAfterRes.json()) as { credits: number };
    expect(balAfter.credits).toBe(pushed.newBalance);

    const historyRes = await app.request('/history/sisyphus_test');
    expect(historyRes.status).toBe(200);
    const historyJson = (await historyRes.json()) as {
      userId: string;
      history: Array<{ tributeAmount: number; outcome: string; balanceAfter: number }>;
    };
    expect(historyJson.userId).toBe('sisyphus_test');
    expect(historyJson.history.length).toBe(1);
    expect(historyJson.history[0].tributeAmount).toBe(3);
    expect(historyJson.history[0].outcome).toBe(pushed.outcome);
    expect(historyJson.history[0].balanceAfter).toBe(pushed.newBalance);

    // Rejects insufficient credits with 409 and invalid tribute with 400
    const overdrawRes = await app.request('/push', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: 'sisyphus_test', tribute: 999 }),
    });
    expect(overdrawRes.status).toBe(409);

    const invalidRes = await app.request('/push', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: 'sisyphus_test', tribute: -5 }),
    });
    expect(invalidRes.status).toBe(400);
  });

  test('GET /leaderboard returns top 10 users sorted by highest Ξ balance from libSQL', async () => {
    const { app, client } = setupTestContext();

    for (let i = 1; i <= 12; i++) {
      const uid = `pilgrim-${String(i).padStart(2, '0')}`;
      await updateUserCreditsAndLogPush(client, {
        userId: uid,
        tributeAmount: 2,
        initialCredits: 10 + i * 3,
        evaluate: (tribute) => evaluateKlepsydra(tribute, { randomFn: () => 0.05 }),
      });
    }

    const res = await app.request('/v1/ascent/leaderboard');
    expect(res.status).toBe(200);
    const data = (await res.json()) as {
      leaderboard: Array<{
        rank: number;
        userId: string;
        credits: number;
        totalPushes: number;
        reprieveCount: number;
      }>;
    };

    expect(data.leaderboard.length).toBe(10);
    expect(data.leaderboard[0].rank).toBe(1);
    expect(data.leaderboard[0].userId).toBe('pilgrim-12');
    expect(data.leaderboard[0].credits).toBe(47);
    expect(data.leaderboard[0].reprieveCount).toBe(1);
    expect(data.leaderboard[9].rank).toBe(10);
    expect(data.leaderboard[9].userId).toBe('pilgrim-03');
  });

  test('POST /gamble, POST /v1/ascent/push with stance + reels, and POST /v1/ascent/gamble integrate end-to-end', async () => {
    const { app } = setupTestContext();

    // Standalone POST /gamble
    const gambleRes = await app.request('/gamble', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: 'gambler_one', wager: 4, mode: 'fate_dice' }),
    });
    expect(gambleRes.status).toBe(200);
    const gambleData = (await gambleRes.json()) as {
      userId: string;
      mode: string;
      multiplier: number;
      newBalance: number;
      creditDelta: number;
    };
    expect(gambleData.userId).toBe('gambler_one');
    expect(gambleData.mode).toBe('fate_dice');
    expect(gambleData.multiplier).toBe(5);
    expect(gambleData.newBalance).toBe(25 + gambleData.creditDelta);

    // Session-backed stance push & side-wager
    const sessionRes = await app.request('/v1/ascent/session', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Idempotency-Key': crypto.randomUUID(),
      },
      body: JSON.stringify({ initial_tribute_balance_micro_xi: 25_000_000 }),
    });
    expect(sessionRes.status).toBe(201);
    const created = (await sessionRes.json()) as { session_id: string };

    // Deterministic high roll (0x0000270f % 10000 = 9999)
    const jackpotEntropy = '0000270fe5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90';
    const hubrisRes = await app.request('/v1/ascent/push', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Idempotency-Key': crypto.randomUUID(),
      },
      body: JSON.stringify({
        session_id: created.session_id,
        tribute_micro_xi: 2_000_000,
        klepsydra_entropy: jackpotEntropy,
        stance: 'hubris',
      }),
    });
    expect(hubrisRes.status).toBe(200);
    const hubrisData = (await hubrisRes.json()) as {
      tribute_balance_micro_xi: number;
      streak_count: number;
      aegis_valid: boolean;
      resolution: {
        reels: string[];
        reelOutcomeLabel: string;
      };
    };
    // 25 - 2 + 8 = 31 Xi
    expect(hubrisData.tribute_balance_micro_xi).toBe(31_000_000);
    expect(hubrisData.streak_count).toBe(1);
    expect(hubrisData.aegis_valid).toBe(true);
    expect(hubrisData.resolution.reels.length).toBe(3);
    expect(hubrisData.resolution.reelOutcomeLabel).toBe('Boulder Surge');

    const sideBetRes = await app.request('/v1/ascent/gamble', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Idempotency-Key': crypto.randomUUID(),
      },
      body: JSON.stringify({
        session_id: created.session_id,
        wager_micro_xi: 1_000_000,
        mode: 'fate_dice',
        klepsydra_entropy: jackpotEntropy,
      }),
    });
    expect(sideBetRes.status).toBe(200);
    const sideBetData = (await sideBetRes.json()) as {
      tribute_balance_micro_xi: number;
      aegis_valid: boolean;
      can_compensate: boolean;
      resolution: {
        reels: string[];
        reelOutcomeLabel: string;
      };
    };
    // 31 - 1 + 5 = 35 Xi
    expect(sideBetData.tribute_balance_micro_xi).toBe(35_000_000);
    expect(sideBetData.aegis_valid).toBe(true);
    expect(sideBetData.can_compensate).toBe(true);
    expect(sideBetData.resolution.reels).toEqual(['SUN', 'SUN', 'SUN']);
    expect(sideBetData.resolution.reelOutcomeLabel).toBe('Cerberus 5× Jackpot');

    // Invalid stance rejected with RFC 7807 400
    const badStanceRes = await app.request('/v1/ascent/push', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Idempotency-Key': crypto.randomUUID(),
      },
      body: JSON.stringify({
        session_id: created.session_id,
        tribute_micro_xi: 1_000_000,
        klepsydra_entropy: jackpotEntropy,
        stance: 'invalid_mode',
      }),
    });
    expect(badStanceRes.status).toBe(400);
  });

  test('POST /v1/ascent/launch and POST /v1/ascent/cashout enforce >85% gate and persist libSQL balances', async () => {
    const { app } = setupTestContext();

    // Reject cashout when boulder elevation <= 85%
    const lowCashOutRes = await app.request('/v1/ascent/cashout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: 'launcher_01', peakRatio: 0.85, potentialJackpotXi: 100 }),
    });
    expect(lowCashOutRes.status).toBe(400);

    // Launch charged at 50% forced to 99% teeter (>85% pending window)
    const launchRes = await app.request('/v1/ascent/launch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        userId: 'launcher_01',
        chargePower: 0.5,
        forcedMode: 'tease_99',
      }),
    });
    expect(launchRes.status).toBe(200);
    const launched = (await launchRes.json()) as {
      ok: boolean;
      settled: boolean;
      newBalance: number;
      outcome: { betXi: number; peakRatio: number; potentialJackpotXi: number };
    };
    expect(launched.ok).toBe(true);
    expect(launched.settled).toBe(false);
    expect(launched.outcome.peakRatio).toBe(0.99);
    expect(launched.newBalance).toBeCloseTo(25 - launched.outcome.betXi, 2);

    // Cash out during pending >85% window banks height% * potentialJackpotXi
    const cashOutRes = await app.request('/v1/ascent/cashout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: 'launcher_01' }),
    });
    expect(cashOutRes.status).toBe(200);
    const cashed = (await cashOutRes.json()) as {
      ok: boolean;
      cashOutXi: number;
      newBalance: number;
      peakRatio: number;
    };
    expect(cashed.ok).toBe(true);
    expect(cashed.peakRatio).toBe(0.99);
    expect(cashed.cashOutXi).toBeGreaterThan(0);
    expect(cashed.newBalance).toBeCloseTo(launched.newBalance + cashed.cashOutXi, 2);

    // Confirm balance persisted in libSQL
    const balRes = await app.request('/balance/launcher_01');
    const bal = (await balRes.json()) as { credits: number };
    expect(bal.credits).toBeCloseTo(cashed.newBalance, 2);

    // Reject duplicate or unbacked cashout claims
    const replayCashOutRes = await app.request('/v1/ascent/cashout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: 'launcher_01', peakRatio: 0.99, potentialJackpotXi: 500 }),
    });
    expect(replayCashOutRes.status).toBe(400);
  });
});
