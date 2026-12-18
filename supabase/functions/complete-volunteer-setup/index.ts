import { createClient } from 'npm:@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const GENERIC_ERROR = 'Volunteer setup could not be completed.';

function logFailure(error: unknown) {
  console.error('Volunteer setup failed', {
    name: error instanceof Error ? error.name : 'UnknownError',
    code: typeof error === 'object' && error !== null && 'code' in error
      ? String(error.code)
      : undefined,
  });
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
      throw new Error('Volunteer setup is not configured.');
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
      throw new Error('Invalid account setup session.');
    }

    const metadata = authData.user.app_metadata ?? {};
    if (metadata['setup_required'] !== true || metadata['setup_purpose'] !== 'volunteer') {
      throw new Error('This account setup link is invalid or has expired.');
    }

    const admin = createClient(supabaseUrl, serviceRoleKey);
    const { data: profile, error: profileError } = await admin
      .from('users')
      .select('role')
      .eq('id', authData.user.id)
      .single();
    if (profileError || profile?.role !== 'volunteer') {
      throw new Error('Volunteer account not found.');
    }

    const { error: clearError } = await admin.auth.admin.updateUserById(
      authData.user.id,
      {
        app_metadata: {
          ...metadata,
          setup_required: false,
          setup_purpose: null,
        },
      },
    );
    if (clearError) throw clearError;

    return new Response(JSON.stringify({ completed: true }), {
      status: 200,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  } catch (error) {
    logFailure(error);
    return new Response(JSON.stringify({ error: GENERIC_ERROR }), {
      status: 400,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }
});
