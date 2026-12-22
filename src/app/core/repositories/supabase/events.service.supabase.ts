import { Injectable, inject } from '@angular/core';
import { SupabaseClient } from '@supabase/supabase-js';
import { EventsService } from '../events.service';
import {
  EventAvailability, EventItem, EventUpdate, EventWithAvailability, NewEvent,
} from '../../models';
import { SUPABASE_CLIENT } from '../../supabase-client';

@Injectable()
export class SupabaseEventsService extends EventsService {
  private sb: SupabaseClient = inject(SUPABASE_CLIENT);

  private unwrap<T>(res: { data: T | null; error: { message: string; code?: string } | null }): T {
    if (res.error) {
      const err = new Error(res.error.message) as Error & { code?: string };
      err.code = res.error.code;
      throw err;
    }
    return res.data as T;
  }

  async list(): Promise<EventWithAvailability[]> {
    const rows = this.unwrap(
      await this.sb.rpc('get_events_with_availability'),
    ) as EventWithAvailability[];
    const listed = rows.filter((e) => e.status === 'listed');
    if (!listed.length) return listed;

    const idRows = this.unwrap(
      await this.sb.from('events').select('id, public_id').in('id', listed.map((e) => e.id)),
    ) as { id: number; public_id: string }[];
    const byId = new Map(idRows.map((r) => [r.id, r.public_id]));
    return listed.map((e) => ({ ...e, public_id: byId.get(e.id) ?? e.public_id }));
  }

  async listAll(): Promise<EventItem[]> {
    return this.unwrap(
      await this.sb.from('events').select('*').order('event_date', { ascending: true }),
    );
  }

  async get(id: number): Promise<EventItem> {
    return this.unwrap(await this.sb.from('events').select('*').eq('id', id).single<EventItem>());
  }

  async getByPublicId(publicId: string): Promise<EventItem> {
    return this.unwrap(
      await this.sb.from('events').select('*').eq('public_id', publicId).single<EventItem>(),
    );
  }

  async availability(eventId: number): Promise<EventAvailability> {
    const rows = this.unwrap(
      await this.sb.rpc('get_event_availability', { p_event_id: eventId }),
    ) as EventAvailability[];
    if (!rows.length) throw new Error('Event not found.');
    return rows[0];
  }

  async create(e: NewEvent): Promise<EventItem> {
    return this.unwrap(await this.sb.from('events').insert(e).select().single<EventItem>());
  }

  async update(id: number, changes: EventUpdate): Promise<EventItem> {
    return this.unwrap(
      await this.sb.from('events').update(changes).eq('id', id).select().single<EventItem>(),
    );
  }

  async close(id: number): Promise<EventItem> {
    return this.unwrap(
      await this.sb.from('events').update({ status: 'closed' }).eq('id', id).select().single<EventItem>(),
    );
  }

  async reopen(id: number): Promise<EventItem> {
    return this.unwrap(
      await this.sb.from('events').update({ status: 'listed' }).eq('id', id).select().single<EventItem>(),
    );
  }

  async finalize(id: number): Promise<EventItem> {
    this.unwrap(await this.sb.rpc('finalize_event', { p_event_id: id }));
    return this.get(id);
  }

  async remove(id: number): Promise<void> {
    this.unwrap(await this.sb.from('events').delete().eq('id', id));
  }
}