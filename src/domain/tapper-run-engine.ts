export type TapperPhase =
  | 'pushing'
  | 'launching'
  | 'teetering'
  | 'tumbling'
  | 'jackpot_euphoria'
  | 'crane_drop';

export type TapperStance = 'low_drive' | 'steady_grip' | 'high_lean';

export type TimingQuality = 'perfect' | 'good' | 'early';

export type TapperFeedbackKind =
  | 'gravel'
  | 'perfect_push'
  | 'surge'
  | 'tease_99'
  | 'tumble_win'
  | 'over_the_top'
  | 'crane_ready'
  | 'milestone_shatter'
  | 'ore_hit';

export interface ElevationMilestone {
  ratio: number;
  multiplier: number;
  label: string;
}

export const ELEVATION_MILESTONES: ElevationMilestone[] = [
  { ratio: 0.25, multiplier: 2, label: '25% · Ledge Shattered (2×)' },
  { ratio: 0.50, multiplier: 5, label: '50% · Crystal Bell Ring (5×)' },
  { ratio: 0.75, multiplier: 15, label: '75% · Altar Shrine Shatter (15×)' },
  { ratio: 0.90, multiplier: 40, label: '90% · Apex Shard Burst (40×)' },
];

export interface RunFate {
  isJackpot: boolean;
  slipRatio: number;
  seedRoll: number;
}

export interface ChargeLaunchMetrics {
  chargePower: number;
  betXi: number;
  jackpotProbability: number;
  jackpotOddsPct: number;
  jackpotMultiplier: number;
  potentialJackpotXi: number;
}

export interface ChargedLaunchOutcome {
  isJackpot: boolean;
  peakRatio: number;
  tierRatio: number;
  tierMultiplier: number;
  tierLabel: string;
  betXi: number;
  payoutXi: number;
  potentialJackpotXi: number;
  jackpotProbability: number;
}

export interface TapperRunState {
  phase: TapperPhase;
  progressRatio: number; // 0..1 along the hill, >1 when tipping over crest
  peakRatio: number;
  tapCount: number;
  grit: number;
  boulderTier: number;
  totalTumbles: number;
  totalJackpots: number;
  chalkRemaining: number;
  stance: TapperStance;
  chargePower: number; // 0..1 force & slot bet gauge
  isCharging: boolean;
  isLaunched: boolean;
  activeBetXi: number;
  activePotentialJackpotXi: number;
  launchStartRatio: number;
  launchPeakRatio: number;
  launchElapsedSec: number;
  launchDurationSec: number;
  launchIsJackpot: boolean;
  launchTierMultiplier: number;
  launchTierLabel: string;
  launchPayoutXi: number;
  teeterElapsedSec: number;
  teeterDurationSec: number;
  tumbleStartRatio: number;
  tumbleElapsedSec: number;
  euphoriaElapsedSec: number;
  craneElapsedSec: number;
  brokenMarkers: number[];
  oreNuggetsFound: number;
  lastCallout: string | null;
  lastGritGain: number;
  fate: RunFate;
}

export interface HeaveStepResult {
  nextState: TapperRunState;
  feedback: TapperFeedbackKind;
  deltaRatio: number;
  isSurge: boolean;
  timingQuality: TimingQuality;
  runCompleted: boolean;
  completedOutcome: 'tumble' | 'jackpot' | null;
}

export const JACKPOT_PROBABILITY = 1 / 500; // Exact 1-in-500 odds
export const SUMMIT_TEASE_RATIO = 0.99;
export const CASH_OUT_MIN_RATIO = 0.85;
export const CASH_OUT_JACKPOT_SHARE = 0.08;
export const MIN_LAUNCH_BET_XI = 0.5;
export const LAUNCH_DURATION_SEC = 0.72;
export const TEETER_DURATION_SEC = 2.0;
export const HIGH_HOLD_TEETER_SEC = 6.0;
export const TUMBLE_DURATION_SEC = 0.85;
export const EUPHORIA_DURATION_SEC = 8.8;
export const CRANE_DROP_DURATION_SEC = 1.2;

const MICRO_CELEBRATION_LABELS = [
  'CLEAN SLIDE!',
  'CRUSHED BASALT!',
  'GOLDEN DUST!',
  'SMOOTH DESCENT!',
  'PURE GRIT!',
];

const BOULDER_TIER_NAMES = [
  'Basalt Stone',
  'Gilded Granite',
  'Sun-Forged Marble',
  'Astral Obsidian',
  'Olympian Gold',
];

