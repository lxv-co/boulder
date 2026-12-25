import { createHash } from 'node:crypto';
import {
  AscentSnapshot,
  BoulderAscentSession,
  KlepsydraResolutionSummary,
} from '../../domain/models/boulder-ascent-session';
import {
  GambleMode,
  KlepsydraEntropy,
  TributeAmount,
  WagerStance,
} from '../../domain/models/value-objects';
import { BoulderAscentRepositoryPort } from '../../domain/ports/ascent-ports';

export const GENESIS_DNA_HASH =
  '0000000000000000000000000000000000000000000000000000000000000000';

export interface ExecutionFrame {
  readonly stepIndex: number;
  readonly persona: string;
  readonly toolAction: string;
  readonly inputPayload: Record<string, unknown>;
  readonly outputResult: Record<string, unknown>;
  readonly costCredits: number;
  readonly previousDnaHash: string;
  readonly dnaHash: string;
  readonly timestamp: string;
}

/**
 * Pure deterministic canonical serializer for DNA frame hashing.
 */
export function canonicalStringify(obj: Record<string, unknown>): string {
  const keys = Object.keys(obj).sort();
  const sortedObj: Record<string, unknown> = {};
  for (const key of keys) {
    sortedObj[key] = obj[key];
  }
  return JSON.stringify(sortedObj);
}

/**
 * Verifies an ordered sequence of ExecutionFrames against SHA-256 DNA hash links.
 */
export function verifyFramesIntegrity(frames: readonly ExecutionFrame[]): boolean {
  let expectedPreviousHash = GENESIS_DNA_HASH;

  for (const frame of frames) {
    if (frame.previousDnaHash !== expectedPreviousHash) {
      return false;
    }

    const canonicalInput = canonicalStringify(frame.inputPayload);
    const canonicalOutput = canonicalStringify(frame.outputResult);
    const hashMaterial = `${frame.previousDnaHash}:${frame.stepIndex}:${frame.persona}:${frame.toolAction}:${canonicalInput}:${canonicalOutput}:${frame.costCredits}:${frame.timestamp}`;
    const recomputedHash = createHash('sha256').update(hashMaterial).digest('hex');

    if (recomputedHash !== frame.dnaHash) {
      return false;
    }

    expectedPreviousHash = frame.dnaHash;
  }

  return true;
}

/**
 * Application-layer Agent Bridge coordinating deterministic commands, DNA execution framing,
 * integrity auditing, and time-travel step replay.
 */
export class AscentAgentBridge {
  private readonly _repository: BoulderAscentRepositoryPort;
  private readonly _idFactory: () => string;
  private readonly _executionLog: ExecutionFrame[] = [];
  private _latestDnaHash: string = GENESIS_DNA_HASH;

  constructor(repository: BoulderAscentRepositoryPort, idFactory: () => string) {
    this._repository = repository;
    this._idFactory = idFactory;
  }

  /**
   * Restores previously persisted execution frames so the cryptographic chain continues cleanly.
   */
  public hydrateFrames(frames: readonly ExecutionFrame[]): void {
    this._executionLog.length = 0;
    for (const frame of frames) {
      this._executionLog.push(frame);
    }
    if (frames.length > 0) {
      this._latestDnaHash = frames[frames.length - 1].dnaHash;
    } else {
      this._latestDnaHash = GENESIS_DNA_HASH;
    }
  }

  /**
   * Records a genesis execution frame when a new pilgrimage session is initialized.
   */
  public recordSessionInitialization(
    session: BoulderAscentSession,
    idempotencyKey: string
  ): ExecutionFrame {
    const snapshot = session.getSnapshot();
    return this.appendExecutionFrame(
      'KLEPSYDRA_GENESIS_HERALD',
      'start_ascent_session',
      {
        sessionId: snapshot.sessionId,
        pilgrimId: snapshot.pilgrimId,
        initialBalanceMicroXi: snapshot.balanceMicroXi,
        idempotencyKey,
      },
      snapshot as unknown as Record<string, unknown>,
      1
    );
  }

