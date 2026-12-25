import { afterEach, describe, expect, test } from 'bun:test';
import { createAscentApiApp } from '../../src/infrastructure/http/ascent-api-router';
import { LibsqlAscentRepository } from '../../src/infrastructure/persistence/libsql-ascent-repository';

describe('Hono + libSQL Ascent REST API', () => {
  const reposToClose: LibsqlAscentRepository[] = [];

  afterEach(async () => {
    while (reposToClose.length > 0) {
      const repo = reposToClose.pop();
      if (repo) await repo.close();
    }
  });

  function setupTestApp() {
    const repo = new LibsqlAscentRepository('file::memory:');
    reposToClose.push(repo);
    return createAscentApiApp(repo);
  }

  test('initializes session, enforces idempotent push, and executes Saga compensation', async () => {
    const app = setupTestApp();
    const initKey = crypto.randomUUID();
    const pilgrimId = crypto.randomUUID();

    // 1. Initialize Session
    const initRes = await app.request('/v1/ascent/session', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Idempotency-Key': initKey,
      },
      body: JSON.stringify({
        pilgrim_id: pilgrimId,
        initial_tribute_balance_micro_xi: 20_000_000,
      }),
    });
    expect(initRes.status).toBe(201);
    const created = (await initRes.json()) as {
      session_id: string;
      altitude_mm: number;
      tribute_balance_micro_xi: number;
      aegis_valid: boolean;
      execution_frames: unknown[];
    };
    expect(created.altitude_mm).toBe(0);
    expect(created.tribute_balance_micro_xi).toBe(20_000_000);
    expect(created.aegis_valid).toBe(true);
    expect(created.execution_frames.length).toBe(1);

    // 2. Push Boulder with deterministic reprieve seed
    const pushKey = crypto.randomUUID();
    const reprieveSeed = 'ffffffff00000000ffffffff00000000ffffffff00000000ffffffff00000000';
    const pushRes = await app.request('/v1/ascent/push', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Idempotency-Key': pushKey,
      },
      body: JSON.stringify({
        session_id: created.session_id,
        tribute_micro_xi: 2_000_000,
        klepsydra_entropy: reprieveSeed,
      }),
    });
    expect(pushRes.status).toBe(200);
    const pushed = (await pushRes.json()) as {
      altitude_mm: number;
      tribute_balance_micro_xi: number;
      phase: string;
      push_count: number;
      can_compensate: boolean;
      aegis_valid: boolean;
    };
    expect(pushed.phase).toBe('REPRIEVE_CONFERRED');
    expect(pushed.altitude_mm).toBe(70_000);
    expect(pushed.tribute_balance_micro_xi).toBe(21_000_000);
    expect(pushed.push_count).toBe(1);
    expect(pushed.can_compensate).toBe(true);
    expect(pushed.aegis_valid).toBe(true);

    // 3. Idempotent replay returns exact same response without double-applying push
    const replayRes = await app.request('/v1/ascent/push', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Idempotency-Key': pushKey,
      },
      body: JSON.stringify({
        session_id: created.session_id,
        tribute_micro_xi: 2_000_000,
        klepsydra_entropy: reprieveSeed,
      }),
    });
    expect(replayRes.status).toBe(200);
    const replayed = (await replayRes.json()) as { push_count: number };
    expect(replayed.push_count).toBe(1);

    // 4. Compensate restores exact prior snapshot
    const compRes = await app.request('/v1/ascent/compensate', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Idempotency-Key': crypto.randomUUID(),
      },
      body: JSON.stringify({
        session_id: created.session_id,
        original_idempotency_key: pushKey,
        reason: 'API test rollback',
      }),
    });
    expect(compRes.status).toBe(200);
    const compensated = (await compRes.json()) as {
      altitude_mm: number;
      tribute_balance_micro_xi: number;
      push_count: number;
      aegis_valid: boolean;
      can_compensate: boolean;
    };
    expect(compensated.altitude_mm).toBe(0);
    expect(compensated.tribute_balance_micro_xi).toBe(20_000_000);
    expect(compensated.push_count).toBe(0);
    expect(compensated.aegis_valid).toBe(true);
    expect(compensated.can_compensate).toBe(false);
  });

  test('returns RFC 7807 problem+json when pushing invalid tribute', async () => {
    const app = setupTestApp();
    const res = await app.request('/v1/ascent/push', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Idempotency-Key': crypto.randomUUID(),
      },
      body: JSON.stringify({
        session_id: crypto.randomUUID(),
        tribute_micro_xi: 0,
        klepsydra_entropy: 'ffffffff00000000ffffffff00000000ffffffff00000000ffffffff00000000',
      }),
    });
    expect(res.status).toBe(400);
    expect(res.headers.get('content-type')).toContain('application/problem+json');
    const problem = (await res.json()) as { status: number; title: string };
    expect(problem.status).toBe(400);
    expect(problem.title).toBe('Invalid Tribute Amount');
  });
});
