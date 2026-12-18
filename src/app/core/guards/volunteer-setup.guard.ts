import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { AuthService } from '../repositories/auth.service';

export const volunteerSetupGuard: CanActivateFn = async () => {
  const auth = inject(AuthService);
  const router = inject(Router);
  const pending = await auth.hasPendingVolunteerSetup();
  return pending ? true : router.createUrlTree(['/login']);
};
