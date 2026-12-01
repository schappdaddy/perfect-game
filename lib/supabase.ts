import { createClient } from '@supabase/supabase-js'

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!

// Writes in flight, so a background reload can wait for them. A reload that starts while the
// app is still saving (e.g. moving an epic saves each of its stories in turn) would otherwise
// fetch a half-saved state and overwrite what's on screen.
let inflight = 0, lastWrite = 0, writeSeq = 0
const trackedFetch: typeof fetch = async (input, init) => {
  const method = (init?.method || (input instanceof Request ? input.method : 'GET')).toUpperCase()
  const isWrite = method !== 'GET' && method !== 'HEAD' && !String(input instanceof Request ? input.url : input).includes('/auth/v1/')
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
