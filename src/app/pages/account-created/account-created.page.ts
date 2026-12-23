import { Component, inject, signal } from '@angular/core';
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
          <div class="success-icon" style="margin: 0 auto 14px;">📧</div>
          <h1 class="title" style="font-size: 26px; margin-bottom: 6px;">Verify your email</h1>
          <p class="sub" style="margin-bottom: 16px;">
            Enter the 6-digit verification code sent to
            <strong>{{ email() || 'your email' }}</strong>.
          </p>

          <div class="notice" style="text-align: left; font-size: 13px; margin-bottom: 20px;">
            Can't find the email? Please check your <strong>Spam</strong> or <strong>Junk</strong> folder.
          </div>

          @if (!verified()) {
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

              <label class="small" style="font-weight: 700; display: block; margin-bottom: 6px;">6-digit code</label>
              <input
                type="text"
                name="code"
                inputmode="numeric"
                maxlength="6"
                [ngModel]="code()"
                (ngModelChange)="onCodeInput($event)"
                placeholder="000000"
                required
                style="width: 100%; letter-spacing: 8px; text-align: center; font-size: 22px; font-weight: 800;"
              />

              @if (error()) {
                <p class="small" style="color: var(--red, #dc2626); margin-top: 10px;">{{ error() }}</p>
              }

              <button class="btn primary full mt2" type="submit" [disabled]="busy() || code().length !== 6 || !email()">
                {{ busy() ? 'Verifying…' : 'Verify code' }}
              </button>
            </form>

            <button class="btn soft full mt" type="button" [disabled]="busy() || !email()" (click)="resend()">
              Resend code
            </button>
          } @else {
            <div class="notice" style="margin-top: 16px;">Your email has been verified! You can now log in.</div>
            <a class="btn primary full mt2" routerLink="/login">Go to Login</a>
          }

          <a class="btn outline full mt" routerLink="/login">Back to Login</a>
        </div>
      </div>
    </ion-content>
  `,
})
export class AccountCreatedPage {
  private auth = inject(AuthService);
  private router = inject(Router);
  private toastCtrl = inject(ToastController);

  email = signal('');
  code = signal('');
  busy = signal(false);
  verified = signal(false);
  error = signal<string | null>(null);

  constructor() {
    const navState = this.router.getCurrentNavigation()?.extras.state as { email?: string } | undefined;
    const histState = history.state as { email?: string } | undefined;
    const initialEmail = navState?.email ?? histState?.email ?? '';
    if (initialEmail) this.email.set(initialEmail);
  }

  onCodeInput(value: string) {
    this.code.set((value ?? '').replace(/\D/g, '').slice(0, 6));
  }

  async verify() {
    this.error.set(null);
    const email = this.email().trim().toLowerCase();
    const token = this.code().trim();
    if (!email || token.length !== 6) return;

    this.busy.set(true);
    try {
      await this.auth.verifySignupOtp(email, token);
      this.verified.set(true);
      await this.toast('Email verified!');
    } catch (e) {
      this.error.set((e as Error).message || 'Invalid or expired code.');
    } finally {
      this.busy.set(false);
    }
  }

  async resend() {
    this.error.set(null);
    const email = this.email().trim().toLowerCase();
    if (!email) return;

    this.busy.set(true);
    try {
      await this.auth.resendSignupOtp(email);
      await this.toast('A new verification code has been sent.');
    } catch (e) {
      this.error.set((e as Error).message || 'Could not resend code.');
    } finally {
      this.busy.set(false);
    }
  }

  private async toast(message: string) {
    const t = await this.toastCtrl.create({ message, duration: 2500, position: 'bottom' });
    await t.present();
  }
}