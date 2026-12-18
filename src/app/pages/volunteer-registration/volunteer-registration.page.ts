import { Component, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { IonContent, ToastController } from '@ionic/angular/standalone';
import { AuthService } from '../../core/repositories/auth.service';

const NAME_PATTERN = /^\p{L}[\p{L} ]*$/u;
const PHONE_PATTERN = /^\d+$/;

@Component({
  selector: 'app-volunteer-registration',
  standalone: true,
  imports: [IonContent, ReactiveFormsModule, RouterLink],
  templateUrl: './volunteer-registration.page.html',
  styleUrl: './volunteer-registration.page.scss',
})
export class VolunteerRegistrationPage {
  private auth = inject(AuthService);
  private fb = inject(FormBuilder);
  private toastCtrl = inject(ToastController);

  readonly submitted = signal(false);
  readonly busy = signal(false);
  readonly error = signal<string | null>(null);
  readonly complete = signal(false);

  readonly form = this.fb.nonNullable.group({
    first_name: ['', [Validators.required, Validators.maxLength(30), Validators.pattern(NAME_PATTERN)]],
    last_name: ['', [Validators.required, Validators.maxLength(30), Validators.pattern(NAME_PATTERN)]],
    email: ['', [Validators.required, Validators.email]],
    contact_number: ['', [
      Validators.required, Validators.minLength(7), Validators.maxLength(11),
      Validators.pattern(PHONE_PATTERN),
    ]],
  });

  onNameInput(event: Event, field: 'first_name' | 'last_name') {
    const input = event.target as HTMLInputElement;
    const cleaned = input.value
      .replace(/[^\p{L} ]/gu, '')
      .replace(/^ +/, '')
      .slice(0, 30);
    input.value = cleaned;
    this.form.controls[field].setValue(cleaned);
  }

  onPhoneInput(event: Event) {
    const input = event.target as HTMLInputElement;
    const cleaned = input.value.replace(/\D/g, '').slice(0, 11);
    input.value = cleaned;
    this.form.controls.contact_number.setValue(cleaned);
  }

  async submit() {
    this.submitted.set(true);
    this.error.set(null);
    if (this.form.invalid) return;

    this.busy.set(true);
    try {
      const input = this.form.getRawValue();
      input.first_name = input.first_name.trim().replace(/ {2,}/g, ' ');
      input.last_name = input.last_name.trim().replace(/ {2,}/g, ' ');
      input.email = input.email.trim().toLowerCase();
      await this.auth.registerVolunteer(input);
      this.complete.set(true);
    } catch (e) {
      const message = (e as Error).message;
      if (message.includes('volunteer_registration_requests_email_unique')
        || message.includes('duplicate key')
        || message.includes('already exists')) {
        const duplicateMessage = 'A volunteer registration already exists for this email.';
        this.error.set(duplicateMessage);
        await this.toast(duplicateMessage);
      } else {
        this.error.set(message);
        await this.toast(message);
      }
    } finally {
      this.busy.set(false);
    }
  }

  private async toast(message: string) {
    const toast = await this.toastCtrl.create({
      message,
      duration: 3000,
      position: 'bottom',
      color: 'danger',
    });
    await toast.present();
  }
}
