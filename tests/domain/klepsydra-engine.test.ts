import { describe, expect, test } from 'bun:test';
import {
  SUMMIT_ALTITUDE_MM,
  calculateReprieveProbability,
  createInitialBoulderPosition,
  transitionBoulderPosition,
} from '../../src/domain/klepsydra-engine';

describe('Klepsydra Engine Probability & Boulder Position State Transitions', () => {
  test('calculates bounded reprieve vs slip probability from Ξ tribute, stance, and slope altitude', () => {
    const lowSteady = calculateReprieveProbability(1, { stance: 'steady', altitudeRatio: 0 });
    const highSteady = calculateReprieveProbability(15, { stance: 'steady', altitudeRatio: 0 });
    const summitDrag = calculateReprieveProbability(1, { stance: 'steady', altitudeRatio: 0.9 });
    const bold = calculateReprieveProbability(2, { stance: 'bold', altitudeRatio: 0 });
    const hubris = calculateReprieveProbability(2, { stance: 'hubris', altitudeRatio: 0 });

    expect(lowSteady.reprieveProbability + lowSteady.slipProbability).toBeCloseTo(1, 4);
    expect(highSteady.reprieveProbability).toBeLessThan(lowSteady.reprieveProbability);
    expect(summitDrag.reprieveProbability).toBeLessThan(lowSteady.reprieveProbability);
    expect(bold.reprieveProbability).toBeLessThan(lowSteady.reprieveProbability);
    expect(hubris.reprieveProbability).toBeLessThan(bold.reprieveProbability);
  });

  test('transitions boulder position upward on reprieve and backward on slip without negative altitude', () => {
    const start = createInitialBoulderPosition();
    expect(start.altitudeMm).toBe(0);
    expect(start.phase).toBe('IDLE');

    const climbed = transitionBoulderPosition(start, 3, {
      stance: 'steady',
      randomFn: () => 0.05,
    });
    expect(climbed.evaluation.outcome).toBe('reprieve');
    expect(climbed.nextPosition.phase).toBe('REPRIEVE_CONFERRED');
    expect(climbed.nextPosition.altitudeMm).toBe(80_000); // 50_000 + 3*10_000
    expect(climbed.altitudeDeltaMm).toBe(80_000);
    expect(climbed.nextPosition.streakCount).toBe(1);

    const slipped = transitionBoulderPosition(climbed.nextPosition, 2, {
      stance: 'steady',
      randomFn: () => 0.95,
    });
    expect(slipped.evaluation.outcome).toBe('slip');
    expect(slipped.nextPosition.phase).toBe('SLIP_OCCURRED');
    expect(slipped.nextPosition.altitudeMm).toBe(60_000); // 80_000 - 25%
    expect(slipped.altitudeDeltaMm).toBe(-20_000);
    expect(slipped.nextPosition.streakCount).toBe(0);

    // Slipping from base altitude clamps cleanly at 0
    const baseSlip = transitionBoulderPosition(start, 1, {
      stance: 'hubris',
      randomFn: () => 0.99,
    });
    expect(baseSlip.nextPosition.altitudeMm).toBe(0);
  });

  test('reaches SUMMIT_REACHED at 1,000,000 mm and triggers Eternal Recurrence on next push', () => {
    const nearSummit = {
      altitudeMm: 950_000,
      progressRatio: 0.95,
      phase: 'REPRIEVE_CONFERRED' as const,
      streakCount: 2,
    };

    const summitTransition = transitionBoulderPosition(nearSummit, 5, {
      stance: 'bold',
      randomFn: () => 0.01,
    });
    expect(summitTransition.nextPosition.altitudeMm).toBe(SUMMIT_ALTITUDE_MM);
    expect(summitTransition.nextPosition.progressRatio).toBe(1);
    expect(summitTransition.nextPosition.phase).toBe('SUMMIT_REACHED');

    const resetTransition = transitionBoulderPosition(summitTransition.nextPosition, 1, {
      stance: 'steady',
    });
    expect(resetTransition.nextPosition.altitudeMm).toBe(0);
    expect(resetTransition.nextPosition.progressRatio).toBe(0);
    expect(resetTransition.nextPosition.phase).toBe('ETERNAL_RECURRENCE_RESET');
    expect(resetTransition.altitudeDeltaMm).toBe(-SUMMIT_ALTITUDE_MM);
  });
});