export function getBoulderTierLabel(tier: number): string {
  const safeIdx = Math.max(0, Math.min(BOULDER_TIER_NAMES.length - 1, tier));
  if (tier >= BOULDER_TIER_NAMES.length) {
    return `Mythic Stone Mk.${tier + 1}`;
  }
  return BOULDER_TIER_NAMES[safeIdx];
}

export function getStanceLabel(stance: TapperStance): string {
  switch (stance) {
    case 'low_drive':
      return 'Low Drive';
    case 'high_lean':
      return 'High Lean';
    case 'steady_grip':
    default:
      return 'Steady Grip';
  }
}

export function nextTapperStance(current: TapperStance): TapperStance {
  if (current === 'steady_grip') return 'low_drive';
  if (current === 'low_drive') return 'high_lean';
  return 'steady_grip';
}

export function evaluateTimingBar(marker01: number): TimingQuality {
  // Green sweet spot sits cleanly in the center 0.36..0.64
  if (marker01 >= 0.36 && marker01 <= 0.64) return 'perfect';
  if (marker01 >= 0.22 && marker01 <= 0.78) return 'good';
  return 'early';
}

export function computeChargeLaunchMetrics(chargePower: number): ChargeLaunchMetrics {
  const clamped = Math.max(0, Math.min(1, Number.isFinite(chargePower) ? chargePower : 0));
  if (clamped <= 0) {
    return {
      chargePower: 0,
      betXi: 0,
      jackpotProbability: 0.002,
      jackpotOddsPct: 0.2,
      jackpotMultiplier: 20,
      potentialJackpotXi: 0,
    };
  }
  const betXi = Math.round((MIN_LAUNCH_BET_XI + clamped * 9.5) * 100) / 100;
  const jackpotProbability = Math.round((0.002 + clamped * 0.006) * 10000) / 10000;
  const jackpotOddsPct = Math.round(jackpotProbability * 10000) / 100;
  const jackpotMultiplier = Math.round(20 + clamped * 20);
  const potentialJackpotXi = Math.round(betXi * jackpotMultiplier * 100) / 100;
  return {
    chargePower: clamped,
    betXi,
    jackpotProbability,
    jackpotOddsPct,
    jackpotMultiplier,
    potentialJackpotXi,
  };
}

export function computeCashOutPayoutXi(
  progressRatio: number,
  potentialJackpotXi: number
): number {
  const clampedHeight = Math.max(0, Math.min(1.0, progressRatio));
  const safePotential = Number.isFinite(potentialJackpotXi)
    ? Math.max(0, potentialJackpotXi)
    : 0;
  return Math.round(clampedHeight * CASH_OUT_JACKPOT_SHARE * safePotential * 100) / 100;
}

export function resolveLaunchTierForRatio(peakRatio: number): {
  tierRatio: number;
  tierMultiplier: number;
  tierLabel: string;
} {
  if (peakRatio > 1.0) {
    return { tierRatio: 1.0, tierMultiplier: 0, tierLabel: 'OVER THE TOP! MOUNTAIN OF GOLD!' };
  }
  if (peakRatio >= 0.90) {
    return { tierRatio: 0.90, tierMultiplier: 2.0, tierLabel: '90% Apex Shard Tier (2.0×)' };
  }
  if (peakRatio > 0.85) {
    return { tierRatio: 0.85, tierMultiplier: 1.5, tierLabel: '85%+ Summit Ledge Tier (1.5×)' };
  }
  if (peakRatio >= 0.75) {
    return { tierRatio: 0.75, tierMultiplier: 1.15, tierLabel: '75% Altar Shrine Tier (1.15×)' };
  }
  if (peakRatio >= 0.50) {
    return { tierRatio: 0.50, tierMultiplier: 0.6, tierLabel: '50% Crystal Bell Tier (0.6×)' };
  }
  if (peakRatio >= 0.25) {
    return { tierRatio: 0.25, tierMultiplier: 0.25, tierLabel: '25% Base Ledge Tier (0.25×)' };
  }
  return { tierRatio: 0, tierMultiplier: 0.1, tierLabel: 'Clean Slide Bonus (0.1×)' };
}

