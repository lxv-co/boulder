import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { AppwriteAuth } from '../../services/appwrite-auth';
import { AscentApi } from '../../services/ascent-api';

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-title-overlay',
  imports: [MatIconModule],
  host: {
    class: 'fixed inset-0 z-10 pointer-events-none flex flex-col justify-between p-8 md:p-14',
    '(window:keydown)': 'onKeydown($event)',
  },
  template: `
    <div class="max-w-md pointer-events-auto pt-4 md:pt-8 select-none">
      <!-- Bespoke Mythic Boulder & Klepsydra Emblem -->
      <svg
        viewBox="0 0 84 44"
        class="w-20 h-11 mb-5 text-amber-400"
        fill="none"
        aria-hidden="true"
      >
        <path
          d="M6 38 L52 10 L78 38"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
          opacity="0.7"
        />
        <circle
          cx="34"
          cy="15"
          r="9"
          stroke="#f8fafc"
          stroke-width="2.2"
          fill="rgba(245, 158, 11, 0.22)"
        />
        <path
          d="M65 8 C70 15 70 21 65 26 C60 21 60 15 65 8 Z"
          stroke="#38bdf8"
          stroke-width="1.8"
          fill="rgba(56, 189, 248, 0.25)"
        />
      </svg>

      <h1
        class="font-display text-4xl md:text-5xl font-semibold tracking-tight text-slate-50 leading-tight mb-4"
        style="text-shadow: 0 4px 24px rgba(0, 0, 0, 0.85)"
      >
        Sisyphus's Ascent
      </h1>

      <p
        class="text-base md:text-lg text-slate-200 leading-relaxed mb-8 max-w-sm"
        style="text-shadow: 0 2px 12px rgba(0, 0, 0, 0.9)"
      >
        Tap to charge your heave, launch the stone up Mount Tartarus, and cash out before gravity claims it.
      </p>

      <div class="flex flex-wrap items-center gap-3">
        <button
          type="button"
          data-start="true"
          (click)="start($event)"
          class="inline-flex items-center gap-2.5 px-7 py-3.5 rounded-xl bg-amber-500 hover:bg-amber-400 active:scale-[0.98] text-slate-950 font-display font-semibold text-base transition-all cursor-pointer shadow-md whitespace-nowrap shrink-0"
        >
          <mat-icon>play_arrow</mat-icon>
          <span>Begin Ascent</span>
        </button>

        <button
          type="button"
          data-title-auth="true"
          (click)="openAuth($event)"
          class="inline-flex items-center gap-2 px-4 py-3.5 rounded-xl bg-[#10141d]/[0.92] hover:bg-[#1b2232] text-slate-100 border border-white/15 font-display font-medium text-sm transition-colors cursor-pointer whitespace-nowrap shrink-0"
        >
          <mat-icon class="text-amber-300 text-lg">{{ auth.isAuthenticated() ? 'verified_user' : 'login' }}</mat-icon>
          <span>{{ auth.user()?.name ?? 'Sign In' }}</span>
        </button>
      </div>
    </div>

    <div
      class="text-xs md:text-sm text-slate-300 tracking-wide select-none pb-1"
      style="text-shadow: 0 2px 10px rgba(0, 0, 0, 0.95)"
    >
      Orbit: Drag · Zoom: Scroll · Press Enter or Space to begin
    </div>
  `,
})
export class TitleOverlay {
  private readonly api = inject(AscentApi);
  protected readonly auth = inject(AppwriteAuth);

  protected start(event: Event): void {
    if (event.currentTarget instanceof HTMLElement) {
      event.currentTarget.blur();
    }
    this.api.enterPlaying();
  }

  protected openAuth(event: Event): void {
    if (event.currentTarget instanceof HTMLElement) {
      event.currentTarget.blur();
    }
    this.auth.openAuthModal('signin');
  }

  protected onKeydown(event: KeyboardEvent): void {
    if (this.auth.authModalOpen()) return;
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      this.api.enterPlaying();
    }
  }
}
