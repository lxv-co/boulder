import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  afterNextRender,
  afterRenderEffect,
  computed,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { MatIconModule } from '@angular/material/icon';
import { area, curveMonotoneX, line, scaleLinear, select } from 'd3';
import {
  getBoulderTierLabel,
  getStanceLabel,
} from '../../../domain/tapper-run-engine';
import { AppwriteAuth } from '../../services/appwrite-auth';
import { AscentApi, ReelSymbol, WagerStance } from '../../services/ascent-api';

interface SparklinePoint {
  index: number;
  rate: number;
  outcome: 'reprieve' | 'slip';
}

interface StanceOption {
  id: WagerStance;
  label: string;
  multiplierText: string;
  icon: string;
}

interface ReelMeta {
  icon: string;
  label: string;
  toneClass: string;
}

const REEL_SYMBOL_MAP: Record<ReelSymbol, ReelMeta> = {
  SUN: { icon: 'wb_sunny', label: 'Sun', toneClass: 'text-amber-300' },
  BOULDER: { icon: 'landscape', label: 'Stone', toneClass: 'text-slate-100' },
  OBOL: { icon: 'monetization_on', label: 'Obol', toneClass: 'text-emerald-300' },
  WATER: { icon: 'water_drop', label: 'Tide', toneClass: 'text-sky-300' },
  CRACK: { icon: 'warning', label: 'Crack', toneClass: 'text-rose-300' },
};

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-control-dock',
  imports: [ReactiveFormsModule, MatIconModule],
  host: {
    class: 'fixed inset-0 z-10 pointer-events-none flex flex-col justify-between p-2.5 sm:p-5 md:p-6',
    '(window:keydown)': 'onWindowKeydown($event)',
  },
  template: `
    <!-- Top Perimeter Strip: Minimal live readouts + compact utility icons -->
    <div class="flex flex-col-reverse sm:flex-row sm:items-start sm:justify-between gap-1.5 sm:gap-4">
      <div
        class="pointer-events-auto flex flex-wrap items-baseline gap-x-3.5 gap-y-1 sm:gap-7 px-2.5 py-1.5 sm:px-1 sm:py-0.5 rounded-xl sm:rounded-none bg-[#10141d]/80 sm:bg-transparent border border-white/10 sm:border-transparent select-none"
        style="text-shadow: 0 2px 12px rgba(0, 0, 0, 0.95)"
      >
        <div class="whitespace-nowrap">
          <div class="text-[10px] sm:text-xs text-slate-300 mb-0.5">Slope Progress</div>
          <div
            data-ascent-pct="true"
            class="font-display text-base sm:text-2xl md:text-3xl font-semibold text-slate-50 tabular-nums"
          >
            {{ progressPercentDisplay() }}%
            <span class="text-[11px] sm:text-sm font-normal text-slate-300">· {{ boulderTierDisplay() }}</span>
          </div>
        </div>

        <div class="whitespace-nowrap">
          <div class="text-[10px] sm:text-xs text-slate-300 mb-0.5">Grit</div>
          <div
            data-grit-readout="true"
            class="font-display text-base sm:text-2xl md:text-3xl font-semibold text-amber-300 tabular-nums"
          >
            {{ gritDisplay() }}
          </div>
        </div>

        <div class="whitespace-nowrap">
          <div class="text-[10px] sm:text-xs text-slate-300 mb-0.5">Treasury</div>
          <div class="font-display text-base sm:text-2xl md:text-3xl font-semibold text-amber-400 tabular-nums">
            {{ balanceDisplay() }} <span class="text-xs sm:text-base font-normal text-amber-200">Ξ</span>
          </div>
        </div>

        <div class="whitespace-nowrap flex items-end gap-1.5 sm:gap-2">
          <div>
            <div class="text-[10px] sm:text-xs text-slate-300 mb-0.5">Success (20)</div>
            <div class="font-display text-base sm:text-2xl md:text-3xl font-semibold text-emerald-300 tabular-nums">
              {{ successRateDisplay() }}
            </div>
          </div>
          <svg
            #sparklineSvg
            data-success-sparkline="true"
            width="96"
            height="28"
            viewBox="0 0 96 28"
            role="img"
            aria-label="Success rate over last 20 pushes"
            class="w-16 sm:w-24 h-6 sm:h-7 overflow-visible mb-0.5 shrink-0"
          ></svg>
        </div>
      </div>

      <div class="pointer-events-auto flex items-center justify-end gap-1.5 sm:gap-2 self-end sm:self-auto">
        <button
          type="button"
          (click)="onToggleMute($event)"
          title="Toggle Sound (M)"
          aria-label="Toggle Sound"
          class="inline-flex items-center justify-center w-9 h-9 sm:w-10 sm:h-10 rounded-xl bg-[#10141d]/[0.92] hover:bg-[#1b2232] text-slate-200 border border-white/10 transition-colors cursor-pointer"
        >
          <mat-icon>{{ api.muted() ? 'volume_off' : 'volume_up' }}</mat-icon>
        </button>

        <button
          type="button"
          (click)="onCycleCamera($event)"
          title="Cycle Camera View"
          aria-label="Cycle Camera View"
          class="inline-flex items-center gap-1.5 px-2.5 sm:px-3 h-9 sm:h-10 rounded-xl bg-[#10141d]/[0.92] hover:bg-[#1b2232] text-slate-200 border border-white/10 text-xs transition-colors cursor-pointer"
        >
          <mat-icon>videocam</mat-icon>
          <span class="hidden sm:inline capitalize">{{ api.cameraPreset() }}</span>
        </button>

        <button
          type="button"
          data-aegis-toggle="true"
          (click)="onOpenAegis($event)"
          title="Aegis Integrity Ledger"
          aria-label="Open Aegis Integrity Ledger"
          class="inline-flex items-center gap-1.5 px-2.5 sm:px-3 h-9 sm:h-10 rounded-xl bg-[#10141d]/[0.92] hover:bg-[#1b2232] border border-white/10 text-xs transition-colors cursor-pointer"
          [class.text-emerald-300]="api.session()?.aegis_valid !== false"
          [class.text-rose-300]="api.session()?.aegis_valid === false"
        >
          <mat-icon>verified_user</mat-icon>
          <span class="hidden sm:inline">Aegis</span>
        </button>

        <button
          type="button"
          data-auth-toggle="true"
          (click)="onOpenAuth($event)"
          [title]="auth.isAuthenticated() ? 'Pilgrim Account' : 'Sign In with Appwrite'"
          [attr.aria-label]="auth.isAuthenticated() ? 'Pilgrim Account' : 'Sign In with Appwrite'"
          class="inline-flex items-center gap-1.5 px-2.5 sm:px-3 h-9 sm:h-10 rounded-xl bg-[#10141d]/[0.92] hover:bg-[#1b2232] border border-white/10 text-xs transition-colors cursor-pointer whitespace-nowrap shrink-0"
          [class.text-amber-300]="auth.isAuthenticated()"
          [class.text-slate-200]="!auth.isAuthenticated()"
        >
          <mat-icon>{{ auth.isAuthenticated() ? 'account_circle' : 'login' }}</mat-icon>
          <span class="hidden sm:inline max-w-24 truncate">{{ auth.user()?.name ?? 'Sign In' }}</span>
        </button>

        <button
          type="button"
          data-dock-toggle="true"
          (click)="onToggleDock($event)"
          [title]="api.dockCollapsed() ? 'Show Controls (H)' : 'Hide Controls (H)'"
          [attr.aria-label]="api.dockCollapsed() ? 'Show Controls' : 'Hide Controls'"
          class="inline-flex items-center gap-1.5 px-2.5 sm:px-3 h-9 sm:h-10 rounded-xl bg-[#10141d]/[0.92] hover:bg-[#1b2232] text-slate-200 border border-white/10 text-xs transition-colors cursor-pointer whitespace-nowrap shrink-0"
        >
          <mat-icon>{{ api.dockCollapsed() ? 'keyboard_arrow_up' : 'visibility_off' }}</mat-icon>
          <span class="hidden sm:inline">{{ api.dockCollapsed() ? 'Show' : 'Hide' }}</span>
        </button>
      </div>
    </div>

    <!-- Floating Micro-Celebrations & Summit Tease Feedback (never blocks clicks) -->
    <div class="pointer-events-none flex flex-col items-center justify-center my-auto">
      @if (api.microBanner(); as banner) {
        <div
          data-micro-banner="true"
          [attr.data-banner-tone]="banner.tone"
          class="px-5 py-2.5 rounded-2xl border font-display text-lg sm:text-2xl font-semibold tracking-wide shadow-lg transition-transform"
          [class.bg-[#1a1509]/[0.92]]="banner.tone === 'surge' || banner.tone === 'grit' || banner.tone === 'jackpot'"
          [class.border-amber-400/60]="banner.tone === 'surge' || banner.tone === 'grit' || banner.tone === 'jackpot'"
          [class.text-amber-300]="banner.tone === 'surge' || banner.tone === 'grit'"
          [class.text-yellow-200]="banner.tone === 'jackpot'"
          [class.bg-[#0b1b15]/[0.92]]="banner.tone === 'perfect'"
          [class.border-emerald-400/60]="banner.tone === 'perfect'"
          [class.text-emerald-300]="banner.tone === 'perfect'"
          [class.bg-[#1a1622]/[0.92]]="banner.tone === 'tease'"
          [class.border-amber-300/60]="banner.tone === 'tease'"
          [class.text-amber-200]="banner.tone === 'tease'"
          [class.bg-[#10141d]/[0.92]]="banner.tone === 'ritual'"
          [class.border-slate-300/35]="banner.tone === 'ritual'"
          [class.text-slate-100]="banner.tone === 'ritual'"
          style="text-shadow: 0 2px 12px rgba(0, 0, 0, 0.85)"
        >
          {{ banner.text }}
        </div>
      }
    </div>

    <!-- Bottom-Center Hypnotic Tapper Dock + Optional Fate Reels Tray -->
    <div class="flex flex-col items-center w-full">
      @if (api.errorMessage() || api.beepReply()) {
        <div
          class="pointer-events-auto mb-2 max-w-3xl w-full flex items-center justify-between gap-3 px-4 py-2 rounded-xl border text-xs md:text-sm shadow-md"
          [class.bg-[#2a1218]]="!!api.errorMessage()"
          [class.border-rose-400/40]="!!api.errorMessage()"
          [class.text-rose-200]="!!api.errorMessage()"
          [class.bg-[#10141d]]="!api.errorMessage()"
          [class.border-amber-400/30]="!api.errorMessage()"
          [class.text-slate-100]="!api.errorMessage()"
        >
          <div class="flex items-center gap-2 min-w-0">
            <mat-icon class="shrink-0 text-base text-amber-400">
              {{ api.errorMessage() ? 'warning' : 'auto_awesome' }}
            </mat-icon>
            <span class="truncate">{{ api.errorMessage() ?? api.beepReply() }}</span>
          </div>
          <button
            type="button"
            (click)="api.clearFeedback()"
            aria-label="Dismiss message"
            class="shrink-0 text-slate-400 hover:text-white cursor-pointer"
          >
            <mat-icon class="text-base">close</mat-icon>
          </button>
        </div>
      }

      @if (!api.dockCollapsed()) {
        <div
          class="pointer-events-auto w-full max-w-4xl rounded-2xl bg-[#10141d]/[0.95] border p-2.5 sm:p-4 shadow-md flex flex-col gap-2 sm:gap-3 transition-colors"
          [class.border-emerald-400/50]="api.canCashOut()"
          [class.border-white/12]="!api.canCashOut()"
        >
          <!-- Charge Meter & Slot-Scaled Bet / Odds Bar -->
          <div class="flex flex-col gap-1" data-charge-meter="true" [attr.data-charge-pct]="chargePercentDisplay()">
            <div class="flex flex-wrap items-center justify-between gap-x-2.5 gap-y-1 text-[11px] sm:text-xs px-0.5">
              <div class="flex items-center gap-2">
                <span class="font-medium text-slate-200 tabular-nums">
                  Charge Force <span class="text-amber-300 font-semibold">{{ chargePercentDisplay() }}%</span>
                </span>
                @if (api.tapperState().chargePower > 0 && api.tapperState().phase === 'pushing') {
                  <button
                    type="button"
                    data-clear-charge="true"
                    (click)="onClearCharge($event)"
                    class="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 border border-white/10 text-[10px] font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <mat-icon class="text-xs">restart_alt</mat-icon>
                    <span>Clear</span>
                  </button>
                }
              </div>

              @if (api.tapperState().chargePower > 0) {
                <span
                  class="font-medium tabular-nums"
                  [class.text-amber-200]="api.canAffordCharge()"
                  [class.text-rose-300]="!api.canAffordCharge()"
                  data-charge-bet-readout="true"
                >
                  @if (api.canAffordCharge()) {
                    Bet {{ api.chargeMetrics().betXi.toFixed(2) }} Ξ · Jackpot {{ api.chargeMetrics().jackpotOddsPct.toFixed(2) }}% ({{ api.chargeMetrics().potentialJackpotXi.toFixed(2) }} Ξ)
                  } @else {
                    Stake {{ api.chargeMetrics().betXi.toFixed(2) }} Ξ exceeds Treasury — Clear or Refill
                  }
                </span>
              } @else if (api.treasuryXi() < 0.5) {
                <button
                  type="button"
                  data-refill-btn="true"
                  [disabled]="api.isBusy()"
                  (click)="onRefillTreasury($event)"
                  class="inline-flex items-center gap-1 px-2.5 py-0.5 rounded bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-[11px] transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  <mat-icon class="text-xs">refresh</mat-icon>
                  <span>Refill 25 Ξ</span>
                </button>
              } @else {
                <span class="text-slate-400">Tap CHARGE [Space] to load force &amp; bet (0.50–10.00 Ξ)</span>
              }
            </div>
            <div
              class="relative h-3 sm:h-3.5 rounded-full bg-[#090c12] border border-white/12 overflow-hidden"
              role="progressbar"
              aria-label="Boulder Launch Charge"
              [attr.aria-valuenow]="chargePercentDisplay()"
              aria-valuemin="0"
              aria-valuemax="100"
            >
              <div
                data-charge-fill="true"
                class="absolute inset-0 origin-left transition-transform duration-100 rounded-full"
                [class.bg-rose-400]="!api.canAffordCharge() && api.tapperState().chargePower > 0"
                [class.bg-amber-400]="api.canAffordCharge() && chargePercentDisplay() < 75"
                [class.bg-orange-400]="api.canAffordCharge() && chargePercentDisplay() >= 75 && chargePercentDisplay() < 100"
                [class.bg-emerald-400]="api.canAffordCharge() && chargePercentDisplay() >= 100"
                [style.transform]="'scaleX(' + api.tapperState().chargePower + ')'"
              ></div>
            </div>
          </div>

          <!-- Rhythmic Timing Bar (Illusion of Control sweet-spot meter) -->
          <div class="flex flex-col gap-1">
            <div class="flex items-center justify-between text-[11px] text-slate-300 px-0.5">
              <span>Rhythm Cadence</span>
              <span class="text-emerald-300 font-medium">Green Zone: Surge Charge</span>
            </div>
            <div
              class="relative h-2 sm:h-2.5 rounded-full bg-[#090c12] border border-white/10 overflow-hidden"
              aria-hidden="true"
            >
              <!-- Green sweet-spot zone (36%..64%) -->
              <div
                class="absolute inset-y-0 bg-emerald-500/35 border-x border-emerald-400/60"
                style="left: 36%; width: 28%"
              ></div>
              <!-- 60Hz DOM-driven moving marker -->
              <div
                #timingMarker
                class="absolute top-0 bottom-0 w-1.5 -ml-[3px] rounded-full bg-amber-300 shadow-sm"
                style="left: 50%"
              ></div>
            </div>
          </div>

          <!-- Elevation Milestones Bar (25%, 50%, 75%, 90%) & >85% Cash Out -->
          <div class="flex flex-wrap items-center justify-between gap-1.5 sm:gap-2 px-0.5 text-[11px] text-slate-300">
            <span class="font-medium text-amber-300">Elevation Tiers</span>
            <div class="flex flex-wrap items-center gap-1.5 sm:gap-2">
              @for (m of [25, 50, 75, 90]; track m) {
                <span
                  class="px-2 py-0.5 rounded-md text-[10px] font-semibold border transition-colors tabular-nums"
                  [class.bg-amber-500/25]="api.tapperState().brokenMarkers.includes(m / 100)"
                  [class.border-amber-400/60]="api.tapperState().brokenMarkers.includes(m / 100)"
                  [class.text-amber-200]="api.tapperState().brokenMarkers.includes(m / 100)"
                  [class.bg-slate-800/60]="!api.tapperState().brokenMarkers.includes(m / 100)"
                  [class.border-white/10]="!api.tapperState().brokenMarkers.includes(m / 100)"
                  [class.text-slate-400]="!api.tapperState().brokenMarkers.includes(m / 100)"
                >
                  {{ m }}% {{ api.tapperState().brokenMarkers.includes(m / 100) ? '⚡' : '' }}
                </span>
              }
              <button
                type="button"
                data-cash-out="true"
                [disabled]="!api.canCashOut()"
                (click)="onCashOut($event)"
                [title]="api.canCashOut() ? 'Bank current height winnings and reset to 0%' : 'Unlocks above 85% elevation'"
                class="inline-flex items-center gap-1 px-2.5 sm:px-3 py-1 rounded-lg font-bold text-[11px] transition-colors whitespace-nowrap shrink-0 tabular-nums"
                [class.bg-emerald-500]="api.canCashOut()"
                [class.hover:bg-emerald-400]="api.canCashOut()"
                [class.text-slate-950]="api.canCashOut()"
                [class.shadow-sm]="api.canCashOut()"
                [class.cursor-pointer]="api.canCashOut()"
                [class.bg-slate-800/70]="!api.canCashOut()"
                [class.border]="!api.canCashOut()"
                [class.border-white/10]="!api.canCashOut()"
                [class.text-slate-400]="!api.canCashOut()"
                [class.opacity-50]="!api.canCashOut()"
                [class.cursor-not-allowed]="!api.canCashOut()"
              >
                <mat-icon class="text-sm">payments</mat-icon>
                <span>{{ cashOutButtonLabel() }}</span>
              </button>
            </div>
          </div>

          <!-- Core Charge-Up & Launch Row: Chalk Hands | CHARGE + LAUNCH! | Switch Stance + Fate Reels -->
          <div class="grid grid-cols-1 sm:grid-cols-[auto_1fr_auto] items-center gap-2 sm:gap-3">
            <div class="flex items-center justify-between sm:justify-start gap-2">
              <button
                type="button"
                data-chalk-hands="true"
                (click)="onChalkHands($event)"
                class="flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 px-3 py-2 sm:py-3 rounded-xl border text-xs sm:text-sm font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0"
                [class.bg-slate-100/15]="api.tapperState().chalkRemaining > 0"
                [class.border-slate-200/50]="api.tapperState().chalkRemaining > 0"
                [class.text-slate-50]="api.tapperState().chalkRemaining > 0"
                [class.bg-slate-800/80]="api.tapperState().chalkRemaining === 0"
                [class.border-white/10]="api.tapperState().chalkRemaining === 0"
                [class.text-slate-200]="api.tapperState().chalkRemaining === 0"
              >
                <mat-icon class="text-lg">front_hand</mat-icon>
                <span>{{ api.tapperState().chalkRemaining > 0 ? 'Chalked' : 'Chalk Hands' }}</span>
              </button>

              <button
                type="button"
                data-switch-stance="true"
                (click)="onSwitchStance($event)"
                class="sm:hidden flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-slate-800/80 hover:bg-slate-700 border border-white/10 text-slate-200 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <mat-icon class="text-lg">accessibility_new</mat-icon>
                <span>{{ tapperStanceLabel() }}</span>
              </button>
            </div>

            <!-- Dual Primary Launchpad: Rapid Tap CHARGE + LAUNCH! -->
            <div class="grid grid-cols-2 gap-2 w-full">
              <button
                type="button"
                data-charge-btn="true"
                [disabled]="api.tapperState().phase !== 'pushing'"
                (click)="onChargeTap($event)"
                class="w-full inline-flex items-center justify-center gap-1.5 px-2.5 sm:px-3.5 py-2.5 sm:py-3.5 rounded-2xl bg-amber-500 hover:bg-amber-400 active:scale-[0.97] disabled:opacity-45 disabled:cursor-not-allowed text-slate-950 font-display font-semibold text-sm sm:text-base tracking-wide shadow-md transition-transform cursor-pointer select-none whitespace-nowrap shrink-0"
              >
                <mat-icon class="text-lg sm:text-xl">bolt</mat-icon>
                <span>{{ chargeButtonLabel() }}</span>
                <span class="hidden md:inline text-[11px] font-sans font-medium opacity-75 tracking-normal">
                  [Space]
                </span>
              </button>

              <button
                type="button"
                data-launch-btn="true"
                [disabled]="!canLaunch()"
                (click)="onLaunch($event)"
                class="w-full inline-flex items-center justify-center gap-1.5 px-2.5 sm:px-3.5 py-2.5 sm:py-3.5 rounded-2xl font-display font-semibold text-sm sm:text-base tracking-wide shadow-md transition-transform select-none whitespace-nowrap shrink-0 tabular-nums"
                [class.bg-emerald-500]="canLaunch()"
                [class.hover:bg-emerald-400]="canLaunch()"
                [class.active:scale-[0.97]]="canLaunch()"
                [class.text-slate-950]="canLaunch()"
                [class.cursor-pointer]="canLaunch()"
                [class.bg-slate-800]="!canLaunch()"
                [class.border]="!canLaunch()"
                [class.border-white/10]="!canLaunch()"
                [class.text-slate-400]="!canLaunch()"
                [class.opacity-60]="!canLaunch()"
                [class.cursor-not-allowed]="!canLaunch()"
              >
                <mat-icon class="text-lg sm:text-xl">rocket_launch</mat-icon>
                <span>{{ launchButtonLabel() }}</span>
              </button>
            </div>

            <div class="flex items-center justify-between sm:justify-end gap-2">
              <button
                type="button"
                data-switch-stance="true"
                (click)="onSwitchStance($event)"
                class="hidden sm:inline-flex items-center justify-center gap-1.5 px-3 py-3 rounded-xl bg-slate-800/80 hover:bg-slate-700 border border-white/10 text-slate-200 text-xs sm:text-sm font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <mat-icon class="text-lg">accessibility_new</mat-icon>
                <span>{{ tapperStanceLabel() }}</span>
              </button>

              <button
                type="button"
                data-wager-tray-toggle="true"
                (click)="toggleWagerTray($event)"
                [attr.aria-expanded]="wagerTrayOpen()"
                class="inline-flex items-center justify-center gap-1.5 px-3 py-2 sm:py-3 rounded-xl border text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 w-full sm:w-auto"
                [class.bg-amber-500/20]="wagerTrayOpen()"
                [class.border-amber-400/50]="wagerTrayOpen()"
                [class.text-amber-200]="wagerTrayOpen()"
                [class.bg-slate-800/75]="!wagerTrayOpen()"
                [class.border-white/10]="!wagerTrayOpen()"
                [class.text-slate-300]="!wagerTrayOpen()"
              >
                <mat-icon class="text-lg">casino</mat-icon>
                <span>Fate Reels</span>
              </button>
            </div>
          </div>

          <!-- Expandable Gambling & B.E.E.P. Tray (Fate Reels, 2x Flip, 5x Dice, Undo, B.E.E.P.) -->
          @if (wagerTrayOpen()) {
            <div class="pt-3 border-t border-white/10 flex flex-col gap-2.5">
              <!-- 3-Reel Slot Machine Display + Outcome & Paytable Toggle -->
              <div class="flex flex-wrap items-center justify-between gap-2.5">
                <div class="flex items-center gap-2" data-slot-reels="true">
                  @for (symbol of api.reels(); track $index) {
                    <div
                      class="flex items-center justify-center gap-1.5 w-20 sm:w-24 h-9 rounded-lg bg-[#090c12] border transition-colors"
                      [class.border-amber-400/60]="api.reelLocks()[$index] && symbol === 'SUN'"
                      [class.border-rose-400/50]="api.reelLocks()[$index] && symbol === 'CRACK'"
                      [class.border-white/15]="!api.reelLocks()[$index] || (symbol !== 'SUN' && symbol !== 'CRACK')"
                      [attr.data-reel-index]="$index"
                      [attr.data-reel-symbol]="symbol"
                    >
                      <div
                        class="flex items-center gap-1"
                        [class.reel-spinning]="!api.reelLocks()[$index]"
                      >
                        <mat-icon class="text-base" [class]="reelMeta(symbol).toneClass">
                          {{ reelMeta(symbol).icon }}
                        </mat-icon>
                        <span class="text-[11px] font-medium text-slate-100">{{ reelMeta(symbol).label }}</span>
                      </div>
                    </div>
                  }
                </div>

                <div class="flex items-center gap-2.5 ml-auto">
                  <div class="text-right">
                    <div class="text-xs font-medium text-amber-300" data-reel-outcome="true">
                      {{ api.reelOutcomeLabel() }}
                    </div>
                    <div class="text-[11px] text-slate-400 tabular-nums" data-odds-preview="true">
                      Win {{ liveOddsDisplay().winPct }}% · Net +{{ liveOddsDisplay().netProfitXi }} Ξ
                    </div>
                  </div>

                  <button
                    type="button"
                    data-paytable-toggle="true"
                    (click)="togglePaytable()"
                    aria-label="Toggle slot odds paytable"
                    class="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-800/80 hover:bg-slate-700 text-slate-200 border border-white/10 text-xs cursor-pointer whitespace-nowrap"
                  >
                    <mat-icon class="text-sm">info_outline</mat-icon>
                    <span>Paytable</span>
                  </button>
                </div>
              </div>

              @if (paytableOpen()) {
                <div
                  data-paytable-panel="true"
                  class="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-300 pb-1.5 border-b border-white/10"
                >
                  <span><strong class="text-amber-300">3× Sun</strong> · +0.50× Payout &amp; 2× Climb</span>
                  <span aria-hidden="true">·</span>
                  <span><strong class="text-emerald-300">2× Obol</strong> · +0.25× Payout &amp; 1.35× Climb</span>
                  <span aria-hidden="true">·</span>
                  <span><strong class="text-rose-300">2+ Crack</strong> · Slip Downhill</span>
                </div>
              }

              <!-- Risk Stances + Stake Controls -->
              <div class="flex flex-wrap items-center justify-between gap-2">
                <div class="flex flex-wrap items-center gap-1.5">
                  @for (stance of stanceOptions; track stance.id) {
                    <button
                      type="button"
                      [attr.data-stance]="stance.id"
                      (click)="selectStance(stance.id)"
                      class="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-xs border transition-colors cursor-pointer whitespace-nowrap"
                      [class.bg-amber-500/20]="api.selectedStance() === stance.id"
                      [class.border-amber-400/50]="api.selectedStance() === stance.id"
                      [class.text-amber-200]="api.selectedStance() === stance.id"
                      [class.bg-slate-800/70]="api.selectedStance() !== stance.id"
                      [class.border-white/10]="api.selectedStance() !== stance.id"
                      [class.text-slate-300]="api.selectedStance() !== stance.id"
                    >
                      <mat-icon class="text-sm">{{ stance.icon }}</mat-icon>
                      <span>{{ stance.label }}</span>
                      <span class="text-[11px] opacity-80 tabular-nums">{{ stance.multiplierText }}</span>
                    </button>
                  }
                </div>

                <div class="flex flex-wrap items-center gap-1.5">
                  @for (preset of tributePresets; track preset) {
                    <button
                      type="button"
                      (click)="selectPreset(preset)"
                      class="px-2 py-1 rounded-lg text-xs border transition-colors cursor-pointer tabular-nums whitespace-nowrap"
                      [class.bg-amber-500/20]="tributeValue() === preset"
                      [class.border-amber-400/50]="tributeValue() === preset"
                      [class.text-amber-200]="tributeValue() === preset"
                      [class.bg-slate-800/70]="tributeValue() !== preset"
                      [class.border-white/10]="tributeValue() !== preset"
                      [class.text-slate-300]="tributeValue() !== preset"
                    >
                      {{ preset }} Ξ
                    </button>
                  }

                  <div class="relative flex items-center">
                    <input
                      type="number"
                      step="0.5"
                      min="0.1"
                      aria-label="Tribute amount in Xi"
                      [formControl]="tributeControl"
                      class="w-16 px-2 py-1 rounded-lg bg-[#090c12] border border-white/15 text-slate-50 text-xs text-right tabular-nums focus:outline-none focus:border-amber-400"
                    />
                    <span class="ml-1 text-xs text-amber-300">Ξ</span>
                  </div>

                  <button
                    type="button"
                    data-all-in="true"
                    (click)="setAllIn()"
                    class="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-200 border border-rose-400/30 text-xs cursor-pointer whitespace-nowrap"
                  >
                    <mat-icon class="text-sm">whatshot</mat-icon>
                    <span>All-In</span>
                  </button>
                </div>
              </div>

              <!-- Spin, 2x Flip, 5x Dice, Undo, B.E.E.P. -->
              <div class="flex flex-wrap items-center justify-between gap-2">
                <div class="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    data-push-boulder="true"
                    [disabled]="api.isBusy()"
                    (click)="onPushBoulder()"
                    class="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 font-display font-semibold text-xs transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <mat-icon class="text-base">casino</mat-icon>
                    <span>{{ pushButtonLabel() }}</span>
                  </button>

                  <button
                    type="button"
                    data-double-or-nothing="true"
                    [disabled]="api.isBusy()"
                    (click)="onSideWager('double_or_nothing')"
                    class="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 disabled:opacity-40 text-emerald-200 border border-emerald-400/35 text-xs transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <mat-icon class="text-base">monetization_on</mat-icon>
                    <span>2× Flip</span>
                  </button>

                  <button
                    type="button"
                    data-fate-dice="true"
                    [disabled]="api.isBusy()"
                    (click)="onSideWager('fate_dice')"
                    class="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 disabled:opacity-40 text-amber-200 border border-amber-400/35 text-xs transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <mat-icon class="text-base">auto_awesome</mat-icon>
                    <span>5× Dice</span>
                  </button>

                  <button
                    type="button"
                    data-compensate="true"
                    [disabled]="api.isBusy() || !api.session()?.can_compensate"
                    (click)="onCompensate()"
                    class="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-slate-100 border border-white/10 text-xs transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <mat-icon class="text-base">undo</mat-icon>
                    <span>Undo</span>
                  </button>
                </div>

                <form (submit)="onSubmitBeep($event)" class="flex-1 min-w-52 flex items-center gap-1.5">
                  <div class="relative flex-1 flex items-center">
                    <mat-icon class="absolute left-2.5 text-amber-400 text-base pointer-events-none">
                      terminal
                    </mat-icon>
                    <input
                      type="text"
                      [formControl]="beepControl"
                      aria-label="B.E.E.P. natural language command"
                      placeholder="Command — spin 2 xi, fate dice, verify aegis"
                      class="w-full pl-8 pr-2.5 py-1.5 rounded-xl bg-[#090c12] border border-white/12 text-slate-100 placeholder:text-slate-400 text-xs focus:outline-none focus:border-amber-400"
                    />
                  </div>
                  <button
                    type="submit"
                    [disabled]="api.isBusy()"
                    aria-label="Send command to B.E.E.P."
                    class="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-sky-500/20 hover:bg-sky-500/30 disabled:opacity-40 text-sky-200 border border-sky-400/30 text-xs transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <mat-icon class="text-base">send</mat-icon>
                    <span>Send</span>
                  </button>
                </form>
              </div>
            </div>
          }
        </div>
      }
    </div>
  `,
})
export class ControlDock {
  protected readonly api = inject(AscentApi);
  protected readonly auth = inject(AppwriteAuth);
  private readonly destroyRef = inject(DestroyRef);
  protected readonly tributePresets = [0.5, 1, 2.5, 5];
  protected readonly stanceOptions: StanceOption[] = [
    { id: 'steady', label: 'Steady', multiplierText: '1.5×', icon: 'shield' },
    { id: 'bold', label: 'Bold', multiplierText: '2.5×', icon: 'local_fire_department' },
    { id: 'hubris', label: 'Hubris', multiplierText: '4.0×', icon: 'bolt' },
  ];
  protected readonly wagerTrayOpen = signal<boolean>(false);
  protected readonly paytableOpen = signal<boolean>(false);

