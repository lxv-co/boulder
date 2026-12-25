import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatIconModule } from '@angular/material/icon';
import { AscentApi } from '../../services/ascent-api';
import { AppwriteAuth } from '../../services/appwrite-auth';

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-auth-modal',
  imports: [ReactiveFormsModule, MatIconModule],
  host: {
    class: 'fixed inset-0 z-40 flex items-center justify-center p-4 bg-black/70',
    '(window:keydown.escape)': 'close()',
  },
  template: `
    <div
      data-auth-modal="true"
      class="w-full max-w-md rounded-2xl bg-[#111621] border border-white/15 text-slate-100 shadow-xl overflow-hidden"
      role="dialog"
      aria-modal="true"
      aria-label="Appwrite Pilgrim Account"
    >
      <div class="flex items-center justify-between px-5 py-4 border-b border-white/10">
        <div class="flex items-center gap-2.5">
          <mat-icon class="text-amber-400">account_circle</mat-icon>
          <h2 class="font-display text-lg font-semibold text-slate-50">
            {{ auth.isAuthenticated() ? 'Pilgrim Account' : 'Appwrite Sign In' }}
          </h2>
        </div>

        <button
          type="button"
          data-auth-close="true"
          (click)="close()"
          aria-label="Close Account Dialog"
          class="inline-flex items-center justify-center w-9 h-9 rounded-xl hover:bg-white/10 text-slate-300 cursor-pointer"
        >
          <mat-icon>close</mat-icon>
        </button>
      </div>

      <div class="p-5 space-y-4">
        @if (auth.isAuthenticated() && auth.user(); as currentUser) {
          <div class="rounded-xl p-4 bg-[#171d2b] border border-emerald-400/30 space-y-2.5">
            <div class="flex items-center justify-between gap-3">
              <div>
                <div class="font-display text-base font-semibold text-slate-50">
                  {{ currentUser.name }}
                </div>
                <div class="text-xs text-slate-300">{{ currentUser.email }}</div>
              </div>
              <span class="inline-flex items-center gap-1 text-xs text-emerald-300 font-medium">
                <mat-icon class="text-sm">verified</mat-icon>
                <span>Verified</span>
              </span>
            </div>

            <div class="pt-2 border-t border-white/10 flex items-center justify-between text-xs text-slate-300 tabular-nums">
              <span>Linked Treasury</span>
              <span class="font-display font-semibold text-amber-300">
                {{ api.treasuryXi().toFixed(2) }} Ξ
              </span>
            </div>
          </div>

          <div class="flex items-center justify-end gap-2">
            <button
              type="button"
              (click)="close()"
              class="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 border border-white/10 text-xs font-medium cursor-pointer whitespace-nowrap shrink-0"
            >
              <mat-icon class="text-sm">arrow_back</mat-icon>
              <span>Return to Slope</span>
            </button>

            <button
              type="button"
              data-auth-signout="true"
              [disabled]="auth.isBusy()"
              (click)="onSignOut()"
              class="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-rose-500/20 hover:bg-rose-500/30 text-rose-200 border border-rose-400/35 text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0"
            >
              <mat-icon class="text-sm">logout</mat-icon>
              <span>Sign Out</span>
            </button>
          </div>
        } @else {
          @if (auth.configLoaded() && !auth.configured()) {
            <div
              data-appwrite-setup-notice="true"
              class="rounded-xl p-3.5 bg-amber-950/35 border border-amber-400/35 text-xs text-amber-100 space-y-1.5"
            >
              <div class="flex items-center gap-1.5 font-semibold text-amber-300">
                <mat-icon class="text-base">settings</mat-icon>
                <span>Appwrite Setup Required</span>
              </div>
              <p class="text-slate-200 leading-relaxed">
                Set <code class="text-amber-200">APPWRITE_ENDPOINT</code>, <code class="text-amber-200">APPWRITE_PROJECT_ID</code>, and <code class="text-amber-200">APPWRITE_API_KEY</code> in Settings &rarr; Secrets to enable Appwrite sign-in across devices.
              </p>
            </div>
          }

          <!-- Mode Tabs -->
          <div class="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-[#090c12] border border-white/10">
            <button
              type="button"
              data-auth-tab="signin"
              (click)="auth.setMode('signin')"
              class="inline-flex items-center justify-center gap-1.5 py-2 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap"
              [class.bg-amber-500]="auth.authMode() === 'signin'"
              [class.text-slate-950]="auth.authMode() === 'signin'"
              [class.text-slate-300]="auth.authMode() !== 'signin'"
              [class.hover:text-white]="auth.authMode() !== 'signin'"
            >
              <mat-icon class="text-sm">login</mat-icon>
              <span>Sign In</span>
            </button>

            <button
              type="button"
              data-auth-tab="signup"
              (click)="auth.setMode('signup')"
              class="inline-flex items-center justify-center gap-1.5 py-2 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap"
              [class.bg-amber-500]="auth.authMode() === 'signup'"
              [class.text-slate-950]="auth.authMode() === 'signup'"
              [class.text-slate-300]="auth.authMode() !== 'signup'"
              [class.hover:text-white]="auth.authMode() !== 'signup'"
            >
              <mat-icon class="text-sm">person_add</mat-icon>
              <span>Create Account</span>
            </button>
          </div>

          @if (auth.authError()) {
            <div
              data-auth-error="true"
              class="rounded-xl px-3.5 py-2.5 bg-rose-950/45 border border-rose-400/40 text-xs text-rose-200 flex items-start gap-2"
            >
              <mat-icon class="text-sm text-rose-300 shrink-0 mt-0.5">error_outline</mat-icon>
              <span>{{ auth.authError() }}</span>
            </div>
          }

          <form [formGroup]="authForm" (submit)="onSubmit($event)" class="space-y-3" novalidate>
            @if (auth.authMode() === 'signup') {
              <div>
                <label for="auth-name" class="block text-xs text-slate-300 mb-1">
                  Pilgrim Name
                </label>
                <input
                  id="auth-name"
                  type="text"
                  formControlName="name"
                  placeholder="Sisyphus of Corinth"
                  class="w-full px-3 py-2 rounded-xl bg-[#090c12] border border-white/15 text-slate-100 placeholder:text-slate-500 text-sm focus:outline-none focus:border-amber-400"
                />
                @if (submitted && nameInvalid()) {
                  <p class="mt-1 text-[11px] text-rose-300">Enter a display name (at least 2 characters).</p>
                }
              </div>
            }

            <div>
              <label for="auth-email" class="block text-xs text-slate-300 mb-1">
                Email Address
              </label>
              <input
                id="auth-email"
                type="email"
                formControlName="email"
                placeholder="pilgrim@tartarus.example"
                class="w-full px-3 py-2 rounded-xl bg-[#090c12] border border-white/15 text-slate-100 placeholder:text-slate-500 text-sm focus:outline-none focus:border-amber-400"
              />
              @if (submitted && authForm.controls.email.invalid) {
                <p class="mt-1 text-[11px] text-rose-300">Enter a valid email address.</p>
              }
            </div>

            <div>
              <label for="auth-password" class="block text-xs text-slate-300 mb-1">
                Password
              </label>
              <input
                id="auth-password"
                type="password"
                formControlName="password"
                placeholder="At least 8 characters"
                class="w-full px-3 py-2 rounded-xl bg-[#090c12] border border-white/15 text-slate-100 placeholder:text-slate-500 text-sm focus:outline-none focus:border-amber-400"
              />
              @if (submitted && authForm.controls.password.invalid) {
                <p class="mt-1 text-[11px] text-rose-300">Password must be at least 8 characters.</p>
              }
            </div>

            <div class="pt-1 flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                data-auth-guest="true"
                (click)="continueAsGuest()"
                class="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 border border-white/10 text-xs font-medium cursor-pointer whitespace-nowrap shrink-0"
              >
                <mat-icon class="text-sm">explore</mat-icon>
                <span>Continue as Guest</span>
              </button>

              <button
                type="submit"
                data-auth-submit="true"
                [disabled]="auth.isBusy()"
                class="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 font-display font-semibold text-xs cursor-pointer whitespace-nowrap shrink-0"
              >
                <mat-icon class="text-sm">{{ auth.authMode() === 'signup' ? 'person_add' : 'login' }}</mat-icon>
                <span>
                  {{
                    auth.isBusy()
                      ? 'Connecting...'
                      : auth.authMode() === 'signup'
                        ? 'Create Account'
                        : 'Sign In'
                  }}
                </span>
              </button>
            </div>
          </form>
        }
      </div>
    </div>
  `,
})
export class AuthModal {
  protected readonly auth = inject(AppwriteAuth);
  protected readonly api = inject(AscentApi);
  protected submitted = false;

