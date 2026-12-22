import { Component, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { IonContent } from '@ionic/angular/standalone';
import { EventsService } from '../../../core/repositories/events.service';
import { TeamsService } from '../../../core/repositories/teams.service';
import { RegistrationsService } from '../../../core/repositories/registrations.service';
import { EventItem, TeamSummary } from '../../../core/models';

@Component({
  selector: 'app-team',
  standalone: true,
  imports: [IonContent, RouterLink, ReactiveFormsModule],
  templateUrl: './team.page.html',
  styleUrl: './team.page.scss',
})
export class TeamPage {
  private route = inject(ActivatedRoute);
  private events = inject(EventsService);
  private teams = inject(TeamsService);
  private registrations = inject(RegistrationsService);
  private fb = inject(FormBuilder);

  eventId = Number(this.route.snapshot.paramMap.get('id'));
  ev = signal<EventItem | null>(null);
  team = signal<TeamSummary | null>(null);
  mode = signal<'create' | 'join'>('create');
  loading = signal(true);
  busy = signal(false);
  error = signal<string | null>(null);
  copied = signal(false);
  ticketId = signal<number | null>(null);

  createForm = this.fb.nonNullable.group({
    name: ['', [Validators.required, Validators.minLength(2), Validators.maxLength(80)]],
  });

  joinForm = this.fb.nonNullable.group({
    code: ['', [Validators.required, Validators.pattern(/^[A-Za-z0-9\s-]{16,22}$/)]],
  });

  renameForm = this.fb.nonNullable.group({
    name: ['', [Validators.required, Validators.minLength(2), Validators.maxLength(80)]],
  });

  memberCount = computed(() => this.team()?.members.length ?? 0);
  captainName = computed(() => {
    const captain = this.team()?.members.find((m) => m.is_captain);
    return captain ? `${captain.first_name} ${captain.last_name}` : '—';
  });
  memberLimitText = computed(() => {
    const limit = this.team()?.member_limit;
    return limit == null ? 'Unlimited team size' : `Up to ${limit} members`;
  });
  formattedCode = computed(() => {
    const code = this.team()?.invite_code;
    return code ? code.match(/.{1,4}/g)?.join('-') ?? code : '';
  });
  transferableMembers = computed(() =>
    this.team()?.members.filter((m) => !m.is_captain) ?? []);

  constructor() {
    const mode = this.route.snapshot.queryParamMap.get('mode');
    if (mode === 'join') this.mode.set('join');
    void this.load();
  }

  private async load(): Promise<void> {
    if (!this.eventId || Number.isNaN(this.eventId)) {
      this.loading.set(false);
      this.error.set('Event not found.');
      return;
    }
    try {
      const event = await this.events.get(this.eventId);
      this.ev.set(event);
      if (!event.team_enabled) {
        this.error.set('This event does not allow teams.');
        return;
      }
      const team = await this.teams.getMyTeam(this.eventId);
      this.team.set(team);
      if (team) {
        this.renameForm.controls.name.setValue(team.name);
        const tickets = await this.registrations.myTickets();
        this.ticketId.set(tickets.find((ticket) => ticket.event_id === this.eventId)?.id ?? null);
      }
    } catch (e) {
      this.error.set((e as Error).message);
    } finally {
      this.loading.set(false);
    }
  }

  async create(): Promise<void> {
    if (this.createForm.invalid) {
      this.createForm.markAllAsTouched();
      return;
    }
    this.busy.set(true);
    this.error.set(null);
    try {
      const team = await this.teams.create(this.eventId, this.createForm.controls.name.value);
      this.team.set(team);
      this.renameForm.controls.name.setValue(team.name);
    } catch (e) {
      this.error.set((e as Error).message);
    } finally {
      this.busy.set(false);
    }
  }

  async join(): Promise<void> {
    if (this.joinForm.invalid) {
      this.joinForm.markAllAsTouched();
      return;
    }
    this.busy.set(true);
    this.error.set(null);
    try {
      const team = await this.teams.join(this.eventId, this.joinForm.controls.code.value);
      this.team.set(team);
      this.renameForm.controls.name.setValue(team.name);
    } catch (e) {
      this.error.set((e as Error).message);
    } finally {
      this.busy.set(false);
    }
  }

  async rename(): Promise<void> {
    const team = this.team();
    if (!team || this.renameForm.invalid) {
      this.renameForm.markAllAsTouched();
      return;
    }
    this.busy.set(true);
    this.error.set(null);
    try {
      const updated = await this.teams.rename(team.id, this.renameForm.controls.name.value);
      this.team.set(updated);
      this.renameForm.controls.name.setValue(updated.name);
    } catch (e) {
      this.error.set((e as Error).message);
    } finally {
      this.busy.set(false);
    }
  }

  async copyCode(): Promise<void> {
    const code = this.team()?.invite_code;
    if (!code) return;
    try {
      await navigator.clipboard.writeText(code);
      this.copied.set(true);
      window.setTimeout(() => this.copied.set(false), 1800);
    } catch (e) {
      this.error.set((e as Error).message);
    }
  }

  async rotateCode(): Promise<void> {
    const team = this.team();
    if (!team) return;
    this.busy.set(true);
    this.error.set(null);
    try {
      const code = await this.teams.rotateCode(team.id);
      this.team.update((current) => current ? { ...current, invite_code: code } : null);
    } catch (e) {
      this.error.set((e as Error).message);
    } finally {
      this.busy.set(false);
    }
  }

  async transferCaptain(targetUserId: string): Promise<void> {
    const team = this.team();
    if (!team || !targetUserId) return;
    const target = team.members.find((m) => m.user_id === targetUserId);
    if (!target || !window.confirm(
      `Make ${target.first_name} ${target.last_name} the team captain?`,
    )) return;
    this.busy.set(true);
    this.error.set(null);
    try {
      const updated = await this.teams.transferCaptain(team.id, targetUserId);
      this.team.set(updated);
      this.renameForm.controls.name.setValue(updated.name);
    } catch (e) {
      this.error.set((e as Error).message);
    } finally {
      this.busy.set(false);
    }
  }

  async leave(): Promise<void> {
    const team = this.team();
    if (!team || !window.confirm(`Leave ${team.name}?`)) return;
    this.busy.set(true);
    this.error.set(null);
    try {
      await this.teams.leave(team.id);
      this.team.set(null);
      this.mode.set('create');
    } catch (e) {
      this.error.set((e as Error).message);
    } finally {
      this.busy.set(false);
    }
  }
}
