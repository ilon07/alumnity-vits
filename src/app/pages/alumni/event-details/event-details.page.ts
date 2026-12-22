// event-details.page.ts
import { Component, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { IonContent } from '@ionic/angular/standalone';
import { EventsService } from '../../../core/repositories/events.service';
import { RegistrationsService } from '../../../core/repositories/registrations.service';
import { EventAvailability, EventItem, MyTicket } from '../../../core/models';
import { DateLabelPipe, LongDatePipe, TimeLabelPipe, FeeLabelPipe, EventThemePipe } from '../../../shared/pipes/format.pipes';

@Component({
  selector: 'app-event-details',
  standalone: true,
  imports: [IonContent, RouterLink, DateLabelPipe, LongDatePipe, TimeLabelPipe, FeeLabelPipe, EventThemePipe],
  templateUrl: './event-details.page.html',
  styleUrl: './event-details.page.scss',
})
export class EventDetailsPage {
  private readonly UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  private publicId = inject(ActivatedRoute).snapshot.paramMap.get('id') ?? '';
  private events = inject(EventsService);
  private registrations = inject(RegistrationsService);

  ev = signal<EventItem | null>(null);
  availability = signal<EventAvailability | null>(null);
  existing = signal<MyTicket | null>(null);
  loading = signal(true);

  fillPercent = computed(() => {
    const a = this.availability();
    if (!a || !a.capacity) return 0;
    return Math.min(100, Math.round((a.registered / a.capacity) * 100));
  });

  constructor() { void this.load(); }

  private async load() {
    if (!this.UUID_RE.test(this.publicId)) { this.loading.set(false); return; }
    try {
      const ev = await this.events.getByPublicId(this.publicId);
      this.ev.set(ev);
      this.availability.set(await this.events.availability(ev.id));
      const tickets = await this.registrations.myTickets();
      this.existing.set(tickets.find((t) => t.event_id === ev.id) ?? null);
    } catch { this.ev.set(null); }
    finally { this.loading.set(false); }
  }
}