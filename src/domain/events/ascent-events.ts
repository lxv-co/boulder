import { DomainEvent } from '../models/value-objects';

/**
 * Emitted when a new pilgrimage session begins at the foot of Mount Tartarus.
 */
export class AscentSessionInitialized implements DomainEvent {
  public readonly eventId: string;
  public readonly aggregateId: string;
  public readonly eventType = 'AscentSessionInitialized';
  public readonly occurredAt: string;
  public readonly payload: {
    pilgrimId: string;
    initialBalanceMicroXi: string;
  };

  constructor(
    eventId: string,
    sessionId: string,
    pilgrimId: string,
    initialBalanceMicroXi: bigint,
    occurredAt: string = new Date().toISOString()
  ) {
    this.eventId = eventId;
    this.aggregateId = sessionId;
    this.occurredAt = occurredAt;
    this.payload = {
      pilgrimId,
      initialBalanceMicroXi: initialBalanceMicroXi.toString(),
    };
  }
}

/**
 * Emitted when a tribute of micro-Xi is committed prior to pushing the boulder.
 */
export class TributeCommitted implements DomainEvent {
  public readonly eventId: string;
  public readonly aggregateId: string;
  public readonly eventType = 'TributeCommitted';
  public readonly occurredAt: string;
  public readonly payload: {
    tributeMicroXi: string;
    remainingBalanceMicroXi: string;
  };

  constructor(
    eventId: string,
    sessionId: string,
    tributeMicroXi: bigint,
    remainingBalanceMicroXi: bigint,
    occurredAt: string = new Date().toISOString()
  ) {
    this.eventId = eventId;
    this.aggregateId = sessionId;
    this.occurredAt = occurredAt;
    this.payload = {
      tributeMicroXi: tributeMicroXi.toString(),
      remainingBalanceMicroXi: remainingBalanceMicroXi.toString(),
    };
  }
}

/**
 * Emitted when Sisyphus applies physical force to heave the boulder upward.
 */
export class BoulderPushed implements DomainEvent {
  public readonly eventId: string;
  public readonly aggregateId: string;
  public readonly eventType = 'BoulderPushed';
  public readonly occurredAt: string;
  public readonly payload: {
    pushIndex: number;
    tributeMicroXi: string;
    entropyCommit: string;
  };

  constructor(
    eventId: string,
    sessionId: string,
    pushIndex: number,
    tributeMicroXi: bigint,
    entropyCommit: string,
    occurredAt: string = new Date().toISOString()
  ) {
    this.eventId = eventId;
    this.aggregateId = sessionId;
    this.occurredAt = occurredAt;
    this.payload = {
      pushIndex,
      tributeMicroXi: tributeMicroXi.toString(),
      entropyCommit,
    };
  }
}

/**
 * Emitted when the Klepsydra Engine grants a Reprieve (altitude gain + 1.5x Xi boon).
 */
export class ReprieveConferred implements DomainEvent {
  public readonly eventId: string;
  public readonly aggregateId: string;
  public readonly eventType = 'ReprieveConferred';
  public readonly occurredAt: string;
  public readonly payload: {
    altitudeGainedMm: string;
    boonMicroXi: string;
    newAltitudeMm: string;
    newBalanceMicroXi: string;
  };

  constructor(
    eventId: string,
    sessionId: string,
    altitudeGainedMm: bigint,
    boonMicroXi: bigint,
    newAltitudeMm: bigint,
    newBalanceMicroXi: bigint,
    occurredAt: string = new Date().toISOString()
  ) {
    this.eventId = eventId;
    this.aggregateId = sessionId;
    this.occurredAt = occurredAt;
    this.payload = {
      altitudeGainedMm: altitudeGainedMm.toString(),
      boonMicroXi: boonMicroXi.toString(),
      newAltitudeMm: newAltitudeMm.toString(),
      newBalanceMicroXi: newBalanceMicroXi.toString(),
    };
  }
}

/**
 * Emitted when the Klepsydra Engine judges a Slip (altitude loss, tribute forfeited).
 */
export class SlipOccurred implements DomainEvent {
  public readonly eventId: string;
  public readonly aggregateId: string;
  public readonly eventType = 'SlipOccurred';
  public readonly occurredAt: string;
  public readonly payload: {
    altitudeLostMm: string;
    newAltitudeMm: string;
    tributeForfeitedMicroXi: string;
  };