export function rollChargedLaunchOutcome(
  chargePower: number,
  options: {
    randomFn?: () => number;
    forcedMode?: 'jackpot' | 'tease_99';
  } = {}
): ChargedLaunchOutcome {
  const randomFn = options.randomFn ?? Math.random;
  const effectiveCharge = Math.max(0.05, Math.min(1, chargePower));
  const metrics = computeChargeLaunchMetrics(effectiveCharge);

  const jackpotRoll = randomFn();
  if (options.forcedMode === 'jackpot' || jackpotRoll < metrics.jackpotProbability) {
    return {
      isJackpot: true,
      peakRatio: 1.06,
      tierRatio: 1.0,
      tierMultiplier: metrics.jackpotMultiplier,
      tierLabel: 'OVER THE TOP! MOUNTAIN OF GOLD!',
      betXi: metrics.betXi,
      payoutXi: metrics.potentialJackpotXi,
      potentialJackpotXi: metrics.potentialJackpotXi,
      jackpotProbability: metrics.jackpotProbability,
    };
  }

  if (options.forcedMode === 'tease_99') {
    const tier = resolveLaunchTierForRatio(SUMMIT_TEASE_RATIO);
    return {
      isJackpot: false,
      peakRatio: SUMMIT_TEASE_RATIO,
      tierRatio: tier.tierRatio,
      tierMultiplier: tier.tierMultiplier,
      tierLabel: tier.tierLabel,
      betXi: metrics.betXi,
      payoutXi: Math.round(metrics.betXi * tier.tierMultiplier * 100) / 100,
      potentialJackpotXi: metrics.potentialJackpotXi,
      jackpotProbability: metrics.jackpotProbability,
    };
  }

  const reachRoll = Math.max(0, Math.min(1, randomFn()));
  const baseReach = 0.08 + effectiveCharge * 0.16;
  const reachSpan = 0.50 + effectiveCharge * 0.26;
  const hillResistanceExp = 2.6 - effectiveCharge * 0.7;
  const rawPeak = baseReach + Math.pow(reachRoll, hillResistanceExp) * reachSpan;
  const peakRatio = Math.round(Math.min(0.99, Math.max(0.10, rawPeak)) * 1000) / 1000;
  const tier = resolveLaunchTierForRatio(peakRatio);
  const payoutXi = Math.round(metrics.betXi * tier.tierMultiplier * 100) / 100;

  return {
    isJackpot: false,
    peakRatio,
    tierRatio: tier.tierRatio,
    tierMultiplier: tier.tierMultiplier,
    tierLabel: tier.tierLabel,
    betXi: metrics.betXi,
    payoutXi,
    potentialJackpotXi: metrics.potentialJackpotXi,
    jackpotProbability: metrics.jackpotProbability,
  };
}

/**
 * Predetermines the fate of the entire run the instant pushing begins.
 * Rituals (chalk, stance, timing bar) never alter this outcome — pure Illusion of Control.
 */
export function createRunFate(
  randomFn: () => number = Math.random,
  forcedMode?: 'jackpot' | 'tease_99'
): RunFate {
  if (forcedMode === 'jackpot') {
    return { isJackpot: true, slipRatio: 1.05, seedRoll: 0.0005 };
  }
  if (forcedMode === 'tease_99') {
    return { isJackpot: false, slipRatio: SUMMIT_TEASE_RATIO, seedRoll: 0.25 };
  }

  const jackpotRoll = randomFn();
  if (jackpotRoll < JACKPOT_PROBABILITY) {
    return {
      isJackpot: true,
      slipRatio: 1.05,
      seedRoll: jackpotRoll,
    };
  }

  // Frequently tease at 99% (65% of runs), otherwise slip between 78% and 96%
  const teaseRoll = randomFn();
  const slipRatio =
    teaseRoll < 0.65
      ? SUMMIT_TEASE_RATIO
      : Math.round((0.78 + randomFn() * 0.18) * 100) / 100;

  return {
    isJackpot: false,
    slipRatio,
    seedRoll: jackpotRoll,
  };
}