  protected readonly tributeControl = new FormControl<number>(1.5, { nonNullable: true });
  protected readonly tributeValue = toSignal(this.tributeControl.valueChanges, {
    initialValue: 1.5,
  });
  protected readonly beepControl = new FormControl<string>('', { nonNullable: true });
  private readonly sparklineSvg = viewChild<ElementRef<SVGSVGElement>>('sparklineSvg');
  private readonly timingMarkerRef = viewChild<ElementRef<HTMLDivElement>>('timingMarker');

  protected readonly progressPercentDisplay = computed(() => {
    const ratio = this.api.tapperState().progressRatio;
    return Math.min(100, Math.max(0, Math.round(ratio * 100)));
  });

  protected readonly gritDisplay = computed(() => {
    return Math.round(this.api.tapperState().grit);
  });

  protected readonly boulderTierDisplay = computed(() => {
    return getBoulderTierLabel(this.api.tapperState().boulderTier);
  });

  protected readonly tapperStanceLabel = computed(() => {
    return getStanceLabel(this.api.tapperState().stance);
  });

  protected readonly chargePercentDisplay = computed(() => {
    const power = this.api.tapperState().chargePower;
    return Math.min(100, Math.max(0, Math.round(power * 100)));
  });

  protected readonly canLaunch = computed(() => {
    const state = this.api.tapperState();
    return (
      state.phase === 'pushing' &&
      state.chargePower > 0 &&
      !this.api.isBusy() &&
      this.api.canAffordCharge()
    );
  });

