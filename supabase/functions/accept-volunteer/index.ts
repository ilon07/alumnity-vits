import {
  createClient,
  type SupabaseClient,
} from 'npm:@supabase/supabase-js@2';

const GENERIC_ERROR = 'Volunteer request could not be accepted.';
type SupabaseAdmin = SupabaseClient<any, any, any>;

class AcceptanceError extends Error {
  constructor(
    message: string,
    readonly stage: string,
    readonly originalCause?: unknown,
  ) {
    super(message);
  }
}

function redirectOrigin(req: Request): string {
  const originHeader = req.headers.get('Origin');
  const allowedOrigins = (Deno.env.get('ALLOWED_ORIGINS') ?? '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean)
    .map(validateOrigin);

  if (originHeader) {
    const browserOrigin = validateOrigin(originHeader);
    if (allowedOrigins.length > 0 && !allowedOrigins.includes(browserOrigin)) {
      throw new Error('Origin mismatch.');
    }
    return browserOrigin;
  }

  const raw = Deno.env.get('SITE_URL')
    ?? Deno.env.get('APP_URL')
    ?? allowedOrigins[0];
  if (!raw) throw new Error('App origin unavailable.');
  return validateOrigin(raw);
}

function validateOrigin(raw: string): string {
  const url = new URL(raw);
  const isLocal = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && isLocal)) {
    throw new Error('Unsafe app origin.');
  }
  return url.origin;
}

function corsHeaders(): HeadersInit {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
  };
}

function logFailure(error: unknown, requestId?: number) {
  const stage = error instanceof AcceptanceError ? error.stage : 'unknown';
  console.error('Volunteer acceptance failed', {
    name: error instanceof Error ? error.name : 'UnknownError',
    stage,
    code: typeof error === 'object' && error !== null && 'code' in error
      ? String(error.code)
      : undefined,
    status: typeof error === 'object' && error !== null && 'status' in error
      ? Number(error.status)
      : undefined,
    requestId,
  });
}

function safeErrorCode(error: unknown): string {
  if (error instanceof AcceptanceError) return error.stage;
  return 'unknown';
}

function emailAlreadyExists(error: { code?: string; message?: string }): boolean {
  const message = error.message?.toLowerCase() ?? '';
  return error.code === 'email_exists'
    || message.includes('already been registered')
    || message.includes('already exists');
}

function inviteFailureStage(error: {
  code?: string;
  status?: number;
  message?: string;
}): string {
  const code = error.code?.toLowerCase() ?? '';
  const message = error.message?.toLowerCase() ?? '';
  if (code === 'email_address_invalid') return 'invite_email';
  if (code === 'email_address_not_authorized') return 'invite_email';
  if (code === 'over_email_send_rate_limit') return 'invite_rate_limit';
  if (code === 'email_provider_disabled'
    || code === 'unexpected_failure'
    || (error.status ?? 0) >= 500
    || message.includes('smtp')
    || message.includes('sending invite')) {
    return 'invite_smtp';
  }
  if (code === 'validation_failed'
    || code === 'bad_request'
    || code === 'bad_json') {
    return 'invite_redirect';
  }
  if (message.includes('redirect') || message.includes('url')) return 'invite_redirect';
  return 'invite';
}

function authUserMissing(error: { code?: string; status?: number; message?: string }): boolean {
  const message = error.message?.toLowerCase() ?? '';
  return error.status === 404
    || error.code === 'user_not_found'
    || message.includes('user not found');
}

async function findAuthUserByEmail(admin: SupabaseAdmin, email: string) {
  const normalizedEmail = email.toLowerCase();
  let page = 1;
  while (page <= 20) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) throw error;
    const user = data.users.find((item) => item.email?.toLowerCase() === normalizedEmail);
    if (user) return user;
    if (!data.nextPage) break;
    page = data.nextPage;
  }
  return null;
}

async function markRequestAccepted(
  admin: SupabaseAdmin,
  requestId: number,
  adminId: string,
) {
  const { data, error } = await admin
    .from('volunteer_registration_requests')
    .update({
      status: 'accepted',
      accepted_at: new Date().toISOString(),
      accepted_by: adminId,
    })
    .eq('id', requestId)
    .eq('status', 'pending')
    .select('id')
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new Error('Request was not pending.');
}