export function createInitialTapperState(
  options: {
    grit?: number;
    boulderTier?: number;
    randomFn?: () => number;
    forcedMode?: 'jackpot' | 'tease_99';
  } = {}
): TapperRunState {
  const randomFn = options.randomFn ?? Math.random;
  return {
    phase: 'pushing',
    progressRatio: 0,
    peakRatio: 0,
    tapCount: 0,
    grit: options.grit ?? 0,
    boulderTier: options.boulderTier ?? 0,
    totalTumbles: 0,
    totalJackpots: 0,
    chalkRemaining: 0,
    stance: 'steady_grip',
    chargePower: 0,
    isCharging: false,
    isLaunched: false,
    activeBetXi: 0,
    activePotentialJackpotXi: 0,
    launchStartRatio: 0,
    launchPeakRatio: 0,
    launchElapsedSec: 0,
    launchDurationSec: LAUNCH_DURATION_SEC,
    launchIsJackpot: false,
    launchTierMultiplier: 0,
    launchTierLabel: '',
    launchPayoutXi: 0,
    teeterElapsedSec: 0,
    teeterDurationSec: TEETER_DURATION_SEC,
    tumbleStartRatio: 0,
    tumbleElapsedSec: 0,
    euphoriaElapsedSec: 0,
    craneElapsedSec: 0,
    brokenMarkers: [],
    oreNuggetsFound: 0,
    lastCallout: null,
    lastGritGain: 0,
    fate: createRunFate(randomFn, options.forcedMode),
  };
}

export function applyChargeTap(
  state: TapperRunState,
  options: {
    step?: number;
    timingBar01?: number;
  } = {}
): {
  nextState: TapperRunState;
  timingQuality: TimingQuality;
  deltaCharge: number;
} {
  const timingQuality = evaluateTimingBar(options.timingBar01 ?? 0.5);
  if (state.phase !== 'pushing') {
    return { nextState: state, timingQuality, deltaCharge: 0 };
  }
  const baseStep = options.step ?? (timingQuality === 'perfect' ? 0.16 : 0.12);
  const nextCharge = Math.min(1, Math.round((state.chargePower + baseStep) * 1000) / 1000);
  const deltaCharge = Math.max(0, nextCharge - state.chargePower);
  return {
    nextState: {
      ...state,
      chargePower: nextCharge,
      isCharging: true,
      tapCount: state.tapCount + 1,
      chalkRemaining: Math.max(0, state.chalkRemaining - 1),
      lastCallout:
        nextCharge >= 1
          ? 'MAX CHARGE! READY TO LAUNCH!'
          : timingQuality === 'perfect'
            ? 'PERFECT CHARGE!'
            : null,
    },
    timingQuality,
    deltaCharge,
  };
}

export function launchChargedBoulder(
  state: TapperRunState,
  options: {
    randomFn?: () => number;
    forcedMode?: 'jackpot' | 'tease_99';
    precomputedOutcome?: ChargedLaunchOutcome;
  } = {}
): {
  nextState: TapperRunState;
  outcome: ChargedLaunchOutcome;
} {
  const chargePower = Math.max(0.05, state.chargePower);
  const outcome =
    options.precomputedOutcome ??
    rollChargedLaunchOutcome(chargePower, {
      randomFn: options.randomFn,
      forcedMode: options.forcedMode,
    });

  if (state.phase !== 'pushing') {
    return { nextState: state, outcome };
  }

  return {
    nextState: {
      ...state,
      phase: 'launching',
      isCharging: false,
      isLaunched: true,
      chargePower: 0,
      activeBetXi: outcome.betXi,
      activePotentialJackpotXi: outcome.potentialJackpotXi,
      launchStartRatio: state.progressRatio,
      launchPeakRatio: outcome.peakRatio,
      launchElapsedSec: 0,
      launchDurationSec: LAUNCH_DURATION_SEC,
      launchIsJackpot: outcome.isJackpot,
      launchTierMultiplier: outcome.tierMultiplier,
      launchTierLabel: outcome.tierLabel,
      launchPayoutXi: outcome.payoutXi,
      teeterElapsedSec: 0,
      teeterDurationSec: HIGH_HOLD_TEETER_SEC,
      brokenMarkers: [],
      lastCallout: `LAUNCHED! (${outcome.betXi.toFixed(2)} Ξ STAKE)`,
    },
    outcome,
  };
}

export function canCashOutTapperRun(state: TapperRunState): boolean {
  return (
    state.progressRatio > CASH_OUT_MIN_RATIO &&
    (state.phase === 'pushing' || state.phase === 'teetering')
  );
}

export function clearChargePower(state: TapperRunState): TapperRunState {
  if (state.phase !== 'pushing' || state.chargePower === 0) return state;
  return {
    ...state,
    chargePower: 0,
    isCharging: false,
    lastCallout: 'CHARGE CLEARED',
  };
}

