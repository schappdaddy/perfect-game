'use client'
// Sign-in gate: the app only loads after you sign in with your Supabase account.
// The database only answers signed-in users (row-level security).
// New people get in only with an invite code (redeem_invite), and everyone is signed out
// after an hour with no activity.
import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { Session } from '@supabase/supabase-js'
import { supabase } from '../lib/supabase'
import { MeContext, type Me } from '../lib/access'

const IDLE_LIMIT = 60 * 60 * 1000, IDLE_WARN = 55 * 60 * 1000
const LAST_ACTIVE = 'pg:lastActive', SIGNED_OUT_IDLE = 'pg:signedOutIdle'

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
  if (/banned/i.test(msg)) return 'Your access has been switched off. Ask the person who invited you.'
  if (/fetch|network/i.test(msg)) return 'Can’t reach the server. Check your connection and try again.'
  return msg
}

// Signs out after an hour with no clicks, typing, scrolling or touches (in any open tab of the app),
// with a warning five minutes before
function IdleTimeout() {
  const [left, setLeft] = useState<number | null>(null)
  useEffect(() => {
    let lastWrite = 0
    const mark = () => {
      const now = Date.now()
      if (now - lastWrite > 10000) { lastWrite = now; localStorage.setItem(LAST_ACTIVE, String(now)) }
      setLeft(null)
    }
    const check = () => {
      const last = Number(localStorage.getItem(LAST_ACTIVE) || Date.now())
      const idle = Date.now() - last
      if (idle >= IDLE_LIMIT) {
        sessionStorage.setItem(SIGNED_OUT_IDLE, '1')
        localStorage.removeItem(LAST_ACTIVE)
        supabase.auth.signOut()
      } else setLeft(idle >= IDLE_WARN ? Math.ceil((IDLE_LIMIT - idle) / 1000) : null)
    }
    check()
    if (!localStorage.getItem(LAST_ACTIVE)) localStorage.setItem(LAST_ACTIVE, String(Date.now()))
    const evs = ['pointerdown', 'keydown', 'wheel', 'touchstart', 'scroll']
    evs.forEach(e => window.addEventListener(e, mark, { passive: true, capture: true }))
    const t = setInterval(check, 5000)
    return () => { clearInterval(t); evs.forEach(e => window.removeEventListener(e, mark, { capture: true })) }
  }, [])
  if (left === null) return null
  const m = Math.floor(left / 60), sec = String(left % 60).padStart(2, '0')
  return (
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(5,12,20,0.6)', zIndex: 10000, display: 'flex', alignItems: 'center', justifyContent: 'center', fontFamily: FONT }}>
      <div role="alertdialog" style={{ background: PANEL, border: `1px solid ${LINE}`, borderRadius: 12, padding: 24, width: 340, color: INK, boxShadow: '0 20px 50px rgba(0,0,0,0.45)' }}>
        <div style={{ fontSize: 16, fontWeight: 700, marginBottom: 8 }}>Still there?</div>
        <div style={{ fontSize: 13, color: MUTED, marginBottom: 18, lineHeight: 1.5 }}>You’ll be signed out in <b style={{ color: GOLD }}>{m}:{sec}</b> because there’s been no activity for almost an hour.</div>
        <button onClick={() => { localStorage.setItem(LAST_ACTIVE, String(Date.now())); setLeft(null) }}
          style={{ width: '100%', background: GOLD, color: NAVY, border: 'none', borderRadius: 8, padding: '11px 0', fontSize: 14, fontWeight: 800, cursor: 'pointer', fontFamily: FONT }}>Stay signed in</button>
      </div>
    </div>
  )
}

// The signed-in person's access record. If the users table isn't there yet (before its migration
// runs), everyone signed in is treated as an admin, exactly as before.
async function loadMe(s: Session): Promise<Me | null> {
  const { data, error } = await supabase.from('app_users').select('*').eq('user_id', s.user.id).maybeSingle()
  if (error && /app_users|does not exist|schema cache|PGRST205|42P01/i.test(`${error.code} ${error.message}`))
    return { user_id: s.user.id, email: s.user.email || '', is_admin: true, active: true, access: {} }
  if (error || !data) return null
  return { ...data, access: data.access || {} } as Me
}

