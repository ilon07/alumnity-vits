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
      <div class="main center" style="padding-top: 64px; max-width: 420px;">
        <div class="success-icon">📧</div>
        <h1 class="title">Verify your email</h1>
        <p class="sub">
          Enter the 6-digit verification code sent to
          <strong>{{ email() || 'your email' }}</strong>.
        </p>

        @if (!verified()) {
          <form (ngSubmit)="verify()" style="text-align: left; margin-top: 20px;">
            <label class="small" style="font-weight: 700; display: block; margin-bottom: 6px;">Email</label>
            <input
              type="email"
              name="email"
              [ngModel]="email()"
              (ngModelChange)="email.set($event)"
              placeholder="you@example.com"
              required
              style="width: 100%; margin-bottom: 12px;"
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
              style="width: 100%; letter-spacing: 6px; text-align: center; font-size: 20px; font-weight: 700;"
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