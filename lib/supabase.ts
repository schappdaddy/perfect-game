import { createClient } from '@supabase/supabase-js'

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!

// Writes in flight, so a background reload can wait for them. A reload that starts while the
// app is still saving (e.g. moving an epic saves each of its stories in turn) would otherwise
// fetch a half-saved state and overwrite what's on screen.
let inflight = 0, lastWrite = 0, writeSeq = 0
// View-only access: the app sets a guard; while it answers false, data writes are refused here
// (before they leave the browser) and a 'pg:write-blocked' event tells the app to say so.
let writeGuard: (() => boolean) | null = null
export const setWriteGuard = (fn: (() => boolean) | null) => { writeGuard = fn }
// Calls that are part of signing in or managing users, never blocked
const ALWAYS_ALLOWED = ['/auth/v1/', '/rpc/redeem_invite', '/rpc/create_invite', '/rpc/list_app_users', '/app_users', '/invite_codes']
const trackedFetch: typeof fetch = async (input, init) => {
  const method = (init?.method || (input instanceof Request ? input.method : 'GET')).toUpperCase()
  const url = String(input instanceof Request ? input.url : input)
  const isWrite = method !== 'GET' && method !== 'HEAD' && !url.includes('/auth/v1/')
  if (isWrite && writeGuard && !ALWAYS_ALLOWED.some(p => url.includes(p)) && !writeGuard()) {
    if (typeof window !== 'undefined') window.dispatchEvent(new Event('pg:write-blocked'))
    return new Response(JSON.stringify({ code: 'view_only', message: 'You have view-only access here, so this change wasn’t saved.' }),
      { status: 403, headers: { 'content-type': 'application/json' } })
  }
  if (isWrite) { inflight++; writeSeq++ }
  try { return await fetch(input, init) }
  finally { if (isWrite) { inflight--; lastWrite = Date.now() } }
}
// Increases with every write started; compare before and after a fetch to spot a write in between
export const writeCount = () => writeSeq
// Run fn once no write is in flight and none has finished in the last `quietMs`
export function whenWritesSettle(fn: () => void, quietMs = 800) {
  const tick = () => (inflight === 0 && Date.now() - lastWrite >= quietMs ? fn() : setTimeout(tick, 250))
  tick()
}

export const supabase = createClient(supabaseUrl, supabaseAnonKey, { global: { fetch: trackedFetch } })