async function linkVolunteerUser(
  admin: SupabaseAdmin,
  requestId: number,
  volunteerUserId: string,
) {
  const { error } = await admin
    .from('volunteer_registration_requests')
    .update({ volunteer_user_id: volunteerUserId })
    .eq('id', requestId)
    .eq('status', 'accepted');
  if (!error) return;

  const message = error.message?.toLowerCase() ?? '';
  if (message.includes('volunteer_user_id') && message.includes('column')) return;
  throw error;
}

async function setVolunteerRole(
  admin: SupabaseAdmin,
  userId: string,
) {
  const { data, error } = await admin
    .from('users')
    .update({ role: 'volunteer' })
    .eq('id', userId)
    .select('id')
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new Error('Volunteer profile not found.');
}

async function ensureVolunteerProfile(
  admin: SupabaseAdmin,
  request: {
    email: string;
    first_name: string;
    last_name: string;
    contact_number: string;
  },
  userId: string,
) {
  const { error } = await admin
    .from('users')
    .upsert({
      id: userId,
      first_name: request.first_name,
      last_name: request.last_name,
      email: request.email,
      phone: request.contact_number,
      department: '',
      program: '',
      batch: 0,
      role: 'alumni',
    }, { onConflict: 'id' });
  if (error) throw error;
}

async function setSetupClaim(
  admin: SupabaseAdmin,
  userId: string,
) {
  const { data, error: getError } = await admin.auth.admin.getUserById(userId);
  if (getError || !data.user) throw getError ?? new Error('Auth account not found.');

  const appMetadata = data.user.app_metadata ?? {};
  const { error } = await admin.auth.admin.updateUserById(userId, {
    app_metadata: {
      ...appMetadata,
      setup_required: true,
      setup_purpose: 'volunteer',
      role: 'volunteer',
    },
  });
  if (error) throw error;
}

async function deleteNewAuthUser(
  admin: SupabaseAdmin,
  userId: string,
) {
  const { error } = await admin.auth.admin.deleteUser(userId);
  if (error && !authUserMissing(error)) {
    console.error('Failed to clean up invited Auth account', {
      code: error.code,
      status: error.status,
    });
  }
}

async function acceptExistingAccount(
  admin: SupabaseAdmin,
  request: {
    id: number;
    email: string;
    first_name: string;
    last_name: string;
    contact_number: string;
  },
  adminId: string,
  redirectTo: string,
) {
  const { data: profile, error: profileError } = await admin
    .from('users')
    .select('id, role')
    .eq('email', request.email)
    .maybeSingle();
  if (profileError) throw profileError;

  let userId = profile?.id;
  if (profile?.role === 'admin') throw new Error('Admin account email.');

  if (!userId) {
    const authUser = await findAuthUserByEmail(admin, request.email);
    if (!authUser) throw new Error('Existing Auth account not found.');
    userId = authUser.id;

    const { error: insertError } = await admin
      .from('users')
      .insert({
        id: userId,
        first_name: request.first_name,
        last_name: request.last_name,
        email: request.email,
        phone: request.contact_number,
        department: '',
        program: '',
        batch: 0,
        role: 'alumni',
      });
    if (insertError) throw insertError;
  }

  await setVolunteerRole(admin, userId);
  await setSetupClaim(admin, userId);

  const { error: recoveryError } = await admin.auth.resetPasswordForEmail(
    request.email,
    { redirectTo },
  );
  if (recoveryError) throw recoveryError;

  await markRequestAccepted(admin, request.id, adminId);
  await linkVolunteerUser(admin, request.id, userId);
}

