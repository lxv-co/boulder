import { GambleMode, ReelSymbol, WagerStance } from './models/value-objects';

export const SUMMIT_ALTITUDE_MM = 1_000_000;

export type KlepsydraOutcome = 'reprieve' | 'slip';

export type BoulderPositionPhase =
  | 'IDLE'
  | 'REPRIEVE_CONFERRED'
  | 'SLIP_OCCURRED'
  | 'SUMMIT_REACHED'
  | 'ETERNAL_RECURRENCE_RESET';

export interface BoulderPositionState {
  altitudeMm: number;
  progressRatio: number;
  phase: BoulderPositionPhase;
  streakCount: number;
}

export interface KlepsydraOptions {
  randomFn?: () => number;
  absurdityDrag?: number;
  altitudeRatio?: number;
  stance?: WagerStance;
}

export interface KlepsydraEvaluation {
  outcome: KlepsydraOutcome;
  stance: WagerStance;
  multiplier: number;
  reels: [ReelSymbol, ReelSymbol, ReelSymbol];
  reelOutcomeLabel: string;
  tributeAmount: number;
  creditDelta: number;
  reprieveProbability: number;
  slipProbability: number;
  roll: number;
  reflection: string;
}

export interface KlepsydraPositionTransition {
  evaluation: KlepsydraEvaluation;
  previousPosition: BoulderPositionState;
  nextPosition: BoulderPositionState;
  altitudeDeltaMm: number;
  reprieveProbability: number;
  slipProbability: number;
}

export interface SideWagerEvaluation {
  mode: GambleMode;
  won: boolean;
  multiplier: number;
  wagerAmount: number;
  creditDelta: number;
  winProbability: number;
  roll: number;
  reflection: string;
}

