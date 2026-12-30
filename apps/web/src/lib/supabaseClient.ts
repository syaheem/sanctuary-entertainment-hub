import { createClient, type SupabaseClient } from '@supabase/supabase-js'

let cachedUrl = ''
let cachedKey = ''
let cachedClient: SupabaseClient | null = null

export function getEnvSupabaseCredentials(): { url: string; anonKey: string } {
  return {
    url: (import.meta.env.VITE_SUPABASE_URL ?? '').trim(),
    anonKey: (import.meta.env.VITE_SUPABASE_ANON_KEY ?? '').trim(),
  }
}

export function isEnvSupabaseConfigured(): boolean {
  const { url, anonKey } = getEnvSupabaseCredentials()
  return Boolean(url && anonKey)
}

export function getSupabaseClient(
  overrideUrl?: string,
  overrideAnonKey?: string,
): SupabaseClient | null {
  const env = getEnvSupabaseCredentials()
  const url = (overrideUrl ?? '').trim() || env.url
  const anonKey = (overrideAnonKey ?? '').trim() || env.anonKey

  if (!url || !anonKey) {
    return null
  }

  if (cachedClient && cachedUrl === url && cachedKey === anonKey) {
    return cachedClient
  }

  cachedUrl = url
  cachedKey = anonKey
  cachedClient = createClient(url, anonKey, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
    },
  })
  return cachedClient
}

export async function signInWithGoogle(client: SupabaseClient): Promise<void> {
  const redirectTo = window.location.origin + window.location.pathname
  const { error } = await client.auth.signInWithOAuth({
    provider: 'google',
    options: {
      redirectTo,
      scopes: 'https://www.googleapis.com/auth/youtube.readonly',
      queryParams: {
        access_type: 'offline',
        prompt: 'consent',
      },
    },
  })
  if (error) throw error
}

export async function signInWithEmail(
  client: SupabaseClient,
  email: string,
  password: string,
): Promise<void> {
  const { error } = await client.auth.signInWithPassword({
    email: email.trim(),
    password,
  })
  if (error) throw error
}

export async function signUpWithEmail(
  client: SupabaseClient,
  email: string,
  password: string,
): Promise<{ needsConfirmation: boolean }> {
  const { data, error } = await client.auth.signUp({
    email: email.trim(),
    password,
  })
  if (error) throw error
  return { needsConfirmation: !data.session }
}

export async function signOut(client: SupabaseClient): Promise<void> {
  const { error } = await client.auth.signOut()
  if (error) throw error
}