  protected readonly cashOutButtonLabel = computed(() => {
    if (!this.api.canCashOut()) return 'CASH OUT (>85%)';
    const preview = this.api.cashOutPreviewXi().toFixed(2);
    if (this.api.tapperState().phase === 'teetering') {
      return `CASH OUT (+${preview} Ξ) · ${this.api.teeterSecondsLeft().toFixed(1)}s`;
    }
    return `CASH OUT (+${preview} Ξ)`;
  });

  protected readonly chargeButtonLabel = computed(() => {
    const state = this.api.tapperState();
    if (state.phase === 'launching') return 'LAUNCHING...';
    if (state.phase === 'teetering') return 'TEETERING...';
    if (state.phase === 'jackpot_euphoria') return 'OVER THE TOP!';
    if (state.phase === 'crane_drop') return 'NEW BOULDER...';
    if (state.chargePower >= 1) return 'MAXED';
    return 'CHARGE';
  });

  protected readonly launchButtonLabel = computed(() => {
    const state = this.api.tapperState();
    if (state.phase === 'launching') return 'IN FLIGHT...';
    if (state.chargePower > 0) {
      return `LAUNCH · ${this.api.chargeMetrics().betXi.toFixed(2)} Ξ`;
    }
    return 'LAUNCH!';
  });

