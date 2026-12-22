'use client'
// Users (admins only): create invite codes, see who has access, and set what each person can
// see and edit. Tab limits are enforced by the app; see lib/access.ts.
import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { ACCESS_TABS, DEFAULT_ACCESS, useMe, type Access, type Level } from '../lib/access'

const PANEL = '#162436', LINE = '#243447', FIELD = '#1E3048', GOLD = '#C8973A', INK = '#F4F6F8', MUTED = '#7A8FA6', NAVY = '#0D1B2A'
const LEVELS: { key: Level, label: string, color: string }[] = [
  { key: 'hidden', label: 'Hidden', color: '#4E6278' },
  { key: 'view', label: 'View', color: '#2E86AB' },
  { key: 'edit', label: 'Edit', color: '#27AE60' },
]
const fmt = (d?: string | null) => d ? new Date(d).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '—'
const clone = (a: Access): Access => JSON.parse(JSON.stringify(a))
const withDefaults = (a: Access): Access => ({ ...clone(DEFAULT_ACCESS), ...a, tabs: { ...Object.fromEntries(ACCESS_TABS.map(t => [t.key, 'hidden'])), ...(a.tabs || {}) } })

// One row of Hidden / View / Edit per tab, plus Home space and Assistant switches
function AccessEditor({ value, onChange }: { value: Access, onChange: (a: Access) => void }) {
  const setTab = (k: string, l: Level) => onChange({ ...value, tabs: { ...(value.tabs || {}), [k]: l } })
  const setAll = (l: Level) => onChange({ ...value, tabs: Object.fromEntries(ACCESS_TABS.map(t => [t.key, l])) as Record<string, Level> })
  return (
    <div>
      <div style={{ display: 'flex', gap: 6, alignItems: 'center', marginBottom: 8, fontSize: 11, color: MUTED }}>
        Set all:{LEVELS.map(l => <button key={l.key} onClick={() => setAll(l.key)} style={{ background: 'none', border: `1px solid ${LINE}`, color: MUTED, borderRadius: 5, fontSize: 11, padding: '2px 8px', cursor: 'pointer' }}>{l.label}</button>)}
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill,minmax(230px,1fr))', gap: '6px 18px' }}>
        {ACCESS_TABS.map(t => {
          const cur = value.tabs?.[t.key] || 'hidden'
          return (
            <div key={t.key} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
              <span style={{ fontSize: 12.5, color: cur === 'hidden' ? MUTED : INK }}>{t.label}</span>
              <div style={{ display: 'flex', border: `1px solid ${LINE}`, borderRadius: 6, overflow: 'hidden' }}>
                {LEVELS.map(l => (
                  <button key={l.key} onClick={() => setTab(t.key, l.key)} aria-pressed={cur === l.key}
                    style={{ background: cur === l.key ? l.color : 'transparent', color: cur === l.key ? '#fff' : MUTED, border: 'none', fontSize: 11, fontWeight: 600, padding: '4px 9px', cursor: 'pointer' }}>{l.label}</button>
                ))}
              </div>
            </div>
          )
        })}
      </div>
      <div style={{ display: 'flex', gap: 18, marginTop: 12, flexWrap: 'wrap' }}>
        <label style={{ fontSize: 12.5, color: INK, display: 'flex', gap: 6, alignItems: 'center', cursor: 'pointer' }}>
          <input type="checkbox" checked={!!value.home} onChange={e => onChange({ ...value, home: e.target.checked })} /> Can see the Home space
        </label>
        <label style={{ fontSize: 12.5, color: INK, display: 'flex', gap: 6, alignItems: 'center', cursor: 'pointer' }}>
          <input type="checkbox" checked={!!value.assistant} onChange={e => onChange({ ...value, assistant: e.target.checked })} /> Can use the Assistant
        </label>
      </div>
    </div>
  )
}

const card: React.CSSProperties = { background: PANEL, border: `1px solid ${LINE}`, borderRadius: 10, padding: 18, marginBottom: 18 }
const h: React.CSSProperties = { fontSize: 14, fontWeight: 700, marginBottom: 4 }
const sub: React.CSSProperties = { fontSize: 12, color: MUTED, marginBottom: 14, lineHeight: 1.5 }
const btn: React.CSSProperties = { background: GOLD, color: NAVY, border: 'none', borderRadius: 6, padding: '7px 14px', fontSize: 12, fontWeight: 800, cursor: 'pointer' }
const ghost: React.CSSProperties = { background: 'none', border: `1px solid ${LINE}`, color: MUTED, borderRadius: 6, padding: '5px 10px', fontSize: 11.5, cursor: 'pointer' }