  constructor(
    eventId: string,
    sessionId: string,
    altitudeLostMm: bigint,
    newAltitudeMm: bigint,
    tributeForfeitedMicroXi: bigint,
    occurredAt: string = new Date().toISOString()
  ) {
    this.eventId = eventId;
    this.aggregateId = sessionId;
    this.occurredAt = occurredAt;
    this.payload = {
      altitudeLostMm: altitudeLostMm.toString(),
      newAltitudeMm: newAltitudeMm.toString(),
      tributeForfeitedMicroXi: tributeForfeitedMicroXi.toString(),
    };
  }
}

/**
 * Emitted at the exact moment the boulder crests 1,000,000 mm.
 */
export class SummitReached implements DomainEvent {
  public readonly eventId: string;
  public readonly aggregateId: string;
  public readonly eventType = 'SummitReached';
  public readonly occurredAt: string;
  public readonly payload: {
    totalPushes: number;
    finalAltitudeMm: string;
  };

  constructor(
    eventId: string,
    sessionId: string,
    totalPushes: number,
    finalAltitudeMm: bigint,
    occurredAt: string = new Date().toISOString()
  ) {
    this.eventId = eventId;
    this.aggregateId = sessionId;
    this.occurredAt = occurredAt;
    this.payload = {
      totalPushes,
      finalAltitudeMm: finalAltitudeMm.toString(),
    };
  }
}

/**
 * Emitted when the Absurd Invariant rolls the boulder back down from the summit to zero.
 */
export class EternalRecurrenceReset implements DomainEvent {
  public readonly eventId: string;
  public readonly aggregateId: string;
  public readonly eventType = 'EternalRecurrenceReset';
  public readonly occurredAt: string;
  public readonly payload: {
    reason: string;
    resetAltitudeMm: string;
  };

  constructor(
    eventId: string,
    sessionId: string,
    occurredAt: string = new Date().toISOString()
  ) {
    this.eventId = eventId;
    this.aggregateId = sessionId;
    this.occurredAt = occurredAt;
    this.payload = {
      reason: 'The boulder has rolled down to the plain. Sisyphus descends.',
      resetAltitudeMm: '0',
    };
  }
}

/**
 * Emitted when a Saga compensation restores the pre-push snapshot and refunds tribute.
 */
export class PushCompensated implements DomainEvent {
  public readonly eventId: string;
  public readonly aggregateId: string;
  public readonly eventType = 'PushCompensated';
  public readonly occurredAt: string;
  public readonly payload: {
    originalIdempotencyKey: string;
    refundedMicroXi: string;
    restoredAltitudeMm: string;
    reason: string;
  };

  constructor(
    eventId: string,
    sessionId: string,
    originalIdempotencyKey: string,
    refundedMicroXi: bigint,
    restoredAltitudeMm: bigint,
    reason: string,
    occurredAt: string = new Date().toISOString()
  ) {
    this.eventId = eventId;
    this.aggregateId = sessionId;
    this.occurredAt = occurredAt;
    this.payload = {
      originalIdempotencyKey,
      refundedMicroXi: refundedMicroXi.toString(),
      restoredAltitudeMm: restoredAltitudeMm.toString(),
      reason,
    };
  }
}

/**
 * Emitted when a pilgrim stakes Xi on a high-risk Klepsydra side-wager (Double or Nothing / Fate Dice).
 */
export class SideWagerResolved implements DomainEvent {
  public readonly eventId: string;
  public readonly aggregateId: string;
  public readonly eventType = 'SideWagerResolved';
  public readonly occurredAt: string;
  public readonly payload: {
    mode: string;
    wagerMicroXi: string;
    won: boolean;
    payoutMicroXi: string;
    netBalanceDeltaMicroXi: string;
    newBalanceMicroXi: string;
  };

  constructor(
    eventId: string,
    sessionId: string,
    mode: string,
    wagerMicroXi: bigint,
    won: boolean,
    payoutMicroXi: bigint,
    netBalanceDeltaMicroXi: bigint,
    newBalanceMicroXi: bigint,
    occurredAt: string = new Date().toISOString()
  ) {
    this.eventId = eventId;
    this.aggregateId = sessionId;
    this.occurredAt = occurredAt;
    this.payload = {
      mode,
      wagerMicroXi: wagerMicroXi.toString(),
      won,
      payoutMicroXi: payoutMicroXi.toString(),
      netBalanceDeltaMicroXi: netBalanceDeltaMicroXi.toString(),
      newBalanceMicroXi: newBalanceMicroXi.toString(),
    };
  }
}
