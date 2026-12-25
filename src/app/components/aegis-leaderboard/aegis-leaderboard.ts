import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { AscentApi } from '../../services/ascent-api';

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-aegis-leaderboard',
  imports: [MatIconModule],
  template: `
    <div data-aegis-leaderboard="true">
      <div class="flex items-center justify-between gap-3 mb-2.5">
        <div class="flex items-center gap-2">
          <mat-icon class="text-amber-400 text-lg">emoji_events</mat-icon>
          <h3 class="font-display text-sm font-medium text-slate-200">
            Top 10 Pilgrims by Ξ Balance
          </h3>
        </div>

        <button
          type="button"
          (click)="api.loadLeaderboard()"
          [disabled]="api.leaderboardLoading()"
          aria-label="Refresh Leaderboard"
          class="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-slate-200 border border-white/10 text-xs transition-colors cursor-pointer"
        >
          <mat-icon class="text-sm">refresh</mat-icon>
          <span>Refresh</span>
        </button>
      </div>

      @if (api.leaderboard().length === 0) {
        <div
          class="rounded-xl px-4 py-3 bg-[#171d2b] border border-white/10 text-xs text-slate-400"
        >
          {{
            api.leaderboardLoading()
              ? 'Querying libSQL ledger...'
              : 'No pilgrims recorded yet.'
          }}
        </div>
      } @else {
        <div class="rounded-xl bg-[#171d2b] border border-white/10 divide-y divide-white/8 overflow-hidden">
          @for (entry of api.leaderboard(); track entry.userId) {
            <div
              class="px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs"
              [class.bg-amber-500/12]="isCurrentPilgrim(entry.userId)"
            >
              <div class="flex items-center gap-3 min-w-0">
                <span
                  class="w-6 text-right font-display font-semibold tabular-nums"
                  [class.text-amber-400]="entry.rank === 1"
                  [class.text-slate-300]="entry.rank > 1"
                >
                  #{{ entry.rank }}
                </span>

                <div class="min-w-0">
                  <div class="text-slate-100 font-medium truncate">
                    {{ entry.displayName ?? formatUserId(entry.userId) }}
                    @if (isCurrentPilgrim(entry.userId)) {
                      <span class="ml-1.5 text-amber-300">(You)</span>
                    }
                  </div>
                  <div class="text-slate-400 text-[11px] tabular-nums">
                    {{ entry.reprieveCount }} reprieves / {{ entry.totalPushes }} pushes
                  </div>
                </div>
              </div>

              <div class="shrink-0 font-display text-sm font-semibold text-amber-300 tabular-nums">
                {{ formatCredits(entry.credits) }} Ξ
              </div>
            </div>
          }
        </div>
      }
    </div>
  `,
})
export class AegisLeaderboard {
  protected readonly api = inject(AscentApi);

  protected isCurrentPilgrim(userId: string): boolean {
    return this.api.session()?.pilgrim_id === userId;
  }

  protected formatUserId(userId: string): string {
    if (userId.length <= 18) return userId;
    return `${userId.slice(0, 8)}…${userId.slice(-6)}`;
  }

  protected formatCredits(credits: number): string {
    return credits.toFixed(2);
  }
}
