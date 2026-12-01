'use client'
// Sign-in gate: the app only loads after you sign in with your Supabase account.
// The database only answers signed-in users (row-level security).
import { useEffect, useState, type ReactNode } from 'react'
import type { Session } from '@supabase/supabase-js'
import { supabase } from '../lib/supabase'

const NAVY = '#0D1B2A', PANEL = '#162436', LINE = '#243447', FIELD = '#1E3048', GOLD = '#C8973A', INK = '#F4F6F8', MUTED = '#7A8FA6'
const FONT = "'Inter','Helvetica Neue',sans-serif"

// The app's logo mark: a gold ring with an open inner ring
function Mark({ size = 56 }: { size?: number }) {
  const inner = Math.round(size * 0.57)
  return (
    <div style={{ width: size, height: size, borderRadius: '50%', border: `${Math.max(2, size / 14)}px solid ${GOLD}`, display: 'flex', alignItems: 'center', justifyContent: 'center', boxSizing: 'border-box' }}>
      <div style={{ width: inner, height: inner, borderRadius: '50%', border: `${Math.max(1.5, size / 19)}px solid ${GOLD}`, borderTopColor: 'transparent', transform: 'rotate(45deg)', boxSizing: 'border-box' }} />
    </div>
  )
}

// Supabase's messages, in plainer words
function friendly(msg: string) {
  if (/invalid login credentials/i.test(msg)) return 'That email and password don’t match. Try again.'
  if (/email not confirmed/i.test(msg)) return 'This account hasn’t been confirmed yet.'
  if (/fetch|network/i.test(msg)) return 'Can’t reach the server. Check your connection and try again.'
  return msg
}

export default function AuthGate({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null)
  const [ready, setReady] = useState(false)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [show, setShow] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => { setSession(data.session); setReady(true) })
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => setSession(s))
    return () => sub.subscription.unsubscribe()
  }, [])

  if (session) return <>{children}</>

  const signIn = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true); setError('')
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password })
    if (error) setError(friendly(error.message))
    setBusy(false)
  }

  const label: React.CSSProperties = { display: 'block', fontSize: 11, fontWeight: 700, letterSpacing: 1, color: MUTED, marginBottom: 6 }
  const field: React.CSSProperties = { width: '100%', boxSizing: 'border-box', background: FIELD, border: `1px solid ${LINE}`, borderRadius: 8, color: INK, fontSize: 14, padding: '11px 12px', outline: 'none', fontFamily: FONT }

  return (
    <div style={{ minHeight: '100vh', background: `radial-gradient(1200px 600px at 50% -10%, #1E3048 0%, ${NAVY} 60%)`, color: INK, fontFamily: FONT,
      display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: '32px 16px', boxSizing: 'border-box' }}>
      <style>{`.pg-auth input:focus{border-color:${GOLD}!important;box-shadow:0 0 0 3px rgba(200,151,58,0.18)}.pg-auth button[type=submit]:hover:not(:disabled){filter:brightness(1.08)}`}</style>
      {!ready ? <Mark size={40} /> : (
        <div className="pg-auth" style={{ width: '100%', maxWidth: 380 }}>
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 14, marginBottom: 28 }}>
            <Mark />
            <div style={{ textAlign: 'center' }}>
              <div style={{ fontSize: 24, fontWeight: 800, letterSpacing: 4, lineHeight: 1 }}>PERFECT GAME</div>
              <div style={{ fontSize: 11, color: GOLD, letterSpacing: 5, marginTop: 8 }}>TRUST THE PROCESS</div>
            </div>
          </div>

          <form onSubmit={signIn} style={{ background: PANEL, border: `1px solid ${LINE}`, borderRadius: 14, padding: 28, boxShadow: '0 20px 50px rgba(0,0,0,0.35)' }}>
            <div style={{ fontSize: 17, fontWeight: 700, marginBottom: 4 }}>Sign in</div>
            <div style={{ fontSize: 13, color: MUTED, marginBottom: 22 }}>Welcome back. Sign in to see your roadmap.</div>

            <label style={label} htmlFor="pg-email">EMAIL</label>
            <input id="pg-email" style={{ ...field, marginBottom: 16 }} type="email" autoComplete="username" autoFocus
              value={email} onChange={e => setEmail(e.target.value)} required />

            <label style={label} htmlFor="pg-password">PASSWORD</label>
            <div style={{ position: 'relative', marginBottom: 18 }}>
              <input id="pg-password" style={{ ...field, paddingRight: 64 }} type={show ? 'text' : 'password'} autoComplete="current-password"
                value={password} onChange={e => setPassword(e.target.value)} required />
              <button type="button" onClick={() => setShow(s => !s)} aria-label={show ? 'Hide password' : 'Show password'}
                style={{ position: 'absolute', right: 6, top: '50%', transform: 'translateY(-50%)', background: 'none', border: 'none', color: MUTED, fontSize: 12, fontWeight: 600, cursor: 'pointer', padding: '6px 8px', fontFamily: FONT }}>
                {show ? 'Hide' : 'Show'}
              </button>
            </div>

            {error && (
              <div role="alert" style={{ background: 'rgba(231,76,60,0.1)', border: '1px solid rgba(231,76,60,0.35)', color: '#F1A39A', fontSize: 13, borderRadius: 8, padding: '9px 12px', marginBottom: 16 }}>{error}</div>
            )}

            <button type="submit" disabled={busy}
              style={{ width: '100%', background: GOLD, color: NAVY, border: 'none', borderRadius: 8, padding: '12px 0', fontSize: 14, fontWeight: 800, letterSpacing: 0.5, cursor: busy ? 'default' : 'pointer', opacity: busy ? 0.7 : 1, fontFamily: FONT }}>
              {busy ? 'Signing in…' : 'Sign in'}
            </button>
          </form>

          <div style={{ textAlign: 'center', fontSize: 12, color: '#4E6278', marginTop: 20 }}>Access is by invitation only.</div>
        </div>
      )}
    </div>
  )
}
