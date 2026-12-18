import { Injectable, inject } from '@angular/core';
import {
  AppUser, AuditLogEntry, EventDashboardStats, UserRole, VolunteerRegistrationRequest,
} from '../../models';
import { AdminService, AlumniSummary } from '../admin.service';
import { RegistrationTrendPoint, BatchPoint, DepartmentPoint } from '../admin.service';
import { SUPABASE_CLIENT } from '../../supabase-client'
import { SupabaseClient } from '@supabase/supabase-js';
import { DepartmentUserStats } from '../../department-user-stats';
import { TotalAlumniGrowthPoint } from '../../total-alumni-growth-point';

@Injectable()
export class SupabaseAdminService extends AdminService {
  private sb : SupabaseClient = inject(SUPABASE_CLIENT);

  private unwrap<T>(res: { data: T | null; error: { message: string; code?: string } | null }): T {
    if (res.error) {
      const err = new Error(res.error.message) as Error & { code?: string };
      err.code = res.error.code;
      throw err;
    }
    return res.data as T;
  }

  async dashboard(): Promise<EventDashboardStats[]> {
    return this.unwrap(await this.sb.rpc('get_event_dashboard'));
  }

  async searchUsers(term: string): Promise<AppUser[]> {
    return this.unwrap(await this.sb.rpc('search_users', { p_term: term }));
  }

  async setUserRole(userId: string, role: UserRole): Promise<AppUser> {
    return this.unwrap(await this.sb.rpc('admin_set_user_role', { p_user_id: userId, p_role: role }));
  }

  async auditLog(limit = 100): Promise<AuditLogEntry[]> {
    return this.unwrap(
      await this.sb.from('audit_log').select('*').order('created_at', { ascending: false }).limit(limit),
    );
  }

  async finalizePastEvents(graceHours = 12): Promise<number> {
    const res = this.unwrap(
      await this.sb.rpc('finalize_past_events', { p_grace_hours: graceHours }),
    );
    return typeof res === 'number' ? res : 0;
  }

  async alumniSummary(): Promise<AlumniSummary> {
    return this.unwrap(await this.sb.rpc('get_alumni_summary'));
  }
  async refreshAnalytics(): Promise<void> {
    this.unwrap(await this.sb.rpc('refresh_analytics'));
  }

  async analyticsTrend(startDate?: string | null): Promise<RegistrationTrendPoint[]> {
    return this.unwrap(await this.sb.rpc('analytics_trend', { p_start_date: startDate ?? null }));
  }

  async analyticsByBatch(startDate?: string | null): Promise<BatchPoint[]> {
    return this.unwrap(await this.sb.rpc('analytics_by_batch', { p_start_date: startDate ?? null }));
  }

  async analyticsByDepartment(startDate?: string | null): Promise<DepartmentPoint[]> {
    return this.unwrap(await this.sb.rpc('analytics_by_department', { p_start_date: startDate ?? null }));
  }

  async userCountsByDepartment(startDate?: string | null): Promise<DepartmentUserStats[]> {
    return this.unwrap(await this.sb.rpc('get_user_counts_by_department', { p_start_date: startDate ?? null }));
  }

  async totalAlumniGrowth(startDate?: string | null): Promise<TotalAlumniGrowthPoint[]> {
   return this.unwrap(await this.sb.rpc('get_total_alumni_growth', { p_start_date: startDate ?? null }));
  }

  async volunteerRequests(): Promise<VolunteerRegistrationRequest[]> {
    return this.unwrap(await this.sb.rpc('admin_list_volunteer_requests'));
  }

  async volunteers(): Promise<AppUser[]> {
    return this.unwrap(await this.sb.rpc('admin_list_volunteers'));
  }

  async acceptVolunteerRequest(requestId: number): Promise<void> {
    const { error } = await this.sb.functions.invoke('accept-volunteer', {
      body: { request_id: requestId },
    });
    if (!error) return;

    let message = 'Volunteer request could not be accepted.';
    let code = 'unknown';
    const context = (error as Error & { context?: Response }).context;
    if (context instanceof Response) {
      try {
        const body = await context.clone().json() as { error?: string; code?: string };
        if (body.error) message = body.error;
        if (body.code) code = body.code;
      } catch {
        // Keep the generic message when the response is not JSON.
      }
    }
    const safeMessages: Record<string, string> = {
      authentication: 'Your admin session expired. Sign in again.',
      authorization: 'Your account is not authorized to accept volunteers.',
      configuration: 'Volunteer acceptance is not configured.',
      request: 'This volunteer request is no longer pending.',
      profile: 'The volunteer profile could not be loaded.',
      invite: 'The account invitation email could not be sent.',
      invite_email: 'The volunteer email address is invalid.',
      invite_redirect: 'The account setup link is not allowed by Supabase Auth.',
      invite_smtp: 'The email service is temporarily unavailable. Please retry.',
      invite_rate_limit: 'Too many invitation emails were sent. Please wait and retry.',
      account_setup: 'The volunteer account setup could not be completed.',
      unknown: message,
    };
    throw new Error(safeMessages[code] ?? message);
  }

  async removeVolunteer(volunteerId: string): Promise<void> {
    const { error } = await this.sb.functions.invoke('remove-volunteer', {
      body: { volunteer_id: volunteerId },
    });
    if (!error) return;

    let message = error.message;
    const context = (error as Error & { context?: Response }).context;
    if (context instanceof Response) {
      try {
        const body = await context.clone().json() as { error?: string };
        if (body.error) message = body.error;
      } catch {
        // Keep the original FunctionsHttpError message if the response is not JSON.
      }
    }
    throw new Error(message);
  }
}