export function cashOutTapperRun(state: TapperRunState): {
  nextState: TapperRunState;
  payoutMultiplier: number;
  payoutXi: number;
  cashedOut: boolean;
} {
  if (!canCashOutTapperRun(state)) {
    return {
      nextState: state,
      payoutMultiplier: 0,
      payoutXi: 0,
      cashedOut: false,
    };
  }

  const potentialJackpot =
    state.activePotentialJackpotXi > 0 ? state.activePotentialJackpotXi : 50;
  const clampedHeight = Math.min(1.0, state.progressRatio);
  const payoutXi = computeCashOutPayoutXi(clampedHeight, potentialJackpot);
  const stakeBasis = state.activeBetXi > 0 ? state.activeBetXi : 1;
  const payoutMultiplier = Math.max(0.5, Math.round((payoutXi / stakeBasis) * 10) / 10);
  const gritGain = Math.max(10, Math.round(clampedHeight * 20));

  const fresh = createInitialTapperState({
    grit: state.grit + gritGain,
    boulderTier: state.boulderTier,
  });
  return {
    nextState: {
      ...fresh,
      totalTumbles: state.totalTumbles,
      totalJackpots: state.totalJackpots,
      lastGritGain: gritGain,
      lastCallout: `CASHED OUT AT ${Math.round(clampedHeight * 100)}%! +${payoutXi.toFixed(2)} Ξ`,
    },
    payoutMultiplier,
    payoutXi,
    cashedOut: true,
  };
}

export function applyChalkHands(state: TapperRunState): TapperRunState {
  return {
    ...state,
    chalkRemaining: 8,
    lastCallout: 'CHALKED GRIP!',
  };
}

export function applySwitchStance(state: TapperRunState): TapperRunState {
  const next = nextTapperStance(state.stance);
  return {
    ...state,
    stance: next,
    lastCallout: `${getStanceLabel(next).toUpperCase()}`,
  };
}

export function resolveTumbleCelebration(
  peakRatio: number,
  randomFn: () => number = Math.random
): { gritGain: number; label: string; callout: string } {
  const baseGrit = Math.max(6, Math.round(peakRatio * 14));
  const bonusGrit = Math.floor(randomFn() * 6);
  const gritGain = baseGrit + bonusGrit;
  const labelIdx = Math.floor(randomFn() * MICRO_CELEBRATION_LABELS.length);
  const label = MICRO_CELEBRATION_LABELS[labelIdx] ?? 'CLEAN SLIDE!';
  return {
    gritGain,
    label,
    callout: `+${gritGain} GRIT! · ${label}`,
  };
}