export default function AuthGate({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null)
  const [me, setMe] = useState<Me | null>(null)
  const [meState, setMeState] = useState<'loading' | 'ok' | 'none'>('loading')
  const [ready, setReady] = useState(false)
  const [mode, setMode] = useState<'signin' | 'invite'>('signin')
  const [code, setCode] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [password2, setPassword2] = useState('')
  const [show, setShow] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const userId = useRef<string | null>(null)

  useEffect(() => {
    // An invite link (…/?invite=CODE) opens the create-account form with the code filled in
    const inv = new URLSearchParams(window.location.search).get('invite')
    if (inv) { setMode('invite'); setCode(inv.toUpperCase()) }
    if (sessionStorage.getItem(SIGNED_OUT_IDLE)) { sessionStorage.removeItem(SIGNED_OUT_IDLE); setNotice('You were signed out after an hour with no activity.') }
    supabase.auth.getSession().then(({ data }) => {
      // Came back after more than an hour away: sign out before showing anything
      const last = Number(localStorage.getItem(LAST_ACTIVE) || 0)
      if (data.session && last && Date.now() - last >= IDLE_LIMIT) {
        localStorage.removeItem(LAST_ACTIVE)
        setNotice('You were signed out after an hour with no activity.')
        supabase.auth.signOut().then(() => setReady(true))
        return
      }
      setSession(data.session); setReady(true)
    })
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => setSession(s))
    return () => sub.subscription.unsubscribe()
  }, [])

  useEffect(() => {
    if (!session) { userId.current = null; setMe(null); setMeState('loading'); return }
    if (userId.current === session.user.id) return
    userId.current = session.user.id
    setMeState('loading')
    loadMe(session).then(m => {
      if (m && !m.active) { setError('Your access has been switched off. Ask the person who invited you.'); supabase.auth.signOut(); return }
      setMe(m); setMeState(m ? 'ok' : 'none')
    })
  }, [session])

  if (session && meState === 'ok' && me) {
    // Strip ?invite= once in, so a reload doesn't reopen the form after sign-out
    if (typeof window !== 'undefined' && window.location.search.includes('invite=')) window.history.replaceState(null, '', window.location.pathname)
    return <MeContext.Provider value={me}><IdleTimeout />{children}</MeContext.Provider>
  }
  if (session && meState === 'none') return (
    <div style={{ minHeight: '100vh', background: NAVY, color: INK, fontFamily: FONT, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
      <div style={{ background: PANEL, border: `1px solid ${LINE}`, borderRadius: 14, padding: 28, maxWidth: 380, textAlign: 'center' }}>
        <Mark size={40} />
        <div style={{ fontSize: 16, fontWeight: 700, margin: '16px 0 8px' }}>No access yet</div>
        <div style={{ fontSize: 13, color: MUTED, marginBottom: 20, lineHeight: 1.5 }}>{session.user.email} isn’t set up for Perfect Game. Ask for an invite code.</div>
        <button onClick={() => supabase.auth.signOut()} style={{ background: GOLD, color: NAVY, border: 'none', borderRadius: 8, padding: '10px 22px', fontWeight: 800, cursor: 'pointer', fontFamily: FONT }}>Sign out</button>
      </div>
    </div>
  )
  if (session) return <div style={{ minHeight: '100vh', background: NAVY, display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Mark size={40} /></div>

  const fresh = () => localStorage.setItem(LAST_ACTIVE, String(Date.now()))

  const redeem = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    if (password !== password2) { setError('The two passwords don’t match.'); return }
    setBusy(true)
    const { error } = await supabase.rpc('redeem_invite', { p_code: code.trim(), p_email: email.trim(), p_password: password })
    if (error) { setError(friendly(error.message)); setBusy(false); return }
    fresh()
    const { error: e2 } = await supabase.auth.signInWithPassword({ email: email.trim(), password })
    if (e2) setError(friendly(e2.message))
    setBusy(false)
  }

  const signIn = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true); setError(''); setNotice('')
    fresh()
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password })
    if (error) setError(friendly(error.message))
    setBusy(false)
  }

  const label: React.CSSProperties = { display: 'block', fontSize: 11, fontWeight: 700, letterSpacing: 1, color: MUTED, marginBottom: 6 }
  const field: React.CSSProperties = { width: '100%', boxSizing: 'border-box', background: FIELD, border: `1px solid ${LINE}`, borderRadius: 8, color: INK, fontSize: 14, padding: '11px 12px', outline: 'none', fontFamily: FONT }

  return (
    <div style={{ minHeight: '100vh', background: `radial-gradient(1200px 600px at 50% -10%, #1E3048 0%, ${NAVY} 60%)`, color: INK, fontFamily: FONT,
      display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: '32px 16px', boxSizing: 'border-box' }}>
      <style>{`.pg-auth input:focus{border-color:${GOLD}!important;box-shadow:0 0 0 3px rgba(200,151,58,0.18)}.pg-auth button[type=submit]:hover:not(:disabled){filter:brightness(1.08)}.pg-link{background:none;border:none;color:${GOLD};font-size:12px;font-weight:600;cursor:pointer;padding:0;font-family:inherit}.pg-link:hover{text-decoration:underline}`}</style>
      {!ready ? <Mark size={40} /> : (
        <div className="pg-auth" style={{ width: '100%', maxWidth: 380 }}>
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 14, marginBottom: 28 }}>
            <Mark />
            <div style={{ textAlign: 'center' }}>
              <div style={{ fontSize: 24, fontWeight: 800, letterSpacing: 4, lineHeight: 1 }}>PERFECT GAME</div>
              <div style={{ fontSize: 11, color: GOLD, letterSpacing: 5, marginTop: 8 }}>TRUST THE PROCESS</div>
            </div>
          </div>

          <form onSubmit={mode === 'invite' ? redeem : signIn} style={{ background: PANEL, border: `1px solid ${LINE}`, borderRadius: 14, padding: 28, boxShadow: '0 20px 50px rgba(0,0,0,0.35)' }}>
            <div style={{ fontSize: 17, fontWeight: 700, marginBottom: 4 }}>{mode === 'invite' ? 'Create your account' : 'Sign in'}</div>
            <div style={{ fontSize: 13, color: MUTED, marginBottom: 22 }}>{mode === 'invite' ? 'Enter the invite code you were sent, then choose your sign-in.' : 'Welcome back. Sign in to see your roadmap.'}</div>

            {notice && <div role="status" style={{ background: 'rgba(200,151,58,0.1)', border: '1px solid rgba(200,151,58,0.35)', color: '#E3C27F', fontSize: 13, borderRadius: 8, padding: '9px 12px', marginBottom: 16 }}>{notice}</div>}

            {mode === 'invite' && <>
              <label style={label} htmlFor="pg-code">INVITE CODE</label>
              <input id="pg-code" style={{ ...field, marginBottom: 16, letterSpacing: 3, textTransform: 'uppercase', fontWeight: 700 }} autoComplete="off" autoFocus={!code}
                value={code} onChange={e => setCode(e.target.value.toUpperCase())} required placeholder="ABCD2345" />
            </>}

            <label style={label} htmlFor="pg-email">EMAIL</label>
            <input id="pg-email" style={{ ...field, marginBottom: 16 }} type="email" autoComplete="username" autoFocus={mode === 'signin' || !!code}
              value={email} onChange={e => setEmail(e.target.value)} required />

            <label style={label} htmlFor="pg-password">{mode === 'invite' ? 'CHOOSE A PASSWORD' : 'PASSWORD'}</label>
            <div style={{ position: 'relative', marginBottom: mode === 'invite' ? 16 : 18 }}>
              <input id="pg-password" style={{ ...field, paddingRight: 64 }} type={show ? 'text' : 'password'} autoComplete={mode === 'invite' ? 'new-password' : 'current-password'}
                value={password} onChange={e => setPassword(e.target.value)} required minLength={mode === 'invite' ? 8 : undefined} />
              <button type="button" onClick={() => setShow(s => !s)} aria-label={show ? 'Hide password' : 'Show password'}
                style={{ position: 'absolute', right: 6, top: '50%', transform: 'translateY(-50%)', background: 'none', border: 'none', color: MUTED, fontSize: 12, fontWeight: 600, cursor: 'pointer', padding: '6px 8px', fontFamily: FONT }}>
                {show ? 'Hide' : 'Show'}
              </button>
            </div>
            {mode === 'invite' && <>
              <label style={label} htmlFor="pg-password2">CONFIRM PASSWORD</label>
              <input id="pg-password2" style={{ ...field, marginBottom: 6 }} type={show ? 'text' : 'password'} autoComplete="new-password"
                value={password2} onChange={e => setPassword2(e.target.value)} required />
              <div style={{ fontSize: 11, color: MUTED, marginBottom: 18 }}>At least 8 characters.</div>
            </>}

            {error && (
              <div role="alert" style={{ background: 'rgba(231,76,60,0.1)', border: '1px solid rgba(231,76,60,0.35)', color: '#F1A39A', fontSize: 13, borderRadius: 8, padding: '9px 12px', marginBottom: 16 }}>{error}</div>
            )}

            <button type="submit" disabled={busy}
              style={{ width: '100%', background: GOLD, color: NAVY, border: 'none', borderRadius: 8, padding: '12px 0', fontSize: 14, fontWeight: 800, letterSpacing: 0.5, cursor: busy ? 'default' : 'pointer', opacity: busy ? 0.7 : 1, fontFamily: FONT }}>
              {mode === 'invite' ? (busy ? 'Creating account…' : 'Create account') : (busy ? 'Signing in…' : 'Sign in')}
            </button>
          </form>

          <div style={{ textAlign: 'center', fontSize: 12, color: '#4E6278', marginTop: 20 }}>
            {mode === 'invite'
              ? <>Already have an account? <button type="button" className="pg-link" onClick={() => { setMode('signin'); setError('') }}>Sign in</button></>
              : <>Access is by invitation only. <button type="button" className="pg-link" onClick={() => { setMode('invite'); setError('') }}>I have an invite code</button></>}
          </div>
        </div>
      )}
    </div>
  )
}
