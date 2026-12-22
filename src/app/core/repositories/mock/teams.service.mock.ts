import { Injectable, inject } from '@angular/core';
import { EventTeamRow, TeamSummary } from '../../models';
import { TeamsService } from '../teams.service';
import { MockDatabase, MockTeam } from './mock-database.service';

@Injectable()
export class MockTeamsService extends TeamsService {
  private db = inject(MockDatabase);

  private currentUserId(): string {
    const user = this.db.currentUser();
    if (!user) throw new Error('Not signed in.');
    return user.id;
  }

  private code(): string {
    const bytes = new Uint8Array(8);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('').toUpperCase();
  }

  private normalize(code: string): string {
    return code.toUpperCase().replace(/[^A-Z0-9]/g, '');
  }

  private requireRegistration(eventId: number, userId: string): void {
    const active = this.db.state().registrations.some((r) =>
      r.event_id === eventId && r.user_id === userId && r.attendee_status !== 'cancelled');
    if (!active) throw new Error('Register for the event before joining a team.');
  }

  private summary(team: MockTeam): TeamSummary {
    const state = this.db.state();
    const userId = this.currentUserId();
    const event = state.events.find((e) => e.id === team.event_id);
    const members = state.teamMembers
      .filter((m) => m.team_id === team.id)
      .map((m) => {
        const user = state.users.find((u) => u.id === m.user_id);
        return user ? {
          user_id: m.user_id,
          first_name: user.first_name,
          last_name: user.last_name,
          is_captain: team.captain_user_id === m.user_id,
          joined_at: m.joined_at,
        } : null;
      })
      .filter((m): m is TeamSummary['members'][number] => m !== null)
      .sort((a, b) => a.joined_at.localeCompare(b.joined_at));
    return {
      id: team.id,
      event_id: team.event_id,
      name: team.name,
      captain_user_id: team.captain_user_id,
      is_captain: team.captain_user_id === userId,
      invite_code: team.captain_user_id === userId ? team.invite_code : null,
      member_limit: event?.team_limit ?? null,
      members,
    };
  }

  async getMyTeam(eventId: number): Promise<TeamSummary | null> {
    await this.db.ensureLoaded();
    const userId = this.currentUserId();
    const membership = this.db.state().teamMembers.find((m) =>
      m.event_id === eventId && m.user_id === userId);
    if (!membership) return null;
    const team = this.db.state().teams.find((t) => t.id === membership.team_id);
    return team ? this.summary(team) : null;
  }

  async listForEvent(eventId: number): Promise<EventTeamRow[]> {
    await this.db.ensureLoaded();
    const state = this.db.state();
    return state.teams
      .filter((t) => t.event_id === eventId)
      .map((t) => {
        const captain = state.users.find((x) => x.id === t.captain_user_id);
        return {
          team_id: t.id,
          team_name: t.name,
          captain_name: captain ? `${captain.first_name} ${captain.last_name}`.trim() : 'Unknown',
          created_at: t.created_at,
        };
      });
  }

  async create(eventId: number, name: string): Promise<TeamSummary> {
    await this.db.ensureLoaded();
    const userId = this.currentUserId();
    const state = this.db.state();
    const event = state.events.find((e) => e.id === eventId);
    if (!event || event.status !== 'listed') throw new Error('Event is closed.');
    if (!event.team_enabled) throw new Error('This event does not allow teams.');
    this.requireRegistration(eventId, userId);
    if (state.teamMembers.some((m) => m.event_id === eventId && m.user_id === userId)) {
      throw new Error('You already belong to a team for this event.');
    }
    const cleanName = name.trim();
    if (cleanName.length < 2 || cleanName.length > 80) {
      throw new Error('Team name must be between 2 and 80 characters.');
    }
    if (state.teams.some((t) =>
      t.event_id === eventId && t.name.toLowerCase() === cleanName.toLowerCase())) {
      throw new Error('A team with this name already exists.');
    }
    const team: MockTeam = {
      id: state.nextTeamId,
      event_id: eventId,
      name: cleanName,
      captain_user_id: userId,
      invite_code: this.code(),
      created_at: new Date().toISOString(),
    };
    const joinedAt = new Date().toISOString();
    this.db.update((s) => ({
      ...s,
      teams: [...s.teams, team],
      teamMembers: [...s.teamMembers, {
        team_id: team.id, event_id: eventId, user_id: userId, joined_at: joinedAt,
      }],
      nextTeamId: s.nextTeamId + 1,
    }));
    return this.summary(team);
  }

