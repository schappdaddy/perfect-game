'use client'
import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { STATUS_COLOR, SEVERITIES, isBug, isClosedStatus } from './WorkTypes'
import { ReleaseSelect, QuarterSelect, releaseEndFields } from './Releases'
import { setEpicRelease } from './BacklogEpics'
import { JiraChip } from './JiraLink'
import { IntakeBubble } from './Intake'

// ── Quick view for an epic, story or bug ─────────────────────────────────────
// The same kind of pop-up as an initiative's quick view on the Roadmap: change status,
// priority, team, effort, dates, release and quarter in place, edit the description, and for
// an epic see (and add to) its stories and bugs. Clicking a story in an epic opens that story.

type Kind = 'epic' | 'item'
type Props = {
  kind: Kind, id: string,
  items: any[], setItems: any, epics: any[], setEpics: any, projects: any[], releases: any[],
  teams: string[], itemStatuses: string[], epicStatuses: string[], priorities: string[], efforts: string[],
  setItemStatus: (id: string, status: string) => Promise<void> | void,
  newItemId: () => string, firstStatus: string,
  onOpen: (kind: Kind, id: string) => void, onOpenProject?: (p: any) => void, onClose: () => void,
}

const SEL: React.CSSProperties = { background: '#1E3048', border: '1px solid #243447', borderRadius: 4, color: '#F4F6F8', fontSize: 10, fontWeight: 600, padding: '3px 6px', cursor: 'pointer' }
const DATE: React.CSSProperties = { background: '#1E3048', border: '1px solid #243447', borderRadius: 4, color: '#F4F6F8', fontSize: 10, padding: '2px 5px' }
const H: React.CSSProperties = { fontSize: 10, fontWeight: 800, letterSpacing: 1, color: '#C8973A', margin: '14px 0 6px' }
const AREA: React.CSSProperties = { width: '100%', boxSizing: 'border-box', background: '#1E3048', border: '1px solid #243447', borderRadius: 6, color: '#F4F6F8', fontSize: 12, padding: '7px 9px', fontFamily: 'inherit', resize: 'vertical' }

