import { Injectable, inject } from '@angular/core';
import { SupabaseClient } from '@supabase/supabase-js';
import { EventTeamRow, TeamSummary } from '../../models';
import { SUPABASE_CLIENT } from '../../supabase-client';
import { TeamsService } from '../teams.service';

@Injectable()
export class SupabaseTeamsService extends TeamsService {
  private sb: SupabaseClient = inject(SUPABASE_CLIENT);

  private unwrap<T>(res: { data: T | null; error: { message: string; code?: string } | null }): T {
    if (res.error) {
      const err = new Error(res.error.message) as Error & { code?: string };
      err.code = res.error.code;
      throw err;
    }
    return res.data as T;
  }

  async getMyTeam(eventId: number): Promise<TeamSummary | null> {
    return this.unwrap(await this.sb.rpc('get_my_team', { p_event_id: eventId }));
  }

  async listForEvent(eventId: number): Promise<EventTeamRow[]> {
    return this.unwrap(await this.sb.rpc('get_event_teams', { p_event_id: eventId })) ?? [];
  }

  async create(eventId: number, name: string): Promise<TeamSummary> {
    return this.unwrap(await this.sb.rpc('create_team', {
      p_event_id: eventId,
      p_name: name,
    }));
  }

  async join(eventId: number, code: string): Promise<TeamSummary> {
    return this.unwrap(await this.sb.rpc('join_team_by_code', {
      p_event_id: eventId,
      p_code: code,
    }));
  }

  async rename(teamId: number, name: string): Promise<TeamSummary> {
    return this.unwrap(await this.sb.rpc('rename_team', {
      p_team_id: teamId,
      p_name: name,
    }));
  }

  async rotateCode(teamId: number): Promise<string> {
    return this.unwrap(await this.sb.rpc('rotate_team_invite', { p_team_id: teamId }));
  }

  async transferCaptain(teamId: number, targetUserId: string): Promise<TeamSummary> {
    return this.unwrap(await this.sb.rpc('transfer_team_captain', {
      p_team_id: teamId,
      p_target_user_id: targetUserId,
    }));
  }

  async leave(teamId: number): Promise<void> {
    this.unwrap(await this.sb.rpc('leave_team', { p_team_id: teamId }));
  }
}
