import {
  Altitude,
  AscentPhase,
  DomainEvent,
  GambleMode,
  KlepsydraEntropy,
  OutboxMessage,
  ReelSymbol,
  SessionId,
  TributeAmount,
  WagerStance,
} from './value-objects';
import {
  AscentSessionInitialized,
  BoulderPushed,
  EternalRecurrenceReset,
  PushCompensated,
  ReprieveConferred,
  SideWagerResolved,
  SlipOccurred,
  SummitReached,
  TributeCommitted,
} from '../events/ascent-events';

export interface AscentSnapshot {
  sessionId: string;
  pilgrimId: string;
  altitudeMm: string;
  balanceMicroXi: string;
  phase: AscentPhase;
  pushCount: number;
  streakCount?: number;
}

export interface KlepsydraResolutionSummary {
  isReprieve: boolean;
  stance: WagerStance;
  wagerMode?: GambleMode;
  reels: [ReelSymbol, ReelSymbol, ReelSymbol];
  reelOutcomeLabel: string;
  multiplierHundredths: number;
  streakCount: number;
  rollBasisPoints: number;
  thresholdBasisPoints: number;
  altitudeDeltaMm: string;
  netBalanceDeltaMicroXi: string;
}

/**
 * Aggregate Root encapsulating all domain invariants for a Sisyphus pilgrimage.
 */
export class BoulderAscentSession {
  private readonly _sessionId: SessionId;
  private readonly _pilgrimId: string;
  private _altitude: Altitude;
  private _tributeBalance: TributeAmount;
  private _phase: AscentPhase;
  private _pushCount: number;
  private _streakCount: number;
  private readonly _uncommittedEvents: DomainEvent[] = [];
  private readonly _outboxBuffer: OutboxMessage[] = [];
  private _lastResolution: KlepsydraResolutionSummary | null = null;

  // Snapshot memory for reversible Saga rollback
  private _priorSnapshot: AscentSnapshot | null = null;

  private constructor(
    sessionId: SessionId,
    pilgrimId: string,
    initialAltitude: Altitude,
    initialBalance: TributeAmount,
    phase: AscentPhase,
    pushCount: number,
    streakCount = 0,
    priorSnapshot: AscentSnapshot | null = null
  ) {
    this._sessionId = sessionId;
    this._pilgrimId = pilgrimId;
    this._altitude = initialAltitude;
    this._tributeBalance = initialBalance;
    this._phase = phase;
    this._pushCount = pushCount;
    this._streakCount = streakCount;
    this._priorSnapshot = priorSnapshot;
  }

  /**
   * Initializes a new pilgrimage session at altitude zero and stages the initialization outbox event.
   */
  public static initialize(
    eventIdFactory: () => string,
    sessionIdStr: string,
    pilgrimId: string,
    initialMicroXi: bigint
  ): BoulderAscentSession {
    const sessionId = new SessionId(sessionIdStr);
    const initialBalance = new TributeAmount(initialMicroXi);
    const initialAltitude = Altitude.zero();

    const session = new BoulderAscentSession(
      sessionId,
      pilgrimId,
      initialAltitude,
      initialBalance,
      'IDLE',
      0,
      0
    );

    const initEvent = new AscentSessionInitialized(
      eventIdFactory(),
      session._sessionId.value,
      pilgrimId,
      initialMicroXi
    );

    session.recordEvent(initEvent);
    return session;
  }

  /**
   * Rehydrates an aggregate instance from persistent storage without emitting new events.
   */
  public static rehydrate(
    snapshot: AscentSnapshot,
    priorSnapshot: AscentSnapshot | null = null
  ): BoulderAscentSession {
    return new BoulderAscentSession(
      new SessionId(snapshot.sessionId),
      snapshot.pilgrimId,
      new Altitude(BigInt(snapshot.altitudeMm)),
      new TributeAmount(BigInt(snapshot.balanceMicroXi)),
      snapshot.phase,
      snapshot.pushCount,
      snapshot.streakCount ?? 0,
      priorSnapshot
    );
  }