  protected reelMeta(symbol: ReelSymbol): ReelMeta {
    return REEL_SYMBOL_MAP[symbol];
  }

  protected toggleWagerTray(event: Event): void {
    if (event.currentTarget instanceof HTMLElement) event.currentTarget.blur();
    this.wagerTrayOpen.update((v) => !v);
  }

  protected togglePaytable(): void {
    this.paytableOpen.update((v) => !v);
  }

  protected readonly liveOddsDisplay = computed(() => {
    const state = this.api.displayedState();
    const stance = this.api.selectedStance();
    const stake = Math.max(0.01, Number(this.tributeValue()) || 1.5);
    const altitudeRatio = Math.min(1, Math.max(0, (state?.altitudeMm ?? 0) / 1_000_000));
    const streak = state?.streakCount ?? 0;

    let threshold = 4500 + Math.floor(altitudeRatio * 3500);
    let baseMult = 1.5;
    if (stance === 'bold') {
      threshold = 5800 + Math.floor(altitudeRatio * 2700);
      baseMult = 2.5;
    } else if (stance === 'hubris') {
      threshold = 7400 + Math.floor(altitudeRatio * 1800);
      baseMult = 4.0;
    }

    const streakBonus = Math.min(5, streak) * 0.15;
    const totalMult = baseMult + streakBonus;
    const winPct = Math.round(((10_000 - threshold) / 10_000) * 100);
    const netProfitXi = (stake * (totalMult - 1)).toFixed(2);
    return { winPct, netProfitXi };
  });

