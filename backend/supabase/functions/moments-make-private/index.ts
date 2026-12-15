import { createClient } from 'npm:@supabase/supabase-js@2'

function appCorsHeaders() {
  const origin = (Deno.env.get('APP_SITE_URL') ?? '').replace(/\/+$/, '')
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Vary': 'Origin',
  }
}

function jsonResponse(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...appCorsHeaders(),
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
    },
  })
}

function errorResponse(error: unknown, status = 400) {
  const message = error instanceof Error ? error.message : 'The Moments request failed.'
  return jsonResponse({ error: message }, status)
}

async function parseJsonObject(request: Request) {
  let value: unknown
  try {
    value = await request.json()
  } catch {
    throw new Error('Request body must be valid JSON.')
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Request body must be a JSON object.')
  }
  return value as Record<string, unknown>
}

function createAdminClient() {
  const url = Deno.env.get('SUPABASE_URL')
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  if (!url || !serviceRoleKey) {
    throw new Error('Supabase server credentials are not configured.')
  }
  return createClient(url, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
}

async function requireMomentsOwner(request: Request) {
  const authorization = request.headers.get('Authorization')
  const url = Deno.env.get('SUPABASE_URL')
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY')
  if (!authorization || !url || !anonKey) {
    throw new Error('Sign in before managing Moments.')
  }

  const caller = createClient(url, anonKey, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false, autoRefreshToken: false },
  })
  const { data: userData, error: userError } = await caller.auth.getUser()
  if (userError || !userData.user) throw new Error('Sign in again before managing Moments.')

  const admin = createAdminClient()
  const { data: profile, error: profileError } = await admin
    .from('profiles')
    .select('id,owner_id,role,is_active')
    .eq('id', userData.user.id)
    .maybeSingle()
  if (profileError) throw new Error(`Could not verify shop ownership: ${profileError.message}`)
  if (
    !profile ||
    profile.id !== userData.user.id ||
    profile.owner_id !== userData.user.id ||
    profile.role !== 'owner' ||
    profile.is_active !== true
  ) {
    throw new Error('Only the active shop owner can manage Moments.')
  }

  return { admin, ownerId: userData.user.id }
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') {
    return new Response('ok', { headers: appCorsHeaders() })
  }
  if (request.method !== 'POST') return jsonResponse({ error: 'Method not allowed.' }, 405)

  try {
    const { admin, ownerId } = await requireMomentsOwner(request)
    const body = await parseJsonObject(request)
    const postId = typeof body.postId === 'string' ? body.postId : ''
    if (!/^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(postId)) {
      return jsonResponse({ error: 'Invalid post identifier.' }, 400)
    }

    const { data: post, error: postError } = await admin
      .from('owner_moment_posts')
      .select('id,status')
      .eq('id', postId)
      .eq('owner_id', ownerId)
      .maybeSingle()
    if (postError) throw new Error(`Could not load the post: ${postError.message}`)
    if (!post || (post.status !== 'published' && post.status !== 'draft')) {
      return jsonResponse({ error: 'Public post or saved draft not found.' }, 404)
    }

    const { data: mediaRows, error: mediaError } = await admin
      .from('owner_moment_media')
      .select('public_storage_path')
      .eq('owner_id', ownerId)
      .eq('post_id', postId)
    if (mediaError) throw new Error(`Could not load public media: ${mediaError.message}`)

    const publicPaths = (mediaRows ?? [])
      .map((media) => media.public_storage_path)
      .filter((path): path is string => typeof path === 'string' && path.length > 0)
    if (publicPaths.length) {
      const { error: removeError } = await admin.storage
        .from('owner-moments-public')
        .remove(publicPaths)
      if (removeError) {
        throw new Error(`Could not remove public media; the post was left unchanged: ${removeError.message}`)
      }
    }

    const { error: clearError } = await admin
      .from('owner_moment_media')
      .update({ public_storage_path: null })
      .eq('owner_id', ownerId)
      .eq('post_id', postId)
    if (clearError) throw new Error(`Could not clear public media records: ${clearError.message}`)

    const { error: privateError } = await admin
      .from('owner_moment_posts')
      .update({
        visibility: 'private',
        status: 'draft',
        published_at: null,
        updated_at: new Date().toISOString(),
      })
      .eq('owner_id', ownerId)
      .eq('id', postId)
      .in('status', ['draft', 'published'])
    if (privateError) throw new Error(`Could not make the post private: ${privateError.message}`)
    return jsonResponse({ ok: true })
  } catch (error) {
    return errorResponse(error)
  }
})
