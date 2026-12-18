import { createClient } from 'npm:@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function authUserMissing(error: { code?: string; status?: number; message?: string }): boolean {
  return error.status === 404
    || error.code === 'user_not_found'
    || error.message?.toLowerCase().includes('user not found') === true;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }
  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'Method not allowed.' }), {
      status: 405,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL');
    const anonKey = Deno.env.get('SUPABASE_ANON_KEY');
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
    if (!supabaseUrl || !anonKey || !serviceRoleKey) {
      throw new Error('Volunteer removal is not configured.');
    }

    const authorization = req.headers.get('Authorization');
    if (!authorization?.startsWith('Bearer ')) {
      return new Response(JSON.stringify({ error: 'Missing authorization.' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const token = authorization.slice('Bearer '.length);
    const caller = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: `Bearer ${token}` } },
    });
    const { data: authData, error: authError } = await caller.auth.getUser(token);
    if (authError || !authData.user) {
      throw new Error('Invalid admin session.');
    }

    const body = await req.json() as { volunteer_id?: string };
    const volunteerId = body.volunteer_id?.trim();
    if (!volunteerId || !UUID_PATTERN.test(volunteerId)) {
      throw new Error('A valid volunteer ID is required.');
    }

    const admin = createClient(supabaseUrl, serviceRoleKey);
    const { data: adminProfile, error: adminError } = await admin
      .from('users')
      .select('role')
      .eq('id', authData.user.id)
      .single();
    if (adminError || adminProfile?.role !== 'admin') {
      throw new Error('Not allowed.');
    }

    const { data: volunteer, error: volunteerError } = await admin
      .from('users')
      .select('id, role')
      .eq('id', volunteerId)
      .single();
    if (volunteerError || !volunteer || volunteer.role !== 'volunteer') {
      throw new Error('Volunteer not found.');
    }

    const { error: deleteError } = await admin.auth.admin.deleteUser(volunteerId);
    if (deleteError && !authUserMissing(deleteError)) {
      throw new Error('Auth account deletion failed.');
    }

    const { error: profileDeleteError } = await admin
      .from('users')
      .delete()
      .eq('id', volunteerId);
    if (profileDeleteError) throw new Error('Volunteer profile deletion failed.');

    return new Response(JSON.stringify({ removed: true }), {
      status: 200,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  } catch (error) {
    console.error('Volunteer removal failed', {
      name: error instanceof Error ? error.name : 'UnknownError',
      code: typeof error === 'object' && error !== null && 'code' in error
        ? String(error.code)
        : undefined,
    });
    return new Response(JSON.stringify({ error: 'Volunteer removal failed.' }), {
      status: 400,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }
});