Deno.serve(async (req) => {
  let origin = '';
  try {
    origin = redirectOrigin(req);
  } catch {
    return new Response(JSON.stringify({ error: GENERIC_ERROR }), {
      status: 403,
      headers: { ...corsHeaders(), 'Content-Type': 'application/json' },
    });
  }

  const headers = corsHeaders();
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers });
  }
  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'Method not allowed.' }), {
      status: 405,
      headers: { ...headers, 'Content-Type': 'application/json' },
    });
  }

  let requestId: number | undefined;
  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL');
    const anonKey = Deno.env.get('SUPABASE_ANON_KEY');
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
    if (!supabaseUrl || !anonKey || !serviceRoleKey) {
      throw new AcceptanceError('Function configuration unavailable.', 'configuration');
    }

    const authorization = req.headers.get('Authorization');
    if (!authorization?.startsWith('Bearer ')) {
      return new Response(JSON.stringify({ error: 'Unauthorized.' }), {
        status: 401,
        headers: { ...headers, 'Content-Type': 'application/json' },
      });
    }

    const token = authorization.slice('Bearer '.length);
    const caller = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: `Bearer ${token}` } },
    });
    const { data: authData, error: authError } = await caller.auth.getUser(token);
    if (authError || !authData.user) {
      throw new AcceptanceError('Invalid admin session.', 'authentication', authError);
    }

    const admin = createClient(supabaseUrl, serviceRoleKey);
    const { data: profile, error: profileError } = await admin
      .from('users')
      .select('role')
      .eq('id', authData.user.id)
      .single();
    if (profileError || profile?.role !== 'admin') {
      throw new AcceptanceError('Not an admin.', 'authorization', profileError);
    }

    const body = await req.json() as { request_id?: number };
    requestId = body.request_id;
    if (!Number.isSafeInteger(requestId) || (requestId ?? 0) <= 0) {
      throw new AcceptanceError('Invalid request ID.', 'request');
    }

    const { data: request, error: requestError } = await admin
      .from('volunteer_registration_requests')
      .select('*')
      .eq('id', requestId)
      .maybeSingle();
    if (requestError || !request) {
      throw new AcceptanceError('Request not found.', 'request', requestError);
    }
    if (request.status === 'accepted') {
      return new Response(JSON.stringify({ accepted: true }), {
        status: 200,
        headers: { ...headers, 'Content-Type': 'application/json' },
      });
    }
    if (request.status !== 'pending') {
      throw new AcceptanceError('Request is not pending.', 'request');
    }

    const redirectTo = new URL('/setup-password', origin).toString();
    const { data: publicProfile, error: publicProfileError } = await admin
      .from('users')
      .select('id, role')
      .eq('email', request.email)
      .maybeSingle();
    if (publicProfileError) {
      throw new AcceptanceError('Profile lookup failed.', 'profile', publicProfileError);
    }

    if (publicProfile) {
      await acceptExistingAccount(admin, request, authData.user.id, redirectTo);
    } else {
      let inviteData: { user: { id: string } | null } | null = null;
      let inviteError;
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const result = await admin.auth.admin.inviteUserByEmail(request.email, {
          data: {
            first_name: request.first_name,
            last_name: request.last_name,
            phone: request.contact_number,
          },
          redirectTo,
        });
        inviteData = result.data;
        inviteError = result.error;
        if (!inviteError || (inviteError.status ?? 0) < 500 || attempt === 1) break;
        await new Promise((resolve) => setTimeout(resolve, 500));
      }

      if (inviteError) {
        if (!emailAlreadyExists(inviteError)) {
          throw new AcceptanceError(
            'Invite failed.',
            inviteFailureStage(inviteError),
            inviteError,
          );
        }
        await acceptExistingAccount(admin, request, authData.user.id, redirectTo);
      } else if (inviteData?.user) {
        try {
          await ensureVolunteerProfile(admin, request, inviteData.user.id);
          await setVolunteerRole(admin, inviteData.user.id);
          await setSetupClaim(admin, inviteData.user.id);
          await markRequestAccepted(admin, request.id, authData.user.id);
          await linkVolunteerUser(admin, request.id, inviteData.user.id);
        } catch (error) {
          await deleteNewAuthUser(admin, inviteData.user.id);
          throw new AcceptanceError('New account setup failed.', 'account_setup', error);
        }
      } else {
        throw new Error('Invite account unavailable.');
      }
    }

    return new Response(JSON.stringify({ accepted: true }), {
      status: 200,
      headers: { ...headers, 'Content-Type': 'application/json' },
    });
  } catch (error) {
    logFailure(error, requestId);
    return new Response(JSON.stringify({
      error: GENERIC_ERROR,
      code: safeErrorCode(error),
    }), {
      status: 400,
      headers: { ...headers, 'Content-Type': 'application/json' },
    });
  }
});