  /**
   * Commits a tribute and pushes the boulder against the deterministic Klepsydra Engine.
   * If already at Summit, forces the Absurd Invariant of Eternal Recurrence reset instead.
   */
  public pushBoulder(
    eventIdFactory: () => string,
    tribute: TributeAmount,
    entropy: KlepsydraEntropy,
    stance: WagerStance = 'steady'
  ): void {
    if (this._phase === 'SUMMIT_REACHED') {
      this.triggerEternalRecurrence(eventIdFactory);
      return;
    }

    if (tribute.microXi <= 0n) {
      throw new Error('Violation: Sisyphus cannot push without offering positive tribute.');
    }

    if (this._tributeBalance.microXi < tribute.microXi) {
      throw new Error('Violation: Insufficient tribute balance.');
    }

    // Capture exact state snapshot for Saga compensation
    this.captureSnapshot();

    // Deduct tribute and stage commitment
    this._tributeBalance = this._tributeBalance.subtract(tribute);
    this._phase = 'TRIBUTE_STAGED';
    this.recordEvent(
      new TributeCommitted(
        eventIdFactory(),
        this._sessionId.value,
        tribute.microXi,
        this._tributeBalance.microXi
      )
    );

    this._pushCount += 1;
    this._phase = 'PUSH_IN_PROGRESS';

    const pushedEvent = new BoulderPushed(
      eventIdFactory(),
      this._sessionId.value,
      this._pushCount,
      tribute.microXi,
      entropy.hexSeed
    );
    this.recordEvent(pushedEvent);

    // Resolve Klepsydra deterministic mechanics with stance & hot-hand streak
    this.resolveKlepsydra(eventIdFactory, tribute, entropy, stance);
  }

  /**
   * Stakes a tribute amount on a high-variance Tartarus side-wager without shifting altitude.
   */
  public wagerSideBet(
    eventIdFactory: () => string,
    wager: TributeAmount,
    entropy: KlepsydraEntropy,
    mode: GambleMode
  ): void {
    if (wager.microXi <= 0n) {
      throw new Error('Violation: Side-wager requires a positive Xi stake.');
    }

    if (this._tributeBalance.microXi < wager.microXi) {
      throw new Error('Violation: Insufficient tribute balance for side-wager.');
    }

    this.captureSnapshot();
    this._tributeBalance = this._tributeBalance.subtract(wager);

    const seedSlice = entropy.hexSeed.slice(0, 8);
    const parsedEntropyInt = parseInt(seedSlice, 16);
    const normalizedMod = parsedEntropyInt % 10_000;

    // double_or_nothing: 48% win (roll >= 5200) -> 2.0x payout
    // fate_dice: 18% win (roll >= 8200) -> 5.0x jackpot payout
    const thresholdBasisPoints = mode === 'fate_dice' ? 8200 : 5200;
    const multiplierHundredths = mode === 'fate_dice' ? 500 : 200;
    const won = normalizedMod >= thresholdBasisPoints;

    let payoutMicroXi = 0n;
    let netDeltaMicroXi = -wager.microXi;

    if (won) {
      payoutMicroXi = (wager.microXi * BigInt(multiplierHundredths)) / 100n;
      this._tributeBalance = this._tributeBalance.add(new TributeAmount(payoutMicroXi));
      netDeltaMicroXi = payoutMicroXi - wager.microXi;
    }

    this._lastResolution = {
      isReprieve: won,
      stance: mode === 'fate_dice' ? 'hubris' : 'bold',
      wagerMode: mode,
      reels:
        mode === 'fate_dice'
          ? won
            ? ['SUN', 'SUN', 'SUN']
            : ['CRACK', 'SUN', 'CRACK']
          : won
            ? ['OBOL', 'OBOL', 'OBOL']
            : ['CRACK', 'OBOL', 'CRACK'],
      reelOutcomeLabel:
        mode === 'fate_dice'
          ? won
            ? 'Cerberus 5× Jackpot'
            : 'Dice Turned Cold'
          : won
            ? 'Triple Obol Double'
            : 'Styx Flip Lost',
      multiplierHundredths,
      streakCount: this._streakCount,
      rollBasisPoints: normalizedMod,
      thresholdBasisPoints,
      altitudeDeltaMm: '0',
      netBalanceDeltaMicroXi: netDeltaMicroXi.toString(),
    };

    this.recordEvent(
      new SideWagerResolved(
        eventIdFactory(),
        this._sessionId.value,
        mode,
        wager.microXi,
        won,
        payoutMicroXi,
        netDeltaMicroXi,
        this._tributeBalance.microXi
      )
    );
  }

