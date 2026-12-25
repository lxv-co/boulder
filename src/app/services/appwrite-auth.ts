import { isPlatformBrowser } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { Injectable, PLATFORM_ID, computed, inject, signal } from '@angular/core';
import { Account, Client, ID } from 'appwrite';
import { firstValueFrom } from 'rxjs';

export interface AppwriteConfigDto {
  configured: boolean;
  endpoint: string | null;
  projectId: string | null;
}

export interface AuthUserProfile {
  userId: string;
  email: string;
  name: string;
  emailVerification: boolean;
}

@Injectable({
  providedIn: 'root',
})
export class AppwriteAuth {
  private readonly http = inject(HttpClient);
  private readonly platformId = inject(PLATFORM_ID);
  private readonly isBrowser = isPlatformBrowser(this.platformId);

  private client: Client | null = null;
  private account: Account | null = null;

  public readonly configLoaded = signal<boolean>(false);
  public readonly configured = signal<boolean>(false);
  public readonly endpoint = signal<string | null>(null);
  public readonly projectId = signal<string | null>(null);

  public readonly user = signal<AuthUserProfile | null>(null);
  public readonly jwtToken = signal<string | null>(null);
  public readonly isBusy = signal<boolean>(false);
  public readonly authError = signal<string | null>(null);
  public readonly authModalOpen = signal<boolean>(false);
  public readonly authMode = signal<'signin' | 'signup'>('signin');
  public readonly isAuthenticated = computed(() => this.user() !== null && this.jwtToken() !== null);

  private initPromise: Promise<void> | null = null;

  constructor() {
    if (this.isBrowser) {
      void this.bootstrap();
    }
  }

  public bootstrap(): Promise<void> {
    if (!this.isBrowser) return Promise.resolve();
    if (this.initPromise) return this.initPromise;

    this.initPromise = (async () => {
      try {
        const cfg = await firstValueFrom(
          this.http.get<AppwriteConfigDto>('/v1/auth/config')
        );
        this.configured.set(Boolean(cfg.configured));
        this.endpoint.set(cfg.endpoint);
        this.projectId.set(cfg.projectId);

        if (cfg.configured && cfg.endpoint && cfg.projectId) {
          this.client = new Client().setEndpoint(cfg.endpoint).setProject(cfg.projectId);
          this.account = new Account(this.client);
          await this.restoreActiveSession();
        }
      } catch {
        this.configured.set(false);
      } finally {
        this.configLoaded.set(true);
      }
    })();

    return this.initPromise;
  }

  private async restoreActiveSession(): Promise<void> {
    if (!this.account) return;
    try {
      const appwriteUser = await this.account.get();
      const jwtRes = await this.account.createJWT();
      this.jwtToken.set(jwtRes.jwt);
      this.user.set({
        userId: appwriteUser.$id,
        email: appwriteUser.email,
        name: appwriteUser.name || appwriteUser.email.split('@')[0] || 'Pilgrim',
        emailVerification: Boolean(appwriteUser.emailVerification),
      });
    } catch {
      this.user.set(null);
      this.jwtToken.set(null);
    }
  }

  public openAuthModal(mode: 'signin' | 'signup' = 'signin'): void {
    this.authMode.set(mode);
    this.authError.set(null);
    this.authModalOpen.set(true);
  }

  public closeAuthModal(): void {
    this.authModalOpen.set(false);
    this.authError.set(null);
  }

  public setMode(mode: 'signin' | 'signup'): void {
    this.authMode.set(mode);
    this.authError.set(null);
  }

  public clearError(): void {
    this.authError.set(null);
  }

  public async signIn(email: string, password: string): Promise<boolean> {
    await this.bootstrap();
    this.authError.set(null);

    if (!this.configured() || !this.account) {
      this.authError.set(
        'Appwrite is not configured yet. Add APPWRITE_ENDPOINT and APPWRITE_PROJECT_ID in Settings -> Secrets.'
      );
      return false;
    }

    this.isBusy.set(true);
    try {
      await this.account.createEmailPasswordSession({
        email: email.trim(),
        password,
      });
      await this.restoreActiveSession();
      this.authModalOpen.set(false);
      return true;
    } catch (err) {
      this.authError.set(this.formatAppwriteError(err, 'Unable to sign in with Appwrite.'));
      return false;
    } finally {
      this.isBusy.set(false);
    }
  }

  public async signUp(name: string, email: string, password: string): Promise<boolean> {
    await this.bootstrap();
    this.authError.set(null);

    if (!this.configured() || !this.account) {
      this.authError.set(
        'Appwrite is not configured yet. Add APPWRITE_ENDPOINT and APPWRITE_PROJECT_ID in Settings -> Secrets.'
      );
      return false;
    }

    this.isBusy.set(true);
    try {
      const cleanEmail = email.trim();
      const cleanName = name.trim();
      await this.account.create({
        userId: ID.unique(),
        email: cleanEmail,
        password,
        name: cleanName,
      });
      await this.account.createEmailPasswordSession({
        email: cleanEmail,
        password,
      });
      await this.restoreActiveSession();
      this.authModalOpen.set(false);
      return true;
    } catch (err) {
      this.authError.set(this.formatAppwriteError(err, 'Unable to create Appwrite account.'));
      return false;
    } finally {
      this.isBusy.set(false);
    }
  }

  public async refreshJwt(): Promise<string | null> {
    if (!this.account || !this.user()) return null;
    try {
      const jwtRes = await this.account.createJWT();
      this.jwtToken.set(jwtRes.jwt);
      return jwtRes.jwt;
    } catch {
      this.user.set(null);
      this.jwtToken.set(null);
      return null;
    }
  }

  public async signOut(): Promise<void> {
    this.isBusy.set(true);
    this.authError.set(null);
    try {
      if (this.account) {
        await this.account.deleteSession({ sessionId: 'current' });
      }
    } catch {
      // Clear local in-memory state even if remote session already expired
    } finally {
      this.user.set(null);
      this.jwtToken.set(null);
      this.isBusy.set(false);
      this.authModalOpen.set(false);
    }
  }

  private formatAppwriteError(err: unknown, fallback: string): string {
    if (err && typeof err === 'object' && 'message' in err && typeof err.message === 'string') {
      return err.message;
    }
    return fallback;
  }
}