  protected readonly sparklinePoints = computed<SparklinePoint[]>(() => {
    const history = this.api.pushHistory();
    let chronologicalOutcomes: ('reprieve' | 'slip')[];

    if (history.length > 0) {
      chronologicalOutcomes = history
        .slice(0, 20)
        .reverse()
        .map((entry) => entry.outcome);
    } else {
      const outbox = this.api.session()?.outbox_events ?? [];
      chronologicalOutcomes = outbox
        .filter(
          (evt) =>
            evt.eventType === 'ReprieveConferred' || evt.eventType === 'SlipOccurred'
        )
        .slice(0, 20)
        .reverse()
        .map((evt) => (evt.eventType === 'ReprieveConferred' ? 'reprieve' : 'slip'));
    }

    let reprieves = 0;
    return chronologicalOutcomes.map((outcome, index) => {
      if (outcome === 'reprieve') reprieves += 1;
      return {
        index,
        rate: (reprieves / (index + 1)) * 100,
        outcome,
      };
    });
  });

  protected readonly successRateDisplay = computed(() => {
    const points = this.sparklinePoints();
    if (points.length === 0) return '—';
    const latest = points[points.length - 1];
    return `${Math.round(latest.rate)}%`;
  });

  constructor() {
    afterNextRender(() => {
      const marker = this.timingMarkerRef()?.nativeElement ?? null;
      this.api.registerTimingMarkerEl(marker);
    });

    afterRenderEffect(() => {
      const marker = this.timingMarkerRef()?.nativeElement ?? null;
      this.api.registerTimingMarkerEl(marker);

      const svgEl = this.sparklineSvg()?.nativeElement;
      if (!svgEl) return;
      this.renderSparkline(svgEl, this.sparklinePoints());
    });

    this.destroyRef.onDestroy(() => {
      this.api.registerTimingMarkerEl(null);
    });
  }