  protected readonly authForm = new FormGroup({
    name: new FormControl<string>('', {
      nonNullable: true,
      validators: [Validators.minLength(2)],
    }),
    email: new FormControl<string>('', {
      nonNullable: true,
      validators: [Validators.required, Validators.email],
    }),
    password: new FormControl<string>('', {
      nonNullable: true,
      validators: [Validators.required, Validators.minLength(8)],
    }),
  });

  protected nameInvalid(): boolean {
    if (this.auth.authMode() !== 'signup') return false;
    return this.authForm.controls.name.value.trim().length < 2;
  }

  protected close(): void {
    this.auth.closeAuthModal();
  }

  protected continueAsGuest(): void {
    this.auth.closeAuthModal();
  }

  protected async onSignOut(): Promise<void> {
    await this.auth.signOut();
  }

  protected async onSubmit(event: Event): Promise<void> {
    event.preventDefault();
    this.submitted = true;
    this.auth.clearError();

    if (
      this.authForm.controls.email.invalid ||
      this.authForm.controls.password.invalid ||
      this.nameInvalid()
    ) {
      return;
    }

    const email = this.authForm.controls.email.value;
    const password = this.authForm.controls.password.value;
    if (this.auth.authMode() === 'signup') {
      await this.auth.signUp(this.authForm.controls.name.value, email, password);
    } else {
      await this.auth.signIn(email, password);
    }
  }
}