  async join(eventId: number, code: string): Promise<TeamSummary> {
    await this.db.ensureLoaded();
    const userId = this.currentUserId();
    const state = this.db.state();
    const event = state.events.find((e) => e.id === eventId);
    if (!event || event.status !== 'listed') throw new Error('Event is closed.');
    if (!event.team_enabled) throw new Error('This event does not allow teams.');
    this.requireRegistration(eventId, userId);
    const normalized = this.normalize(code);
    if (normalized.length !== 16) throw new Error('Enter a valid 16-character team code.');
    const team = state.teams.find((t) =>
      t.event_id === eventId && t.invite_code === normalized);
    if (!team) throw new Error('Team code not found.');
    if (state.teamMembers.some((m) => m.event_id === eventId && m.user_id === userId)) {
      throw new Error('You already belong to a team for this event.');
    }
    const count = state.teamMembers.filter((m) => m.team_id === team.id).length;
    if (event.team_limit != null && count >= event.team_limit) {
      throw new Error('This team is full.');
    }
    const joinedAt = new Date().toISOString();
    this.db.update((s) => ({
      ...s,
      teamMembers: [...s.teamMembers, {
        team_id: team.id, event_id: eventId, user_id: userId, joined_at: joinedAt,
      }],
    }));
    return this.summary(team);
  }

  async rename(teamId: number, name: string): Promise<TeamSummary> {
    await this.db.ensureLoaded();
    const userId = this.currentUserId();
    const team = this.db.state().teams.find((t) => t.id === teamId);
    if (!team) throw new Error('Team not found.');
    if (team.captain_user_id !== userId) throw new Error('Only the captain can rename the team.');
    const cleanName = name.trim();
    if (cleanName.length < 2 || cleanName.length > 80) {
      throw new Error('Team name must be between 2 and 80 characters.');
    }
    if (this.db.state().teams.some((t) =>
      t.id !== teamId &&
      t.event_id === team.event_id &&
      t.name.toLowerCase() === cleanName.toLowerCase())) {
      throw new Error('A team with this name already exists.');
    }
    const updated = { ...team, name: cleanName };
    this.db.update((s) => ({
      ...s,
      teams: s.teams.map((t) => t.id === teamId ? updated : t),
    }));
    return this.summary(updated);
  }

  async rotateCode(teamId: number): Promise<string> {
    await this.db.ensureLoaded();
    const userId = this.currentUserId();
    const team = this.db.state().teams.find((t) => t.id === teamId);
    if (!team) throw new Error('Team not found.');
    if (team.captain_user_id !== userId) throw new Error('Only the captain can change the code.');
    const next = this.code();
    this.db.update((s) => ({
      ...s,
      teams: s.teams.map((t) => t.id === teamId ? { ...t, invite_code: next } : t),
    }));
    return next;
  }

  async transferCaptain(teamId: number, targetUserId: string): Promise<TeamSummary> {
    await this.db.ensureLoaded();
    const userId = this.currentUserId();
    const team = this.db.state().teams.find((t) => t.id === teamId);
    if (!team) throw new Error('Team not found.');
    if (team.captain_user_id !== userId) throw new Error('Only the captain can transfer captainship.');
    if (!this.db.state().teamMembers.some((m) => m.team_id === teamId && m.user_id === targetUserId)) {
      throw new Error('Target user is not a team member.');
    }
    const updated = { ...team, captain_user_id: targetUserId };
    this.db.update((s) => ({
      ...s,
      teams: s.teams.map((t) => t.id === teamId ? updated : t),
    }));
    return this.summary(updated);
  }

  async leave(teamId: number): Promise<void> {
    await this.db.ensureLoaded();
    const userId = this.currentUserId();
    const team = this.db.state().teams.find((t) => t.id === teamId);
    if (!team) throw new Error('Team not found.');
    const members = this.db.state().teamMembers.filter((m) => m.team_id === teamId);
    if (!members.some((m) => m.user_id === userId)) throw new Error('You are not a team member.');
    if (team.captain_user_id === userId && members.length > 1) {
      throw new Error('Transfer captainship before leaving.');
    }
    this.db.update((s) => {
      const remaining = s.teamMembers.filter((m) =>
        !(m.team_id === teamId && m.user_id === userId));
      return {
        ...s,
        teamMembers: remaining,
        teams: remaining.some((m) => m.team_id === teamId)
          ? s.teams
          : s.teams.filter((t) => t.id !== teamId),
      };
    });
  }
}
