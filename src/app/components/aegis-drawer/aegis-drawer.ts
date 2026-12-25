import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { AscentApi } from '../../services/ascent-api';
import { AegisLeaderboard } from '../aegis-leaderboard/aegis-leaderboard';

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-aegis-drawer',
  imports: [MatIconModule, AegisLeaderboard],
  host: {
    class: 'fixed inset-0 z-30 flex items-center justify-center p-4 bg-black/60',
    '(window:keydown.escape)': 'close()',
  },
  template: `
    <div
      class="w-full max-w-2xl max-h-[85vh] rounded-2xl bg-[#111621] border border-white/15 text-slate-100 shadow-xl flex flex-col overflow-hidden"
      role="dialog"
      aria-modal="true"
      aria-label="Aegis Integrity Ledger"
    >
      <div class="flex items-center justify-between px-5 py-4 border-b border-white/10">
        <div class="flex items-center gap-2.5">
          <mat-icon
            [class.text-emerald-400]="api.session()?.aegis_valid !== false"
            [class.text-rose-400]="api.session()?.aegis_valid === false"
          >
            verified_user
          </mat-icon>
          <h2 class="font-display text-lg font-semibold text-slate-50">
            Aegis Integrity Ledger
          </h2>
        </div>

        <button
          type="button"
          (click)="close()"
          aria-label="Close Aegis Drawer"
          class="inline-flex items-center justify-center w-9 h-9 rounded-xl hover:bg-white/10 text-slate-300 cursor-pointer"
        >
          <mat-icon>close</mat-icon>
        </button>
      </div>

      @if (api.session(); as sess) {
        <div class="p-5 overflow-y-auto space-y-5">
          <!-- Summary Banner -->
          <div
            class="rounded-xl p-4 border flex flex-wrap items-center justify-between gap-4"
            [class.bg-emerald-950/35]="sess.aegis_valid"
            [class.border-emerald-500/30]="sess.aegis_valid"
            [class.bg-rose-950/35]="!sess.aegis_valid"
            [class.border-rose-500/30]="!sess.aegis_valid"
          >
            <div>
              <div class="font-display text-base font-medium text-slate-50">
                {{
                  sess.aegis_valid
                    ? 'Cryptographic DNA Chain Verified'
                    : 'Chain Integrity Anomaly Detected'
                }}
              </div>
              <div class="text-xs text-slate-300 mt-1">
                {{ sess.execution_frames.length }} execution frames audited ·
                {{ api.totalCostCredits() }} CostCredits consumed
              </div>
            </div>

            @if (api.replayStepIndex() !== null) {
              <button
                type="button"
                (click)="api.previewReplayStep(null)"
                class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500 text-slate-950 text-xs font-medium cursor-pointer"
              >
                <mat-icon class="text-base">live_tv</mat-icon>
                <span>Exit Step Preview</span>
              </button>
            }
          </div>

          <!-- Top 10 Leaderboard -->
          <app-aegis-leaderboard />

          <!-- libSQL Push, Slip & Reprieve History -->
          <div data-push-history-panel="true">
            <h3 class="font-display text-sm font-medium text-slate-200 mb-2.5">
              Push, Slip &amp; Reprieve Log (libSQL)
            </h3>
            @if (api.pushHistory().length === 0) {
              <div class="rounded-xl px-4 py-3 bg-[#171d2b] border border-white/10 text-xs text-slate-400">
                No push attempts logged yet for this pilgrim.
              </div>
            } @else {
              <div class="rounded-xl bg-[#171d2b] border border-white/10 divide-y divide-white/8 overflow-hidden">
                @for (entry of api.pushHistory().slice(0, 10); track entry.id) {
                  <div class="px-3.5 py-2 flex items-center justify-between gap-3 text-xs tabular-nums">
                    <div class="flex items-center gap-2 min-w-0">
                      <mat-icon
                        class="text-base shrink-0"
                        [class.text-emerald-300]="entry.outcome === 'reprieve'"
                        [class.text-rose-300]="entry.outcome === 'slip'"
                      >
                        {{ entry.outcome === 'reprieve' ? 'trending_up' : 'trending_down' }}
                      </mat-icon>
                      <div class="min-w-0">
                        <div class="font-medium text-slate-100 truncate">
                          {{ entry.outcome === 'reprieve' ? 'Reprieve' : 'Slip' }}
                          · {{ entry.tributeAmount.toFixed(2) }} Ξ
                          @if (entry.altitudeAfterMm !== undefined && entry.altitudeAfterMm > 0) {
                            <span class="text-slate-400">
                              · {{ (entry.altitudeAfterMm / 1000).toFixed(1) }} m
                            </span>
                          }
                        </div>
                        <div class="text-[11px] text-slate-400">
                          Odds {{ (entry.reprieveProbability * 100).toFixed(0) }}% · Balance {{ entry.balanceAfter.toFixed(2) }} Ξ
                        </div>
                      </div>
                    </div>

                    <div
                      class="shrink-0 font-display font-semibold"
                      [class.text-emerald-300]="entry.creditDelta >= 0"
                      [class.text-rose-300]="entry.creditDelta < 0"
                    >
                      {{ entry.creditDelta >= 0 ? '+' : '' }}{{ entry.creditDelta.toFixed(2) }} Ξ
                    </div>
                  </div>
                }
              </div>
            }
          </div>

          <!-- Execution Frames -->
          <div>
            <h3 class="font-display text-sm font-medium text-slate-200 mb-2.5">
              Execution Frame Chain (Time-Travel Replay)
            </h3>
            <div class="space-y-2">
              @for (frame of sess.execution_frames; track frame.stepIndex) {
                <div
                  class="rounded-xl p-3 bg-[#171d2b] border flex items-center justify-between gap-3"
                  [class.border-amber-400/50]="api.replayStepIndex() === frame.stepIndex"
                  [class.border-white/10]="api.replayStepIndex() !== frame.stepIndex"
                >
                  <div class="min-w-0">
                    <div class="text-sm text-slate-100 font-medium">
                      Step {{ frame.stepIndex }} · {{ formatAction(frame.toolAction) }}
                    </div>
                    <div class="text-xs text-slate-400 truncate mt-0.5">
                      DNA {{ shortHash(frame.dnaHash) }} · {{ frame.costCredits }} Credits
                    </div>
                  </div>

                  <button
                    type="button"
                    (click)="toggleReplay(frame.stepIndex)"
                    class="shrink-0 inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-100 border border-white/10 text-xs cursor-pointer"
                  >
                    <mat-icon class="text-base">history</mat-icon>
                    <span>
                      {{ api.replayStepIndex() === frame.stepIndex ? 'Viewing' : 'Replay' }}
                    </span>
                  </button>
                </div>
              }
            </div>
          </div>

          <!-- Outbox Events -->
          <div>
            <h3 class="font-display text-sm font-medium text-slate-200 mb-2.5">
              Transactional Outbox Events
            </h3>
            <div class="space-y-1.5">
              @for (evt of sess.outbox_events; track evt.messageId) {
                <div
                  class="rounded-lg px-3 py-2 bg-[#0d1119] border border-white/8 flex items-center justify-between gap-2 text-xs"
                >
                  <span class="text-amber-300 font-medium">{{ evt.eventType }}</span>
                  <span class="text-slate-400 truncate max-w-[60%]">
                    {{ evt.payload }}
                  </span>
                </div>
              }
            </div>
          </div>
        </div>
      }
    </div>
  `,
})
export class AegisDrawer {
  protected readonly api = inject(AscentApi);

  protected close(): void {
    this.api.setAegisOpen(false);
  }

  protected toggleReplay(stepIndex: number): void {
    if (this.api.replayStepIndex() === stepIndex) {
      this.api.previewReplayStep(null);
    } else {
      this.api.previewReplayStep(stepIndex);
    }
  }

  protected shortHash(hash: string): string {
    if (hash.length <= 16) return hash;
    return `${hash.slice(0, 10)}…${hash.slice(-6)}`;
  }

  protected formatAction(action: string): string {
    switch (action) {
      case 'start_ascent_session':
        return 'Session Initialized';
      case 'offer_tribute_and_push':
        return 'Tribute & Boulder Push';
      case 'compensate_failed_push':
        return 'Saga Push Compensated';
      case 'wager_side_bet':
        return 'Tartarus Side Wager';
      default:
        return action;
    }
  }
}