export function stepHeaveTap(
  state: TapperRunState,
  options: {
    timingBar01?: number;
    randomFn?: () => number;
  } = {}
): HeaveStepResult {
  const randomFn = options.randomFn ?? Math.random;
  const timingQuality = evaluateTimingBar(options.timingBar01 ?? 0.5);

  // During teetering, euphoria, or crane drop, ignore progress pushes without breaking state
  if (
    state.phase === 'teetering' ||
    state.phase === 'jackpot_euphoria' ||
    state.phase === 'crane_drop'
  ) {
    return {
      nextState: state,
      feedback: 'gravel',
      deltaRatio: 0,
      isSurge: false,
      timingQuality,
      runCompleted: false,
      completedOutcome: null,
    };
  }

  // Frictionless Reset: if still mid-tumble near the bottom (<25% left), snap straight to hands cleanly!
  let working = state;
  if (working.phase === 'tumbling') {
    if (working.tumbleElapsedSec < TUMBLE_DURATION_SEC * 0.65) {
      return {
        nextState: working,
        feedback: 'gravel',
        deltaRatio: 0,
        isSurge: false,
        timingQuality,
        runCompleted: false,
        completedOutcome: null,
      };
    }
    working = {
      ...working,
      phase: 'pushing',
      progressRatio: 0,
      peakRatio: 0,
      teeterElapsedSec: 0,
      tumbleElapsedSec: 0,
      fate: createRunFate(randomFn),
    };
  }

  // Hidden variable-ratio roll for momentum SURGE (+15% of the hill)
  const surgeRoll = randomFn();
  const canSurge = working.progressRatio < working.fate.slipRatio - 0.05;
  const isSurge = canSurge && surgeRoll < 0.14;

  // Normal taps give a steady, soothing ~1.8% - 2.8% inch forward; surges jump +15%
  const baseStep = 0.018 + randomFn() * 0.01;
  const rawDelta = isSurge ? 0.15 : baseStep;

  const targetCeiling = working.fate.isJackpot ? 1.03 : working.fate.slipRatio;
  const nextRatio = Math.min(targetCeiling, working.progressRatio + rawDelta);
  const deltaRatio = Math.max(0, nextRatio - working.progressRatio);
  const nextChalk = Math.max(0, working.chalkRemaining - 1);
  const nextTapCount = working.tapCount + 1;

  // Jackpot run tips over the top crest!
  if (working.fate.isJackpot && nextRatio >= 1.0) {
    const jackpotGrit = 50;
    return {
      nextState: {
        ...working,
        phase: 'jackpot_euphoria',
        progressRatio: 1.06,
        peakRatio: 1.0,
        tapCount: nextTapCount,
        chalkRemaining: nextChalk,
        grit: working.grit + jackpotGrit,
        totalJackpots: working.totalJackpots + 1,
        euphoriaElapsedSec: 0,
        craneElapsedSec: 0,
        lastGritGain: jackpotGrit,
        lastCallout: 'OVER THE TOP! GOLD MOUNTAIN JACKPOT!',
      },
      feedback: 'over_the_top',
      deltaRatio,
      isSurge: false,
      timingQuality,
      runCompleted: true,
      completedOutcome: 'jackpot',
    };
  }

  // Non-jackpot run hits predetermined slipRatio
  if (!working.fate.isJackpot && nextRatio >= working.fate.slipRatio - 0.0001) {
    // 99% Summit Tease triggers 2-second agonizing teeter at peak!
    if (working.fate.slipRatio >= 0.985) {
      return {
        nextState: {
          ...working,
          phase: 'teetering',
          progressRatio: SUMMIT_TEASE_RATIO,
          peakRatio: SUMMIT_TEASE_RATIO,
          tapCount: nextTapCount,
          chalkRemaining: nextChalk,
          teeterElapsedSec: 0,
          lastCallout: '99% · SUMMIT TEASE...',
        },
        feedback: 'tease_99',
        deltaRatio,
        isSurge: false,
        timingQuality,
        runCompleted: false,
        completedOutcome: null,
      };
    }

    // Immediate mid-hill slip -> Loss Disguised as Win tumble
    const celebration = resolveTumbleCelebration(nextRatio, randomFn);
    return {
      nextState: {
        ...working,
        phase: 'tumbling',
        progressRatio: nextRatio,
        peakRatio: nextRatio,
        tapCount: nextTapCount,
        chalkRemaining: nextChalk,
        grit: working.grit + celebration.gritGain,
        totalTumbles: working.totalTumbles + 1,
        tumbleStartRatio: nextRatio,
        tumbleElapsedSec: 0,
        lastGritGain: celebration.gritGain,
        lastCallout: celebration.callout,
      },
      feedback: 'tumble_win',
      deltaRatio,
      isSurge: false,
      timingQuality,
      runCompleted: true,
      completedOutcome: 'tumble',
    };
  }

  const newlyBroken = [...working.brokenMarkers];
  let milestoneHit: ElevationMilestone | null = null;
  for (const m of ELEVATION_MILESTONES) {
    if (nextRatio >= m.ratio && !newlyBroken.includes(m.ratio)) {
      newlyBroken.push(m.ratio);
      milestoneHit = m;
    }
  }

  const oreRoll = randomFn();
  const foundOre = oreRoll < 0.30;
  const nextOreCount = working.oreNuggetsFound + (foundOre ? 1 : 0);

  let feedback: TapperFeedbackKind = 'gravel';
  let callout: string | null = working.lastCallout;
  if (milestoneHit) {
    feedback = 'milestone_shatter';
    callout = `${milestoneHit.label} (+${milestoneHit.multiplier}×!)`;
  } else if (isSurge) {
    feedback = 'surge';
    callout = 'SURGE! +15%';
  } else if (foundOre) {
    feedback = 'ore_hit';
    callout = 'CRUSHED ORE NUGGET! +1× BET';
  } else if (timingQuality === 'perfect') {
    feedback = 'perfect_push';
    callout = 'PERFECT PUSH!';
  } else {
    callout = null;
  }

  return {
    nextState: {
      ...working,
      phase: 'pushing',
      progressRatio: nextRatio,
      peakRatio: Math.max(working.peakRatio, nextRatio),
      tapCount: nextTapCount,
      chalkRemaining: nextChalk,
      brokenMarkers: newlyBroken,
      oreNuggetsFound: nextOreCount,
      lastCallout: callout,
    },
    feedback,
    deltaRatio,
    isSurge,
    timingQuality,
    runCompleted: false,
    completedOutcome: null,
  };
}

