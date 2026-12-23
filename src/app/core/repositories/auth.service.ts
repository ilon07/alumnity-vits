import { Signal } from '@angular/core';
import {
  AppUser, ProfileUpdate, SignInInput, SignUpInput, UserRole,
  VolunteerRegistrationInput,
} from '../models';

export abstract class AuthService {
  abstract readonly currentUser: Signal<AppUser | null>;
  abstract readonly currentRole: Signal<UserRole | null>;
  abstract ready(): Promise<void>;
  abstract signIn(input: SignInInput): Promise<void>;
  abstract signUp(input: SignUpInput): Promise<void>;
  abstract verifySignupOtp(email: string, token: string): Promise<void>;
  abstract resendSignupOtp(email: string): Promise<void>;
  abstract registerVolunteer(input: VolunteerRegistrationInput): Promise<void>;
  abstract hasPendingVolunteerSetup(): Promise<boolean>;
  abstract setupPassword(password: string): Promise<void>;
  abstract signOut(): Promise<void>;
  abstract updateProfile(changes: ProfileUpdate): Promise<AppUser>;
}