export default function UsersTab() {
  const me = useMe()
  const [users, setUsers] = useState<any[]>([])
  const [invites, setInvites] = useState<any[]>([])
  const [err, setErr] = useState('')
  const [name, setName] = useState('')
  const [days, setDays] = useState(7)
  const [access, setAccess] = useState<Access>(clone(DEFAULT_ACCESS))
  const [made, setMade] = useState<{ code: string, name: string } | null>(null)
  const [copied, setCopied] = useState('')
  const [editing, setEditing] = useState<string | null>(null)
  const [draft, setDraft] = useState<Access>({})

  const load = async () => {
    const [{ data: u, error: e1 }, { data: i, error: e2 }] = await Promise.all([
      supabase.rpc('list_app_users'),
      supabase.from('invite_codes').select('*').order('created_at', { ascending: false }),
    ])
    if (e1 || e2) setErr((e1 || e2)!.message)
    setUsers(u || []); setInvites(i || [])
  }
  useEffect(() => { load() }, [])

  const link = (code: string) => `${window.location.origin}/?invite=${code}`
  const copy = async (text: string, what: string) => { try { await navigator.clipboard.writeText(text); setCopied(what); setTimeout(() => setCopied(''), 1800) } catch { } }

  const createInvite = async () => {
    setErr('')
    const { data, error } = await supabase.rpc('create_invite', { p_name: name, p_access: access, p_days: days })
    if (error) { setErr(error.message); return }
    setMade({ code: data as string, name }); setName(''); setAccess(clone(DEFAULT_ACCESS)); load()
  }
  const revoke = async (code: string) => {
    const { error } = await supabase.from('invite_codes').update({ revoked_at: new Date().toISOString() }).eq('code', code)
    if (error) setErr(error.message); else load()
  }
  const saveUser = async (id: string, fields: any) => {
    setErr('')
    const { error } = await supabase.from('app_users').update(fields).eq('user_id', id)
    if (error) setErr(error.message); else { setEditing(null); load() }
  }

  const pending = invites.filter(i => !i.used_at && !i.revoked_at && new Date(i.expires_at) > new Date())
  const past = invites.filter(i => !pending.includes(i)).slice(0, 15)
  const summary = (a: Access) => {
    const t = a.tabs || {}
    const edit = ACCESS_TABS.filter(x => t[x.key] === 'edit').map(x => x.label)
    const view = ACCESS_TABS.filter(x => t[x.key] === 'view').map(x => x.label)
    return [edit.length ? `Edits ${edit.join(', ')}` : '', view.length ? `Views ${view.join(', ')}` : '', !edit.length && !view.length ? 'No tabs' : ''].filter(Boolean).join(' · ')
  }

  return (
    <div style={{ height: '100%', overflowY: 'auto', padding: '22px 26px', color: INK, boxSizing: 'border-box' }}>
      <div style={{ maxWidth: 980 }}>
        <div style={{ fontSize: 20, fontWeight: 800, marginBottom: 4 }}>Users</div>
        <div style={{ ...sub, marginBottom: 20 }}>Only people with an invite code can make an account. Everyone is signed out after an hour with no activity.</div>
        {err && <div role="alert" style={{ background: 'rgba(231,76,60,0.1)', border: '1px solid rgba(231,76,60,0.35)', color: '#F1A39A', fontSize: 13, borderRadius: 8, padding: '9px 12px', marginBottom: 16 }}>{err}</div>}

        <div style={card}>
          <div style={h}>Invite someone</div>
          <div style={sub}>Choose what they can see and edit, then send them the code or link. It works once and expires after the days you pick.</div>
          <div style={{ display: 'flex', gap: 12, marginBottom: 14, flexWrap: 'wrap', alignItems: 'flex-end' }}>
            <div>
              <div style={{ fontSize: 10.5, fontWeight: 700, letterSpacing: 1, color: MUTED, marginBottom: 5 }}>WHO IT’S FOR</div>
              <input value={name} onChange={e => setName(e.target.value)} placeholder="e.g. Jordan, PM" style={{ background: FIELD, border: `1px solid ${LINE}`, borderRadius: 6, color: INK, fontSize: 13, padding: '7px 10px', width: 220 }} />
            </div>
            <div>
              <div style={{ fontSize: 10.5, fontWeight: 700, letterSpacing: 1, color: MUTED, marginBottom: 5 }}>EXPIRES IN</div>
              <select value={days} onChange={e => setDays(Number(e.target.value))} style={{ background: FIELD, border: `1px solid ${LINE}`, borderRadius: 6, color: INK, fontSize: 13, padding: '7px 10px' }}>
                {[1, 3, 7, 14, 30].map(d => <option key={d} value={d}>{d} day{d > 1 ? 's' : ''}</option>)}
              </select>
            </div>
          </div>
          <AccessEditor value={access} onChange={setAccess} />
          <div style={{ marginTop: 16 }}><button style={btn} onClick={createInvite}>Create invite</button></div>
          {made && (
            <div style={{ marginTop: 16, background: NAVY, border: `1px solid ${GOLD}`, borderRadius: 8, padding: 14 }}>
              <div style={{ fontSize: 12, color: MUTED, marginBottom: 6 }}>Invite{made.name ? ` for ${made.name}` : ''} ready. Send them the code or the link:</div>
              <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                <span style={{ fontSize: 22, fontWeight: 800, letterSpacing: 4, color: GOLD, fontFamily: 'monospace' }}>{made.code}</span>
                <button style={ghost} onClick={() => copy(made.code, 'code')}>{copied === 'code' ? 'Copied' : 'Copy code'}</button>
                <button style={ghost} onClick={() => copy(link(made.code), 'link')}>{copied === 'link' ? 'Copied' : 'Copy link'}</button>
              </div>
            </div>
          )}
        </div>

        <div style={card}>
          <div style={h}>People</div>
          <div style={sub}>Switching someone off signs them out and stops them signing in again.</div>
          {users.map(u => {
            const self = u.user_id === me?.user_id
            return (
              <div key={u.user_id} style={{ borderTop: `1px solid ${LINE}`, padding: '12px 0', opacity: u.active ? 1 : 0.55 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                  <div style={{ flex: 1, minWidth: 220 }}>
                    <div style={{ fontSize: 13.5, fontWeight: 600 }}>{u.name ? `${u.name} · ` : ''}{u.email}{self && <span style={{ color: MUTED, fontWeight: 400 }}> (you)</span>}</div>
                    <div style={{ fontSize: 11.5, color: MUTED, marginTop: 2 }}>
                      {u.is_admin ? <span style={{ color: GOLD, fontWeight: 700 }}>Admin · sees and edits everything</span> : summary(u.access || {})}
                      {!u.active && ' · Switched off'} · Last sign-in {fmt(u.last_sign_in_at)}
                    </div>
                  </div>
                  {!u.is_admin && <button style={ghost} onClick={() => { setEditing(editing === u.user_id ? null : u.user_id); setDraft(withDefaults(u.access || {})) }}>{editing === u.user_id ? 'Close' : 'Edit access'}</button>}
                  {!self && <button style={ghost} onClick={() => saveUser(u.user_id, { is_admin: !u.is_admin })}>{u.is_admin ? 'Remove admin' : 'Make admin'}</button>}
                  {!self && <button style={{ ...ghost, color: u.active ? '#F1A39A' : '#7FD3A0' }} onClick={() => saveUser(u.user_id, { active: !u.active })}>{u.active ? 'Switch off' : 'Switch on'}</button>}
                </div>
                {editing === u.user_id && (
                  <div style={{ marginTop: 12, background: NAVY, border: `1px solid ${LINE}`, borderRadius: 8, padding: 14 }}>
                    <AccessEditor value={draft} onChange={setDraft} />
                    <div style={{ marginTop: 14, display: 'flex', gap: 8 }}>
                      <button style={btn} onClick={() => saveUser(u.user_id, { access: draft })}>Save access</button>
                      <span style={{ fontSize: 11.5, color: MUTED, alignSelf: 'center' }}>Takes effect the next time they load the app.</span>
                    </div>
                  </div>
                )}
              </div>
            )
          })}
        </div>

        <div style={card}>
          <div style={h}>Invites</div>
          {pending.length === 0 && <div style={{ fontSize: 12, color: MUTED, fontStyle: 'italic' }}>No open invites.</div>}
          {pending.map(i => (
            <div key={i.code} style={{ display: 'flex', alignItems: 'center', gap: 10, borderTop: `1px solid ${LINE}`, padding: '10px 0', flexWrap: 'wrap' }}>
              <span style={{ fontFamily: 'monospace', fontWeight: 800, letterSpacing: 2, color: GOLD, fontSize: 14 }}>{i.code}</span>
              <span style={{ fontSize: 12.5, flex: 1, minWidth: 180 }}>{i.name || 'Unnamed'}<span style={{ color: MUTED }}> · expires {fmt(i.expires_at)}</span></span>
              <button style={ghost} onClick={() => copy(link(i.code), i.code)}>{copied === i.code ? 'Copied' : 'Copy link'}</button>
              <button style={{ ...ghost, color: '#F1A39A' }} onClick={() => revoke(i.code)}>Revoke</button>
            </div>
          ))}
          {past.length > 0 && <div style={{ fontSize: 11, color: MUTED, margin: '14px 0 4px', fontWeight: 700, letterSpacing: 1 }}>USED, REVOKED OR EXPIRED</div>}
          {past.map(i => (
            <div key={i.code} style={{ fontSize: 12, color: MUTED, padding: '4px 0' }}>
              <span style={{ fontFamily: 'monospace' }}>{i.code}</span> · {i.name || 'Unnamed'} · {i.used_at ? `used by ${i.used_email} ${fmt(i.used_at)}` : i.revoked_at ? `revoked ${fmt(i.revoked_at)}` : `expired ${fmt(i.expires_at)}`}
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