  private resolveKlepsydra(
    eventIdFactory: () => string,
    tribute: TributeAmount,
    entropy: KlepsydraEntropy,
    stance: WagerStance
  ): void {
    const seedSlice = entropy.hexSeed.slice(0, 8);
    const parsedEntropyInt = parseInt(seedSlice, 16);
    const normalizedMod = parsedEntropyInt % 10_000;

    const altitudeRatio = Number(this._altitude.millimeters) / Number(Altitude.SUMMIT_MILLIMETERS);
    let dynamicThreshold: number;
    let baseMultiplierHundredths: number;
    let slipFactorNumerator: bigint;
    let baseClimbMm: bigint;
    let tributeClimbDivisor: bigint;
    let tributeClimbMultiplier: bigint;

    switch (stance) {
      case 'bold':
        dynamicThreshold = 5800 + Math.floor(altitudeRatio * 2700);
        baseMultiplierHundredths = 250; // 2.5x
        slipFactorNumerator = 38n;
        baseClimbMm = 80_000n;
        tributeClimbMultiplier = 16n;
        tributeClimbDivisor = 1000n;
        break;
      case 'hubris':
        dynamicThreshold = 7400 + Math.floor(altitudeRatio * 1800);
        baseMultiplierHundredths = 400; // 4.0x
        slipFactorNumerator = 55n;
        baseClimbMm = 120_000n;
        tributeClimbMultiplier = 24n;
        tributeClimbDivisor = 1000n;
        break;
      case 'steady':
      default:
        dynamicThreshold = 4500 + Math.floor(altitudeRatio * 3500);
        baseMultiplierHundredths = 150; // 1.5x
        slipFactorNumerator = 25n;
        baseClimbMm = 50_000n;
        tributeClimbMultiplier = 1n;
        tributeClimbDivisor = 100n;
        break;
    }

    const isReprieve = normalizedMod >= dynamicThreshold;
    const subRoll = parseInt(entropy.hexSeed.slice(8, 12), 16) % 100;

    if (isReprieve) {
      const isTripleSun = subRoll >= 88;
      const isTwinObol = !isTripleSun && subRoll >= 74;
      const reelBonusHundredths = isTripleSun ? 50 : isTwinObol ? 25 : 0;

      // Consecutive reprieves beyond the 1st build +0.15x hot-hand bonus per streak step (capped +0.75x)
      const streakBonusHundredths = Math.min(5, this._streakCount) * 15;
      const totalMultiplierHundredths =
        baseMultiplierHundredths + streakBonusHundredths + reelBonusHundredths;
      this._streakCount += 1;

      const reels: [ReelSymbol, ReelSymbol, ReelSymbol] = isTripleSun
        ? ['SUN', 'SUN', 'SUN']
        : isTwinObol
          ? ['OBOL', 'OBOL', 'SUN']
          : subRoll >= 42
            ? ['BOULDER', 'BOULDER', 'SUN']
            : ['WATER', 'BOULDER', 'BOULDER'];
      const reelOutcomeLabel = isTripleSun
        ? 'Triple Sun Jackpot'
        : isTwinObol
          ? 'Twin Obol Surge'
          : subRoll >= 42
            ? 'Boulder Surge'
            : 'Klepsydra Tide';

      const tributeBonusMm = (tribute.microXi * tributeClimbMultiplier) / tributeClimbDivisor;
      const baseClimbTotal = baseClimbMm + tributeBonusMm;
      const altitudeGained = isTripleSun
        ? baseClimbTotal * 2n
        : isTwinObol
          ? (baseClimbTotal * 135n) / 100n
          : baseClimbTotal;
      const prevAltitude = this._altitude.millimeters;
      this._altitude = this._altitude.add(altitudeGained);
      const actualGain = this._altitude.millimeters - prevAltitude;

      const boonGain = new TributeAmount(
        (tribute.microXi * BigInt(totalMultiplierHundredths)) / 100n
      );
      this._tributeBalance = this._tributeBalance.add(boonGain);
      this._phase = 'REPRIEVE_CONFERRED';

      this._lastResolution = {
        isReprieve: true,
        stance,
        reels,
        reelOutcomeLabel,
        multiplierHundredths: totalMultiplierHundredths,
        streakCount: this._streakCount,
        rollBasisPoints: normalizedMod,
        thresholdBasisPoints: dynamicThreshold,
        altitudeDeltaMm: actualGain.toString(),
        netBalanceDeltaMicroXi: (boonGain.microXi - tribute.microXi).toString(),
      };

      const reprieveEvent = new ReprieveConferred(
        eventIdFactory(),
        this._sessionId.value,
        actualGain,
        boonGain.microXi,
        this._altitude.millimeters,
        this._tributeBalance.microXi
      );
      this.recordEvent(reprieveEvent);

      if (this._altitude.isSummit()) {
        this._phase = 'SUMMIT_REACHED';
        const summitEvent = new SummitReached(
          eventIdFactory(),
          this._sessionId.value,
          this._pushCount,
          this._altitude.millimeters
        );
        this.recordEvent(summitEvent);
      }
    } else {
      this._streakCount = 0;
      const altitudeLost = (this._altitude.millimeters * slipFactorNumerator) / 100n;
      this._altitude = this._altitude.subtract(altitudeLost);
      this._phase = 'SLIP_OCCURRED';

      const reels: [ReelSymbol, ReelSymbol, ReelSymbol] =
        subRoll >= 70
          ? ['CRACK', 'CRACK', 'CRACK']
          : subRoll >= 35
            ? ['CRACK', 'CRACK', 'BOULDER']
            : ['CRACK', 'WATER', 'CRACK'];
      const reelOutcomeLabel =
        subRoll >= 70
          ? 'Abyssal Bust (3×)'
          : subRoll >= 35
            ? 'Near-Miss Slip'
            : 'Water Leak Slip';

      this._lastResolution = {
        isReprieve: false,
        stance,
        reels,
        reelOutcomeLabel,
        multiplierHundredths: baseMultiplierHundredths,
        streakCount: 0,
        rollBasisPoints: normalizedMod,
        thresholdBasisPoints: dynamicThreshold,
        altitudeDeltaMm: (-altitudeLost).toString(),
        netBalanceDeltaMicroXi: (-tribute.microXi).toString(),
      };

      const slipEvent = new SlipOccurred(
        eventIdFactory(),
        this._sessionId.value,
        altitudeLost,
        this._altitude.millimeters,
        tribute.microXi
      );
      this.recordEvent(slipEvent);
    }
  }

