import { isPlatformBrowser } from '@angular/common';
import { HttpClient, HttpErrorResponse, HttpHeaders } from '@angular/common/http';
import {
  Injectable,
  PLATFORM_ID,
  computed,
  effect,
  inject,
  signal,
} from '@angular/core';
import { firstValueFrom } from 'rxjs';
import {
  ChargedLaunchOutcome,
  HIGH_HOLD_TEETER_SEC,
  MIN_LAUNCH_BET_XI,
  TapperRunState,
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
  launchChargedBoulder,
  stepHeaveTap,
} from '../../domain/tapper-run-engine';
import { SoundEngine } from '../audio/sound-engine';
import { CameraPreset } from '../three/ascent-scene';
import { AppwriteAuth } from './appwrite-auth';

export interface ExecutionFrameDto {
  stepIndex: number;
  persona: string;
  toolAction: string;
  inputPayload: Record<string, unknown>;
  outputResult: Record<string, unknown>;
  costCredits: number;
  previousDnaHash: string;
  dnaHash: string;
  timestamp: string;
}

export interface OutboxMessageDto {
  messageId: string;
  aggregateType: string;
  aggregateId: string;
  eventType: string;
  payload: string;
  stagedAt: string;
  publishedAt: string | null;
}

export type WagerStance = 'steady' | 'bold' | 'hubris';
export type GambleMode = 'double_or_nothing' | 'fate_dice';
export type ReelSymbol = 'SUN' | 'BOULDER' | 'OBOL' | 'WATER' | 'CRACK';

export interface SessionStateDto {
  session_id: string;
  pilgrim_id: string;
  altitude_mm: number;
  tribute_balance_micro_xi: number;
  phase: string;
  push_count: number;
  streak_count: number;
  dna_hash: string;
  aegis_valid: boolean;
  can_compensate: boolean;
  last_push_idempotency_key: string | null;
  resolution: {
    isReprieve: boolean;
    stance: WagerStance;
    wagerMode?: GambleMode;
    reels?: [ReelSymbol, ReelSymbol, ReelSymbol];
    reelOutcomeLabel?: string;
    multiplierHundredths: number;
    streakCount: number;
    rollBasisPoints: number;
    thresholdBasisPoints: number;
    altitudeDeltaMm: string;
    netBalanceDeltaMicroXi: string;
  } | null;
  execution_frames: ExecutionFrameDto[];
  outbox_events: OutboxMessageDto[];
}

interface BeepApiResponse {
  action: string;
  reply: string;
  session: SessionStateDto | null;
  ui_hint: {
    openAegis?: boolean;
    cameraPreset?: CameraPreset | null;
    toggleDock?: boolean;
  } | null;
}

export interface LeaderboardEntryDto {
  rank: number;
  userId: string;
  displayName?: string | null;
  credits: number;
  totalPushes: number;
  reprieveCount: number;
  updatedAt: string;
}

export interface PushHistoryEntryDto {
  id: number;
  userId: string;
  tributeAmount: number;
  outcome: 'reprieve' | 'slip';
  creditDelta: number;
  balanceAfter: number;
  reprieveProbability: number;
  stance?: WagerStance;
  altitudeBeforeMm?: number;
  altitudeAfterMm?: number;
  phaseAfter?: string;
  reflection?: string;
  createdAt: string;
}

const STORAGE_SESSION_KEY = 'sisyphus_active_session_id';

