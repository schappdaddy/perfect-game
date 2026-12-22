'use client'
// Who can see and edit what. Each invited person has an access record (app_users.access):
//   tabs[tab] = 'hidden' | 'view' | 'edit', home = sees the Home space, assistant = can use the AI assistant.
// Admins see and edit everything. Enforced in the app (the data tables stay open to signed-in users).
import { createContext, useContext } from 'react'

export type Level = 'hidden' | 'view' | 'edit'
export type Access = { tabs?: Record<string, Level>, home?: boolean, assistant?: boolean }
export type Me = { user_id: string, email: string, name?: string | null, is_admin: boolean, active: boolean, access: Access }

// Every tab an invite can grant, in the app's order (Users is admin-only and never granted)
export const ACCESS_TABS: { key: string, label: string }[] = [
  { key: 'desk', label: 'Desk' },
  { key: 'strategy', label: 'Strategy' },
  { key: 'roadmap', label: 'Roadmap' },
  { key: 'planning', label: 'Planning' },
  { key: 'sprints', label: 'Sprints' },
  { key: 'backlog', label: 'Backlog' },
  { key: 'projects', label: 'Initiatives' },
  { key: 'teams', label: 'Teams' },
  { key: 'stakeholder', label: 'Stakeholder' },
  { key: 'done', label: 'Done' },
  { key: 'budget', label: 'Budget' },
]

// What a new invite starts with: everything view-only, Desk and Budget hidden
export const DEFAULT_ACCESS: Access = {
  tabs: Object.fromEntries(ACCESS_TABS.map(t => [t.key, t.key === 'desk' || t.key === 'budget' ? 'hidden' : 'view'])) as Record<string, Level>,
  home: false,
  assistant: false,
}

export const levelOf = (me: Me | null, tab: string): Level => {
  if (!me) return 'hidden'
  if (me.is_admin) return 'edit'
  if (tab === 'users') return 'hidden'
  return me.access?.tabs?.[tab] || 'hidden'
}
export const canSee = (me: Me | null, tab: string) => levelOf(me, tab) !== 'hidden'
export const canEdit = (me: Me | null, tab: string) => levelOf(me, tab) === 'edit'
export const canHome = (me: Me | null) => !!me && (me.is_admin || !!me.access?.home)
export const canAssistant = (me: Me | null) => !!me && (me.is_admin || !!me.access?.assistant)

export const MeContext = createContext<Me | null>(null)
export const useMe = () => useContext(MeContext)
