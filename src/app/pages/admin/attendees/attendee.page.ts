// attendees.page.ts
import { Component, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { IonContent, ToastController } from '@ionic/angular/standalone';
import { EventsService } from '../../../core/repositories/events.service';
import { RegistrationsService } from '../../../core/repositories/registrations.service';
import { TeamsService } from '../../../core/repositories/teams.service';
import { Attendee, EventItem, EventTeamRow } from '../../../core/models';
import { DateLabelPipe, FeeLabelPipe } from '../../../shared/pipes/format.pipes';
import { attendeesToCsv, downloadCsv } from '../../../shared/utils/csv';

@Component({
  selector: 'app-attendees',
  standalone: true,
  imports: [IonContent, RouterLink, DateLabelPipe, FeeLabelPipe],
  templateUrl: './attendees.page.html',
  styleUrl: './attendees.page.scss',
})
export class AttendeesPage {
  private id = Number(inject(ActivatedRoute).snapshot.paramMap.get('id'));
  private events = inject(EventsService);
  private registrations = inject(RegistrationsService);
  private teamsService = inject(TeamsService);
  private toastCtrl = inject(ToastController);

  q = signal('');
  tab = signal<'attendees' | 'teams'>('attendees');
  ev = signal<EventItem | null>(null);
  attendees = signal<Attendee[]>([]);
  teams = signal<EventTeamRow[]>([]);
  teamsError = signal<string | null>(null);

  list = computed(() => {
    const query = this.q().toLowerCase().trim();
    return this.attendees().filter((a) =>
      !query || (a.first_name + ' ' + a.last_name).toLowerCase().includes(query));
  });

  teamList = computed(() => {
    const query = this.q().toLowerCase().trim();
    return this.teams().filter((t) =>
      !query
      || t.team_name.toLowerCase().includes(query)
      || t.captain_name.toLowerCase().includes(query));
  });

  checkedInCount = computed(() =>
    this.attendees().filter((a) => a.attendee_status === 'checked_in').length);

  constructor() { void this.load(); }

  private async load() {
    const ev = await this.events.get(this.id);
    this.ev.set(ev);
    this.attendees.set(await this.registrations.listForEvent(this.id));
    if (ev.team_enabled) {
      try {
        this.teams.set(await this.teamsService.listForEvent(this.id));
        this.teamsError.set(null);
      } catch (e) {
        this.teamsError.set((e as Error).message || 'Could not load teams.');
      }
    }
  }

  async download() {
    const ev = this.ev();
    if (!ev) return;
    const csv = attendeesToCsv(this.attendees());
    downloadCsv(`attendees-${ev.id}.csv`, csv);
    await this.toast('CSV downloaded.');
  }

  statusLabel(s: Attendee['attendee_status']): string {
    return s === 'checked_in' ? 'Checked-in' : s === 'cancelled' ? 'Cancelled' : 'Not checked-in';
  }

  private async toast(message: string) {
    const t = await this.toastCtrl.create({ message, duration: 2200, position: 'bottom' });
    await t.present();
  }
}