  /**
   * Enforces the Absurd Invariant: summit attainment cannot be held and resets altitude to 0.
   */
  public triggerEternalRecurrence(eventIdFactory: () => string): void {
    if (this._phase !== 'SUMMIT_REACHED') {
      throw new Error('Violation: Eternal recurrence can only trigger once summit is attained.');
    }
    this.captureSnapshot();
    this._altitude = Altitude.zero();
    this._phase = 'ETERNAL_RECURRENCE_RESET';
    this._lastResolution = {
      isReprieve: false,
      stance: 'steady',
      reels: ['CRACK', 'CRACK', 'CRACK'],
      reelOutcomeLabel: 'Eternal Recurrence',
      multiplierHundredths: 150,
      streakCount: this._streakCount,
      rollBasisPoints: 0,
      thresholdBasisPoints: 10_000,
      altitudeDeltaMm: (-Altitude.SUMMIT_MILLIMETERS).toString(),
      netBalanceDeltaMicroXi: '0',
    };

    const resetEvent = new EternalRecurrenceReset(eventIdFactory(), this._sessionId.value);
    this.recordEvent(resetEvent);
  }

  /**
   * Executes a Saga compensation to mathematically restore the prior pre-push snapshot.
   */
  public compensatePush(
    eventIdFactory: () => string,
    originalIdempotencyKey: string,
    reason: string
  ): void {
    if (!this._priorSnapshot) {
      throw new Error('Violation: No reversible push snapshot exists to compensate.');
    }

    const priorBalance = BigInt(this._priorSnapshot.balanceMicroXi);
    const refundedMicroXi = priorBalance - this._tributeBalance.microXi;
    const restoredAltitude = BigInt(this._priorSnapshot.altitudeMm);

    this._altitude = new Altitude(restoredAltitude);
    this._tributeBalance = new TributeAmount(priorBalance);
    this._phase = this._priorSnapshot.phase;
    this._pushCount = this._priorSnapshot.pushCount;
    this._streakCount = this._priorSnapshot.streakCount ?? 0;
    this._lastResolution = null;

    const compensationEvent = new PushCompensated(
      eventIdFactory(),
      this._sessionId.value,
      originalIdempotencyKey,
      refundedMicroXi > 0n ? refundedMicroXi : 0n,
      restoredAltitude,
      reason
    );

    this.recordEvent(compensationEvent);
    this._priorSnapshot = null;
  }

