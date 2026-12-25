import { beforeEach, describe, expect, test } from 'bun:test';
import { BoulderAscentSession } from '../../src/domain/models/boulder-ascent-session';
import {
  Altitude,
  KlepsydraEntropy,
  TributeAmount,
} from '../../src/domain/models/value-objects';

describe('BoulderAscentSession Aggregate Invariants', () => {
  let idCounter: number;
  const mockIdFactory = (): string => `evt-${++idCounter}`;
  // 0xa1b2c3d4 % 10000 = 7316 >= 4500 -> Reprieve
  const reprieveEntropy = new KlepsydraEntropy(
    'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90'
  );
  // 0x00000500 % 10000 = 1280 < 4500 -> Slip
  const slipEntropy = new KlepsydraEntropy(
    '00000500e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90'
  );

  beforeEach(() => {
    idCounter = 0;
  });

  test('initialization sets altitude to zero and stages Outbox message', () => {
    const session = BoulderAscentSession.initialize(
      mockIdFactory,
      '00000000-0000-4000-8000-000000000001',
      'pilgrim-42',
      5_000_000n
    );

    expect(session.altitude.millimeters).toBe(0n);
    expect(session.tributeBalance.microXi).toBe(5_000_000n);
    expect(session.phase).toBe('IDLE');

    const events = session.getUncommittedEvents();
    expect(events.length).toBe(1);
    expect(events[0].eventType).toBe('AscentSessionInitialized');

    const outbox = session.getOutboxBuffer();
    expect(outbox.length).toBe(1);
    expect(outbox[0].aggregateType).toBe('BoulderAscentSession');
  });

  test('pushing without positive tribute throws invariant error', () => {
    const session = BoulderAscentSession.initialize(
      mockIdFactory,
      '00000000-0000-4000-8000-000000000001',
      'pilgrim-42',
      5_000_000n
    );

    expect(() => {
      session.pushBoulder(mockIdFactory, new TributeAmount(0n), reprieveEntropy);
    }).toThrow(/Violation: Sisyphus cannot push without offering positive tribute/);
  });

  test('pushing with tribute greater than balance throws invariant error', () => {
    const session = BoulderAscentSession.initialize(
      mockIdFactory,
      '00000000-0000-4000-8000-000000000001',
      'pilgrim-42',
      1_000_000n
    );

    expect(() => {
      session.pushBoulder(mockIdFactory, new TributeAmount(2_000_000n), reprieveEntropy);
    }).toThrow(/Violation: Insufficient tribute balance/);
  });

  test('deterministic reprieve increases altitude and confers 1.5x boon', () => {
    const session = BoulderAscentSession.initialize(
      mockIdFactory,
      '00000000-0000-4000-8000-000000000001',
      'pilgrim-42',
      10_000_000n
    );

    session.pushBoulder(mockIdFactory, new TributeAmount(2_000_000n), reprieveEntropy);

    expect(session.phase).toBe('REPRIEVE_CONFERRED');
    expect(session.altitude.millimeters).toBe(70_000n); // 50_000 + 2_000_000 / 100
    expect(session.tributeBalance.microXi).toBe(11_000_000n); // 10 - 2 + 3
  });

  test('deterministic slip drops altitude by 25% without going negative and forfeits tribute', () => {
    const session = BoulderAscentSession.rehydrate({
      sessionId: '00000000-0000-4000-8000-000000000001',
      pilgrimId: 'pilgrim-42',
      altitudeMm: '200000',
      balanceMicroXi: '10000000',
      phase: 'REPRIEVE_CONFERRED',
      pushCount: 2,
    });

    session.pushBoulder(mockIdFactory, new TributeAmount(2_000_000n), slipEntropy);

    expect(session.phase).toBe('SLIP_OCCURRED');
    expect(session.altitude.millimeters).toBe(150_000n);
    expect(session.tributeBalance.microXi).toBe(8_000_000n);
  });

  test('compensating push restores prior snapshot state and refunds tribute', () => {
    const session = BoulderAscentSession.initialize(
      mockIdFactory,
      '00000000-0000-4000-8000-000000000001',
      'pilgrim-42',
      10_000_000n
    );

    const tributeToPush = new TributeAmount(2_000_000n);
    session.pushBoulder(mockIdFactory, tributeToPush, reprieveEntropy);
    expect(session.pushCount).toBe(1);

    session.compensatePush(mockIdFactory, 'idemp-001', 'Simulated downstream crash');

    expect(session.pushCount).toBe(0);
    expect(session.tributeBalance.microXi).toBe(10_000_000n);
    expect(session.altitude.millimeters).toBe(0n);

    const events = session.getUncommittedEvents();
    const lastEvent = events[events.length - 1];
    expect(lastEvent.eventType).toBe('PushCompensated');
  });

  test('reaching summit forces eternal recurrence on next push', () => {
    const summitSession = BoulderAscentSession.rehydrate({
      sessionId: '00000000-0000-4000-8000-000000000001',
      pilgrimId: 'pilgrim-42',
      altitudeMm: String(Altitude.SUMMIT_MILLIMETERS),
      balanceMicroXi: '50000000',
      phase: 'SUMMIT_REACHED',
      pushCount: 12,
    });

    expect(summitSession.phase).toBe('SUMMIT_REACHED');

    summitSession.pushBoulder(mockIdFactory, new TributeAmount(1_000_000n), reprieveEntropy);

    expect(summitSession.phase).toBe('ETERNAL_RECURRENCE_RESET');
    expect(summitSession.altitude.millimeters).toBe(0n);
  });

  test('bold (2.5x) and hubris (4x) stances scale reward payouts and consecutive streak bonuses', () => {
    // 0xffffffff % 10000 = 7295 < 7400 (hubris threshold at 0 alt), so let's craft an entropy >= 7400
    // 0x0000270f % 10000 = 9999 -> guaranteed reprieve even on hubris!
    const highRollEntropy = new KlepsydraEntropy(
      '0000270fe5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90'
    );

    const boldSession = BoulderAscentSession.initialize(
      mockIdFactory,
      '00000000-0000-4000-8000-000000000002',
      'pilgrim-bold',
      10_000_000n
    );
    boldSession.pushBoulder(mockIdFactory, new TributeAmount(2_000_000n), highRollEntropy, 'bold');
    // 10 - 2 + (2 * 2.5) = 13 Xi
    expect(boldSession.tributeBalance.microXi).toBe(13_000_000n);
    expect(boldSession.streakCount).toBe(1);

    // Second consecutive reprieve adds +0.15x hot-hand streak bonus -> 2.65x on 2 Xi = 5.3 Xi return
    boldSession.pushBoulder(mockIdFactory, new TributeAmount(2_000_000n), highRollEntropy, 'bold');
    expect(boldSession.tributeBalance.microXi).toBe(16_300_000n);
    expect(boldSession.streakCount).toBe(2);

    const hubrisSession = BoulderAscentSession.initialize(
      mockIdFactory,
      '00000000-0000-4000-8000-000000000003',
      'pilgrim-hubris',
      10_000_000n
    );
    hubrisSession.pushBoulder(mockIdFactory, new TributeAmount(2_000_000n), highRollEntropy, 'hubris');
    // 10 - 2 + (2 * 4.0) = 16 Xi
    expect(hubrisSession.tributeBalance.microXi).toBe(16_000_000n);
  });

  test('side-wagers resolve Double or Nothing (2x) and Fate Dice (5x) with Saga compensation', () => {
    // 0x0000270f % 10000 = 9999 -> wins both 5200 and 8200 thresholds
    const winEntropy = new KlepsydraEntropy(
      '0000270fe5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90'
    );
    const session = BoulderAscentSession.initialize(
      mockIdFactory,
      '00000000-0000-4000-8000-000000000004',
      'pilgrim-gambler',
      10_000_000n
    );

    session.wagerSideBet(mockIdFactory, new TributeAmount(2_000_000n), winEntropy, 'double_or_nothing');
    expect(session.tributeBalance.microXi).toBe(12_000_000n);

    session.wagerSideBet(mockIdFactory, new TributeAmount(2_000_000n), winEntropy, 'fate_dice');
    expect(session.tributeBalance.microXi).toBe(20_000_000n);

    // Lose next bet and verify Saga compensation restores 20 Xi
    session.wagerSideBet(mockIdFactory, new TributeAmount(5_000_000n), slipEntropy, 'fate_dice');
    expect(session.tributeBalance.microXi).toBe(15_000_000n);

    session.compensatePush(mockIdFactory, 'gamble-key-001', 'Undo cold dice');
    expect(session.tributeBalance.microXi).toBe(20_000_000n);
  });

  test('Fate Reels resolve Triple Sun Jackpot (2x climb, +0.50x), Twin Obol Surge, and Slip combos deterministically', () => {
    // slice(8, 12) = '0063' -> 99 % 100 = 99 (>= 88 -> Triple Sun Jackpot)
    const tripleSunEntropy = new KlepsydraEntropy(
      '0000270f00630718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90'
    );
    const sunSession = BoulderAscentSession.initialize(
      mockIdFactory,
      '00000000-0000-4000-8000-000000000005',
      'pilgrim-sun',
      10_000_000n
    );
    sunSession.pushBoulder(mockIdFactory, new TributeAmount(2_000_000n), tripleSunEntropy, 'steady');
    const sunRes = sunSession.getLastResolution();
    expect(sunRes?.reels).toEqual(['SUN', 'SUN', 'SUN']);
    expect(sunRes?.reelOutcomeLabel).toBe('Triple Sun Jackpot');
    // Steady base (50_000 + 20_000 = 70_000) * 2 = 140_000 mm
    expect(sunSession.altitude.millimeters).toBe(140_000n);
    // Steady 1.5x + 0.50x Triple Sun bonus = 2.0x -> 10 - 2 + 4 = 12 Xi
    expect(sunSession.tributeBalance.microXi).toBe(12_000_000n);

    // slice(8, 12) = '004a' -> 74 % 100 = 74 (>= 74 -> Twin Obol Surge)
    const twinObolEntropy = new KlepsydraEntropy(
      '0000270f004a0718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90'
    );
    const obolSession = BoulderAscentSession.initialize(
      mockIdFactory,
      '00000000-0000-4000-8000-000000000006',
      'pilgrim-obol',
      10_000_000n
    );
    obolSession.pushBoulder(mockIdFactory, new TributeAmount(2_000_000n), twinObolEntropy, 'steady');
    const obolRes = obolSession.getLastResolution();
    expect(obolRes?.reels).toEqual(['OBOL', 'OBOL', 'SUN']);
    expect(obolRes?.reelOutcomeLabel).toBe('Twin Obol Surge');
    // 70_000 * 1.35 = 94_500 mm
    expect(obolSession.altitude.millimeters).toBe(94_500n);
    // 1.5x + 0.25x Twin Obol bonus = 1.75x -> 10 - 2 + 3.5 = 11.5 Xi
    expect(obolSession.tributeBalance.microXi).toBe(11_500_000n);

    // Slip entropy with subRoll = 70 ('e5f6' % 100 = 70) -> Abyssal Bust (3x)
    const slipBustSession = BoulderAscentSession.rehydrate({
      sessionId: '00000000-0000-4000-8000-000000000007',
      pilgrimId: 'pilgrim-bust',
      altitudeMm: '100000',
      balanceMicroXi: '10000000',
      phase: 'REPRIEVE_CONFERRED',
      pushCount: 1,
    });
    slipBustSession.pushBoulder(mockIdFactory, new TributeAmount(1_000_000n), slipEntropy, 'steady');
    const slipRes = slipBustSession.getLastResolution();
    expect(slipRes?.reels).toEqual(['CRACK', 'CRACK', 'CRACK']);
    expect(slipRes?.reelOutcomeLabel).toBe('Abyssal Bust (3×)');
  });
});
