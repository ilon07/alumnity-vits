import { Component, DestroyRef, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { IonContent, ToastController } from '@ionic/angular/standalone';
import { AuthService } from '../../core/repositories/auth.service';

@Component({
  selector: 'app-account-created',
  standalone: true,
  imports: [IonContent, FormsModule, RouterLink],
  template: `
    <ion-content>
      <div style="min-height: 100%; display: flex; align-items: center; justify-content: center; padding: 24px 16px;">
        <div class="card center" style="width: 100%; max-width: 440px; padding: 32px 24px;">
          @if (!verified()) {
            <div class="success-icon" style="margin: 0 auto 14px;">📧</div>
            <h1 class="title" style="font-size: 26px; margin-bottom: 6px;">Verify your email</h1>
            <p class="sub" style="margin-bottom: 16px;">
              Enter the verification code sent to
              <strong>{{ email() || 'your email' }}</strong>.
            </p>

            <div class="notice" style="text-align: left; font-size: 13px; margin-bottom: 20px;">
              Can't find the email? Please check your <strong>Spam</strong> or <strong>Junk</strong> folder.
            </div>

            <form (ngSubmit)="verify()" style="text-align: left;">
              <label class="small" style="font-weight: 700; display: block; margin-bottom: 6px;">Email</label>
              <input
                type="email"
                name="email"
                [ngModel]="email()"
                (ngModelChange)="email.set($event)"
                placeholder="you@example.com"
                required
                style="width: 100%; margin-bottom: 14px;"
              />

              <label class="small" style="font-weight: 700; display: block; margin-bottom: 6px;">Verification code</label>
              <input
                type="text"
                name="code"
                inputmode="numeric"
                maxlength="8"
                [ngModel]="code()"
                (ngModelChange)="onCodeInput($event)"
                placeholder="00000000"
                required
                style="width: 100%; letter-spacing: 6px; text-align: center; font-size: 22px; font-weight: 800;"
              />

              @if (error()) {
                <p class="small" style="color: var(--red, #dc2626); margin-top: 10px;">{{ error() }}</p>
              }

              <button class="btn primary full mt2" type="submit" [disabled]="busy() || code().length < 6 || !email()">
                {{ busy() ? 'Verifying…' : 'Verify code' }}
              </button>
            </form>

            <button
              class="btn soft full mt"
              type="button"
              [disabled]="busy() || !email() || cooldown() > 0"
              (click)="resend()">
              {{ cooldown() > 0 ? 'Resend code in ' + cooldown() + 's' : 'Resend code' }}
            </button>

            <a class="btn outline full mt" routerLink="/login">Back to Login</a>
          } @else {
            <div class="success-icon" style="margin: 0 auto 14px;">✅</div>
            <h1 class="title" style="font-size: 26px; margin-bottom: 6px;">Email verified</h1>
            <p class="sub" style="margin-bottom: 20px;">
              Your email has been verified! You can now log in with your newly created account.
            </p>
            <a class="btn primary full" routerLink="/login">Go to Login</a>
          }
        </div>
      </div>
    </ion-content>
  `,
})
export class AccountCreatedPage {
  private readonly RESEND_COOLDOWN_SECONDS = 60;
  private auth = inject(AuthService);
  private router = inject(Router);
  private toastCtrl = inject(ToastController);
  private destroyRef = inject(DestroyRef);
  private timer: ReturnType<typeof setInterval> | null = null;

  email = signal('');
  code = signal('');
  busy = signal(false);
  verified = signal(false);
  cooldown = signal(0);
  error = signal<string | null>(null);

  constructor() {
    this.destroyRef.onDestroy(() => this.clearTimer());
    this.initFromState();
  }

  ionViewWillEnter() {
    this.initFromState();
  }

  private initFromState() {
    this.verified.set(false);
    this.code.set('');
    this.error.set(null);
    this.busy.set(false);
    const navState = this.router.getCurrentNavigation()?.extras.state as { email?: string } | undefined;
    const histState = history.state as { email?: string } | undefined;
    const initialEmail = navState?.email ?? histState?.email ?? '';
    if (initialEmail) {
      this.email.set(initialEmail);
      this.startCooldown();
    }
  }

  onCodeInput(value: string) {
    this.code.set((value ?? '').replace(/\D/g, '').slice(0, 8));
  }

  async verify() {
    this.error.set(null);
    const email = this.email().trim().toLowerCase();
    const token = this.code().trim();
    if (!email || token.length < 6 || token.length > 8) return;

    this.busy.set(true);
    try {
      await this.auth.verifySignupOtp(email, token);
      this.clearTimer();
      this.verified.set(true);
      await this.toast('Email verified!');
    } catch (e) {
      const msg = this.friendlyError(e, 'Invalid or expired code.');
      this.error.set(msg);
      await this.toast(msg);
    } finally {
      this.busy.set(false);
    }
  }

  async resend() {
    if (this.cooldown() > 0) return;
    this.error.set(null);
    const email = this.email().trim().toLowerCase();
    if (!email) return;

    this.busy.set(true);
    try {
      await this.auth.resendSignupOtp(email);
      this.startCooldown();
      await this.toast('A new verification code has been sent.');
    } catch (e) {
      const msg = this.friendlyError(e, 'Could not resend code. Please wait and try again.');
      this.error.set(msg);
      this.startCooldown();
      await this.toast(msg);
    } finally {
      this.busy.set(false);
    }
  }

  private startCooldown() {
    this.clearTimer();
    this.cooldown.set(this.RESEND_COOLDOWN_SECONDS);
    this.timer = setInterval(() => {
      const next = this.cooldown() - 1;
      if (next <= 0) {
        this.cooldown.set(0);
        this.clearTimer();
      } else {
        this.cooldown.set(next);
      }
    }, 1000);
  }

  private clearTimer() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  private friendlyError(e: unknown, fallback: string): string {
    const raw = String((e as { message?: string })?.message ?? e ?? '');
    const lower = raw.toLowerCase();
    if (lower.includes('rate limit') || lower.includes('too many') || lower.includes('429')) {
      return 'Too many requests. Please wait a minute before trying again.';
    }
    if (lower.includes('expired') || lower.includes('invalid')) {
      return 'Invalid or expired verification code. Please check the latest email or resend.';
    }
    return raw || fallback;
  }

  private async toast(message: string) {
    const t = await this.toastCtrl.create({ message, duration: 3000, position: 'bottom' });
    await t.present();
  }
}