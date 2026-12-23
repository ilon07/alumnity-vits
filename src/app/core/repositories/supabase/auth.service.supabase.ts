import { Injectable, computed, inject, signal } from '@angular/core';
import { SupabaseClient } from '@supabase/supabase-js';
import { AuthService } from '../auth.service';
import {
  AppUser, ProfileUpdate, SignInInput, SignUpInput, UserRole, USER_COLUMNS,
  VolunteerRegistrationInput,
} from '../../models';
import { SUPABASE_CLIENT } from '../../supabase-client';

@Injectable()
export class SupabaseAuthService extends AuthService {
  private sb: SupabaseClient = inject(SUPABASE_CLIENT);

  private _currentUser = signal<AppUser | null>(null);
  private _currentRole = signal<UserRole | null>(null);
  readonly currentUser = this._currentUser.asReadonly();
  readonly currentRole = this._currentRole.asReadonly();

  private readyPromise: Promise<void> | null = null;

  constructor() {
    super();
    // OPTIMIZATION 1: Only listen for SIGNED_OUT. 
    // We don't need to fetch the profile on SIGNED_IN because our signIn() method handles it.
    this.sb.auth.onAuthStateChange((event) => {
      if (event === 'SIGNED_OUT') {
        this._currentUser.set(null);
        this._currentRole.set(null);
      }
    });
  }

  async ready(): Promise<void> {
    // If we already have the user in memory, return immediately
    if (this._currentUser()) return;
    if (!this.readyPromise) this.readyPromise = this.refresh();
    return this.readyPromise;
  }

  private async refresh(): Promise<void> {
    const { data: sessionData } = await this.sb.auth.getSession();
    if (!sessionData.session) {
      this._currentUser.set(null);
      this._currentRole.set(null);
      return;
    }
    
    const { data: row, error } = await this.sb
      .from('users').select(USER_COLUMNS)
      .eq('id', sessionData.session.user.id).single<AppUser>();
      
    if (error) { 
      this._currentUser.set(null); 
      this._currentRole.set(null); 
      return; 
    }
    this._currentUser.set(row);
    this._currentRole.set(row.role);
  }

  async signIn({ email, password }: SignInInput): Promise<void> {
    // We grab the `data` object directly from the login response
    const { data, error } = await this.sb.auth.signInWithPassword({ email, password });
    if (error) throw error;

    // OPTIMIZATION 2: Fetch the profile immediately using the user ID from the login response.
    // No need to call getSession() or wait for the listener.
    const { data: row } = await this.sb
      .from('users').select(USER_COLUMNS)
      .eq('id', data.user.id).single<AppUser>();

    if (row) {
      this._currentUser.set(row);
      this._currentRole.set(row.role);
    }
  }

  async signUp(input: SignUpInput): Promise<void> {
    const { email, password, ...profile } = input;
    const { error } = await this.sb.auth.signUp({
      email,
      password,
      options: { data: profile },
    });
    if (error) throw error;
  }

  async verifySignupOtp(email: string, token: string): Promise<void> {
    const { data, error } = await this.sb.auth.verifyOtp({
      email,
      token,
      type: 'signup',
    });
    if (error) throw error;
    if (data.user) {
      const { data: row } = await this.sb
        .from('users').select(USER_COLUMNS)
        .eq('id', data.user.id).single<AppUser>();
      if (row) {
        this._currentUser.set(row);
        this._currentRole.set(row.role);
      }
    }
  }

  async resendSignupOtp(email: string): Promise<void> {
    const { error } = await this.sb.auth.resend({
      type: 'signup',
      email,
    });
    if (error) throw error;
  }

  async registerVolunteer(input: VolunteerRegistrationInput): Promise<void> {
    const { error } = await this.sb.rpc('submit_volunteer_request', {
      p_first_name: input.first_name,
      p_last_name: input.last_name,
      p_email: input.email,
      p_contact_number: input.contact_number,
    });
    if (!error) return;

    const code = error.code;
    const message = error.message;
    if (code === '23505'
      || message.includes('volunteer_registration_requests_email_unique')
      || message.includes('duplicate key')) {
      throw new Error('A volunteer registration already exists for this email.');
    }
    throw new Error('Volunteer registration could not be submitted.');
  }

  async hasPendingVolunteerSetup(): Promise<boolean> {
    const { data, error } = await this.sb.auth.getUser();
    if (error || !data.user) return false;
    return data.user.app_metadata?.['setup_required'] === true
      && data.user.app_metadata?.['setup_purpose'] === 'volunteer';
  }

  async setupPassword(password: string): Promise<void> {
    if (!await this.hasPendingVolunteerSetup()) {
      throw new Error('This account setup link is invalid or has expired.');
    }

    const { error } = await this.sb.auth.updateUser({ password });
    if (error) throw error;

    const { error: completeError } = await this.sb.functions.invoke('complete-volunteer-setup');
    if (completeError) throw completeError;
  }

  async signOut(): Promise<void> {
    await this.sb.auth.signOut();
    // The onAuthStateChange listener will clear the signals, but we do it here too for safety
    this._currentUser.set(null);
    this._currentRole.set(null);
  }

  async updateProfile(changes: ProfileUpdate): Promise<AppUser> {
    const uid = this._currentUser()?.id;
    if (!uid) throw new Error('Not signed in.');
    
    const { data, error } = await this.sb.from('users')
      .update(changes).eq('id', uid).select(USER_COLUMNS).single<AppUser>();
      
    if (error) throw error;
    this._currentUser.set(data);
    return data;
  }

  async resendConfirmationEmail(email: string): Promise<void> {
    const { error } = await this.sb.auth.resend({
      type: 'signup',
      email: email,
      options: {
        emailRedirectTo: window.location.origin + '/login?verified=true'
      }
    });
    if (error) throw error;
  }
}