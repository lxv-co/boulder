import { describe, expect, test } from 'bun:test';
import {
  CRANE_DROP_DURATION_SEC,
  EUPHORIA_DURATION_SEC,
  JACKPOT_PROBABILITY,
  SUMMIT_TEASE_RATIO,
  TEETER_DURATION_SEC,
  TUMBLE_DURATION_SEC,
  advanceTapperClock,
  applyChalkHands,
  applyChargeTap,
  applySwitchStance,
  canCashOutTapperRun,
  cashOutTapperRun,
  clearChargePower,
  computeCashOutPayoutXi,
  computeChargeLaunchMetrics,
  createInitialTapperState,
  createRunFate,
  evaluateTimingBar,
  launchChargedBoulder,
  resolveTumbleCelebration,
  rollChargedLaunchOutcome,
  stepHeaveTap,
} from '../../src/domain/tapper-run-engine';

describe('Tapper Run Engine (Psychological Loop & Predetermined RNG)', () => {
  test('createRunFate uses exact 1-in-500 jackpot threshold and frequent 99% summit tease', () => {
    const jackpotFate = createRunFate(() => 0.0019);
    expect(jackpotFate.isJackpot).toBe(true);
    expect(JACKPOT_PROBABILITY).toBeCloseTo(0.002, 6);

    let seq = [0.5, 0.2];
    const teaseFate = createRunFate(() => seq.shift() ?? 0.5);
    expect(teaseFate.isJackpot).toBe(false);
    expect(teaseFate.slipRatio).toBe(SUMMIT_TEASE_RATIO);

    seq = [0.5, 0.9, 0.5];
    const midSlipFate = createRunFate(() => seq.shift() ?? 0.5);
    expect(midSlipFate.isJackpot).toBe(false);
    expect(midSlipFate.slipRatio).toBeGreaterThanOrEqual(0.78);
    expect(midSlipFate.slipRatio).toBeLessThanOrEqual(0.96);
  });

  test('Illusion of Control: Chalk Hands, Switch Stance, and Timing Bar never alter predetermined run fate', () => {
    const initial = createInitialTapperState({ forcedMode: 'tease_99' });
    const afterChalk = applyChalkHands(initial);
    const afterStance = applySwitchStance(afterChalk);

    expect(afterChalk.chalkRemaining).toBe(8);
    expect(afterStance.stance).toBe('low_drive');
    expect(afterStance.fate).toEqual(initial.fate);
    expect(evaluateTimingBar(0.5)).toBe('perfect');

    const perfectStep = stepHeaveTap(afterStance, {
      timingBar01: 0.5,
      randomFn: () => 0.5,
    });
    expect(perfectStep.feedback).toBe('perfect_push');
    expect(perfectStep.nextState.fate).toEqual(initial.fate);
  });

  test('Variable Ratio SURGE lurches boulder forward by +15% of the hill', () => {
    const state = createInitialTapperState({ forcedMode: 'tease_99' });
    const result = stepHeaveTap(state, {
      timingBar01: 0.1,
      randomFn: () => 0.05, // < 0.14 triggers SURGE
    });

    expect(result.isSurge).toBe(true);
    expect(result.feedback).toBe('surge');
    expect(result.deltaRatio).toBeCloseTo(0.15, 5);
    expect(result.nextState.progressRatio).toBeCloseTo(0.15, 5);
    expect(result.nextState.lastCallout).toContain('SURGE');
  });

  test('99% Summit Tease holds teeter for 2s then tumbles with upbeat Grit micro-celebration and frictionless reset', () => {
    let state = createInitialTapperState({ forcedMode: 'tease_99' });
    state = { ...state, progressRatio: 0.985 };

    const teaseStep = stepHeaveTap(state, { randomFn: () => 0.5 });
    expect(teaseStep.feedback).toBe('tease_99');
    expect(teaseStep.nextState.phase).toBe('teetering');
    expect(teaseStep.nextState.progressRatio).toBe(0.99);

    const midTeeter = advanceTapperClock(teaseStep.nextState, 0.25);
    expect(midTeeter.nextState.phase).toBe('teetering');
    expect(midTeeter.event).toBe('none');

    // Step through remaining teeter duration (in clamped 0.25s slices)
    let cur = midTeeter.nextState;
    let slipEvent = 'none';
    for (let i = 0; i < Math.ceil(TEETER_DURATION_SEC / 0.25); i++) {
      const tick = advanceTapperClock(cur, 0.25, { randomFn: () => 0.4 });
      cur = tick.nextState;
      if (tick.event !== 'none') slipEvent = tick.event;
    }

    expect(slipEvent).toBe('slip_started');
    expect(cur.phase).toBe('tumbling');
    expect(cur.grit).toBeGreaterThan(0);
    expect(cur.lastCallout).toContain('GRIT!');
    expect(cur.totalTumbles).toBe(1);

    // Frictionless reset completes quickly in <1s without any game over pause
    let resetEvent = 'none';
    for (let i = 0; i < Math.ceil(TUMBLE_DURATION_SEC / 0.2) + 1; i++) {
      const tick = advanceTapperClock(cur, 0.2, { randomFn: () => 0.5 });
      cur = tick.nextState;
      if (tick.event !== 'none') resetEvent = tick.event;
    }

    expect(resetEvent).toBe('frictionless_reset');
    expect(cur.phase).toBe('pushing');
    expect(cur.progressRatio).toBe(0);
  });

  test('Over-the-top Jackpot triggers euphoria then crane drops shinier boulder tier', () => {
    let state = createInitialTapperState({ forcedMode: 'jackpot' });
    state = { ...state, progressRatio: 0.99 };

    const jackpotStep = stepHeaveTap(state, { randomFn: () => 0.5 });
    expect(jackpotStep.feedback).toBe('over_the_top');
    expect(jackpotStep.nextState.phase).toBe('jackpot_euphoria');
    expect(jackpotStep.nextState.totalJackpots).toBe(1);
    expect(jackpotStep.nextState.progressRatio).toBeGreaterThan(1);

    let cur = jackpotStep.nextState;
    for (let i = 0; i < Math.ceil(EUPHORIA_DURATION_SEC / 0.25) + 1; i++) {
      cur = advanceTapperClock(cur, 0.25).nextState;
    }
    expect(cur.phase).toBe('crane_drop');
    expect(cur.boulderTier).toBe(1);

    for (let i = 0; i < Math.ceil(CRANE_DROP_DURATION_SEC / 0.25) + 1; i++) {
      cur = advanceTapperClock(cur, 0.25).nextState;
    }
    expect(cur.phase).toBe('pushing');
    expect(cur.progressRatio).toBe(0);
    expect(cur.boulderTier).toBe(1);
  });

  test('resolveTumbleCelebration always awards positive Grit and celebratory phrasing', () => {
    const res = resolveTumbleCelebration(0.99, () => 0.1);
    expect(res.gritGain).toBeGreaterThanOrEqual(6);
    expect(res.callout).toContain(`+${res.gritGain} GRIT!`);
  });

  test('Charge Meter scales bet size, jackpot odds, and potential jackpot proportionally with rapid taps', () => {
    let state = createInitialTapperState();
    expect(state.chargePower).toBe(0);

    const tap1 = applyChargeTap(state, { timingBar01: 0.1 });
    state = tap1.nextState;
    expect(state.chargePower).toBeCloseTo(0.12, 3);
    expect(state.isCharging).toBe(true);

    const lowMetrics = computeChargeLaunchMetrics(state.chargePower);
    for (let i = 0; i < 8; i++) {
      state = applyChargeTap(state, { timingBar01: 0.5 }).nextState;
    }
    expect(state.chargePower).toBe(1);
    const maxMetrics = computeChargeLaunchMetrics(state.chargePower);

    expect(maxMetrics.betXi).toBeGreaterThan(lowMetrics.betXi);
    expect(maxMetrics.jackpotProbability).toBeGreaterThan(lowMetrics.jackpotProbability);
    expect(maxMetrics.potentialJackpotXi).toBeGreaterThan(lowMetrics.potentialJackpotXi);
  });

  test('launchChargedBoulder animates to >85% teeter hold and Cash Out is gated strictly above 85%', () => {
    let state = createInitialTapperState();
    // Disabled at 0% and 85% exactly
    expect(canCashOutTapperRun(state)).toBe(false);
    expect(canCashOutTapperRun({ ...state, progressRatio: 0.85 })).toBe(false);
    expect(cashOutTapperRun({ ...state, progressRatio: 0.85 }).cashedOut).toBe(false);

    // Charge to 100% and launch forced to 99% teeter
    for (let i = 0; i < 8; i++) {
      state = applyChargeTap(state, { timingBar01: 0.5 }).nextState;
    }
    const launched = launchChargedBoulder(state, { forcedMode: 'tease_99' });
    state = launched.nextState;
    expect(state.phase).toBe('launching');
    expect(state.chargePower).toBe(0);

    // Advance launch clock to reach peak (99%)
    let landedEvent = 'none';
    for (let i = 0; i < 6; i++) {
      const step = advanceTapperClock(state, 0.15);
      state = step.nextState;
      if (step.event !== 'none') landedEvent = step.event;
    }
    expect(landedEvent).toBe('launch_landed_teeter');
    expect(state.phase).toBe('teetering');
    expect(state.progressRatio).toBeGreaterThan(0.85);
    expect(canCashOutTapperRun(state)).toBe(true);

    // Cash Out banks percentage of potential jackpot and resets boulder to 0%
    const cashed = cashOutTapperRun(state);
    expect(cashed.cashedOut).toBe(true);
    expect(cashed.payoutXi).toBeGreaterThan(0);
    expect(cashed.nextState.progressRatio).toBe(0);
    expect(cashed.nextState.phase).toBe('pushing');
    expect(cashed.nextState.chargePower).toBe(0);
  });

  test('launchChargedBoulder forced jackpot transitions into jackpot_euphoria over crest', () => {
    let state = createInitialTapperState();
    state = applyChargeTap(state).nextState;
    const launched = launchChargedBoulder(state, { forcedMode: 'jackpot' });
    state = launched.nextState;

    let jackpotEvent = 'none';
    for (let i = 0; i < 6; i++) {
      const step = advanceTapperClock(state, 0.15);
      state = step.nextState;
      if (step.event === 'launch_jackpot') jackpotEvent = step.event;
    }
    expect(jackpotEvent).toBe('launch_jackpot');
    expect(state.phase).toBe('jackpot_euphoria');
    expect(state.totalJackpots).toBe(1);
    expect(state.progressRatio).toBeGreaterThan(1);
  });

  test('clearChargePower resets charge without launching and cashOutTapperRun matches computeCashOutPayoutXi', () => {
    let state = createInitialTapperState();
    state = applyChargeTap(state, { timingBar01: 0.5 }).nextState;
    expect(state.chargePower).toBeGreaterThan(0);

    const cleared = clearChargePower(state);
    expect(cleared.chargePower).toBe(0);
    expect(cleared.isCharging).toBe(false);

    // Deterministic mid-hill roll stays below 85% while high roll enters >85% teeter window
    const midOutcome = rollChargedLaunchOutcome(1.0, { randomFn: () => 0.5 });
    expect(midOutcome.isJackpot).toBe(false);
    expect(midOutcome.peakRatio).toBeLessThan(0.85);

    const highSeq = [0.9, 0.96];
    const highOutcome = rollChargedLaunchOutcome(1.0, {
      randomFn: () => highSeq.shift() ?? 0.96,
    });
    expect(highOutcome.isJackpot).toBe(false);
    expect(highOutcome.peakRatio).toBeGreaterThan(0.85);

    const teeterState = {
      ...createInitialTapperState(),
      phase: 'teetering' as const,
      progressRatio: 0.95,
      activeBetXi: 10,
      activePotentialJackpotXi: 400,
    };
    const cashed = cashOutTapperRun(teeterState);
    expect(cashed.cashedOut).toBe(true);
    expect(cashed.payoutXi).toBe(computeCashOutPayoutXi(0.95, 400));
    expect(cashed.payoutXi).toBeLessThan(400);
  });
});