  /**
   * Executes a deterministic boulder push command and appends a signed ExecutionFrame.
   */
  public async executePushCommand(
    sessionIdStr: string,
    tributeXiFloat: number,
    entropyHex: string,
    idempotencyKey: string,
    stance: WagerStance = 'steady'
  ): Promise<{
    snapshot: AscentSnapshot;
    frame: ExecutionFrame;
    resolution: KlepsydraResolutionSummary | null;
  }> {
    const session = await this._repository.load(sessionIdStr);
    if (!session) {
      throw new Error(`Ascent session not found: ${sessionIdStr}`);
    }

    const tribute = TributeAmount.fromXi(tributeXiFloat);
    const entropy = new KlepsydraEntropy(entropyHex);

    session.pushBoulder(this._idFactory, tribute, entropy, stance);
    await this._repository.save(session);

    const snapshot = session.getSnapshot();
    const resolution = session.getLastResolution();
    const frame = this.appendExecutionFrame(
      'PILGRIM_PHILOSOPHER_AGENT',
      'offer_tribute_and_push',
      { sessionId: sessionIdStr, tributeXiFloat, entropyHex, idempotencyKey, stance },
      snapshot as unknown as Record<string, unknown>,
      10
    );

    return { snapshot, frame, resolution };
  }

  /**
   * Executes a deterministic Tartarus side-wager command and appends a signed ExecutionFrame.
   */
  public async executeGambleCommand(
    sessionIdStr: string,
    wagerXiFloat: number,
    entropyHex: string,
    mode: GambleMode,
    idempotencyKey: string
  ): Promise<{
    snapshot: AscentSnapshot;
    frame: ExecutionFrame;
    resolution: KlepsydraResolutionSummary | null;
  }> {
    const session = await this._repository.load(sessionIdStr);
    if (!session) {
      throw new Error(`Ascent session not found: ${sessionIdStr}`);
    }

    const wager = TributeAmount.fromXi(wagerXiFloat);
    const entropy = new KlepsydraEntropy(entropyHex);

    session.wagerSideBet(this._idFactory, wager, entropy, mode);
    await this._repository.save(session);

    const snapshot = session.getSnapshot();
    const resolution = session.getLastResolution();
    const frame = this.appendExecutionFrame(
      'TARTARUS_FORTUNE_ORACLE',
      `wager_${mode}`,
      { sessionId: sessionIdStr, wagerXiFloat, entropyHex, mode, idempotencyKey },
      snapshot as unknown as Record<string, unknown>,
      8
    );

    return { snapshot, frame, resolution };
  }

  /**
   * Executes a Saga compensation rollback against the previous push snapshot.
   */
  public async executeCompensateCommand(
    sessionIdStr: string,
    originalIdempotencyKey: string,
    reason: string
  ): Promise<{ snapshot: AscentSnapshot; frame: ExecutionFrame }> {
    const session = await this._repository.load(sessionIdStr);
    if (!session) {
      throw new Error(`Ascent session not found: ${sessionIdStr}`);
    }

    session.compensatePush(this._idFactory, originalIdempotencyKey, reason);
    await this._repository.save(session);

    const snapshot = session.getSnapshot();
    const frame = this.appendExecutionFrame(
      'SAGA_GUARDIAN_AGENT',
      'compensate_failed_push',
      { sessionId: sessionIdStr, originalIdempotencyKey, reason },
      snapshot as unknown as Record<string, unknown>,
      5
    );

    return { snapshot, frame };
  }

  private appendExecutionFrame(
    persona: string,
    toolAction: string,
    inputPayload: Record<string, unknown>,
    outputResult: Record<string, unknown>,
    costCredits: number
  ): ExecutionFrame {
    const stepIndex = this._executionLog.length;
    const previousDnaHash = this._latestDnaHash;
    const timestamp = new Date().toISOString();

    const canonicalInput = canonicalStringify(inputPayload);
    const canonicalOutput = canonicalStringify(outputResult);

    const hashMaterial = `${previousDnaHash}:${stepIndex}:${persona}:${toolAction}:${canonicalInput}:${canonicalOutput}:${costCredits}:${timestamp}`;
    const dnaHash = createHash('sha256').update(hashMaterial).digest('hex');

    const frame: ExecutionFrame = {
      stepIndex,
      persona,
      toolAction,
      inputPayload,
      outputResult,
      costCredits,
      previousDnaHash,
      dnaHash,
      timestamp,
    };

    this._executionLog.push(frame);
    this._latestDnaHash = dnaHash;
    return frame;
  }

  public verifyIntegrityChain(): boolean {
    return verifyFramesIntegrity(this._executionLog);
  }

  public replayToStep(targetStepIndex: number): AscentSnapshot {
    if (targetStepIndex < 0 || targetStepIndex >= this._executionLog.length) {
      throw new Error(`Target step index out of bounds: ${targetStepIndex}`);
    }

    const targetFrame = this._executionLog[targetStepIndex];
    return targetFrame.outputResult as unknown as AscentSnapshot;
  }

  public getExecutionLog(): readonly ExecutionFrame[] {
    return [...this._executionLog];
  }

  public getLatestDnaHash(): string {
    return this._latestDnaHash;
  }
}
