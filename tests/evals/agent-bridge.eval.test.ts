import { describe, expect, test } from 'bun:test';
import { AscentAgentBridge } from '../../src/application/agent-bridge/ascent-agent-bridge';
import { BoulderAscentSession } from '../../src/domain/models/boulder-ascent-session';
import { BoulderAscentRepositoryPort } from '../../src/domain/ports/ascent-ports';

class InMemoryAscentRepository implements BoulderAscentRepositoryPort {
  private readonly store = new Map<string, BoulderAscentSession>();

  public async load(sessionId: string): Promise<BoulderAscentSession | null> {
    const item = this.store.get(sessionId);
    return item ?? null;
  }

  public async save(session: BoulderAscentSession): Promise<void> {
    this.store.set(session.sessionId.value, session);
  }
}

describe('AscentAgentBridge Deterministic DNA Frame Auditing', () => {
  const sessionId = '00000000-0000-4000-8000-000000000001';
  const pilgrimId = 'pilgrim-spec-test';
  const deterministicEntropy =
    'ffffffff00000000ffffffff00000000ffffffff00000000ffffffff00000000';

  test('generates tamper-proof SHA-256 DNA Hash chain across consecutive actions', async () => {
    let evtCounter = 0;
    const repo = new InMemoryAscentRepository();
    const session = BoulderAscentSession.initialize(
      () => `evt-${++evtCounter}`,
      sessionId,
      pilgrimId,
      50_000_000n
    );
    await repo.save(session);

    const bridge = new AscentAgentBridge(repo, () => `evt-${++evtCounter}`);

    const step0 = await bridge.executePushCommand(
      sessionId,
      2.0,
      deterministicEntropy,
      'key-001'
    );
    expect(step0.frame.stepIndex).toBe(0);
    expect(step0.frame.dnaHash).toMatch(/^[0-9a-f]{64}$/);

    const step1 = await bridge.executePushCommand(
      sessionId,
      3.5,
      deterministicEntropy,
      'key-002'
    );
    expect(step1.frame.stepIndex).toBe(1);
    expect(step1.frame.previousDnaHash).toBe(step0.frame.dnaHash);

    expect(bridge.verifyIntegrityChain()).toBe(true);
  });

  test('detects corrupted frame during integrity audit', async () => {
    let evtCounter = 0;
    const repo = new InMemoryAscentRepository();
    const session = BoulderAscentSession.initialize(
      () => `evt-${++evtCounter}`,
      sessionId,
      pilgrimId,
      50_000_000n
    );
    await repo.save(session);

    const bridge = new AscentAgentBridge(repo, () => `evt-${++evtCounter}`);

    await bridge.executePushCommand(sessionId, 1.0, deterministicEntropy, 'key-001');
    await bridge.executePushCommand(sessionId, 1.0, deterministicEntropy, 'key-002');

    const frames = (
      bridge as unknown as { _executionLog: { costCredits: number }[] }
    )._executionLog;
    frames[0].costCredits = 9999;

    expect(bridge.verifyIntegrityChain()).toBe(false);
  });

  test('supports time-travel replay to historic step indices', async () => {
    let evtCounter = 0;
    const repo = new InMemoryAscentRepository();
    const session = BoulderAscentSession.initialize(
      () => `evt-${++evtCounter}`,
      sessionId,
      pilgrimId,
      50_000_000n
    );
    await repo.save(session);

    const bridge = new AscentAgentBridge(repo, () => `evt-${++evtCounter}`);

    await bridge.executePushCommand(sessionId, 1.0, deterministicEntropy, 'key-001');
    await bridge.executePushCommand(sessionId, 2.0, deterministicEntropy, 'key-002');
    await bridge.executePushCommand(sessionId, 3.0, deterministicEntropy, 'key-003');

    const historicStep1 = bridge.replayToStep(1);
    expect(historicStep1.pushCount).toBe(2);

    const historicStep0 = bridge.replayToStep(0);
    expect(historicStep0.pushCount).toBe(1);
  });
});
