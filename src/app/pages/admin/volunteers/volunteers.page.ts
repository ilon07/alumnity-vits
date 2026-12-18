import { Component, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import {
  AlertController, IonContent, ToastController,
} from '@ionic/angular/standalone';
import { AdminService } from '../../../core/repositories/admin.service';
import { AppUser, VolunteerRegistrationRequest } from '../../../core/models';

@Component({
  selector: 'app-volunteers',
  standalone: true,
  imports: [IonContent, DatePipe],
  templateUrl: './volunteers.page.html',
  styleUrl: './volunteers.page.scss',
})
export class VolunteersPage {
  private admin = inject(AdminService);
  private alertCtrl = inject(AlertController);
  private toastCtrl = inject(ToastController);

  readonly requests = signal<VolunteerRegistrationRequest[]>([]);
  readonly volunteers = signal<AppUser[]>([]);
  readonly loading = signal(true);
  readonly acceptingId = signal<number | null>(null);
  readonly removingId = signal<string | null>(null);
  readonly error = signal<string | null>(null);

  constructor() {
    void this.load();
  }

  async load() {
    this.loading.set(true);
    this.error.set(null);
    try {
      const [requests, volunteers] = await Promise.all([
        this.admin.volunteerRequests(),
        this.admin.volunteers(),
      ]);
      this.requests.set(requests);
      this.volunteers.set(volunteers);
    } catch (e) {
      this.error.set((e as Error).message);
    } finally {
      this.loading.set(false);
    }
  }

  async accept(request: VolunteerRegistrationRequest) {
    const alert = await this.alertCtrl.create({
      header: 'Accept volunteer request?',
      message: `Accept ${request.first_name} ${request.last_name}? An account setup email will be sent to ${request.email}.`,
      buttons: [
        { text: 'Cancel', role: 'cancel' },
        { text: 'Accept', role: 'confirm' },
      ],
    });
    await alert.present();
    const { role } = await alert.onDidDismiss();
    if (role !== 'confirm') return;

    this.acceptingId.set(request.id);
    this.error.set(null);
    try {
      await this.admin.acceptVolunteerRequest(request.id);
      await this.load();
      await this.toast('Volunteer request accepted. Setup email sent.');
    } catch (e) {
      this.error.set((e as Error).message);
      await this.toast((e as Error).message);
    } finally {
      this.acceptingId.set(null);
    }
  }

  async remove(volunteer: AppUser) {
    const alert = await this.alertCtrl.create({
      header: 'Remove volunteer?',
      message: `Remove ${volunteer.first_name} ${volunteer.last_name}? Their volunteer account and login access will be deleted.`,
      buttons: [
        { text: 'Cancel', role: 'cancel' },
        { text: 'Remove', role: 'destructive' },
      ],
    });
    await alert.present();
    const { role } = await alert.onDidDismiss();
    if (role !== 'destructive') return;

    this.removingId.set(volunteer.id);
    this.error.set(null);
    try {
      await this.admin.removeVolunteer(volunteer.id);
      await this.load();
      await this.toast('Volunteer removed.');
    } catch (e) {
      this.error.set((e as Error).message);
      await this.toast((e as Error).message);
    } finally {
      this.removingId.set(null);
    }
  }

  private async toast(message: string) {
    const toast = await this.toastCtrl.create({
      message,
      duration: 2200,
      position: 'bottom',
    });
    await toast.present();
  }
}
