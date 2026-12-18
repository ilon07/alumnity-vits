import {
  createClient,
  type SupabaseClient,
} from 'npm:@supabase/supabase-js@2';

const GENERIC_ERROR = 'Volunteer request could not be accepted.';
type SupabaseAdmin = SupabaseClient<any, any, any>;

function appOrigin(req: Request): string {
  const configured = Deno.env.get('SITE_URL') ?? Deno.env.get('APP_URL');
  const originHeader = req.headers.get('Origin');
  const raw = configured ?? originHeader;
  if (!raw) throw new Error('App origin unavailable.');

  const url = new URL(raw);
  const isLocal = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && isLocal)) {
    throw new Error('Unsafe app origin.');
  }

  if (configured && originHeader && url.origin !== originHeader) {
    throw new Error('Origin mismatch.');
  }
  return url.origin;
}

function corsHeaders(origin: string): HeadersInit {
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Vary': 'Origin',
  };
}

function logFailure(error: unknown, requestId?: number) {
  console.error('Volunteer acceptance failed', {
    name: error instanceof Error ? error.name : 'UnknownError',
    code: typeof error === 'object' && error !== null && 'code' in error
      ? String(error.code)
      : undefined,
    status: typeof error === 'object' && error !== null && 'status' in error
      ? Number(error.status)
      : undefined,
    requestId,
  });
}

function emailAlreadyExists(error: { code?: string; message?: string }): boolean {
  const message = error.message?.toLowerCase() ?? '';
  return error.code === 'email_exists'
    || message.includes('already been registered')
    || message.includes('already exists');
}

function authUserMissing(error: { code?: string; status?: number; message?: string }): boolean {
  const message = error.message?.toLowerCase() ?? '';
  return error.status === 404
    || error.code === 'user_not_found'
    || message.includes('user not found');
}

async function findAuthUserByEmail(admin: SupabaseAdmin, email: string) {
  let page = 1;
  while (page <= 20) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) throw error;
    const user = data.users.find((item) => item.email?.toLowerCase() === email);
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
  volunteerUserId: string,
) {
  const { data, error } = await admin
    .from('volunteer_registration_requests')
    .update({
      status: 'accepted',
      accepted_at: new Date().toISOString(),
      accepted_by: adminId,
      volunteer_user_id: volunteerUserId,
    })
    .eq('id', requestId)
    .eq('status', 'pending')
    .select('id')
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new Error('Request was not pending.');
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

  await markRequestAccepted(admin, request.id, adminId, userId);
}

Deno.serve(async (req) => {
  let origin = '';
  try {
    origin = appOrigin(req);
  } catch {
    return new Response(JSON.stringify({ error: GENERIC_ERROR }), {
      status: 403,
      headers: { ...corsHeaders('null'), 'Content-Type': 'application/json' },
    });
  }

  const headers = corsHeaders(origin);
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
      throw new Error('Function configuration unavailable.');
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
    if (authError || !authData.user) throw new Error('Invalid admin session.');

    const admin = createClient(supabaseUrl, serviceRoleKey);
    const { data: profile, error: profileError } = await admin
      .from('users')
      .select('role')
      .eq('id', authData.user.id)
      .single();
    if (profileError || profile?.role !== 'admin') throw new Error('Not an admin.');

    const body = await req.json() as { request_id?: number };
    requestId = body.request_id;
    if (!Number.isSafeInteger(requestId) || (requestId ?? 0) <= 0) {
      throw new Error('Invalid request ID.');
    }

    const { data: request, error: requestError } = await admin
      .from('volunteer_registration_requests')
      .select('*')
      .eq('id', requestId)
      .maybeSingle();
    if (requestError || !request) throw new Error('Request not found.');
    if (request.status === 'accepted') {
      return new Response(JSON.stringify({ accepted: true }), {
        status: 200,
        headers: { ...headers, 'Content-Type': 'application/json' },
      });
    }
    if (request.status !== 'pending') throw new Error('Request is not pending.');

    const redirectTo = new URL('/setup-password', origin).toString();
    const { data: publicProfile, error: publicProfileError } = await admin
      .from('users')
      .select('id, role')
      .eq('email', request.email)
      .maybeSingle();
    if (publicProfileError) throw publicProfileError;

    if (publicProfile) {
      await acceptExistingAccount(admin, request, authData.user.id, redirectTo);
    } else {
      const { data: inviteData, error: inviteError } =
        await admin.auth.admin.inviteUserByEmail(request.email, {
          data: {
            first_name: request.first_name,
            last_name: request.last_name,
            phone: request.contact_number,
          },
          redirectTo,
        });

      if (inviteError) {
        if (!emailAlreadyExists(inviteError)) throw inviteError;
        await acceptExistingAccount(admin, request, authData.user.id, redirectTo);
      } else if (inviteData.user) {
        try {
          await setVolunteerRole(admin, inviteData.user.id);
          await setSetupClaim(admin, inviteData.user.id);
          await markRequestAccepted(
            admin,
            request.id,
            authData.user.id,
            inviteData.user.id,
          );
        } catch (error) {
          await deleteNewAuthUser(admin, inviteData.user.id);
          throw error;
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
    return new Response(JSON.stringify({ error: GENERIC_ERROR }), {
      status: 400,
      headers: { ...headers, 'Content-Type': 'application/json' },
    });
  }
});