  private renderSparkline(svgEl: SVGSVGElement, points: SparklinePoint[]): void {
    const width = 96;
    const height = 28;
    const padX = 4;
    const padY = 4;

    const svg = select(svgEl);
    svg.selectAll('*').remove();

    svg
      .append('line')
      .attr('x1', padX)
      .attr('x2', width - padX)
      .attr('y1', height / 2)
      .attr('y2', height / 2)
      .attr('stroke', 'rgba(148, 163, 184, 0.3)')
      .attr('stroke-width', 1)
      .attr('stroke-dasharray', '2,2');

    if (points.length === 0) {
      return;
    }

    const xScale = scaleLinear()
      .domain([0, Math.max(1, points.length - 1)])
      .range([padX, width - padX]);
    const yScale = scaleLinear()
      .domain([0, 100])
      .range([height - padY, padY]);

    if (points.length >= 2) {
      const areaGen = area<SparklinePoint>()
        .x((d) => xScale(d.index))
        .y0(height - padY)
        .y1((d) => yScale(d.rate))
        .curve(curveMonotoneX);

      svg
        .append('path')
        .datum(points)
        .attr('d', areaGen)
        .attr('fill', 'rgba(52, 211, 153, 0.16)');

      const lineGen = line<SparklinePoint>()
        .x((d) => xScale(d.index))
        .y((d) => yScale(d.rate))
        .curve(curveMonotoneX);

      svg
        .append('path')
        .datum(points)
        .attr('d', lineGen)
        .attr('fill', 'none')
        .attr('stroke', '#34d399')
        .attr('stroke-width', 1.75)
        .attr('stroke-linecap', 'round');
    } else {
      const yPos = yScale(points[0].rate);
      svg
        .append('line')
        .attr('x1', padX)
        .attr('x2', width - padX)
        .attr('y1', yPos)
        .attr('y2', yPos)
        .attr('stroke', '#34d399')
        .attr('stroke-width', 1.5);
    }

    svg
      .selectAll('circle')
      .data(points)
      .enter()
      .append('circle')
      .attr('cx', (d) => (points.length === 1 ? width / 2 : xScale(d.index)))
      .attr('cy', (d) => yScale(d.rate))
      .attr('r', (_d, i) => (i === points.length - 1 ? 2.6 : 1.7))
      .attr('fill', (d) => (d.outcome === 'reprieve' ? '#fbbf24' : '#f43f5e'));
  }