@Injectable({
  providedIn: 'root',
})
export class AscentApi {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AppwriteAuth);
  private readonly platformId = inject(PLATFORM_ID);
  private readonly isBrowser = isPlatformBrowser(this.platformId);
  private readonly sound = new SoundEngine();
  private lastSyncedAuthUserId: string | null = null;

  public readonly appState = signal<'title' | 'playing'>('title');
  public readonly session = signal<SessionStateDto | null>(null);
  public readonly isBusy = signal<boolean>(false);
  public readonly errorMessage = signal<string | null>(null);
  public readonly beepReply = signal<string | null>(null);
  public readonly replayStepIndex = signal<number | null>(null);
  public readonly cameraPreset = signal<CameraPreset>('follow');
  public readonly dockCollapsed = signal<boolean>(false);
  public readonly aegisOpen = signal<boolean>(false);
  public readonly muted = signal<boolean>(false);
  public readonly leaderboard = signal<LeaderboardEntryDto[]>([]);
  public readonly leaderboardLoading = signal<boolean>(false);
  public readonly pushHistory = signal<PushHistoryEntryDto[]>([]);
  public readonly selectedStance = signal<WagerStance>('steady');
  public readonly reels = signal<[ReelSymbol, ReelSymbol, ReelSymbol]>([
    'BOULDER',
    'SUN',
    'WATER',
  ]);
  public readonly reelLocks = signal<[boolean, boolean, boolean]>([true, true, true]);
  public readonly reelSpinning = signal<boolean>(false);
  public readonly reelOutcomeLabel = signal<string>('Ready to spin');
  public readonly wagerFlash = signal<{
    seq: number;
    won: boolean;
    highStakes: boolean;
  } | null>(null);
  private wagerFlashCounter = 0;

  // Hypnotic Boulder Tapper & Charge-Launch state
  public readonly tapperState = signal<TapperRunState>(createInitialTapperState());
  public readonly chargeMetrics = computed(() =>
    computeChargeLaunchMetrics(this.tapperState().chargePower)
  );
  public readonly canCashOut = computed(() =>
    canCashOutTapperRun(this.tapperState())
  );
  public readonly cashOutPreviewXi = computed(() => {
    const state = this.tapperState();
    const potential =
      state.activePotentialJackpotXi > 0 ? state.activePotentialJackpotXi : 50;
    return computeCashOutPayoutXi(state.progressRatio, potential);
  });
  public readonly teeterSecondsLeft = computed(() => {
    const state = this.tapperState();
    if (state.phase !== 'teetering') return 0;
    const cap = state.teeterDurationSec || HIGH_HOLD_TEETER_SEC;
    return Math.max(0, cap - state.teeterElapsedSec);
  });
  public readonly heaveSeq = signal<number>(0);
  public readonly heaveSurge = signal<boolean>(false);
  public readonly chalkSeq = signal<number>(0);
  public readonly microBanner = signal<{
    seq: number;
    text: string;
    tone: 'surge' | 'perfect' | 'tease' | 'grit' | 'jackpot' | 'ritual';
  } | null>(null);
  public readonly blindingFlashActive = signal<boolean>(false);
  private flashClearTimer: ReturnType<typeof setTimeout> | null = null;
  private bannerSeq = 0;
  private bannerClearTimer: ReturnType<typeof setTimeout> | null = null;
  private timingMarker01 = 0.5;
  private timingPhase = 0;
  private timingMarkerEl: HTMLElement | null = null;
  private lastLoopMs = 0;
  private lastUiSyncMs = 0;
  private liveTapperState: TapperRunState = this.tapperState();
  private seedMode: 'jackpot' | 'tease_99' | undefined;
  private pendingLaunchFinalBalance: number | null = null;

  public readonly displayedState = computed(() => {
    const current = this.session();
    const replayIdx = this.replayStepIndex();
    if (!current) return null;

    if (replayIdx !== null) {
      const frame = current.execution_frames[replayIdx];
      if (frame) {
        const snap = frame.outputResult as {
          altitudeMm?: string;
          balanceMicroXi?: string;
          phase?: string;
          pushCount?: number;
          streakCount?: number;
        };
        return {
          altitudeMm: Number(snap.altitudeMm ?? 0),
          balanceMicroXi: Number(snap.balanceMicroXi ?? 0),
          phase: String(snap.phase ?? current.phase),
          pushCount: Number(snap.pushCount ?? current.push_count),
          streakCount: Number(snap.streakCount ?? current.streak_count ?? 0),
          isReplay: true,
        };
      }
    }

    return {
      altitudeMm: current.altitude_mm,
      balanceMicroXi: current.tribute_balance_micro_xi,
      phase: current.phase,
      pushCount: current.push_count,
      streakCount: current.streak_count ?? 0,
      isReplay: false,
    };
  });

  public readonly totalCostCredits = computed(() => {
    const current = this.session();
    if (!current) return 0;
    return current.execution_frames.reduce((sum, f) => sum + f.costCredits, 0);
  });

  public readonly treasuryXi = computed(() => {
    const micro = this.displayedState()?.balanceMicroXi ?? 25_000_000;
    return Math.round((micro / 1_000_000) * 100) / 100;
  });

  public readonly canAffordCharge = computed(() => {
    const charge = this.tapperState().chargePower;
    if (charge <= 0) return this.treasuryXi() >= MIN_LAUNCH_BET_XI;
    return this.chargeMetrics().betXi <= this.treasuryXi() + 0.001;
  });

  constructor() {
    if (this.isBrowser) {
      const params = new URLSearchParams(window.location.search);
      const autostart = params.get('autostart') === '1';
      const seed = params.get('seed');
      if (seed === 'jackpot' || seed === 'tease_99') {
        this.seedMode = seed;
        const seeded = createInitialTapperState({ forcedMode: seed });
        this.liveTapperState = seeded;
        this.tapperState.set(seeded);
      }
      this.appState.set(autostart ? 'playing' : 'title');
      document.body.dataset['state'] = this.appState();
      void this.bootstrapSession();
      this.startTapperLoop();

      effect(() => {
        const authUser = this.auth.user();
        const jwt = this.auth.jwtToken();
        if (authUser && jwt && authUser.userId !== this.lastSyncedAuthUserId) {
          this.lastSyncedAuthUserId = authUser.userId;
          void this.syncAuthenticatedUser();
        } else if (!authUser && this.lastSyncedAuthUserId !== null) {
          this.lastSyncedAuthUserId = null;
          window.localStorage.removeItem(STORAGE_SESSION_KEY);
          void this.createNewSession(25);
        }
      });
    }
  }

  private buildHeaders(extra: Record<string, string> = {}): HttpHeaders {
    const token = this.auth.jwtToken();
    const record: Record<string, string> = { ...extra };
    if (token) {
      record['Authorization'] = `Bearer ${token}`;
    }
    return new HttpHeaders(record);
  }

  public async syncAuthenticatedUser(): Promise<void> {
    if (!this.isBrowser || !this.auth.jwtToken()) return;
    try {
      const res = await firstValueFrom(
        this.http.post<{
          user: { userId: string; name: string; email: string };
          history: PushHistoryEntryDto[];
          session: SessionStateDto | null;
        }>('/v1/auth/sync', {}, { headers: this.buildHeaders() })
      );
      if (res.session) {
        this.session.set(res.session);
        window.localStorage.setItem(STORAGE_SESSION_KEY, res.session.session_id);
      }
      this.pushHistory.set(res.history ?? []);
      this.beepReply.set(`Signed in as ${res.user.name}. Treasury linked via Appwrite & libSQL.`);
      if (this.aegisOpen()) void this.loadLeaderboard();
    } catch (err) {
      this.handleHttpError(err);
    }
  }

  public registerTimingMarkerEl(el: HTMLElement | null): void {
    this.timingMarkerEl = el;
    if (el) {
      el.style.left = `${(this.timingMarker01 * 100).toFixed(1)}%`;
    }
  }

  private startTapperLoop(): void {
    if (!this.isBrowser) return;
    this.lastLoopMs = performance.now();
    this.lastUiSyncMs = this.lastLoopMs;
    let lastPhaseClockMs = this.lastLoopMs;

    const advancePhaseClock = () => {
      const now = performance.now();
      const dt = Math.min(0.25, Math.max(0.001, (now - lastPhaseClockMs) / 1000));
      lastPhaseClockMs = now;

      if (this.appState() !== 'playing') return;
      const cur = this.liveTapperState;
      if (cur.phase === 'pushing') return;

      const advanced = advanceTapperClock(cur, dt, {
        nextForcedMode: this.seedMode,
      });
      this.liveTapperState = advanced.nextState;

      const phaseChanged = advanced.nextState.phase !== cur.phase;
      const elapsedUi = now - this.lastUiSyncMs;
      if (phaseChanged || elapsedUi >= 120) {
        this.lastUiSyncMs = now;
        this.tapperState.set(advanced.nextState);
      }

      if (advanced.event === 'milestone_crossed') {
        this.sound.playMilestoneShatter();
      } else if (advanced.event === 'launch_jackpot') {
        this.sound.playOverTheTopJackpot();
        this.triggerBlindingFlash();
        this.showMicroBanner(
          advanced.nextState.lastCallout ?? 'OVER THE TOP! JACKPOT!',
          'jackpot',
          4500
        );
        this.applyPendingLaunchSettlement();
      } else if (advanced.event === 'launch_landed_teeter') {
        this.sound.startTeeterHum();
        this.showMicroBanner(
          advanced.nextState.lastCallout ?? 'SUMMIT TEETER! CASH OUT NOW!',
          'tease',
          3200
        );
      } else if (advanced.event === 'launch_landed_tumble') {
        this.sound.playTumbleMicroWin();
        this.showMicroBanner(
          advanced.nextState.lastCallout ?? 'TIER PAYOUT!',
          'grit',
          2200
        );
        this.applyPendingLaunchSettlement();
      } else if (advanced.event === 'slip_started') {
        this.sound.playTumbleMicroWin();
        if (advanced.nextState.lastCallout) {
          this.showMicroBanner(advanced.nextState.lastCallout, 'grit', 2100);
        }
        if (advanced.nextState.isLaunched) {
          void this.settleLaunchOnServer();
        } else {
          void this.persistTapperOutcome(
            'tumble',
            advanced.nextState.lastGritGain,
            advanced.nextState.peakRatio
          );
        }
      } else if (advanced.event === 'crane_started') {
        this.sound.playCraneDrop();
        if (advanced.nextState.lastCallout) {
          this.showMicroBanner(advanced.nextState.lastCallout, 'jackpot', 2200);
        }
      }
    };

    setInterval(advancePhaseClock, 60);

    const tick = (now: number) => {
      const dt = Math.min(0.1, Math.max(0.001, (now - this.lastLoopMs) / 1000));
      this.lastLoopMs = now;

      if (this.appState() === 'playing') {
        this.timingPhase += dt * 3.1;
        this.timingMarker01 = 0.5 + 0.44 * Math.sin(this.timingPhase);
        if (this.timingMarkerEl) {
          this.timingMarkerEl.style.left = `${(this.timingMarker01 * 100).toFixed(1)}%`;
        }
      }

      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  private triggerBlindingFlash(): void {
    this.blindingFlashActive.set(true);
    if (this.flashClearTimer) {
      clearTimeout(this.flashClearTimer);
    }
    this.flashClearTimer = setTimeout(() => {
      this.blindingFlashActive.set(false);
    }, 1650);
  }

  private showMicroBanner(
    text: string,
    tone: 'surge' | 'perfect' | 'tease' | 'grit' | 'jackpot' | 'ritual',
    durationMs = 1350
  ): void {
    this.bannerSeq += 1;
    const seq = this.bannerSeq;
    this.microBanner.set({ seq, text, tone });
    if (this.bannerClearTimer) {
      clearTimeout(this.bannerClearTimer);
    }
    this.bannerClearTimer = setTimeout(() => {
      if (this.microBanner()?.seq === seq) {
        this.microBanner.set(null);
      }
    }, durationMs);
  }

  public chargeTap(): void {
    if (!this.isBrowser) return;
    if (this.appState() !== 'playing') {
      this.enterPlaying();
    }

    const prev = this.liveTapperState;
    if (prev.phase !== 'pushing') return;

    const res = applyChargeTap(prev, {
      timingBar01: this.timingMarker01,
    });
    this.liveTapperState = res.nextState;
    this.tapperState.set(res.nextState);

    this.heaveSurge.set(res.nextState.chargePower >= 0.99);
    this.heaveSeq.update((v) => v + 1);

    const isPerfect = res.timingQuality === 'perfect';
    const isChalked = prev.chalkRemaining > 0;
    this.sound.playHeaveCrunch(isPerfect, isChalked);

    if (res.nextState.chargePower >= 1 && prev.chargePower < 1) {
      this.sound.playSurgeSwell();
      this.showMicroBanner('MAX CHARGE! READY TO LAUNCH!', 'surge', 1100);
    } else if (isPerfect && res.deltaCharge > 0) {
      this.showMicroBanner('PERFECT CHARGE!', 'perfect', 650);
    }
  }

  public clearCharge(): void {
    if (!this.isBrowser) return;
    const prev = this.liveTapperState;
    if (prev.phase !== 'pushing' || prev.chargePower <= 0) return;
    const cleared = clearChargePower(prev);
    this.liveTapperState = cleared;
    this.tapperState.set(cleared);
    this.heaveSurge.set(false);
    this.errorMessage.set(null);
  }

  public async launchBoulder(): Promise<void> {
    if (!this.isBrowser || this.isBusy()) return;
    const prev = this.liveTapperState;
    if (prev.phase !== 'pushing' || prev.chargePower <= 0) return;

    if (this.appState() !== 'playing') {
      this.enterPlaying();
    }

    const sess = this.session();
    if (!sess) {
      await this.createNewSession(25);
    }
    const activeSess = this.session();
    if (!activeSess) return;

    const plannedMetrics = computeChargeLaunchMetrics(prev.chargePower);
    const availableXi = Math.round((activeSess.tribute_balance_micro_xi / 1_000_000) * 100) / 100;
    if (plannedMetrics.betXi > availableXi + 0.001) {
      this.errorMessage.set(
        `Stake ${plannedMetrics.betXi.toFixed(2)} Ξ exceeds Treasury (${availableXi.toFixed(2)} Ξ). Clear charge or refill.`
      );
      return;
    }

    this.isBusy.set(true);
    this.errorMessage.set(null);

    try {
      const res = await firstValueFrom(
        this.http.post<{
          ok: boolean;
          settled: boolean;
          newBalance: number;
          netDelta: number;
          outcome: ChargedLaunchOutcome;
        }>(
          '/v1/ascent/launch',
          {
            userId: activeSess.pilgrim_id,
            chargePower: prev.chargePower,
            forcedMode: this.seedMode,
          },
          { headers: this.buildHeaders() }
        )
      );

      this.pendingLaunchFinalBalance = res.settled ? res.newBalance : null;
      if (!res.settled) {
        // Deduct stake immediately while waiting for >85% teeter Cash Out or settle
        this.session.update((cur) =>
          cur
            ? {
                ...cur,
                tribute_balance_micro_xi: Math.round(res.newBalance * 1_000_000),
              }
            : cur
        );
      }

      const launched = launchChargedBoulder(prev, {
        precomputedOutcome: res.outcome,
      });
      this.liveTapperState = launched.nextState;
      this.tapperState.set(launched.nextState);
      this.heaveSurge.set(true);
      this.heaveSeq.update((v) => v + 1);
      this.sound.playSurgeSwell();
      this.showMicroBanner(
        `LAUNCHED! ${res.outcome.betXi.toFixed(2)} Ξ STAKE`,
        'surge',
        950
      );
    } catch (err) {
      this.handleHttpError(err);
    } finally {
      this.isBusy.set(false);
    }
  }

  private applyPendingLaunchSettlement(): void {
    const sess = this.session();
    if (this.pendingLaunchFinalBalance !== null && sess) {
      const bal = this.pendingLaunchFinalBalance;
      this.pendingLaunchFinalBalance = null;
      this.session.update((cur) =>
        cur ? { ...cur, tribute_balance_micro_xi: Math.round(bal * 1_000_000) } : cur
      );
      void this.loadPushHistory(sess.pilgrim_id);
      if (this.aegisOpen()) void this.loadLeaderboard();
    }
  }

  private async settleLaunchOnServer(): Promise<void> {
    const sess = this.session();
    if (!sess) return;
    try {
      const res = await firstValueFrom(
        this.http.post<{ ok: boolean; settled: boolean; payoutXi: number; newBalance: number }>(
          '/v1/ascent/launch-settle',
          { userId: sess.pilgrim_id },
          { headers: this.buildHeaders() }
        )
      );
      if (res?.ok) {
        this.session.update((cur) =>
          cur
            ? { ...cur, tribute_balance_micro_xi: Math.round(res.newBalance * 1_000_000) }
            : cur
        );
        void this.loadPushHistory(sess.pilgrim_id);
        if (this.aegisOpen()) void this.loadLeaderboard();
      }
    } catch {
      // Keep tapper loop uninterrupted
    }
  }

  public heaveTap(): void {
    if (!this.isBrowser) return;
    if (this.appState() !== 'playing') {
      this.enterPlaying();
    }

    const prev = this.liveTapperState;
    const res = stepHeaveTap(prev, {
      timingBar01: this.timingMarker01,
    });
    this.liveTapperState = res.nextState;
    this.tapperState.set(res.nextState);

    if (res.deltaRatio <= 0 && res.feedback === 'gravel' && prev.phase !== 'pushing') {
      return;
    }

    this.heaveSurge.set(res.isSurge);
    this.heaveSeq.update((v) => v + 1);

    const isPerfect = res.timingQuality === 'perfect';
    const isChalked = prev.chalkRemaining > 0;
    this.sound.playHeaveCrunch(isPerfect, isChalked);

    if (res.feedback === 'surge') {
      this.sound.playSurgeSwell();
      this.showMicroBanner('SURGE! +15%', 'surge', 1100);
    } else if (res.feedback === 'perfect_push') {
      this.showMicroBanner('PERFECT PUSH!', 'perfect', 750);
    } else if (res.feedback === 'tease_99') {
      this.sound.startTeeterHum();
      this.showMicroBanner('99% · SUMMIT TEASE...', 'tease', 2100);
    } else if (res.feedback === 'tumble_win') {
      this.sound.playTumbleMicroWin();
      this.showMicroBanner(
        res.nextState.lastCallout ?? '+12 GRIT! · CLEAN SLIDE!',
        'grit',
        1800
      );
      void this.persistTapperOutcome(
        'tumble',
        res.nextState.lastGritGain,
        res.nextState.peakRatio
      );
    } else if (res.feedback === 'over_the_top') {
      this.sound.playOverTheTopJackpot();
      this.triggerBlindingFlash();
      this.showMicroBanner(
        'OVER THE TOP! MOUNTAIN OF GOLD!',
        'jackpot',
        4500
      );
      void this.persistTapperOutcome('jackpot', res.nextState.lastGritGain, 1.0);
    } else if (res.feedback === 'milestone_shatter') {
      this.sound.playMilestoneShatter();
      this.showMicroBanner(
        res.nextState.lastCallout ?? 'MILESTONE SHATTERED!',
        'jackpot',
        2000
      );
      void this.persistTapperOutcome('jackpot', 25, res.nextState.progressRatio);
    } else if (res.feedback === 'ore_hit') {
      this.sound.playOreHit();
      this.showMicroBanner(
        res.nextState.lastCallout ?? 'CRUSHED ORE NUGGET! +1×',
        'grit',
        1400
      );
    }
  }

  public async cashOut(): Promise<void> {
    if (!this.isBrowser) return;
    const current = this.liveTapperState;
    if (!canCashOutTapperRun(current)) return;

    const peakRatio = current.progressRatio;
    const potentialJackpotXi = current.activePotentialJackpotXi;
    const res = cashOutTapperRun(current);
    if (!res.cashedOut) return;

    this.liveTapperState = res.nextState;
    this.tapperState.set(res.nextState);
    this.pendingLaunchFinalBalance = null;
    this.sound.stopTeeterHum();
    this.sound.playCashOut();
    this.showMicroBanner(
      res.nextState.lastCallout ?? `CASHED OUT! +${res.payoutXi.toFixed(2)} Ξ`,
      'jackpot',
      2400
    );

    const sess = this.session();
    if (!sess) return;
    try {
      const apiRes = await firstValueFrom(
        this.http.post<{ ok: boolean; cashOutXi: number; newBalance: number }>(
          '/v1/ascent/cashout',
          {
            userId: sess.pilgrim_id,
            peakRatio,
            potentialJackpotXi: potentialJackpotXi > 0 ? potentialJackpotXi : 50,
          },
          { headers: this.buildHeaders() }
        )
      );
      if (apiRes?.ok) {
        this.session.update((s) =>
          s
            ? {
                ...s,
                tribute_balance_micro_xi: Math.round(apiRes.newBalance * 1_000_000),
              }
            : s
        );
        void this.loadPushHistory(sess.pilgrim_id);
        if (this.aegisOpen()) void this.loadLeaderboard();
      }
    } catch (err) {
      this.handleHttpError(err);
    }
  }

  public chalkHands(): void {
    if (!this.isBrowser) return;
    this.sound.playChalkClap();
    this.chalkSeq.update((v) => v + 1);
    this.liveTapperState = applyChalkHands(this.liveTapperState);
    this.tapperState.set(this.liveTapperState);
    this.showMicroBanner('CHALKED GRIP!', 'ritual', 850);
  }

  public switchTapperStance(): void {
    if (!this.isBrowser) return;
    this.sound.playStanceSwitch();
    this.liveTapperState = applySwitchStance(this.liveTapperState);
    this.tapperState.set(this.liveTapperState);
    if (this.liveTapperState.lastCallout) {
      this.showMicroBanner(this.liveTapperState.lastCallout, 'ritual', 850);
    }
  }

  private async persistTapperOutcome(
    outcome: 'tumble' | 'jackpot',
    gritGained: number,
    peakRatio: number
  ): Promise<void> {
    const sess = this.session();
    if (!sess) return;
    try {
      const res = await firstValueFrom(
        this.http.post<{ ok: boolean; newBalance: number }>(
          '/v1/ascent/tapper-outcome',
          {
            userId: sess.pilgrim_id,
            outcome,
            gritGained,
            peakRatio,
          },
          { headers: this.buildHeaders() }
        )
      );
      if (res?.ok) {
        this.session.update((cur) =>
          cur
            ? {
                ...cur,
                tribute_balance_micro_xi: Math.round(res.newBalance * 1_000_000),
              }
            : cur
        );
        void this.loadPushHistory(sess.pilgrim_id);
        if (this.aegisOpen()) void this.loadLeaderboard();
      }
    } catch {
      // Never interrupt tapper flow on background sync hiccup
    }
  }

  public enterPlaying(): void {
    if (this.appState() === 'playing') return;
    this.appState.set('playing');
    if (this.isBrowser) {
      document.body.dataset['state'] = 'playing';
      if (document.activeElement instanceof HTMLElement) {
        document.activeElement.blur();
      }
    }
    this.sound.playPushStart();
  }

  public toggleMute(): void {
    const nextMuted = this.sound.toggleMute();
    this.muted.set(nextMuted);
  }

  public cycleCameraPreset(): void {
    const order: CameraPreset[] = ['follow', 'overview', 'klepsydra', 'summit'];
    const idx = order.indexOf(this.cameraPreset());
    const next = order[(idx + 1) % order.length];
    this.cameraPreset.set(next);
  }

  public toggleDock(): void {
    this.dockCollapsed.update((v) => !v);
  }

  public setStance(stance: WagerStance): void {
    this.selectedStance.set(stance);
  }

  public setAegisOpen(open: boolean): void {
    this.aegisOpen.set(open);
    if (open) {
      void this.loadLeaderboard();
    } else {
      this.replayStepIndex.set(null);
    }
  }

  public async loadLeaderboard(): Promise<void> {
    if (!this.isBrowser) return;
    this.leaderboardLoading.set(true);
    try {
      const res = await firstValueFrom(
        this.http.get<{ leaderboard: LeaderboardEntryDto[] }>('/v1/ascent/leaderboard')
      );
      this.leaderboard.set(res.leaderboard ?? []);
    } catch {
      // Keep existing leaderboard snapshot on transient error
    } finally {
      this.leaderboardLoading.set(false);
    }
  }

  public async loadPushHistory(userId?: string): Promise<void> {
    if (!this.isBrowser) return;
    const id = userId ?? this.session()?.pilgrim_id;
    if (!id) return;
    try {
      const res = await firstValueFrom(
        this.http.get<{ history: PushHistoryEntryDto[] }>(
          `/history/${encodeURIComponent(id)}?limit=20`,
          { headers: this.buildHeaders() }
        )
      );
      this.pushHistory.set(res.history ?? []);
    } catch {
      // Fall back gracefully without interrupting gameplay
    }
  }

  public previewReplayStep(stepIndex: number | null): void {
    this.replayStepIndex.set(stepIndex);
  }

  public clearFeedback(): void {
    this.errorMessage.set(null);
    this.beepReply.set(null);
  }

  public async bootstrapSession(): Promise<void> {
    if (!this.isBrowser) return;

    await this.auth.bootstrap();
    if (this.auth.isAuthenticated()) {
      this.lastSyncedAuthUserId = this.auth.user()!.userId;
      await this.syncAuthenticatedUser();
      return;
    }

    const savedId = window.localStorage.getItem(STORAGE_SESSION_KEY);
    if (savedId) {
      try {
        const existing = await firstValueFrom(
          this.http.get<SessionStateDto>(`/v1/ascent/session/${savedId}`, {
            headers: this.buildHeaders(),
          })
        );
        this.session.set(existing);
        void this.loadPushHistory(existing.pilgrim_id);
        return;
      } catch {
        window.localStorage.removeItem(STORAGE_SESSION_KEY);
      }
    }

    try {
      const active = await firstValueFrom(
        this.http.get<{ active: boolean; session: SessionStateDto | null }>(
          '/v1/ascent/active',
          { headers: this.buildHeaders() }
        )
      );
      if (active.active && active.session) {
        this.session.set(active.session);
        window.localStorage.setItem(STORAGE_SESSION_KEY, active.session.session_id);
        void this.loadPushHistory(active.session.pilgrim_id);
        return;
      }
    } catch {
      // Fallback to creating a new session
    }

    await this.createNewSession(25);
  }

  public async createNewSession(initialBalanceXi = 25): Promise<void> {
    if (!this.isBrowser) return;
    this.isBusy.set(true);
    this.errorMessage.set(null);
    this.replayStepIndex.set(null);

    try {
      const headers = this.buildHeaders({
        'Idempotency-Key': crypto.randomUUID(),
      });
      const pilgrimId = this.auth.user()?.userId ?? crypto.randomUUID();
      const created = await firstValueFrom(
        this.http.post<SessionStateDto>(
          '/v1/ascent/session',
          {
            pilgrim_id: pilgrimId,
            initial_tribute_balance_micro_xi: Math.round(initialBalanceXi * 1_000_000),
          },
          { headers }
        )
      );
      this.session.set(created);
      window.localStorage.setItem(STORAGE_SESSION_KEY, created.session_id);
      this.pendingLaunchFinalBalance = null;
      this.sound.stopTeeterHum();
      const freshTapper = createInitialTapperState({ forcedMode: this.seedMode });
      this.liveTapperState = freshTapper;
      this.tapperState.set(freshTapper);
      this.heaveSurge.set(false);
      this.pushHistory.set([]);
      void this.loadPushHistory(created.pilgrim_id);
      if (this.aegisOpen()) void this.loadLeaderboard();
      this.beepReply.set(
        `Fresh pilgrimage forged at 0.00 m with ${(created.tribute_balance_micro_xi / 1_000_000).toFixed(2)} Ξ.`
      );
    } catch (err) {
      this.handleHttpError(err);
    } finally {
      this.isBusy.set(false);
    }
  }

  public async pushBoulder(
    tributeXi: number,
    stance: WagerStance = this.selectedStance()
  ): Promise<void> {
    if (!this.isBrowser || this.isBusy()) return;
    const current = this.session();
    if (!current) {
      await this.createNewSession(25);
      return;
    }

    const tributeMicro = Math.round(tributeXi * 1_000_000);
    if (!Number.isFinite(tributeXi) || tributeMicro < 1) {
      this.errorMessage.set('Offer a positive tribute above 0.00 Ξ to spin the reels.');
      return;
    }

    this.replayStepIndex.set(null);
    this.isBusy.set(true);
    this.errorMessage.set(null);
    this.sound.playPushStart();
    this.startReelSpin();

    try {
      const headers = this.buildHeaders({
        'Idempotency-Key': crypto.randomUUID(),
      });
      const entropyHex = this.generateEntropyHex();
      const updated = await firstValueFrom(
        this.http.post<SessionStateDto>(
          '/v1/ascent/push',
          {
            session_id: current.session_id,
            tribute_micro_xi: tributeMicro,
            klepsydra_entropy: entropyHex,
            stance,
          },
          { headers }
        )
      );

      const targetReels: [ReelSymbol, ReelSymbol, ReelSymbol] =
        updated.resolution?.reels ??
        (updated.phase === 'REPRIEVE_CONFERRED'
          ? ['BOULDER', 'BOULDER', 'SUN']
          : ['CRACK', 'CRACK', 'WATER']);
      const targetLabel =
        updated.resolution?.reelOutcomeLabel ??
        (updated.phase === 'REPRIEVE_CONFERRED' ? 'Boulder Climb' : 'Gravity Slip');

      await this.settleReelSpin(targetReels, targetLabel);

      this.session.set(updated);
      const isTripleSun =
        targetReels[0] === 'SUN' && targetReels[1] === 'SUN' && targetReels[2] === 'SUN';
      const isHighStakes =
        isTripleSun || stance !== 'steady' || (updated.streak_count ?? 0) >= 2;
      if (updated.phase === 'REPRIEVE_CONFERRED' && isHighStakes) {
        this.sound.playJackpotFanfare();
        this.emitWagerFlash(true, true);
      } else {
        this.playOutcomeAudio(updated.phase);
      }
      void this.loadPushHistory(updated.pilgrim_id);
      if (this.aegisOpen()) void this.loadLeaderboard();
      this.beepReply.set(this.formatOutcomeLine(updated, tributeXi));
    } catch (err) {
      this.stopReelSpinImmediately();
      this.handleHttpError(err);
    } finally {
      this.isBusy.set(false);
    }
  }

  public async playSideWager(wagerXi: number, mode: GambleMode): Promise<void> {
    if (!this.isBrowser || this.isBusy()) return;
    const current = this.session();
    if (!current) {
      await this.createNewSession(25);
      return;
    }

    const wagerMicro = Math.round(wagerXi * 1_000_000);
    if (!Number.isFinite(wagerXi) || wagerMicro < 1) {
      this.errorMessage.set('Stake a positive amount above 0.00 Ξ to roll Tartarus odds.');
      return;
    }

    this.replayStepIndex.set(null);
    this.isBusy.set(true);
    this.errorMessage.set(null);
    this.sound.playPushStart();
    this.startReelSpin();

    try {
      const headers = this.buildHeaders({
        'Idempotency-Key': crypto.randomUUID(),
      });
      const entropyHex = this.generateEntropyHex();
      const updated = await firstValueFrom(
        this.http.post<SessionStateDto>(
          '/v1/ascent/gamble',
          {
            session_id: current.session_id,
            wager_micro_xi: wagerMicro,
            mode,
            klepsydra_entropy: entropyHex,
          },
          { headers }
        )
      );

      const won = updated.resolution?.isReprieve ?? false;
      const targetReels: [ReelSymbol, ReelSymbol, ReelSymbol] =
        updated.resolution?.reels ??
        (mode === 'fate_dice'
          ? won
            ? ['SUN', 'SUN', 'SUN']
            : ['CRACK', 'SUN', 'CRACK']
          : won
            ? ['OBOL', 'OBOL', 'OBOL']
            : ['CRACK', 'OBOL', 'CRACK']);
      const targetLabel =
        updated.resolution?.reelOutcomeLabel ??
        (mode === 'fate_dice' ? 'Fate Dice' : 'Styx Coin Flip');

      await this.settleReelSpin(targetReels, targetLabel);

      this.session.set(updated);
      const mult = ((updated.resolution?.multiplierHundredths ?? 200) / 100).toFixed(1);
      const balXi = (updated.tribute_balance_micro_xi / 1_000_000).toFixed(2);
      const gameLabel = mode === 'fate_dice' ? 'Fate Dice (5×)' : 'Double or Nothing (2×)';

      if (won) {
        if (mode === 'fate_dice') {
          this.sound.playJackpotFanfare();
        } else {
          this.sound.playReprieveChime();
        }
        this.emitWagerFlash(true, mode === 'fate_dice');
        this.beepReply.set(
          `${gameLabel} won on ${wagerXi.toFixed(2)} Ξ (${mult}× payout)! Treasury now ${balXi} Ξ.`
        );
      } else {
        this.sound.playSlipRumble();
        this.emitWagerFlash(false, mode === 'fate_dice');
        this.beepReply.set(
          `${gameLabel} lost ${wagerXi.toFixed(2)} Ξ. Treasury ${balXi} Ξ — Undo remains available.`
        );
      }

      void this.loadPushHistory(updated.pilgrim_id);
      if (this.aegisOpen()) void this.loadLeaderboard();
    } catch (err) {
      this.stopReelSpinImmediately();
      this.handleHttpError(err);
    } finally {
      this.isBusy.set(false);
    }
  }

  private startReelSpin(): void {
    this.reelSpinning.set(true);
    this.reelLocks.set([false, false, false]);
    this.reelOutcomeLabel.set('Spinning reels...');
  }

  private stopReelSpinImmediately(): void {
    this.reelSpinning.set(false);
    this.reelLocks.set([true, true, true]);
    this.reelOutcomeLabel.set('Ready to spin');
  }

  private async settleReelSpin(
    targetReels: [ReelSymbol, ReelSymbol, ReelSymbol],
    outcomeLabel: string
  ): Promise<void> {
    const prefersReduced =
      this.isBrowser &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (prefersReduced) {
      this.reels.set(targetReels);
      this.reelLocks.set([true, true, true]);
      this.reelSpinning.set(false);
      this.reelOutcomeLabel.set(outcomeLabel);
      return;
    }

    const cyclePool: ReelSymbol[] = ['SUN', 'BOULDER', 'OBOL', 'WATER', 'CRACK'];
    let tick = 0;
    const ticker = setInterval(() => {
      tick += 1;
      const locks = this.reelLocks();
      this.reels.set([
        locks[0] ? targetReels[0] : cyclePool[tick % cyclePool.length],
        locks[1] ? targetReels[1] : cyclePool[(tick + 2) % cyclePool.length],
        locks[2] ? targetReels[2] : cyclePool[(tick + 4) % cyclePool.length],
      ]);
      this.sound.playReelTick();
    }, 85);

    const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

    try {
      await wait(280);
      this.reels.update((cur) => [targetReels[0], cur[1], cur[2]]);
      this.reelLocks.set([true, false, false]);
      this.sound.playReelLock(0, targetReels[0] !== 'CRACK');

      await wait(240);
      this.reels.update((cur) => [targetReels[0], targetReels[1], cur[2]]);
      this.reelLocks.set([true, true, false]);
      this.sound.playReelLock(1, targetReels[1] !== 'CRACK');

      await wait(260);
      this.reels.set(targetReels);
      this.reelLocks.set([true, true, true]);
      this.sound.playReelLock(2, targetReels[2] !== 'CRACK');
    } finally {
      clearInterval(ticker);
      this.reelSpinning.set(false);
      this.reelOutcomeLabel.set(outcomeLabel);
    }
  }

  private emitWagerFlash(won: boolean, highStakes: boolean): void {
    this.wagerFlashCounter += 1;
    this.wagerFlash.set({
      seq: this.wagerFlashCounter,
      won,
      highStakes,
    });
  }

  public async compensateLastPush(): Promise<void> {
    if (!this.isBrowser || this.isBusy()) return;
    const current = this.session();
    if (!current || !current.last_push_idempotency_key) {
      this.errorMessage.set('No reversible push snapshot exists to compensate.');
      return;
    }

    this.replayStepIndex.set(null);
    this.isBusy.set(true);
    this.errorMessage.set(null);

    try {
      const headers = this.buildHeaders({
        'Idempotency-Key': crypto.randomUUID(),
      });
      const restored = await firstValueFrom(
        this.http.post<SessionStateDto>(
          '/v1/ascent/compensate',
          {
            session_id: current.session_id,
            original_idempotency_key: current.last_push_idempotency_key,
            reason: 'Pilgrim invoked Saga compensation',
          },
          { headers }
        )
      );
      this.session.set(restored);
      this.sound.playCompensateRewind();
      void this.loadPushHistory(restored.pilgrim_id);
      if (this.aegisOpen()) void this.loadLeaderboard();
      this.beepReply.set(
        `Saga rollback complete. Restored to ${(restored.altitude_mm / 1000).toFixed(2)} m and ${(restored.tribute_balance_micro_xi / 1_000_000).toFixed(2)} Ξ.`
      );
    } catch (err) {
      this.handleHttpError(err);
    } finally {
      this.isBusy.set(false);
    }
  }

  public async sendBeepCommand(prompt: string): Promise<void> {
    if (!this.isBrowser || this.isBusy()) return;
    const trimmed = prompt.trim();
    if (!trimmed) return;

    this.replayStepIndex.set(null);
    this.isBusy.set(true);
    this.errorMessage.set(null);

    try {
      const current = this.session();
      const res = await firstValueFrom(
        this.http.post<BeepApiResponse>(
          '/v1/ascent/beep',
          {
            session_id: current?.session_id ?? null,
            prompt: trimmed,
          },
          { headers: this.buildHeaders() }
        )
      );

      this.beepReply.set(res.reply);
      if (res.session) {
        if (res.session.resolution?.reels) {
          this.reels.set(res.session.resolution.reels);
          this.reelLocks.set([true, true, true]);
          this.reelSpinning.set(false);
          this.reelOutcomeLabel.set(
            res.session.resolution.reelOutcomeLabel ?? 'Resolved'
          );
        }
        this.session.set(res.session);
        window.localStorage.setItem(STORAGE_SESSION_KEY, res.session.session_id);
        void this.loadPushHistory(res.session.pilgrim_id);
        if (res.action === 'push') {
          this.playOutcomeAudio(res.session.phase);
        } else if (res.action === 'gamble') {
          const won = res.session.resolution?.isReprieve ?? false;
          const high = res.session.resolution?.wagerMode === 'fate_dice';
          if (won) {
            if (high) this.sound.playJackpotFanfare();
            else this.sound.playReprieveChime();
          } else {
            this.sound.playSlipRumble();
          }
          this.emitWagerFlash(won, high);
        } else if (res.action === 'compensate') {
          this.sound.playCompensateRewind();
        }
      }

      if (res.ui_hint?.openAegis) {
        this.setAegisOpen(true);
      }
      if (res.ui_hint?.cameraPreset) {
        this.cameraPreset.set(res.ui_hint.cameraPreset);
      }
      if (res.ui_hint?.toggleDock) {
        this.dockCollapsed.set(true);
      }
    } catch (err) {
      this.handleHttpError(err);
    } finally {
      this.isBusy.set(false);
    }
  }

  private playOutcomeAudio(phase: string): void {
    switch (phase) {
      case 'REPRIEVE_CONFERRED':
        this.sound.playReprieveChime();
        break;
      case 'SLIP_OCCURRED':
        this.sound.playSlipRumble();
        break;
      case 'SUMMIT_REACHED':
      case 'ETERNAL_RECURRENCE_RESET':
        this.sound.playSummitBell();
        break;
    }
  }

  private formatOutcomeLine(updated: SessionStateDto, tributeXi: number): string {
    const altM = (updated.altitude_mm / 1000).toFixed(1);
    const balXi = (updated.tribute_balance_micro_xi / 1_000_000).toFixed(2);
    const mult = ((updated.resolution?.multiplierHundredths ?? 150) / 100).toFixed(2);
    const streakNote =
      (updated.streak_count ?? 0) >= 2 ? ` · ${updated.streak_count}× Hot Streak!` : '';
    switch (updated.phase) {
      case 'REPRIEVE_CONFERRED':
        return `Reprieve (${mult}×) on ${tributeXi.toFixed(2)} Ξ — climbed to ${altM} m, treasury ${balXi} Ξ${streakNote}.`;
      case 'SLIP_OCCURRED':
        return `Slip occurred — boulder slid to ${altM} m. Undo remains available.`;
      case 'SUMMIT_REACHED':
        return `Summit reached at 1,000.0 m. The next push triggers Eternal Recurrence.`;
      case 'ETERNAL_RECURRENCE_RESET':
        return `Eternal Recurrence reset — the boulder returned to 0.0 m.`;
      default:
        return `Altitude ${altM} m · Balance ${balXi} Ξ.`;
    }
  }

  private generateEntropyHex(): string {
    const buf = new Uint8Array(32);
    crypto.getRandomValues(buf);
    return Array.from(buf)
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }

  private handleHttpError(err: unknown): void {
    if (err instanceof HttpErrorResponse) {
      const problem = err.error as { detail?: string; title?: string } | null;
      this.errorMessage.set(
        problem?.detail ?? problem?.title ?? `Request rejected (${err.status}).`
      );
      return;
    }
    this.errorMessage.set(
      err instanceof Error ? err.message : 'Unexpected ascent error.'
    );
  }
}