export type TapperClockEvent =
  | 'none'
  | 'milestone_crossed'
  | 'launch_jackpot'
  | 'launch_landed_teeter'
  | 'launch_landed_tumble'
  | 'slip_started'
  | 'frictionless_reset'
  | 'crane_started'
  | 'crane_finished';

export function advanceTapperClock(
  state: TapperRunState,
  dtSec: number,
  options: {
    randomFn?: () => number;
    nextForcedMode?: 'jackpot' | 'tease_99';
  } = {}
): {
  nextState: TapperRunState;
  event: TapperClockEvent;
} {
  const randomFn = options.randomFn ?? Math.random;
  const safeDt = Math.max(0, Math.min(dtSec, 0.25));

  if (state.phase === 'launching') {
    const duration = Math.max(0.2, state.launchDurationSec || LAUNCH_DURATION_SEC);
    const nextLaunch = state.launchElapsedSec + safeDt;
    const t = Math.min(1, nextLaunch / duration);
    const eased = 1 - Math.pow(1 - t, 3);
    const nextRatio =
      state.launchStartRatio + (state.launchPeakRatio - state.launchStartRatio) * eased;

    const newlyBroken = [...state.brokenMarkers];
    let crossedMilestone = false;
    for (const m of ELEVATION_MILESTONES) {
      if (nextRatio >= m.ratio && !newlyBroken.includes(m.ratio)) {
        newlyBroken.push(m.ratio);
        crossedMilestone = true;
      }
    }

    if (nextLaunch >= duration) {
      if (state.launchIsJackpot) {
        const jackpotGrit = 50;
        return {
          nextState: {
            ...state,
            phase: 'jackpot_euphoria',
            progressRatio: Math.max(1.06, state.launchPeakRatio),
            peakRatio: 1.0,
            launchElapsedSec: duration,
            brokenMarkers: newlyBroken,
            grit: state.grit + jackpotGrit,
            totalJackpots: state.totalJackpots + 1,
            euphoriaElapsedSec: 0,
            craneElapsedSec: 0,
            lastGritGain: jackpotGrit,
            lastCallout: `OVER THE TOP! +${state.launchPayoutXi.toFixed(2)} Ξ JACKPOT!`,
          },
          event: 'launch_jackpot',
        };
      }

      if (state.launchPeakRatio > CASH_OUT_MIN_RATIO) {
        return {
          nextState: {
            ...state,
            phase: 'teetering',
            progressRatio: state.launchPeakRatio,
            peakRatio: state.launchPeakRatio,
            launchElapsedSec: duration,
            brokenMarkers: newlyBroken,
            teeterElapsedSec: 0,
            teeterDurationSec: state.teeterDurationSec || HIGH_HOLD_TEETER_SEC,
            lastCallout: `${Math.round(state.launchPeakRatio * 100)}% TEETER! CASH OUT NOW!`,
          },
          event: 'launch_landed_teeter',
        };
      }

      const celebration = resolveTumbleCelebration(state.launchPeakRatio, randomFn);
      const payoutNote =
        state.launchPayoutXi > 0
          ? `${state.launchTierLabel} · +${state.launchPayoutXi.toFixed(2)} Ξ`
          : celebration.callout;
      return {
        nextState: {
          ...state,
          phase: 'tumbling',
          progressRatio: state.launchPeakRatio,
          peakRatio: state.launchPeakRatio,
          launchElapsedSec: duration,
          brokenMarkers: newlyBroken,
          tumbleStartRatio: state.launchPeakRatio,
          tumbleElapsedSec: 0,
          grit: state.grit + celebration.gritGain,
          totalTumbles: state.totalTumbles + 1,
          lastGritGain: celebration.gritGain,
          lastCallout: payoutNote,
        },
        event: 'launch_landed_tumble',
      };
    }

    return {
      nextState: {
        ...state,
        progressRatio: nextRatio,
        peakRatio: Math.max(state.peakRatio, nextRatio),
        launchElapsedSec: nextLaunch,
        brokenMarkers: newlyBroken,
      },
      event: crossedMilestone ? 'milestone_crossed' : 'none',
    };
  }

  if (state.phase === 'teetering') {
    const teeterCap = state.teeterDurationSec || TEETER_DURATION_SEC;
    const nextTeeter = state.teeterElapsedSec + safeDt;
    if (nextTeeter >= teeterCap) {
      const celebration = resolveTumbleCelebration(state.peakRatio, randomFn);
      const callout =
        state.isLaunched && state.launchPayoutXi > 0
          ? `${state.launchTierLabel} · +${state.launchPayoutXi.toFixed(2)} Ξ`
          : celebration.callout;
      return {
        nextState: {
          ...state,
          phase: 'tumbling',
          teeterElapsedSec: teeterCap,
          tumbleStartRatio: state.progressRatio,
          tumbleElapsedSec: 0,
          grit: state.grit + celebration.gritGain,
          totalTumbles: state.totalTumbles + 1,
          lastGritGain: celebration.gritGain,
          lastCallout: callout,
        },
        event: 'slip_started',
      };
    }
    return {
      nextState: {
        ...state,
        teeterElapsedSec: nextTeeter,
      },
      event: 'none',
    };
  }

  if (state.phase === 'tumbling') {
    const nextTumble = state.tumbleElapsedSec + safeDt;
    const t = Math.min(1, nextTumble / TUMBLE_DURATION_SEC);
    // Accelerating roll down the hill right back into Sisyphus's hands
    const eased = t * t;
    const ratio = state.tumbleStartRatio * (1 - eased);

    if (nextTumble >= TUMBLE_DURATION_SEC) {
      return {
        nextState: {
          ...state,
          phase: 'pushing',
          progressRatio: 0,
          peakRatio: 0,
          isLaunched: false,
          activeBetXi: 0,
          activePotentialJackpotXi: 0,
          launchPayoutXi: 0,
          brokenMarkers: [],
          teeterElapsedSec: 0,
          teeterDurationSec: TEETER_DURATION_SEC,
          tumbleElapsedSec: 0,
          fate: createRunFate(randomFn, options.nextForcedMode),
        },
        event: 'frictionless_reset',
      };
    }

    return {
      nextState: {
        ...state,
        progressRatio: ratio,
        tumbleElapsedSec: nextTumble,
      },
      event: 'none',
    };
  }

  if (state.phase === 'jackpot_euphoria') {
    const nextEuphoria = state.euphoriaElapsedSec + safeDt;
    if (nextEuphoria >= EUPHORIA_DURATION_SEC) {
      return {
        nextState: {
          ...state,
          phase: 'crane_drop',
          progressRatio: 0,
          isLaunched: false,
          activeBetXi: 0,
          activePotentialJackpotXi: 0,
          launchPayoutXi: 0,
          brokenMarkers: [],
          euphoriaElapsedSec: EUPHORIA_DURATION_SEC,
          craneElapsedSec: 0,
          boulderTier: state.boulderTier + 1,
          lastCallout: `NEW BOULDER: ${getBoulderTierLabel(state.boulderTier + 1).toUpperCase()}!`,
        },
        event: 'crane_started',
      };
    }
    const rollT = Math.min(1, nextEuphoria / 1.6);
    const easedRoll = 1 - (1 - rollT) * (1 - rollT);
    const ratio = 1.06 + (1.25 - 1.06) * easedRoll;
    return {
      nextState: {
        ...state,
        progressRatio: ratio,
        euphoriaElapsedSec: nextEuphoria,
      },
      event: 'none',
    };
  }

  if (state.phase === 'crane_drop') {
    const nextCrane = state.craneElapsedSec + safeDt;
    if (nextCrane >= CRANE_DROP_DURATION_SEC) {
      return {
        nextState: {
          ...state,
          phase: 'pushing',
          progressRatio: 0,
          peakRatio: 0,
          isLaunched: false,
          activeBetXi: 0,
          activePotentialJackpotXi: 0,
          launchPayoutXi: 0,
          brokenMarkers: [],
          euphoriaElapsedSec: 0,
          craneElapsedSec: 0,
          teeterDurationSec: TEETER_DURATION_SEC,
          fate: createRunFate(randomFn, options.nextForcedMode),
        },
        event: 'crane_finished',
      };
    }
    return {
      nextState: {
        ...state,
        craneElapsedSec: nextCrane,
      },
      event: 'none',
    };
  }

  return { nextState: state, event: 'none' };
}