  protected readonly balanceDisplay = computed(() => {
    const micro = this.api.displayedState()?.balanceMicroXi ?? 25_000_000;
    return (micro / 1_000_000).toFixed(2);
  });

  protected readonly pushButtonLabel = computed(() => {
    if (this.api.reelSpinning()) return 'Spinning...';
    if (this.api.isBusy()) return 'Settling...';
    if (this.api.session()?.phase === 'SUMMIT_REACHED') return 'Trigger Recurrence';
    return 'Spin & Push';
  });

  protected onChargeTap(event: Event): void {
    if (event.currentTarget instanceof HTMLElement) event.currentTarget.blur();
    this.api.chargeTap();
  }

  protected onClearCharge(event: Event): void {
    if (event.currentTarget instanceof HTMLElement) event.currentTarget.blur();
    this.api.clearCharge();
  }

  protected onRefillTreasury(event: Event): void {
    if (event.currentTarget instanceof HTMLElement) event.currentTarget.blur();
    void this.api.createNewSession(25);
  }

  protected onLaunch(event: Event): void {
    if (event.currentTarget instanceof HTMLElement) event.currentTarget.blur();
    void this.api.launchBoulder();
  }

  protected onCashOut(event: Event): void {
    if (event.currentTarget instanceof HTMLElement) event.currentTarget.blur();
    void this.api.cashOut();
  }