  private captureSnapshot(): void {
    this._priorSnapshot = {
      sessionId: this._sessionId.value,
      pilgrimId: this._pilgrimId,
      altitudeMm: this._altitude.millimeters.toString(),
      balanceMicroXi: this._tributeBalance.microXi.toString(),
      phase: this._phase,
      pushCount: this._pushCount,
      streakCount: this._streakCount,
    };
  }

  private recordEvent(event: DomainEvent): void {
    this._uncommittedEvents.push(event);
    const outboxMsg: OutboxMessage = {
      messageId: event.eventId,
      aggregateType: 'BoulderAscentSession',
      aggregateId: this._sessionId.value,
      eventType: event.eventType,
      payload: JSON.stringify(event.payload),
      stagedAt: event.occurredAt,
      publishedAt: null,
    };
    this._outboxBuffer.push(outboxMsg);
  }

  public getUncommittedEvents(): readonly DomainEvent[] {
    return [...this._uncommittedEvents];
  }

  public getOutboxBuffer(): readonly OutboxMessage[] {
    return [...this._outboxBuffer];
  }

  public clearUncommittedEvents(): void {
    this._uncommittedEvents.length = 0;
  }

  public clearOutboxBuffer(): void {
    this._outboxBuffer.length = 0;
  }

  public getSnapshot(): AscentSnapshot {
    return {
      sessionId: this._sessionId.value,
      pilgrimId: this._pilgrimId,
      altitudeMm: this._altitude.millimeters.toString(),
      balanceMicroXi: this._tributeBalance.microXi.toString(),
      phase: this._phase,
      pushCount: this._pushCount,
      streakCount: this._streakCount,
    };
  }

  public getPriorSnapshot(): AscentSnapshot | null {
    return this._priorSnapshot ? { ...this._priorSnapshot } : null;
  }

  public getLastResolution(): KlepsydraResolutionSummary | null {
    return this._lastResolution ? { ...this._lastResolution } : null;
  }

  public get sessionId(): SessionId {
    return this._sessionId;
  }
  public get pilgrimId(): string {
    return this._pilgrimId;
  }
  public get altitude(): Altitude {
    return this._altitude;
  }
  public get tributeBalance(): TributeAmount {
    return this._tributeBalance;
  }
  public get phase(): AscentPhase {
    return this._phase;
  }
  public get pushCount(): number {
    return this._pushCount;
  }
  public get streakCount(): number {
    return this._streakCount;
  }
}
