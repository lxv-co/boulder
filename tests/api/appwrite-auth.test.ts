import { afterEach, describe, expect, test } from 'bun:test';
import { createAscentApiApp } from '../../src/infrastructure/http/ascent-api-router';
import { LibsqlAscentRepository } from '../../src/infrastructure/persistence/libsql-ascent-repository';

describe('Appwrite Auth & libSQL User Ledger Integration', () => {
  const reposToClose: LibsqlAscentRepository[] = [];

  afterEach(async () => {
    while (reposToClose.length > 0) {
      const repo = reposToClose.pop();
      if (repo) await repo.close();
    }
  });

  function setupAppwriteTestApp(configured = true) {
    const repo = new LibsqlAscentRepository('file::memory:');
    reposToClose.push(repo);

    const app = createAscentApiApp(repo, {
      getAppwriteConfig: () =>
        configured
          ? {
              configured: true,
              endpoint: 'https://cloud.appwrite.io/v1',
              projectId: 'test-project-id',
            }
          : {
              configured: false,
              endpoint: null,
              projectId: null,
            },
      verifyAppwriteJwt: async (jwt: string) => {
        if (jwt === 'valid-appwrite-jwt-alice') {
          return {
            userId: 'appwrite_user_alice',
            email: 'alice@tartarus.test',
            name: 'Alice of Corinth',
            emailVerification: true,
          };
        }
        if (jwt === 'valid-appwrite-jwt-bob') {
          return {
            userId: 'appwrite_user_bob',
            email: 'bob@tartarus.test',
            name: 'Bob',
            emailVerification: true,
          };
        }
        throw new Error('Invalid or expired Appwrite session token.');
      },
    });

    return { repo, app };
  }

  test('GET /v1/auth/config exposes only public Appwrite config and omits server secrets', async () => {
    const { app } = setupAppwriteTestApp(false);
    const unconfiguredRes = await app.request('/v1/auth/config');
    expect(unconfiguredRes.status).toBe(200);
    const unconfiguredBody = (await unconfiguredRes.json()) as Record<string, unknown>;
    expect(unconfiguredBody['configured']).toBe(false);
    expect(unconfiguredBody['endpoint']).toBeNull();
    expect(unconfiguredBody['projectId']).toBeNull();
    expect('apiKey' in unconfiguredBody).toBe(false);

    const { app: configuredApp } = setupAppwriteTestApp(true);
    const configuredRes = await configuredApp.request('/v1/auth/config');
    expect(configuredRes.status).toBe(200);
    const configuredBody = (await configuredRes.json()) as Record<string, unknown>;
    expect(configuredBody['configured']).toBe(true);
    expect(configuredBody['projectId']).toBe('test-project-id');
    expect('apiKey' in configuredBody).toBe(false);
  });

  test('POST /v1/auth/sync verifies Appwrite JWT, links libSQL user & session, and enforces ownership', async () => {
    const { app } = setupAppwriteTestApp(true);

    // 1. Missing or bad JWT rejected with 401
    const noTokenRes = await app.request('/v1/auth/sync', { method: 'POST' });
    expect(noTokenRes.status).toBe(401);

    const badTokenRes = await app.request('/v1/auth/sync', {
      method: 'POST',
      headers: { Authorization: 'Bearer forged-token' },
    });
    expect(badTokenRes.status).toBe(401);

    // 2. Valid Appwrite JWT creates user + session in libSQL
    const syncRes = await app.request('/v1/auth/sync', {
      method: 'POST',
      headers: { Authorization: 'Bearer valid-appwrite-jwt-alice' },
    });
    expect(syncRes.status).toBe(200);
    const synced = (await syncRes.json()) as {
      user: { userId: string; name: string; email: string };
      balance: { userId: string; credits: number; authProvider: string; displayName: string };
      session: { session_id: string; pilgrim_id: string; tribute_balance_micro_xi: number };
      history: unknown[];
    };
    expect(synced.user.userId).toBe('appwrite_user_alice');
    expect(synced.balance.credits).toBe(25);
    expect(synced.balance.authProvider).toBe('appwrite');
    expect(synced.balance.displayName).toBe('Alice of Corinth');
    expect(synced.session.pilgrim_id).toBe('appwrite_user_alice');
    expect(synced.history.length).toBe(0);

    // 3. Unauthenticated caller cannot mutate or read an Appwrite-protected account
    const unauthPushRes = await app.request('/push', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: 'appwrite_user_alice', tribute: 2 }),
    });
    expect(unauthPushRes.status).toBe(401);

    const unauthHistRes = await app.request('/history/appwrite_user_alice');
    expect(unauthHistRes.status).toBe(401);

    // 4. Different Appwrite user (Bob) cannot access Alice's record (403 Forbidden)
    const bobReadAliceRes = await app.request('/balance/appwrite_user_alice', {
      headers: { Authorization: 'Bearer valid-appwrite-jwt-bob' },
    });
    expect(bobReadAliceRes.status).toBe(403);

    // 5. Alice can push with her Appwrite JWT and persist position + history in libSQL
    const alicePushRes = await app.request('/push', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer valid-appwrite-jwt-alice',
      },
      body: JSON.stringify({
        userId: 'appwrite_user_alice',
        tribute: 2,
        stance: 'bold',
      }),
    });
    expect(alicePushRes.status).toBe(200);
    const pushData = (await alicePushRes.json()) as {
      userId: string;
      outcome: 'reprieve' | 'slip';
      newBalance: number;
      altitudeBeforeMm: number;
      altitudeMm: number;
      phase: string;
      slipProbability: number;
      reprieveProbability: number;
    };
    expect(pushData.userId).toBe('appwrite_user_alice');
    expect(pushData.altitudeBeforeMm).toBe(0);
    expect(pushData.reprieveProbability + pushData.slipProbability).toBeCloseTo(1, 4);

    // 6. History log records attempt, outcome, and boulder altitude transition
    const histRes = await app.request('/history/appwrite_user_alice', {
      headers: { Authorization: 'Bearer valid-appwrite-jwt-alice' },
    });
    expect(histRes.status).toBe(200);
    const histJson = (await histRes.json()) as {
      history: Array<{
        tributeAmount: number;
        outcome: string;
        balanceAfter: number;
        stance: string;
        altitudeAfterMm: number;
      }>;
    };
    expect(histJson.history.length).toBe(1);
    expect(histJson.history[0].tributeAmount).toBe(2);
    expect(histJson.history[0].outcome).toBe(pushData.outcome);
    expect(histJson.history[0].balanceAfter).toBe(pushData.newBalance);
    expect(histJson.history[0].stance).toBe('bold');
    expect(histJson.history[0].altitudeAfterMm).toBe(pushData.altitudeMm);
  });
});