export default function WorkQuickView(p: Props) {
  const { kind, id, items, setItems, epics, setEpics, projects, releases } = p
  const x = kind === 'epic' ? epics.find((e: any) => e.id === id) : items.find((i: any) => i.id === id)
  const [name, setName] = useState(x?.name || '')
  const [desc, setDesc] = useState(x?.description || '')
  const [notes, setNotes] = useState(x?.notes || '')
  const [newName, setNewName] = useState('')
  const [newPri, setNewPri] = useState('P3')
  const [newBug, setNewBug] = useState(false)
  // (Opened with a key per epic or story, so switching to another starts these fresh)
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === 'Escape') p.onClose() }; window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k) }, [p])
  if (!x) return null

  const table = kind === 'epic' ? 'epics' : 'items'
  const apply = (f: any) => kind === 'epic'
    ? setEpics((prev: any[]) => prev.map((e: any) => e.id === id ? { ...e, ...f } : e))
    : setItems((prev: any[]) => prev.map((i: any) => i.id === id ? { ...i, ...f } : i))
  async function save(f: any) {
    const before: any = {}; Object.keys(f).forEach(k => before[k] = x[k] ?? null)
    apply(f)
    const { error } = await supabase.from(table).update(kind === 'item' ? { ...f, updated_at: new Date().toISOString() } : f).eq('id', id)
    if (error) { alert('Failed to save: ' + error.message); apply(before) }
  }
  async function setStatus(v: string) {
    if (kind === 'item') { await p.setItemStatus(id, v); return }
    await save({ status: v })
  }
  async function setRelease(v: string | null) {
    if (kind === 'epic') { await setEpicRelease(x, v, { items, setItems, setEpics, releases }); return }
    await save({ release_month: v, ...releaseEndFields(releases, x, v) }) // done when the release goes out: its end is the release date
  }

  const project = kind === 'epic' ? projects.find((pr: any) => pr.id === x.project_id) : projects.find((pr: any) => pr.name === x.parent_project)
  const epic = kind === 'item' && x.epic_id ? epics.find((e: any) => e.id === x.epic_id) : null
  const siblingsEpics = kind === 'item' ? epics.filter((e: any) => !project || e.project_id === project.id).sort((a: any, b: any) => a.name.localeCompare(b.name)) : []
  const stories = kind === 'epic' ? items.filter((i: any) => i.epic_id === id).sort((a: any, b: any) => Number(isClosedStatus(a.status)) - Number(isClosedStatus(b.status)) || String(a.item_id || '').localeCompare(String(b.item_id || ''))) : []
  const openStories = stories.filter((i: any) => !isClosedStatus(i.status))
  const bug = kind === 'item' && isBug(x)
  const tag = kind === 'epic' ? { t: '◆ EPIC', c: '#E07B2A' } : bug ? { t: '🐞 BUG', c: '#E74C3C' } : { t: '▪ STORY', c: '#5DADE2' }
  const statuses = kind === 'epic' ? p.epicStatuses : p.itemStatuses

  async function addStory() {
    const n = newName.trim(); if (!n) return
    const row: any = {
      item_id: p.newItemId(), name: n, description: '', priority: newPri, request_type: newBug ? 'Bug' : 'Enhancement', status: p.firstStatus,
      team: x.team || project?.team || null, effort: 'M', epic_id: id, parent_project: project?.name || null,
      release_month: x.release_month || null, plan_quarter: x.plan_quarter || null, space: x.space || 'work', flagged: false, sort_order: items.length,
    }
    const { data, error } = await supabase.from('items').insert(row).select().single()
    if (error) { alert('Failed to add: ' + error.message); return }
    if (data) { setItems((prev: any[]) => [...prev, data]); setNewName(''); setNewPri('P3'); setNewBug(false) }
  }

  return (
    <div onClick={p.onClose} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.6)', zIndex: 250, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      <div onClick={e => e.stopPropagation()} style={{ background: '#162436', border: '1px solid #243447', borderRadius: 12, width: 560, maxWidth: '94vw', maxHeight: '86vh', overflowY: 'auto', padding: 16, boxSizing: 'border-box' }}>
        {/* Header */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
          <span style={{ fontSize: 9.5, fontWeight: 800, color: tag.c, letterSpacing: 1, flexShrink: 0 }}>{tag.t}</span>
          {kind === 'item' && x.item_id && <span style={{ fontSize: 11, color: '#7A8FA6', fontFamily: 'monospace', flexShrink: 0 }}>{x.item_id}</span>}
          <JiraChip kind={kind === 'epic' ? 'epic' : 'item'} x={x} apply={apply} size={11} /><JiraChip link="jpd" kind={kind === 'epic' ? 'epic' : 'item'} x={x} apply={apply} size={11} />
          <IntakeBubble kind={kind} x={x} apply={apply} size={12} />
          <button onClick={p.onClose} title="Close (Esc)" style={{ marginLeft: 'auto', background: 'none', border: 'none', color: '#7A8FA6', fontSize: 18, cursor: 'pointer', lineHeight: 1 }}>✕</button>
        </div>
        <input value={name} onChange={e => setName(e.target.value)} onBlur={() => { const v = name.trim(); if (v && v !== x.name) save({ name: v }); else setName(x.name) }}
          onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }}
          style={{ width: '100%', boxSizing: 'border-box', background: 'transparent', border: '1px solid transparent', borderRadius: 6, color: '#F4F6F8', fontSize: 16, fontWeight: 800, padding: '3px 4px', marginBottom: 6 }} />
        <div style={{ fontSize: 11, color: '#7A8FA6', marginBottom: 10, display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {project ? <span>Initiative: <span onClick={() => p.onOpenProject?.(project)} style={{ color: '#C8973A', fontWeight: 700, cursor: p.onOpenProject ? 'pointer' : 'default' }}>{project.name}</span></span> : <span>No initiative</span>}
          {epic && <span>· Epic: <span onClick={() => p.onOpen('epic', epic.id)} style={{ color: '#E07B2A', fontWeight: 700, cursor: 'pointer' }}>{epic.name}</span></span>}
        </div>

        {/* Status, priority, team, effort, type */}
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 8, alignItems: 'center' }}>
          <select value={x.status || ''} onChange={e => setStatus(e.target.value)} title="Status" style={{ ...SEL, color: STATUS_COLOR[x.status] || '#F4F6F8' }}>
            {[...new Set([...(x.status && !statuses.includes(x.status) ? [x.status] : []), ...statuses])].map(s => <option key={s} value={s}>{s}</option>)}
          </select>
          <select value={x.priority || ''} onChange={e => save({ priority: e.target.value })} title="Priority" style={SEL}>
            {!x.priority && <option value="">Priority…</option>}
            {p.priorities.map(s => <option key={s} value={s}>{s}</option>)}
          </select>
          <select value={x.team || ''} onChange={e => save({ team: e.target.value || null })} title="Team" style={SEL}>
            <option value="">No team</option>
            {[...new Set([...(x.team && !p.teams.includes(x.team) ? [x.team] : []), ...p.teams])].map(t => <option key={t} value={t}>{t}</option>)}
          </select>
          <select value={x.effort || ''} onChange={e => save({ effort: e.target.value || null })} title="Effort" style={SEL}>
            <option value="">Effort…</option>
            {p.efforts.map(s => <option key={s} value={s}>{s}</option>)}
          </select>
          {kind === 'item' && (
            <span style={{ display: 'inline-flex', border: '1px solid #243447', borderRadius: 4, overflow: 'hidden' }}>
              {[['Story', false], ['🐞 Bug', true]].map(([l, b]) => (
                <button key={String(l)} onClick={() => { if (bug !== b) save(b ? { request_type: 'Bug' } : { request_type: 'Enhancement', severity: null }) }}
                  style={{ background: bug === b ? (b ? 'rgba(231,76,60,0.2)' : 'rgba(93,173,226,0.2)') : 'transparent', color: bug === b ? (b ? '#E74C3C' : '#5DADE2') : '#7A8FA6', border: 'none', fontSize: 10, fontWeight: 700, padding: '3px 8px', cursor: 'pointer' }}>{String(l)}</button>
              ))}
            </span>
          )}
          {bug && (
            <select value={x.severity || ''} onChange={e => save({ severity: e.target.value || null })} title="Severity" style={SEL}>
              <option value="">Severity…</option>
              {SEVERITIES.map(s => <option key={s.key} value={s.key}>{s.label}</option>)}
            </select>
          )}
        </div>

        {/* Dates, release, quarter */}
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
          <input type="date" value={x.start_date || ''} onChange={e => save({ start_date: e.target.value || null })} title="Start date" style={DATE} />
          <span style={{ color: '#7A8FA6', fontSize: 10 }}>→</span>
          <input type="date" value={x.end_date || ''} onChange={e => { const v = e.target.value || null; if (v && x.start_date && v < x.start_date) { alert('The end is before the start.'); return } save({ end_date: v }) }} title="End date" style={DATE} />
          <span title="Release it ships in (its end date follows the release date)" style={{ fontSize: 11 }}>📦</span>
          <ReleaseSelect value={x.release_month} releases={releases} onChange={(v: any) => setRelease(v || null)} style={{ ...SEL, maxWidth: 170 }} />
          <span title="Quarter it's worked in" style={{ fontSize: 10, color: '#7A8FA6' }}>Qtr</span>
          <QuarterSelect value={x.plan_quarter} onChange={(v: any) => save({ plan_quarter: v || null })} style={{ ...SEL, maxWidth: 110 }} />
          {kind === 'item' && (
            <select value={x.epic_id || ''} onChange={e => save({ epic_id: e.target.value || null })} title="Epic" style={{ ...SEL, maxWidth: 170 }}>
              <option value="">No epic</option>
              {siblingsEpics.map((e: any) => <option key={e.id} value={e.id}>{e.name}</option>)}
            </select>
          )}
        </div>

        <div style={H}>DESCRIPTION</div>
        <textarea rows={3} value={desc} onChange={e => setDesc(e.target.value)} onBlur={() => { if ((desc || '') !== (x.description || '')) save({ description: desc || null }) }} placeholder="Add a description…" style={AREA} />
        {kind === 'item' && (<>
          <div style={H}>NOTES</div>
          <textarea rows={2} value={notes} onChange={e => setNotes(e.target.value)} onBlur={() => { if ((notes || '') !== (x.notes || '')) save({ notes: notes || null }) }} placeholder="Notes…" style={AREA} />
        </>)}

        {kind === 'epic' && (<>
          <div style={H}>STORIES & BUGS ({openStories.length} open{stories.length > openStories.length ? ` · ${stories.length - openStories.length} done` : ''})</div>
          {!stories.length && <div style={{ fontSize: 11, color: '#7A8FA6', fontStyle: 'italic' }}>None yet.</div>}
          {stories.map((i: any) => {
            const done = isClosedStatus(i.status)
            return (
              <div key={i.id} style={{ display: 'grid', gridTemplateColumns: '64px minmax(0,1fr) 128px 74px', alignItems: 'center', gap: 6, padding: '3px 0', borderBottom: '1px solid #1C2C3F', opacity: done ? 0.55 : 1 }}>
                <span style={{ fontFamily: 'monospace', fontSize: 10, color: '#7A8FA6' }}>{i.item_id}</span>
                <span onClick={() => p.onOpen('item', i.id)} title="Open" style={{ fontSize: 11.5, color: '#E1E7EE', cursor: 'pointer', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', textDecoration: done ? 'line-through' : 'none' }}>{isBug(i) ? '🐞 ' : ''}{i.name}</span>
                <select value={i.status || ''} onChange={e => p.setItemStatus(i.id, e.target.value)} style={{ ...SEL, color: STATUS_COLOR[i.status] || '#F4F6F8' }}>
                  {[...new Set([...(i.status && !p.itemStatuses.includes(i.status) ? [i.status] : []), ...p.itemStatuses])].map(s => <option key={s} value={s}>{s}</option>)}
                </select>
                <span style={{ fontSize: 10, color: '#7A8FA6', textAlign: 'right' }}>{i.end_date || '—'}</span>
              </div>
            )
          })}
          <div style={{ ...H, color: '#7A8FA6' }}>+ ADD TO THIS EPIC</div>
          <div style={{ display: 'flex', gap: 6 }}>
            <input value={newName} onChange={e => setNewName(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') addStory() }} placeholder="New story or bug…"
              style={{ flex: 1, minWidth: 0, background: '#1E3048', border: '1px solid #243447', borderRadius: 6, color: '#F4F6F8', fontSize: 12, padding: '7px 9px' }} />
            <select value={newPri} onChange={e => setNewPri(e.target.value)} style={{ ...SEL, fontSize: 11 }}>{p.priorities.map(s => <option key={s} value={s}>{s}</option>)}</select>
            <select value={newBug ? 'bug' : 'story'} onChange={e => setNewBug(e.target.value === 'bug')} style={{ ...SEL, fontSize: 11 }}><option value="story">▪ Story</option><option value="bug">🐞 Bug</option></select>
            <button onClick={addStory} disabled={!newName.trim()} style={{ background: newName.trim() ? '#C8973A' : '#3A4A5E', color: '#0D1B2A', border: 'none', borderRadius: 6, fontWeight: 800, fontSize: 12, padding: '0 12px', cursor: newName.trim() ? 'pointer' : 'default' }}>+ Add</button>
          </div>
          <div style={{ fontSize: 9.5, color: '#5B6B7E', marginTop: 4 }}>Added to this epic and its initiative, with its team, release and quarter.</div>
        </>)}
      </div>
    </div>
  )
}
