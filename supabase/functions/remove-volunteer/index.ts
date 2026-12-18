import {
  createClient,
  type SupabaseClient,
} from 'npm:@supabase/supabase-js@2';

const GENERIC_ERROR = 'Volunteer removal failed.';
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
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

function authUserMissing(error: { code?: string; status?: number; message?: string }): boolean {
  const message = error.message?.toLowerCase() ?? '';
  return error.status === 404
    || error.code === 'user_not_found'
    || message.includes('user not found');
}

function logFailure(error: unknown) {
  console.error('Volunteer removal failed', {
    name: error instanceof Error ? error.name : 'UnknownError',
    code: typeof error === 'object' && error !== null && 'code' in error
      ? String(error.code)
      : undefined,
  });
}

async function findRequest(
  admin: SupabaseAdmin,
  volunteerId: string,
  email?: string,
) {
  const byId = await admin
    .from('volunteer_registration_requests')
    .select('id, status, volunteer_user_id')
    .eq('volunteer_user_id', volunteerId)
    .in('status', ['accepted', 'removed'])
    .maybeSingle();
  if (byId.error) throw byId.error;
  if (byId.data) return byId.data;

  if (!email) return null;
  const byEmail = await admin
    .from('volunteer_registration_requests')
    .select('id, status, volunteer_user_id')
    .eq('email', email.toLowerCase())
    .in('status', ['accepted', 'removed'])
    .maybeSingle();
  if (byEmail.error) throw byEmail.error;
  return byEmail.data;
}

async function markRequestRemoved(
  admin: SupabaseAdmin,
  requestId: number,
  adminId: string,
) {
  const { error } = await admin
    .from('volunteer_registration_requests')
    .update({
      status: 'removed',
      removed_at: new Date().toISOString(),
      removed_by: adminId,
    })
    .eq('id', requestId)
    .in('status', ['accepted', 'removed']);
  if (error) throw error;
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

    const body = await req.json() as { volunteer_id?: string };
    const volunteerId = body.volunteer_id?.trim();
    if (!volunteerId || !UUID_PATTERN.test(volunteerId)) {
      throw new Error('Invalid volunteer ID.');
    }

    const admin = createClient(supabaseUrl, serviceRoleKey);
    const { data: adminProfile, error: adminError } = await admin
      .from('users')
      .select('role')
      .eq('id', authData.user.id)
      .single();
    if (adminError || adminProfile?.role !== 'admin') throw new Error('Not an admin.');

    const { data: volunteer, error: volunteerError } = await admin
      .from('users')
      .select('id, email, role')
      .eq('id', volunteerId)
      .maybeSingle();
    if (volunteerError) throw volunteerError;
    if (volunteer && volunteer.role !== 'volunteer') throw new Error('Not a volunteer.');

    const request = await findRequest(admin, volunteerId, volunteer?.email);
    const { error: deleteError } = await admin.auth.admin.deleteUser(volunteerId);
    if (deleteError && !authUserMissing(deleteError)) {
      throw new Error('Auth account deletion failed.');
    }

    const { error: profileDeleteError } = await admin
      .from('users')
      .delete()
      .eq('id', volunteerId);
    if (profileDeleteError) throw new Error('Profile deletion failed.');

    if (request) {
      await markRequestRemoved(admin, request.id, authData.user.id);
    }

    return new Response(JSON.stringify({ removed: true }), {
      status: 200,
      headers: { ...headers, 'Content-Type': 'application/json' },
    });
  } catch (error) {
    logFailure(error);
    return new Response(JSON.stringify({ error: GENERIC_ERROR }), {
      status: 400,
      headers: { ...headers, 'Content-Type': 'application/json' },
    });
  }
});
