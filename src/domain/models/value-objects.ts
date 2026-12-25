/**
 * Pure domain value objects and contracts for Sisyphus's Ascent.
 * Zero external framework, HTTP, or UI dependencies.
 */

export class SessionId {
  private static readonly UUID_REGEX =
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

  public readonly value: string;

  constructor(value: string) {
    if (!SessionId.UUID_REGEX.test(value)) {
      throw new Error(`Invalid SessionId format: ${value}`);
    }
    this.value = value.toLowerCase();
  }

  public equals(other: SessionId): boolean {
    return this.value === other.value;
  }
}

export class TributeAmount {
  public static readonly MICRO_UNITS_PER_XI = 1_000_000n;
  public static readonly MAX_MICRO_XI = 1_000_000_000_000n; // 10^12 micro-Xi ceiling

  public readonly microXi: bigint;

  constructor(microXi: bigint) {
    if (microXi < 0n) {
      throw new Error(`TributeAmount cannot be negative. Provided: ${microXi}`);
    }
    if (microXi > TributeAmount.MAX_MICRO_XI) {
      throw new Error(`TributeAmount exceeds maximum balance bound. Provided: ${microXi}`);
    }
    this.microXi = microXi;
  }

  public static fromXi(xi: number): TributeAmount {
    if (xi < 0 || !Number.isFinite(xi)) {
      throw new Error(`Invalid Xi value: ${xi}`);
    }
    const scaled = BigInt(Math.round(xi * 1_000_000));
    return new TributeAmount(scaled);
  }

  public add(other: TributeAmount): TributeAmount {
    return new TributeAmount(this.microXi + other.microXi);
  }

  public subtract(other: TributeAmount): TributeAmount {
    if (other.microXi > this.microXi) {
      throw new Error('Insufficient tribute balance for subtraction.');
    }
    return new TributeAmount(this.microXi - other.microXi);
  }

  public isGreaterThan(other: TributeAmount): boolean {
    return this.microXi > other.microXi;
  }

  public toScaledNumber(): number {
    return Number(this.microXi) / 1_000_000;
  }
}

export class Altitude {
  public static readonly MIN_MILLIMETERS = 0n;
  public static readonly SUMMIT_MILLIMETERS = 1_000_000n; // 1,000.000 meters

  public readonly millimeters: bigint;

  constructor(millimeters: bigint) {
    if (millimeters < Altitude.MIN_MILLIMETERS) {
      throw new Error(`Altitude cannot drop below zero. Received: ${millimeters}`);
    }
    if (millimeters > Altitude.SUMMIT_MILLIMETERS) {
      throw new Error(`Altitude cannot exceed summit bound. Received: ${millimeters}`);
    }
    this.millimeters = millimeters;
  }

  public static zero(): Altitude {
    return new Altitude(0n);
  }

  public isSummit(): boolean {
    return this.millimeters === Altitude.SUMMIT_MILLIMETERS;
  }

  public add(deltaMillimeters: bigint): Altitude {
    const next = this.millimeters + deltaMillimeters;
    if (next > Altitude.SUMMIT_MILLIMETERS) {
      return new Altitude(Altitude.SUMMIT_MILLIMETERS);
    }
    return new Altitude(next);
  }

  public subtract(deltaMillimeters: bigint): Altitude {
    if (deltaMillimeters >= this.millimeters) {
      return new Altitude(0n);
    }
    return new Altitude(this.millimeters - deltaMillimeters);
  }
}

export class KlepsydraEntropy {
  private static readonly HEX_64_REGEX = /^[0-9a-fA-F]{64}$/;
  public readonly hexSeed: string;

  constructor(hexSeed: string) {
    if (!KlepsydraEntropy.HEX_64_REGEX.test(hexSeed)) {
      throw new Error('KlepsydraEntropy must be a 64-character hexadecimal SHA-256 string.');
    }
    this.hexSeed = hexSeed.toLowerCase();
  }
}

export class FatigueCoefficient {
  public static readonly MIN_SCALAR = 10_000; // 1.0000
  public static readonly MAX_SCALAR = 50_000; // 5.0000
  public readonly fixedPoint: number;

  constructor(fixedPoint: number) {
    if (
      !Number.isInteger(fixedPoint) ||
      fixedPoint < FatigueCoefficient.MIN_SCALAR ||
      fixedPoint > FatigueCoefficient.MAX_SCALAR
    ) {
      throw new Error(`FatigueCoefficient out of bounds [10000, 50000]: ${fixedPoint}`);
    }
    this.fixedPoint = fixedPoint;
  }
}

export class CostCredits {
  public readonly amount: number;

  constructor(amount: number) {
    if (!Number.isInteger(amount) || amount < 0) {
      throw new Error(`CostCredits must be a non-negative integer: ${amount}`);
    }
    this.amount = amount;
  }
}

export type AscentPhase =
  | 'IDLE'
  | 'TRIBUTE_STAGED'
  | 'PUSH_IN_PROGRESS'
  | 'REPRIEVE_CONFERRED'
  | 'SLIP_OCCURRED'
  | 'SUMMIT_REACHED'
  | 'ETERNAL_RECURRENCE_RESET';

export type WagerStance = 'steady' | 'bold' | 'hubris';

export type GambleMode = 'double_or_nothing' | 'fate_dice';

export type ReelSymbol = 'SUN' | 'BOULDER' | 'OBOL' | 'WATER' | 'CRACK';

export interface DomainEvent {
  readonly eventId: string;
  readonly aggregateId: string;
  readonly eventType: string;
  readonly occurredAt: string;
  readonly payload: Record<string, unknown>;
}

export interface OutboxMessage {
  readonly messageId: string;
  readonly aggregateType: string;
  readonly aggregateId: string;
  readonly eventType: string;
  readonly payload: string;
  readonly stagedAt: string;
  readonly publishedAt: string | null;
}