export function roundXi(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

function defaultRandom(): number {
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  return buf[0] / 4_294_967_296;
}

export function getStanceMultiplier(stance: WagerStance): number {
  switch (stance) {
    case 'bold':
      return 2.5;
    case 'hubris':
      return 4.0;
    case 'steady':
    default:
      return 1.5;
  }
}

export function calculateReprieveProbability(
  tributeXi: number,
  options: {
    stance?: WagerStance;
    absurdityDrag?: number;
    altitudeRatio?: number;
  } = {}
): { reprieveProbability: number; slipProbability: number } {
  if (!Number.isFinite(tributeXi) || tributeXi <= 0) {
    throw new Error('Tribute amount in Xi must be a finite positive number.');
  }

  const normalizedTribute = roundXi(tributeXi);
  if (normalizedTribute <= 0) {
    throw new Error('Tribute amount must be at least 0.000001 Xi.');
  }

  const stance: WagerStance = options.stance ?? 'steady';
  const altitudeRatio = Math.min(1, Math.max(0, options.altitudeRatio ?? 0));
  const slopeDrag =
    stance === 'hubris'
      ? altitudeRatio * 0.08
      : stance === 'bold'
        ? altitudeRatio * 0.12
        : altitudeRatio * 0.16;
  const customDrag = (options.absurdityDrag ?? 0) + slopeDrag;

  let reprieveProbability: number;
  if (stance === 'bold') {
    const hubrisPenalty = Math.min(0.2, Math.log1p(normalizedTribute) * 0.055);
    const rawProb = 0.44 - hubrisPenalty - customDrag;
    reprieveProbability =
      Math.round(Math.max(0.16, Math.min(0.46, rawProb)) * 10_000) / 10_000;
  } else if (stance === 'hubris') {
    const hubrisPenalty = Math.min(0.14, Math.log1p(normalizedTribute) * 0.04);
    const rawProb = 0.27 - hubrisPenalty - customDrag;
    reprieveProbability =
      Math.round(Math.max(0.08, Math.min(0.28, rawProb)) * 10_000) / 10_000;
  } else {
    const hubrisPenalty = Math.min(0.24, Math.log1p(normalizedTribute) * 0.065);
    const rawProb = 0.62 - hubrisPenalty - customDrag;
    reprieveProbability =
      Math.round(Math.max(0.25, Math.min(0.72, rawProb)) * 10_000) / 10_000;
  }

  const slipProbability = Math.round((1 - reprieveProbability) * 10_000) / 10_000;
  return { reprieveProbability, slipProbability };
}

/**
 * Probabilistic Klepsydra Water-Clock Engine.
 * Weighs tribute offering against stance risk, hubris, and fate:
 * steady offers balanced odds (1.5x), bold raises volatility (2.5x),
 * and hubris chases rare 4.0x jackpots.
 */
export function evaluateKlepsydra(
  tributeXi: number,
  options: KlepsydraOptions = {}
): KlepsydraEvaluation {
  if (!Number.isFinite(tributeXi) || tributeXi <= 0) {
    throw new Error('Tribute amount in Xi must be a finite positive number.');
  }

  const normalizedTribute = roundXi(tributeXi);
  if (normalizedTribute <= 0) {
    throw new Error('Tribute amount must be at least 0.000001 Xi.');
  }

  const stance: WagerStance = options.stance ?? 'steady';
  const multiplier = getStanceMultiplier(stance);
  const { reprieveProbability, slipProbability } = calculateReprieveProbability(
    normalizedTribute,
    {
      stance,
      absurdityDrag: options.absurdityDrag,
      altitudeRatio: options.altitudeRatio,
    }
  );

  const roll = (options.randomFn ?? defaultRandom)();
  const outcome: KlepsydraOutcome = roll < reprieveProbability ? 'reprieve' : 'slip';
  const ratio = reprieveProbability > 0 ? roll / reprieveProbability : 1;

  if (outcome === 'reprieve') {
    const isTripleSun = ratio >= 0.86;
    const isTwinObol = !isTripleSun && ratio >= 0.65;
    const bonusFactor = isTripleSun ? 0.5 : isTwinObol ? 0.25 : 0;
    const totalMult = multiplier + bonusFactor;
    const netFactor = totalMult - 1;
    const reels: [ReelSymbol, ReelSymbol, ReelSymbol] = isTripleSun
      ? ['SUN', 'SUN', 'SUN']
      : isTwinObol
        ? ['OBOL', 'OBOL', 'BOULDER']
        : ['BOULDER', 'BOULDER', 'WATER'];
    const reelOutcomeLabel = isTripleSun
      ? 'Triple Sun Jackpot'
      : isTwinObol
        ? 'Twin Obol Surge'
        : 'Boulder Climb';

    const reflection = isTripleSun
      ? 'Triple Sun alignment! The Fate Reels ignite for a bonus climb and payout.'
      : stance === 'hubris'
        ? 'Hubris defied the abyss! The Klepsydra erupts in a 4.0× golden tide.'
        : stance === 'bold'
          ? 'A daring heave conquers the steep slope—2.5× boon awarded.'
          : 'The Klepsydra pauses; persistence earns a brief reprieve above the crags.';

    return {
      outcome,
      stance,
      multiplier: totalMult,
      reels,
      reelOutcomeLabel,
      tributeAmount: normalizedTribute,
      creditDelta: roundXi(normalizedTribute * netFactor),
      reprieveProbability,
      slipProbability,
      roll,
      reflection,
    };
  }

  const heavySlip = roll > 0.85;
  return {
    outcome,
    stance,
    multiplier,
    reels: heavySlip ? ['CRACK', 'CRACK', 'CRACK'] : ['CRACK', 'CRACK', 'WATER'],
    reelOutcomeLabel: heavySlip ? 'Triple Abyssal Slip' : 'Gravity Slip',
    tributeAmount: normalizedTribute,
    creditDelta: -normalizedTribute,
    reprieveProbability,
    slipProbability,
    roll,
    reflection:
      stance === 'hubris'
        ? 'Excessive pride wakes the slope; Tartarus claims the entire high-roller stake.'
        : 'Gravity reclaims the stone; the absurd hill demands another beginning.',
  };
}

export function createInitialBoulderPosition(): BoulderPositionState {
  return {
    altitudeMm: 0,
    progressRatio: 0,
    phase: 'IDLE',
    streakCount: 0,
  };
}

/**
 * Transitions the boulder's position state based on the Klepsydra outcome for a tribute of Ξ.
 * Handles reprieve climb steps, slip rollbacks, summit attainment, and Eternal Recurrence resets.
 */
export function transitionBoulderPosition(
  current: BoulderPositionState,
  tributeXi: number,
  options: KlepsydraOptions = {}
): KlepsydraPositionTransition {
  const prevAlt = Math.min(SUMMIT_ALTITUDE_MM, Math.max(0, Math.round(current.altitudeMm)));
  const prevState: BoulderPositionState = {
    altitudeMm: prevAlt,
    progressRatio: Math.round((prevAlt / SUMMIT_ALTITUDE_MM) * 10_000) / 10_000,
    phase: current.phase,
    streakCount: Math.max(0, Math.floor(current.streakCount)),
  };

  if (prevState.phase === 'SUMMIT_REACHED' || prevAlt >= SUMMIT_ALTITUDE_MM) {
    const stance: WagerStance = options.stance ?? 'steady';
    const nextPosition: BoulderPositionState = {
      altitudeMm: 0,
      progressRatio: 0,
      phase: 'ETERNAL_RECURRENCE_RESET',
      streakCount: 0,
    };
    return {
      evaluation: {
        outcome: 'slip',
        stance,
        multiplier: getStanceMultiplier(stance),
        reels: ['CRACK', 'CRACK', 'CRACK'],
        reelOutcomeLabel: 'Eternal Recurrence',
        tributeAmount: roundXi(tributeXi),
        creditDelta: 0,
        reprieveProbability: 0,
        slipProbability: 1,
        roll: 1,
        reflection: 'The summit cannot be held; Eternal Recurrence returns the stone to 0.0 m.',
      },
      previousPosition: prevState,
      nextPosition,
      altitudeDeltaMm: -prevAlt,
      reprieveProbability: 0,
      slipProbability: 1,
    };
  }

  const altitudeRatio = prevAlt / SUMMIT_ALTITUDE_MM;
  const evaluation = evaluateKlepsydra(tributeXi, {
    ...options,
    altitudeRatio: options.altitudeRatio ?? altitudeRatio,
  });

  if (evaluation.outcome === 'reprieve') {
    const stance = evaluation.stance;
    const baseClimbMm =
      stance === 'hubris'
        ? 120_000 + Math.round(evaluation.tributeAmount * 24_000)
        : stance === 'bold'
          ? 80_000 + Math.round(evaluation.tributeAmount * 16_000)
          : 50_000 + Math.round(evaluation.tributeAmount * 10_000);

    const isTripleSun =
      evaluation.reels[0] === 'SUN' &&
      evaluation.reels[1] === 'SUN' &&
      evaluation.reels[2] === 'SUN';
    const isTwinObol =
      evaluation.reels[0] === 'OBOL' && evaluation.reels[1] === 'OBOL';
    const climbFactor = isTripleSun ? 2.0 : isTwinObol ? 1.35 : 1.0;
    const streakBoost = 1 + Math.min(5, prevState.streakCount) * 0.08;
    const climbMm = Math.round(baseClimbMm * climbFactor * streakBoost);

    const nextAlt = Math.min(SUMMIT_ALTITUDE_MM, prevAlt + climbMm);
    const nextPhase: BoulderPositionPhase =
      nextAlt >= SUMMIT_ALTITUDE_MM ? 'SUMMIT_REACHED' : 'REPRIEVE_CONFERRED';
    const nextPosition: BoulderPositionState = {
      altitudeMm: nextAlt,
      progressRatio: Math.round((nextAlt / SUMMIT_ALTITUDE_MM) * 10_000) / 10_000,
      phase: nextPhase,
      streakCount: prevState.streakCount + 1,
    };

    return {
      evaluation,
      previousPosition: prevState,
      nextPosition,
      altitudeDeltaMm: nextAlt - prevAlt,
      reprieveProbability: evaluation.reprieveProbability,
      slipProbability: evaluation.slipProbability,
    };
  }

  const slipRatio =
    evaluation.stance === 'hubris'
      ? 0.55
      : evaluation.stance === 'bold'
        ? 0.38
        : 0.25;
  const dropMm = Math.floor(prevAlt * slipRatio);
  const nextAlt = Math.max(0, prevAlt - dropMm);
  const nextPosition: BoulderPositionState = {
    altitudeMm: nextAlt,
    progressRatio: Math.round((nextAlt / SUMMIT_ALTITUDE_MM) * 10_000) / 10_000,
    phase: 'SLIP_OCCURRED',
    streakCount: 0,
  };

  return {
    evaluation,
    previousPosition: prevState,
    nextPosition,
    altitudeDeltaMm: nextAlt - prevAlt,
    reprieveProbability: evaluation.reprieveProbability,
    slipProbability: evaluation.slipProbability,
  };
}

/**
 * Evaluates a Tartarus side-wager: Double or Nothing (2x, 48% odds) or Fate Dice (5x, 18% odds).
 */
export function evaluateSideWager(
  wagerXi: number,
  mode: GambleMode,
  randomFn?: () => number
): SideWagerEvaluation {
  if (!Number.isFinite(wagerXi) || wagerXi <= 0) {
    throw new Error('Wager amount in Xi must be a finite positive number.');
  }

  const normalizedWager = roundXi(wagerXi);
  if (normalizedWager <= 0) {
    throw new Error('Wager amount must be at least 0.000001 Xi.');
  }

  const winProbability = mode === 'fate_dice' ? 0.18 : 0.48;
  const multiplier = mode === 'fate_dice' ? 5.0 : 2.0;
  const roll = (randomFn ?? defaultRandom)();
  const won = roll < winProbability;

  if (won) {
    return {
      mode,
      won: true,
      multiplier,
      wagerAmount: normalizedWager,
      creditDelta: roundXi(normalizedWager * (multiplier - 1)),
      winProbability,
      roll,
      reflection:
        mode === 'fate_dice'
          ? 'Cerberus Fate Dice land on golden bone—5.0× jackpot claimed!'
          : 'The Styx obol turns heads upward—your stake doubles cleanly.',
    };
  }

  return {
    mode,
    won: false,
    multiplier,
    wagerAmount: normalizedWager,
    creditDelta: -normalizedWager,
    winProbability,
    roll,
    reflection:
      mode === 'fate_dice'
        ? 'Cold bone across Tartarus; the 5× dice claim your offering.'
        : 'The obol sinks beneath the Styx—double or nothing yields nothing.',
  };
}