  protected onChalkHands(event: Event): void {
    if (event.currentTarget instanceof HTMLElement) event.currentTarget.blur();
    this.api.chalkHands();
  }

  protected onSwitchStance(event: Event): void {
    if (event.currentTarget instanceof HTMLElement) event.currentTarget.blur();
    this.api.switchTapperStance();
  }

  protected selectStance(stance: WagerStance): void {
    this.api.setStance(stance);
  }

  protected selectPreset(value: number): void {
    this.tributeControl.setValue(value);
  }

  protected setAllIn(): void {
    const balMicro = this.api.displayedState()?.balanceMicroXi ?? 25_000_000;
    const allInXi = Math.max(0.1, Math.floor((balMicro / 1_000_000) * 100) / 100);
    this.tributeControl.setValue(allInXi);
  }

  protected onPushBoulder(): void {
    const val = Number(this.tributeControl.value);
    void this.api.pushBoulder(val > 0 ? val : 1, this.api.selectedStance());
  }

  protected onSideWager(mode: 'double_or_nothing' | 'fate_dice'): void {
    const val = Number(this.tributeControl.value);
    void this.api.playSideWager(val > 0 ? val : 1, mode);
  }

  protected onCompensate(): void {
    void this.api.compensateLastPush();
  }

  protected onSubmitBeep(event: Event): void {
    event.preventDefault();
    const prompt = this.beepControl.value.trim();
    if (!prompt) return;
    this.beepControl.setValue('');
    void this.api.sendBeepCommand(prompt);
  }

  protected onToggleMute(event: Event): void {
    if (event.currentTarget instanceof HTMLElement) event.currentTarget.blur();
    this.api.toggleMute();
  }

  protected onCycleCamera(event: Event): void {
    if (event.currentTarget instanceof HTMLElement) event.currentTarget.blur();
    this.api.cycleCameraPreset();
  }

  protected onOpenAegis(event: Event): void {
    if (event.currentTarget instanceof HTMLElement) event.currentTarget.blur();
    this.api.setAegisOpen(!this.api.aegisOpen());
  }

  protected onOpenAuth(event: Event): void {
    if (event.currentTarget instanceof HTMLElement) event.currentTarget.blur();
    this.auth.openAuthModal('signin');
  }

  protected onToggleDock(event: Event): void {
    if (event.currentTarget instanceof HTMLElement) event.currentTarget.blur();
    this.api.toggleDock();
  }

  protected onWindowKeydown(event: KeyboardEvent): void {
    if (this.api.appState() !== 'playing' || this.api.aegisOpen() || this.auth.authModalOpen()) return;
    if (event.ctrlKey || event.metaKey || event.altKey) return;

    const target = event.target as HTMLElement | null;
    if (
      target instanceof HTMLInputElement ||
      target instanceof HTMLTextAreaElement ||
      target instanceof HTMLSelectElement
    ) {
      return;
    }

    if (event.code === 'Space' || event.key === ' ') {
      if (target instanceof HTMLButtonElement) return;
      event.preventDefault();
      this.api.chargeTap();
    } else if (event.key === 'Enter') {
      if (target instanceof HTMLButtonElement || !this.canLaunch()) return;
      event.preventDefault();
      void this.api.launchBoulder();
    } else if (event.key.toLowerCase() === 'h') {
      this.api.toggleDock();
    } else if (event.key.toLowerCase() === 'm') {
      this.api.toggleMute();
    }
  }
}
