'use client'
import { TEAM_NAMES, useTeams, teamShort, teamColor, teamInk, teamOf } from './Teams'
import { useState, useEffect, useRef, Fragment } from 'react'
import { supabase, writeCount, whenWritesSettle, setWriteGuard } from '../lib/supabase'
import { useMe, canSee, canEdit, canHome, canAssistant } from '../lib/access'
import UsersTab from './Users'
import * as XLSX from 'xlsx'
import StrategyTab from './StrategyTab'
import { EpicsSection } from './Epics'
import { DependencyLayer, DepHandle, createDependency, deleteDependency, depKey } from './DependencyLayer'
import { InlineSelect, InlineText, InlineDate, InlineEditStyles } from './InlineEdit'
import { MilestoneTypeSelect } from './MilestoneTypes'
import { JiraChip, jiraKeyOf } from './JiraLink'
import { sprintLabel } from './SprintName'
import { BACKLOG_COLS, useBacklogColumns, inColumnOrder } from './BacklogColumns'
import { TagEditor, TagChips, useTags } from './Tags'
import { IntakeBubble, useIntakeStages } from './Intake'
import { parseSearch, matchSearch, SEARCH_FIELDS } from './PowerSearch'
import { WORK_TYPE_KEYS, WT_LABEL, WT_COLOR, WorkTag, isWorkType, workTypeOfProject, capacityShare, REQUEST_TYPES, isBug, SEVERITIES, sevOf, BugTag, CLOSED_STATUSES, isClosed, isDroppedStatus, INITIATIVE_STATUSES, EPIC_STATUSES, STORY_STATUSES, STATUS_COLOR, countsAsDone } from './WorkTypes'
import { QuarterPlanner, ReleaseCalendar, ReleaseSelect, QuarterSelect, ReleasesManager, releaseOptions, releaseOf, releaseText, fmtMonthKey, LOCK_CLR, releaseEndFields, scopeLockOf, isReleaseReady } from './Releases'
import { EpicRow, EpicPanel, epicProject, epicWorkType, convertStoryToEpic, convertEpicToStory, setEpicRelease } from './BacklogEpics'
import { FullPlanButton } from './FullPlanExport'
import TeamPrep from './TeamPrep'
import { ReadinessPips } from './Readiness'
import { TaskPanel, NotesEditor, NotesToolbar, WeekNotes, NoteMentions } from './DeskNotebook'
import WorkQuickView from './WorkQuickView'
import { useKeyDates, KeyDateLines, KeyDateFlags, KeyDateForm, fmtKeyDate } from './KeyDates'

const T = {
  navy:'#0D1B2A',navyMid:'#162436',navyLt:'#1E3048',
  gold:'#C8973A',goldLt:'#E8B95A',white:'#F4F6F8',
  muted:'#7A8FA6',border:'#243447',
  p1:'#C00000',p1Bg:'#2D1515',p2:'#D4820A',p2Bg:'#2D1E0A',
  p3:'#2E86AB',green:'#27AE60',purple:'#8E44AD',
}

const PRIORITIES=['P1','P2','P3','P4','Backlog']
const STATUSES=STORY_STATUSES // stories and bugs (work space), as in Jira
const HOME_STATUSES=['To Do','In Progress','Waiting','Done',"Won't Do"]
const HOME_PROJECT_STATUSES=['Planning','In Progress','Waiting','Done','Cancelled']
const spaceOf=(x:any)=>(x?.space||'work')
const statusesFor=(space:string)=>space==='home'?HOME_STATUSES:STATUSES
const epicStatusesFor=(space:string)=>space==='home'?HOME_STATUSES:EPIC_STATUSES
// A new story, bug or epic starts here
const firstStatus=(space:string)=>space==='home'?'To Do':'Backlog'
const projectStatusesFor=(space:string)=>space==='home'?HOME_PROJECT_STATUSES:PROJECT_STATUSES
const PROJECT_STATUSES=INITIATIVE_STATUSES // initiatives (work space), as in Jira
const TEAMS=TEAM_NAMES // delivery teams, kept up to date from the teams table (Strategy settings)
const EFFORTS=['S','M','L','XL']
const EFFORT_ALLOC:any={S:25,M:50,L:75,XL:100} // default per-person allocation % this project's size implies
const SWIMLANES=['POS','Pricing','Tax','Loyalty','WFM','Inventory','Reporting','SafeSize','Product','Clienteling','Integrations']
const MONTHS_SHORT=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec']
const PRIORITY_ORDER={P1:0,P2:1,P3:2,P4:3,Backlog:4}
const RAG_COLORS={Green:'#27AE60',Amber:'#D4820A',Red:'#C0392B'}

function pc(p) {
  if(p==='P1') return {bg:'#C00000',text:'#fff'}
  if(p==='P2') return {bg:'#D4820A',text:'#fff'}
  if(p==='P3') return {bg:'#2E86AB',text:'#fff'}
  return {bg:'#1E3048',text:'#7A8FA6'}
}
// Terminal statuses — these move records to the Done tab and out of working views
const ITEM_TERMINAL=CLOSED_STATUSES
const PROJECT_TERMINAL=CLOSED_STATUSES // 'Done' is the home-space project terminal
const isItemDone=(i:any)=>ITEM_TERMINAL.includes(i?.status)
// Capacity split: new-project work vs. sustain work (tech debt, system stabilization and
// enhancements to existing things). A project carries its work type; an item follows its
// project unless overridden, and items with no project fall back to their request type.
const WORK_TYPES=WORK_TYPE_KEYS.map(k=>({key:k,label:WT_LABEL[k]}))
const SUSTAIN_REQUEST_TYPES=['Tech Debt','Enhancement','Bug']
function workTypeOfItem(item:any,projects:any[]){
  if(isWorkType(item.work_type))return item.work_type
  const pr=item.parent_project&&projects.find((p:any)=>p.name===item.parent_project)
  if(pr)return workTypeOfProject(pr)
  return SUSTAIN_REQUEST_TYPES.includes(item.request_type)?'sustain':'new'
}
const EFFORT_POINTS:any={XS:0.5,S:1,M:2,L:3,XL:5}
const isProjectDone=(p:any)=>PROJECT_TERMINAL.includes(p?.status)
// Set an item's status; if terminal, retire its rank and compact remaining ranks
async function applyItemStatus(items:any[],setItems:any,id:any,v:string){
  const target=items.find(i=>i.id===id)
  if(!target) return
  if(!ITEM_TERMINAL.includes(v)){
    setItems((prev:any[])=>prev.map(i=>i.id===id?{...i,status:v}:i))
    await supabase.from('items').update({status:v}).eq('id',id)
    return
  }
  const active=items.filter(i=>i.id!==id&&!ITEM_TERMINAL.includes(i.status)&&i.priority!=='P1'&&i.priority!=='P2')
    .sort((a,b)=>(a.committed_priority??a.sort_order??999)-(b.committed_priority??b.sort_order??999))
  const changed=active.map((i,idx)=>({id:i.id,committed_priority:idx})).filter(r=>{
    const o=items.find(i=>i.id===r.id);return o&&o.committed_priority!==r.committed_priority
  })
  setItems((prev:any[])=>prev.map(i=>{
    if(i.id===id) return {...i,status:v,committed_priority:null}
    const u=changed.find(c=>c.id===i.id);return u?{...i,committed_priority:u.committed_priority}:i
  }))
  await supabase.from('items').update({status:v,committed_priority:null}).eq('id',id)
  await Promise.all(changed.map(c=>supabase.from('items').update({committed_priority:c.committed_priority}).eq('id',c.id)))
}

// Bulk-close a project's open items (Complete → Done, Cancelled → Will Not Implement), compacting ranks once
async function closeItemsForProject(items:any[],setItems:any,projectName:string,newStatus:string){
  const targets=items.filter(i=>i.parent_project===projectName&&!ITEM_TERMINAL.includes(i.status))
  if(!targets.length) return 0
  const tIds=new Set(targets.map(t=>t.id))
  const active=items.filter(i=>!tIds.has(i.id)&&!ITEM_TERMINAL.includes(i.status)&&i.priority!=='P1'&&i.priority!=='P2')
    .sort((a,b)=>(a.committed_priority??a.sort_order??999)-(b.committed_priority??b.sort_order??999))
  const changed=active.map((i,idx)=>({id:i.id,committed_priority:idx})).filter(r=>{
    const o=items.find(i=>i.id===r.id);return o&&o.committed_priority!==r.committed_priority
  })
  setItems((prev:any[])=>prev.map(i=>{
    if(tIds.has(i.id)) return {...i,status:newStatus,committed_priority:null}
    const u=changed.find(c=>c.id===i.id);return u?{...i,committed_priority:u.committed_priority}:i
  }))
  await Promise.all([
    ...targets.map(t=>supabase.from('items').update({status:newStatus,committed_priority:null}).eq('id',t.id)),
    ...changed.map(c=>supabase.from('items').update({committed_priority:c.committed_priority}).eq('id',c.id)),
  ])
  return targets.length
}

// Flag audiences — legacy flags with no audience count as both
// Flagged, and still open: closed work drops out of every flag list
function flagDev(i:any){return !!i.flagged&&!isClosed(i)&&(i.flag_audience==='dev'||i.flag_audience==='both'||!i.flag_audience)}
function flagStk(i:any){return !!i.flagged&&!isClosed(i)&&(i.flag_audience==='stakeholder'||i.flag_audience==='both'||!i.flag_audience)}
function flagLabel(i:any){return !i.flagged?'':i.flag_audience==='dev'?'D':i.flag_audience==='stakeholder'?'S':'DS'}
// Project tasks — personal operational reminders attached to projects (never shown to teams/stakeholders)
async function addProjectTask(setTasks:any,projectId:any,title:string,dueDate:string|null,space:string='work'){
  // Optimistic: show the task immediately, reconcile with the server row after
  const temp={id:'tmp-'+Date.now()+'-'+Math.random().toString(36).slice(2,7),project_id:projectId,title:title.trim(),due_date:dueDate||null,done:false,space,created_at:new Date().toISOString()}
  setTasks((prev:any[])=>[...prev,temp])
  const{data,error}=await supabase.from('tasks').insert({project_id:projectId,title:temp.title,due_date:temp.due_date,done:false,space}).select().single()
  if(error){
    setTasks((prev:any[])=>prev.filter(x=>x.id!==temp.id))
    alert('Failed to add task: '+error.message)
    return null
  }
  if(data){
    setTasks((prev:any[])=>prev.map(x=>x.id===temp.id?data:x))
    return data
  }
  // Insert succeeded but no row returned — refetch to swap the temp row for the real one
  const{data:all}=await supabase.from('tasks').select('*').order('due_date',{ascending:true})
  if(all)setTasks(all)
  return temp
}
async function toggleProjectTask(setTasks:any,t:any){
  const v=!t.done
  setTasks((prev:any[])=>prev.map(x=>x.id===t.id?{...x,done:v}:x))
  await supabase.from('tasks').update({done:v}).eq('id',t.id)
}
async function deleteProjectTask(setTasks:any,t:any){
  setTasks((prev:any[])=>prev.filter(x=>x.id!==t.id))
  await supabase.from('tasks').delete().eq('id',t.id)
}

// Mobile detection — single breakpoint drives layout switches
function useIsMobile(){
  const [m,setM]=useState(false)
  useEffect(()=>{
    const q=window.matchMedia('(max-width: 820px)')
    const f=()=>setM(q.matches)
    f()
    q.addEventListener('change',f)
    return()=>q.removeEventListener('change',f)
  },[])
  return m
}

// Request-type glyphs — instant visual ID on item lines
function rt(t:any){const m:any={'Bug':'🐞','Tech Debt':'🔧','Enhancement':'✨','Strategic Initiative':'🎯','Business Request':'💼','Testing':'🧪'};return m[t]||''}
function sc(s) {
  const m={...STATUS_COLOR,'New':'#5DADE2','Need Requirements':'#E67E22','Under Review':'#E8B95A','Accepted':'#2E86AB','Ready':'#8E44AD','In Progress':'#27AE60','Testing':'#C8973A','Ready for Deployment':'#2ECC71','Blocked':'#E74C3C','Done':'#16A085','Awaiting Vendor Deliverable':'#7F8FA6','Will Not Implement':'#5C6E80','To Do':'#5DADE2','Waiting':'#E8B95A',"Won't Do":'#5C6E80'}
  return m[s]||'#7A8FA6'
}
// Sequential item IDs — max existing RTL number + 1. Random IDs collided with real data.
const localISO=(d:Date)=>`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`
// Weekday count between two YYYY-MM-DD dates, inclusive — the basis for all budget math.
// Weekends only excluded (offshore devs work through US holidays and vice versa, per Casey).
function workingDays(startISO:string,endISO:string):number{
  if(!startISO||!endISO)return 0
  const start=new Date(startISO+'T12:00:00'),end=new Date(endISO+'T12:00:00')
  if(end<start)return 0
  let n=0
  const d=new Date(start)
  while(d<=end){const dow=d.getDay();if(dow!==0&&dow!==6)n++;d.setDate(d.getDate()+1)}
  return n
}
// Advances `days` working days forward from a start date, inclusive (days=1 returns
// the start date itself, skipped forward to the next weekday if start lands on one).
// Used to shrink a sprint item's real end date down to however much work is actually
// assigned, instead of it always spanning the sprint's full length.
function advanceWorkingDays(startISO:string,days:number):string{
  if(days<=0)return startISO
  const d=new Date(startISO+'T12:00:00')
  while(d.getDay()===0||d.getDay()===6)d.setDate(d.getDate()+1)
  let count=1
  while(count<days){
    d.setDate(d.getDate()+1)
    if(d.getDay()!==0&&d.getDay()!==6)count++
  }
  return localISO(d)
}
// Assignments on one item are SEQUENTIAL hand-offs, not parallel work — one person
// at 3 days takes 3 days; two people at 3 days each takes 6, because the second
// person's clock starts when the first one's ends (dev finishes, then QA starts, etc.).
// Ordered by created_at (who was assigned first), each assignment gets its own real
// {start,end} span, back to back, starting from the item's own start date.
function itemAssignmentSpans(itemStart:string,assignmentsForItem:any[]):Map<string,{start:string,end:string,days:number}>{
  const ordered=[...assignmentsForItem].sort((a:any,b:any)=>(a.created_at||'')<(b.created_at||'')?-1:1)
  const spans=new Map<string,{start:string,end:string,days:number}>()
  let cursor=itemStart
  for(const a of ordered){
    const days=(a.hours||0)/8
    if(days<=0){spans.set(a.id,{start:cursor,end:cursor,days:0});continue}
    const end=advanceWorkingDays(cursor,Math.ceil(days))
    spans.set(a.id,{start:cursor,end,days})
    cursor=advanceWorkingDays(end,2) // the next working day after this one ends
  }
  return spans
}
// An item's real end date — the sum of every assignee's days, counted forward
// sequentially from the placement sprint's start (deliberately not capped to that
// sprint's own end — if the real work runs longer than one sprint, the item's true
// dates should say so, and it'll show up in every sprint it touches, tagged carried-
// over). No assignments yet → falls back to the full sprint span (already flagged
// elsewhere as "no one assigned").
function computeItemEndFromAssignments(sprintStart:string,sprintEnd:string,assignmentsForItem:any[]):string{
  const totalDays=assignmentsForItem.reduce((s:number,a:any)=>s+(a.hours||0)/8,0)
  if(totalDays<=0)return sprintEnd
  return advanceWorkingDays(sprintStart,Math.ceil(totalDays))
}
// How many of one specific assignment's (sequential) real days fall inside a given
// sprint's window — so a hand-off spanning two sprints splits its days correctly
// between them instead of double-counting either the whole thing or the wrong share.
function assignmentDaysInSprint(span:{start:string,end:string,days:number},sprint:any):number{
  if(span.days<=0)return 0
  const ovStart=span.start>sprint.start_date?span.start:sprint.start_date
  const ovEnd=span.end<sprint.end_date?span.end:sprint.end_date
  const ovDays=workingDays(ovStart,ovEnd)
  return Math.max(0,Math.min(span.days,ovDays))
}
const rateOf=(person:any,roles:any[])=>{
  if(person?.rate_override!=null)return person.rate_override
  const r=roles.find((x:any)=>x.id===person?.role_id)
  return r?.hourly_rate||0
}
const fmtUSD=(n:number)=>'$'+Math.round(n).toLocaleString('en-US')

// Deckers fiscal year: Q1=Apr-Jun, Q2=Jul-Sep, Q3=Oct-Dec, Q4=Jan-Mar
function fyOf(isoDate:string){
  const d=new Date(isoDate+'T12:00:00')
  const m=d.getMonth() // 0=Jan
  const fy=m>=3?d.getFullYear()+1:d.getFullYear() // Apr(3) starts the next FY number
  const q=m>=3&&m<=5?1:m>=6&&m<=8?2:m>=9&&m<=11?3:4
  return{fy,quarter:q,label:`FY${fy} Q${q}`}
}
// Calendar months (YYYY-MM) a date range touches, each with its own start/end clipped to the range.
function monthSlices(startISO:string,endISO:string){
  const slices:{key:string,start:string,end:string}[]=[]
  if(!startISO||!endISO)return slices
  let cur=new Date(startISO+'T12:00:00')
  const end=new Date(endISO+'T12:00:00')
  while(cur<=end){
    const y=cur.getFullYear(),m=cur.getMonth()
    const monthStart=new Date(y,m,1),monthEnd=new Date(y,m+1,0)
    const sliceStart=cur>monthStart?cur:monthStart
    const sliceEnd=end<monthEnd?end:monthEnd
    slices.push({key:`${y}-${String(m+1).padStart(2,'0')}`,start:localISO(sliceStart),end:localISO(sliceEnd)})
    cur=new Date(y,m+1,1)
  }
  return slices
}
// Builds the list of month keys for a chosen window, anchored on the current month.
function buildMonthKeys(window:string):string[]{
  const now=new Date()
  const keys=(startY:number,startM:number,count:number)=>{
    const out:string[]=[]
    for(let i=0;i<count;i++){const d=new Date(startY,startM+i,1);out.push(`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}`)}
    return out
  }
  if(window==='fy'){
    // All 12 months of the CURRENT fiscal year (Apr–Mar), not just from today forward
    const calYear=now.getMonth()>=3?now.getFullYear():now.getFullYear()-1 // FY starts in April
    return keys(calYear,3,12)
  }
  const n=window==='1'?1:window==='3'?3:window==='9'?9:window==='year'?12:6 // default/'6'
  return keys(now.getFullYear(),now.getMonth(),n)
}
// Calendar months belonging to a given fiscal quarter — the reverse of fyOf().
function fiscalQuarterMonthKeys(fy:number,quarter:number):string[]{
  const monthsByQ:any={1:[3,4,5],2:[6,7,8],3:[9,10,11],4:[0,1,2]}
  const calYear=quarter===4?fy:fy-1
  return monthsByQ[quarter].map((m:number)=>`${calYear}-${String(m+1).padStart(2,'0')}`)
}
function monthLabel(key:string){
  const[y,m]=key.split('-').map(Number)
  return new Date(y,m-1,1).toLocaleDateString('default',{month:'short',year:'2-digit'})
}
// One row's cost/allocation, split across every calendar month its project spans —
// the basis for both capacity (%) and monthly $ reporting.
function monthlyRowCost(alloc:number,rate:number,projStart:string,projEnd:string){
  const out:{key:string,cost:number,days:number}[]=[]
  for(const sl of monthSlices(projStart,projEnd)){
    const days=workingDays(sl.start,sl.end)
    if(days>0)out.push({key:sl.key,cost:days*8*(alloc/100)*rate,days})
  }
  return out
}

// Layer 1: forecast — generic roster rows × the project's own timeline. Static until
// the project's dates change or a roster row is edited (never auto-drifts otherwise).
// A project_roles row's monthly $ — normally spread across the project's own start→end
// window, but for an ongoing (∞) vendor-style project (no real end date) there IS no
// window to spread across. Instead, spread across each of the project's individually
// COMMITTED ITEMS' own date ranges — so a deliverable scheduled Oct 1–31 claims that
// role's allocation % for October specifically, and the forecast is built entirely from
// real, dated work rather than a guessed timeline. Multiple overlapping items legitimately
// stack (same over-allocation signal the rest of the app already surfaces).
function rowMonthlyCost(row:any,rate:number,proj:any,items:any[],person?:any):{key:string,cost:number,days:number}[]{
  if(proj?.ongoing){
    const committed=items.filter((it:any)=>it.parent_project===proj.name&&it.start_date&&it.end_date)
    const merged=new Map<string,{cost:number,days:number}>()
    for(const it of committed){
      const end=person?clipEndByTermination(person,it.end_date):it.end_date
      for(const m of monthlyRowCost(row.allocation_pct,rate,it.start_date,end)){
        const prev=merged.get(m.key)||{cost:0,days:0}
        merged.set(m.key,{cost:prev.cost+m.cost,days:prev.days+m.days})
      }
    }
    return[...merged.entries()].map(([key,v])=>({key,cost:v.cost,days:v.days}))
  }
  if(!proj?.start_date)return[]
  const rawEnd=proj.end_date||localISO(new Date(Date.now()+365*86400000))
  const end=person?clipEndByTermination(person,rawEnd):rawEnd
  return monthlyRowCost(row.allocation_pct,rate,proj.start_date,end)
}
// Every roster row on a project, costed month by month. A named person bills at their own
// rate (rate override, else their role's) and stops at their termination date; an unnamed
// role row bills at the rate card × headcount. This is the one source the Budget dashboard,
// the project breakdown and each project's own Budget panel all read, so they agree.
function projectBudgetLines(project:any,projectRoles:any[],roles:any[],people:any[],items:any[]=[]){
  const ongoing=!!project?.ongoing
  const unset=!ongoing&&(!project?.start_date||!project?.end_date)
  return projectRoles.filter((r:any)=>r.project_id===project.id).map((row:any)=>{
    const person=row.person_id?people.find((p:any)=>p.id===row.person_id)||null:null
    const role=roles.find((x:any)=>x.id===(person?.role_id||row.role_id))||roles.find((x:any)=>x.id===row.role_id)
    const rate=person?rateOf(person,roles):(role?.hourly_rate||0)
    const mult=person?1:(row.headcount||1)
    const months=unset?[]:rowMonthlyCost(row,rate,project,items,person||undefined).map(m=>({key:m.key,cost:m.cost*mult,hours:m.days*8*(row.allocation_pct/100)*mult}))
    const cost=months.reduce((s,m)=>s+m.cost,0)
    const hours=months.reduce((s,m)=>s+m.hours,0)
    return{row,person,role,rate,mult,months,cost,hours,named:!!person,
      label:person?person.name:(role?.name||'(role removed)'),roleName:role?.name||'—',allocation_pct:row.allocation_pct,headcount:row.headcount}
  })
}
function projectForecast(project:any,projectRoles:any[],roles:any[],items:any[]=[],people:any[]=[]){
  const ongoing=!!project?.ongoing
  if(!ongoing&&(!project?.start_date||!project?.end_date))return{total:0,byRole:[] as any[],days:0,unset:true}
  const lines=projectBudgetLines(project,projectRoles,roles,people,items)
  const byRole=lines.map(l=>({role_id:l.role?.id||l.row.role_id,role:l.named?`${l.label} (${l.roleName})`:l.roleName,headcount:l.headcount,allocation_pct:l.allocation_pct,rate:l.rate,cost:l.cost}))
  const days=ongoing
    ?items.filter((it:any)=>it.parent_project===project.name&&it.start_date&&it.end_date).reduce((s:number,it:any)=>s+workingDays(it.start_date,it.end_date),0)
    :workingDays(project.start_date,project.end_date)
  return{total:byRole.reduce((a,r)=>a+r.cost,0),byRole,days,unset:false}
}
// Layer 2: actuals — named people on committed items, rolled up to the project.
// Builds every project_roles row's monthly $ (person-linked rows only — generic/unassigned
// rows have no one to attribute capacity to) and rolls it up by person and by team.
// What we'd pay a person for a full month if 100% of their time were billed — the
// "are we getting our money's worth" baseline. Same working-days basis as everything else.
function fullCostForMonth(monthKey:string,rate:number){
  const[y,m]=monthKey.split('-').map(Number)
  const start=`${monthKey}-01`,end=localISO(new Date(y,m,0))
  return workingDays(start,end)*8*rate
}
// A person's full cost for one calendar month, respecting a termination date — prorates
// the month they actually left in, zeroes out months entirely after, otherwise a normal
// full month. This is the termination-aware version of fullCostForMonth; use it anywhere
// a person's baseline "we're paying them regardless of assignment" cost is summed.
function personMonthCost(person:any,monthKey:string,roles:any[]):number{
  const rate=rateOf(person,roles)
  if(!person?.termination_date)return fullCostForMonth(monthKey,rate)
  const[y,m]=monthKey.split('-').map(Number)
  const monthStart=`${monthKey}-01`,monthEnd=localISO(new Date(y,m,0))
  if(person.termination_date<monthStart)return 0 // already gone before this month started
  if(person.termination_date>=monthEnd)return fullCostForMonth(monthKey,rate) // still active the whole month
  return workingDays(monthStart,person.termination_date)*8*rate // left mid-month — prorate to their last working day
}
// Clips a project/claim date range's END so nothing is counted past a person's termination —
// use wherever a person's project_roles allocation is spread across a date range (monthlyRowCost).
function clipEndByTermination(person:any,endISO:string):string{
  if(person?.termination_date&&person.termination_date<endISO)return person.termination_date
  return endISO
}
// ── Sprint planning ─────────────────────────────────────────────────────────
// One config helper: reads the editable size→sprint-equivalent map, falling back to
// the agreed defaults (S=.5, M=1, L=2, XL=3) if a row is missing so the feature never
// breaks on an empty config table.
function sprintCfgVal(sprintConfig:any[],key:string,fallback:number):number{
  const row=sprintConfig.find((c:any)=>c.key===key)
  return row?Number(row.value):fallback
}
function sizeToSprintEq(size:string,sprintConfig:any[]):number{
  const map:any={S:sprintCfgVal(sprintConfig,'size_S',0.5),M:sprintCfgVal(sprintConfig,'size_M',1),L:sprintCfgVal(sprintConfig,'size_L',2),XL:sprintCfgVal(sprintConfig,'size_XL',3)}
  return map[size]??1
}
// A person's EXISTING project commitment during a sprint's window, as a fraction of
// the sprint (0–1+) — the same working-day-overlap logic Capacity uses for a calendar
// month, just windowed to the sprint's actual 14 days instead. This is the "supply
// already spoken for" side of the sprint capacity equation.
// A single project_roles row's overlap fraction with a sprint's window — the plan's
// implied claim on this person's time, for this one project specifically. Broken out
// as its own function (rather than folded into a person-wide sum) because the project-
// risk check below needs to know the number PER PROJECT, not just a person's total.
function rowSprintOverlapFraction(row:any,person:any,sprint:any,projects:any[],items:any[]):number{
  const sprintDays=workingDays(sprint.start_date,sprint.end_date)
  if(sprintDays<=0)return 0
  const proj=projects.find((p:any)=>p.id===row.project_id)
  if(!proj||PROJECT_TERMINAL.includes(proj.status))return 0
  // Ranges this row is actually "live" during — the project's own window, or (for ∞
  // projects) each committed item's window — intersected with the sprint's dates.
  const ranges:{start:string,end:string}[]=proj.ongoing
    ?items.filter((it:any)=>it.parent_project===proj.name&&it.start_date&&it.end_date).map((it:any)=>({start:it.start_date,end:clipEndByTermination(person,it.end_date)}))
    :(proj.start_date?[{start:proj.start_date,end:clipEndByTermination(person,proj.end_date||sprint.end_date)}]:[])
  let claimed=0
  for(const r of ranges){
    const ovStart=r.start>sprint.start_date?r.start:sprint.start_date
    const ovEnd=r.end<sprint.end_date?r.end:sprint.end_date
    const ovDays=workingDays(ovStart,ovEnd)
    if(ovDays>0)claimed+=(ovDays/sprintDays)*(row.allocation_pct/100)
  }
  return claimed
}
function existingCommitmentDuringSprint(person:any,sprint:any,projects:any[],projectRoles:any[],items:any[]):number{ // roles param removed — no longer needed
  const rows=projectRoles.filter((r:any)=>r.person_id===person.id)
  return rows.reduce((s:number,row:any)=>s+rowSprintOverlapFraction(row,person,sprint,projects,items),0)
}
// Everything a sprint needs to show — one function so the Sprints tab and the Roadmap
// drill-down never compute this differently from each other. Three distinct signals,
// deliberately kept separate rather than folded into one number:
//   1. Team Supply/Demand/Room — RAW headcount capacity vs. what's actually scheduled
//      this sprint, regardless of any project's plan. Answers "are we overloading the
//      team with real, scheduled work."
//   2. Per-person overcommitment — sprint-assigned days + other-project-implied days,
//      against their raw sprint days. Answers "is this specific person stretched thin
//      across everything they're on, sprint work included."
//   3. Project execution risk — for a project whose BUDGET PLAN implies real time this
//      sprint (via project_roles), how much of that implied time is actually showing up
//      as scheduled sprint work. A gap here means the plan and reality have diverged —
//      the project is quietly not getting the time its own budget assumes, which is
//      exactly the "at risk of missing dates" signal, surfaced instead of hidden.
function sprintStats(sprint:any,items:any[],itemAssignments:any[],projects:any[],projectRoles:any[],people:any[],roles:any[]){
  const sprintDays=workingDays(sprint.start_date,sprint.end_date)
  // "In this sprint" now means the item's REAL committed dates overlap this sprint's
  // window — not just "placed here" — so an item whose assigned work genuinely runs
  // longer than one sprint shows up in every sprint it actually touches, tagged as
  // carried-over wherever it isn't the sprint it was originally placed into.
  const sprintItems=items.filter((it:any)=>
    it.sprint_id&& // must have actually been placed in SOME sprint — pure date overlap alone
                   // isn't enough, or an item that just happens to have Roadmap dates in
                   // this window (never touched by sprint planning) would wrongly show up
                   // here as if already planned, instead of correctly surfacing as an
                   // unscheduled risk in the Alerts panel.
    it.team===sprint.team&&it.start_date&&it.end_date&&!ITEM_TERMINAL.includes(it.status)&&
    it.start_date<=sprint.end_date&&it.end_date>=sprint.start_date
  ).map((it:any)=>({...it,carriedOver:it.sprint_id!==sprint.id}))
  const asg=itemAssignments.filter((a:any)=>sprintItems.some((it:any)=>it.id===a.item_id))
  // An item placed in a sprint with nobody assigned contributes nothing measurable —
  // flag it so it's visibly NOT baked into demand, rather than silently invisible.
  const unassignedItems=sprintItems.filter((it:any)=>!itemAssignments.some((a:any)=>a.item_id===it.id))
  // Each item's assignments are sequential hand-offs — compute every item's spans once,
  // reused for both demand and the per-person check below, so they can never disagree.
  const spansByItem=new Map<string,Map<string,{start:string,end:string,days:number}>>()
  for(const it of sprintItems){
    spansByItem.set(it.id,itemAssignmentSpans(it.start_date,itemAssignments.filter((a:any)=>a.item_id===it.id)))
  }
  const demand=asg.reduce((s:number,a:any)=>{
    const span=spansByItem.get(a.item_id)?.get(a.id)
    return span?s+assignmentDaysInSprint(span,sprint):s
  },0)
  const teamMembers=people.filter((p:any)=>p.active&&p.team===sprint.team)
  // Supply only counts people explicitly marked as delivery capacity — a PO or PM sitting
  // on the roster with "free" days isn't necessarily real delivery bandwidth, so this is
  // deliberately a SEPARATE, smaller set than "everyone on the team" (which perPerson below
  // still checks in full, since anyone can still be overcommitted regardless of this flag).
  const capacityRoster=teamMembers.filter((p:any)=>p.counts_toward_capacity!==false)
  // 1. Team-level: raw headcount days, no pre-subtraction for other project work.
  const supply=capacityRoster.length*sprintDays
  // Per-person real day-assignment helper — shared by both supplyBreakdown and perPerson
  // below, so "how many days is this person actually assigned this sprint" is computed
  // exactly once and can never disagree between the two views of it.
  const realAssignedDaysFor=(person:any)=>asg.filter((a:any)=>a.person_id===person.id).reduce((s:number,a:any)=>{
    const span=spansByItem.get(a.item_id)?.get(a.id)
    return span?s+assignmentDaysInSprint(span,sprint):s
  },0)
  // "Who makes up this Room" — free days are sprint days minus REAL sprint-item
  // assignments only. Deliberately no Layer 1 (budget projection) in this number —
  // a person's budget allocation on some other project is a financial planning figure,
  // not a fact about whether they can take on more real sprint work right now.
  const supplyBreakdown=capacityRoster.map((person:any)=>{
    const assignedDays=realAssignedDaysFor(person)
    return{person,assignedDays,freeDays:sprintDays-assignedDays,sprintDays}
  }).sort((a:any,b:any)=>b.freeDays-a.freeDays)

  // 2. Per-person overcommitment — REAL sprint-assignment days against their raw sprint
  // days, full stop. Layer 1 budget allocation deliberately plays no part here either —
  // this alert is about whether someone is handed more real sprint work than a sprint
  // can hold, not about anything from the budget module. Keeps the actual contributing
  // items too, so the alert can be clicked into and show exactly what's stacking up.
  const perPerson=teamMembers.map((person:any)=>{
    const myAsg=asg.filter((a:any)=>a.person_id===person.id)
    const sprintBreakdown=myAsg.map((a:any)=>{
      const it=sprintItems.find((x:any)=>x.id===a.item_id)
      const span=spansByItem.get(a.item_id)?.get(a.id)
      const days=span?assignmentDaysInSprint(span,sprint):0
      return{itemName:it?.name||'—',itemCode:it?.item_id||'',projectName:it?.parent_project||'(No Initiative)',days}
    }).filter((b:any)=>b.days>0)
    const assignedDays=sprintBreakdown.reduce((s:number,b:any)=>s+b.days,0)
    return{person,assignedDays,sprintDays,sprintBreakdown,over:assignedDays>sprintDays+0.05,pct:sprintDays>0?assignedDays/sprintDays:0}
  }).filter((p:any)=>p.assignedDays>0) // only show people with some real sprint involvement

  // 3. Project execution risk: committed items overlapping this sprint's window that
  // have NEVER been placed in any sprint at all — meaning they SHOULD be getting done
  // now but haven't been pulled into the plan. (An item already carried over from
  // another sprint is accounted for above, not a risk.) Pure delivery risk, nothing to
  // do with Layer 1 budget projections.
  const atRiskItems=items.filter((it:any)=>{
    if(it.sprint_id)return false // already placed somewhere — covered by sprintItems if relevant
    if(it.team!==sprint.team)return false
    if(!it.start_date||!it.end_date)return false // uncommitted, not a risk yet
    if(ITEM_TERMINAL.includes(it.status))return false
    return it.start_date<=sprint.end_date&&it.end_date>=sprint.start_date
  })
  // Group by project for a readable summary, not a line-per-person wall
  const riskByProject=new Map<string,number>()
  for(const it of atRiskItems){
    const key=it.parent_project||'(No Initiative)'
    riskByProject.set(key,(riskByProject.get(key)||0)+1)
  }
  const projectRisks=[...riskByProject.entries()].map(([project,count])=>({project,count})).sort((a,b)=>b.count-a.count)

  // "Not originally budgeted" — assigned to an item's project with no project_roles link.
  const notBudgeted=asg.filter((a:any)=>{
    const it=items.find((i:any)=>i.id===a.item_id)
    if(!it?.parent_project)return false
    const proj=projects.find((p:any)=>p.name===it.parent_project)
    if(!proj)return false
    return!projectRoles.some((r:any)=>r.project_id===proj.id&&r.person_id===a.person_id)
  })
  return{sprintItems,sprintDays,demand,supply,room:supply-demand,perPerson,supplyBreakdown,projectRisks,atRiskItems,unassignedItems,notBudgeted,assignments:asg}
}

function capacityByMonth(projects:any[],projectRoles:any[],people:any[],roles:any[],items:any[]=[]){
  const active=projects.filter((p:any)=>!PROJECT_TERMINAL.includes(p.status)&&(p.ongoing||(p.start_date&&p.end_date)))
  const perPerson=new Map<string,Map<string,{cost:number,pct:number}>>() // person_id -> month -> {cost,pct}
  const byProject=new Map<string,Map<string,any[]>>() // person_id -> month -> [{project,pct,cost}]
  for(const row of projectRoles){
    if(!row.person_id)continue
    const proj=active.find((p:any)=>p.id===row.project_id)
    if(!proj)continue
    const person=people.find((p:any)=>p.id===row.person_id)
    if(!person)continue
    const rate=rateOf(person,roles)
    const monthly=rowMonthlyCost(row,rate,proj,items,person)
    if(!perPerson.has(person.id))perPerson.set(person.id,new Map())
    if(!byProject.has(person.id))byProject.set(person.id,new Map())
    const pm=perPerson.get(person.id)!
    const bp=byProject.get(person.id)!
    for(const m of monthly){
      const totalDaysInMonth=workingDays(`${m.key}-01`,localISO(new Date(new Date(m.key+'-01T12:00:00').getFullYear(),new Date(m.key+'-01T12:00:00').getMonth()+1,0)))
      const pct=totalDaysInMonth>0?(m.days/totalDaysInMonth)*row.allocation_pct:0
      const prev=pm.get(m.key)||{cost:0,pct:0}
      pm.set(m.key,{cost:prev.cost+m.cost,pct:prev.pct+pct})
      if(!bp.has(m.key))bp.set(m.key,[])
      bp.get(m.key)!.push({project:proj.name,color:proj.color,pct,cost:m.cost})
    }
  }
  return{perPerson,byProject}
}
// The ACTUAL counterpart to capacityByMonth's Planned % — real work, sourced from the
// same item_assignments Sprint planning writes to (and ProjectDetail's own assignment
// editor, since it's the same table). Each assignment's own sequential span (dev THEN
// QA, not simultaneous — same rule Sprints uses) is intersected with each calendar
// month to get a real, date-accurate % of actual work, not a budget projection.
function actualCapacityByMonth(items:any[],itemAssignments:any[],monthKeys:string[]){
  const perPerson=new Map<string,Map<string,{days:number,pct:number}>>()
  // Per-person, per-month CONTRIBUTORS — which specific items are behind the % — so the
  // Actual row can be clicked into exactly like Planned already is.
  const byItem=new Map<string,Map<string,any[]>>()
  const itemsById=new Map(items.map((it:any)=>[it.id,it]))
  const asgByItem=new Map<string,any[]>()
  for(const a of itemAssignments){
    if(!asgByItem.has(a.item_id))asgByItem.set(a.item_id,[])
    asgByItem.get(a.item_id)!.push(a)
  }
  for(const[itemId,asgList] of asgByItem.entries()){
    const item=itemsById.get(itemId)
    if(!item?.start_date||!item?.end_date)continue
    const spans=itemAssignmentSpans(item.start_date,asgList)
    for(const a of asgList){
      const span=spans.get(a.id)
      if(!span||span.days<=0)continue
      if(!perPerson.has(a.person_id))perPerson.set(a.person_id,new Map())
      if(!byItem.has(a.person_id))byItem.set(a.person_id,new Map())
      const pm=perPerson.get(a.person_id)!
      const bi=byItem.get(a.person_id)!
      for(const k of monthKeys){
        const monthStart=`${k}-01`
        const[y,m]=k.split('-').map(Number)
        const monthEnd=localISO(new Date(y,m,0))
        const totalDaysInMonth=workingDays(monthStart,monthEnd)
        if(totalDaysInMonth<=0)continue
        const ovStart=span.start>monthStart?span.start:monthStart
        const ovEnd=span.end<monthEnd?span.end:monthEnd
        const overlapDays=Math.max(0,workingDays(ovStart,ovEnd))
        if(overlapDays<=0)continue
        const pctContribution=overlapDays/totalDaysInMonth*100
        const prev=pm.get(k)||{days:0,pct:0}
        pm.set(k,{days:prev.days+overlapDays,pct:prev.pct+pctContribution})
        if(!bi.has(k))bi.set(k,[])
        bi.get(k)!.push({itemName:item.name,itemCode:item.item_id,projectName:item.parent_project||'(No Initiative)',days:overlapDays,pct:pctContribution})
      }
    }
  }
  return{perPerson,byItem}
}
// A dollar amount splits CapEx/OpEx by role — but only on a "Build" project. On a
// "Support" project (e.g. Peak Prep) nothing is being capitalized, so it's all OpEx
// regardless of role, even for an otherwise capex-eligible dev.
function splitCapexOpex(cost:number,role:any,projectBudgetType:string){
  if(projectBudgetType==='support'||!role?.capex_eligible)return{capex:0,opex:cost}
  const pct=role.capex_pct??80
  return{capex:cost*(pct/100),opex:cost*(1-pct/100)}
}
// Rolls approved projects' cost (Layer 1 allocated + Layer 2 actual) into
// fiscal-quarter × department × capex/opex buckets. Only named (person-linked) rows
// count — same constraint as Capacity, since department/vendor only exist on people.
function quarterlyRollup(projects:any[],projectRoles:any[],itemAssignments:any[],items:any[],people:any[],roles:any[]){
  const out=new Map<string,{allocCapex:number,allocOpex:number,actCapex:number,actOpex:number}>()
  const byProj=new Map<string,Map<string,{name:string,color:string,allocCapex:number,allocOpex:number,actCapex:number,actOpex:number}>>()
  const bump=(fy:number,q:number,dept:string,field:'allocCapex'|'allocOpex'|'actCapex'|'actOpex',amt:number,proj?:any)=>{
    const key=`${fy}-${q}-${dept}`
    const cur=out.get(key)||{allocCapex:0,allocOpex:0,actCapex:0,actOpex:0}
    cur[field]+=amt
    out.set(key,cur)
    if(proj){
      if(!byProj.has(key))byProj.set(key,new Map())
      const pm=byProj.get(key)!
      const p=pm.get(proj.id)||{name:proj.name,color:proj.color,allocCapex:0,allocOpex:0,actCapex:0,actOpex:0}
      p[field]+=amt
      pm.set(proj.id,p)
    }
  }
  const approved=projects.filter((p:any)=>p.budget_status==='approved')
  // Allocated — Layer 1 roster rows, named people only
  for(const row of projectRoles){
    if(!row.person_id)continue
    const proj=approved.find((p:any)=>p.id===row.project_id)
    if(!proj||(!proj.ongoing&&!proj.start_date))continue
    const person=people.find((p:any)=>p.id===row.person_id)
    if(!person?.department)continue
    const role=roles.find((r:any)=>r.id===person.role_id)
    const rate=rateOf(person,roles)
    for(const m of rowMonthlyCost(row,rate,proj,items,person)){
      const{fy,quarter}=fyOf(`${m.key}-15`)
      const{capex,opex}=splitCapexOpex(m.cost,role,proj.budget_type)
      bump(fy,quarter,person.department,'allocCapex',capex,proj)
      bump(fy,quarter,person.department,'allocOpex',opex,proj)
    }
  }
  // Actual — Layer 2 item assignments, named people only, on approved projects
  for(const it of items){
    const proj=approved.find((p:any)=>p.name===it.parent_project)
    if(!proj||!it.start_date||!it.end_date)continue
    const asg=itemAssignments.filter((a:any)=>a.item_id===it.id)
    for(const a of asg){
      const person=people.find((p:any)=>p.id===a.person_id)
      if(!person?.department)continue
      const role=roles.find((r:any)=>r.id===person.role_id)
      const rate=rateOf(person,roles)
      for(const m of monthlyHoursCost(a.hours||0,rate,it.start_date,it.end_date)){
        const{fy,quarter}=fyOf(`${m.key}-15`)
        const{capex,opex}=splitCapexOpex(m.cost,role,proj.budget_type)
        bump(fy,quarter,person.department,'actCapex',capex,proj)
        bump(fy,quarter,person.department,'actOpex',opex,proj)
      }
    }
  }
  return{totals:out,byProject:byProj}
}
// Real spend by vendor — CapEx/OpEx, approved projects only. Billing is about what
// actually happened, so this uses Layer 2 actuals only, never the Layer 1 forecast.
// Real spend by vendor, bucketed by fiscal quarter — CapEx/OpEx split, approved projects only.
// Returns vendor -> "fy-q" -> {capex,opex}; sum across quarters for an annual total.
function vendorRollup(projects:any[],itemAssignments:any[],items:any[],people:any[],roles:any[]){
  const out=new Map<string,Map<string,{capex:number,opex:number}>>()
  const approved=projects.filter((p:any)=>p.budget_status==='approved')
  for(const it of items){
    const proj=approved.find((p:any)=>p.name===it.parent_project)
    if(!proj||!it.start_date||!it.end_date)continue
    for(const a of itemAssignments.filter((a:any)=>a.item_id===it.id)){
      const person=people.find((p:any)=>p.id===a.person_id)
      const vendor=person?.vendor||'(no vendor set)'
      const role=roles.find((r:any)=>r.id===person?.role_id)
      const rate=rateOf(person,roles)
      if(!out.has(vendor))out.set(vendor,new Map())
      const vm=out.get(vendor)!
      for(const m of monthlyHoursCost(a.hours||0,rate,it.start_date,it.end_date)){
        const{fy,quarter}=fyOf(`${m.key}-15`)
        const key=`${fy}-${quarter}`
        const{capex,opex}=splitCapexOpex(m.cost,role,proj.budget_type)
        const cur=vm.get(key)||{capex:0,opex:0}
        cur.capex+=capex;cur.opex+=opex
        vm.set(key,cur)
      }
    }
  }
  return out
}
// Team → Department → Project waterfall. The team's cost is fixed (everyone active
// gets paid regardless of assignment); projects only ever CLAIM a slice of it. Dollars
// with no claiming project are Unallocated — flagged OpEx (nothing's being built), not
// merged into a project's own OpEx. Approved vs Planned (+ Requested/Draft) both compare
// against the same fixed ceiling so over-demand is visible before anything is committed.
// Stable, distinguishable color per project even when it has no custom Roadmap color —
// deterministic so the same project always lands on the same shade across renders.
const TEAM_BUDGET_PALETTE=['#5DADE2','#E67E22','#27AE60','#9B59B6','#E74C3C','#1ABC9C','#F1C40F','#3498DB','#E91E8C','#2ECC71','#EB984E','#5DADE2']
function projectColorFor(proj:any){
  if(proj?.color)return proj.color
  let h=0;const s=proj?.id||proj?.name||''
  for(let i=0;i<s.length;i++)h=(h*31+s.charCodeAt(i))>>>0
  return TEAM_BUDGET_PALETTE[h%TEAM_BUDGET_PALETTE.length]
}
function teamBudgetRollup(projects:any[],projectRoles:any[],people:any[],roles:any[],monthKeys:string[],items:any[]=[]){
  const totalCostOverWindow=(person:any)=>{
    return monthKeys.reduce((sum,k)=>sum+personMonthCost(person,k,roles),0)
  }
  const claimedCostOverWindow=(row:any,person:any)=>{
    // A project_roles row's $ contribution restricted to the chosen window's months
    const proj=projects.find((p:any)=>p.id===row.project_id)
    if(!proj||(!proj.ongoing&&!proj.start_date))return 0
    const rate=rateOf(person,roles)
    return rowMonthlyCost(row,rate,proj,items,person)
      .filter((m:any)=>monthKeys.includes(m.key))
      .reduce((s:number,m:any)=>s+m.cost,0)
  }
  const teamOut:any={}
  const allTeams=[...new Set([...TEAMS,...people.map((p:any)=>p.team).filter(Boolean)])]
  for(const team of allTeams){
    const teamPeople=people.filter((p:any)=>p.active&&p.team===team)
    const depts=[...new Set(teamPeople.map((p:any)=>p.department).filter(Boolean))]
    const deptOut:any={}
    for(const dept of depts){
      const deptPeople=teamPeople.filter((p:any)=>p.department===dept)
      const deptTotal=deptPeople.reduce((s:number,p:any)=>s+totalCostOverWindow(p),0)
      // Raw claim rows — one per person×project — kept for the drill-down; everything else derives from these.
      const claims:any[]=[]
      for(const person of deptPeople){
        const rows=projectRoles.filter((r:any)=>r.person_id===person.id)
        for(const row of rows){
          const proj=projects.find((p:any)=>p.id===row.project_id)
          if(!proj)continue
          const cost=claimedCostOverWindow(row,person)
          if(cost<=0)continue
          const role=roles.find((r:any)=>r.id===person.role_id)
          const{capex,opex}=splitCapexOpex(cost,role,proj.budget_type)
          claims.push({projectId:proj.id,projectName:proj.name,color:projectColorFor(proj),status:proj.budget_status||'draft',
            personName:person.name,roleName:role?.name||'—',pct:row.allocation_pct,capex,opex,cost:capex+opex})
        }
      }
      const byStatusProj=new Map<string,any>()
      for(const c of claims){
        const cur=byStatusProj.get(c.projectId)||{id:c.projectId,name:c.projectName,color:c.color,status:c.status,capex:0,opex:0}
        cur.capex+=c.capex;cur.opex+=c.opex
        byStatusProj.set(c.projectId,cur)
      }
      const allProjects=[...byStatusProj.values()]
      const approvedProjects=allProjects.filter((p:any)=>p.status==='approved')
      const plannedExtra=allProjects.filter((p:any)=>p.status==='requested'||p.status==='draft')
      const sum=(rows:any[])=>rows.reduce((s,r)=>({capex:s.capex+r.capex,opex:s.opex+r.opex}),{capex:0,opex:0})
      const approvedSum=sum(approvedProjects)
      const plannedSum=sum(allProjects) // approved + requested + draft
      deptOut[dept]={
        deptTotal,claims,
        approvedProjects,approvedSum,
        plannedExtra,plannedSum,
        unallocApproved:Math.max(0,deptTotal-approvedSum.capex-approvedSum.opex),
        unallocPlanned:deptTotal-plannedSum.capex-plannedSum.opex, // can go negative — over-demand
      }
    }
    teamOut[team]={total:Object.values(deptOut).reduce((s:number,d:any)=>s+d.deptTotal,0),depts:deptOut}
  }
  return teamOut
}
function projectActual(project:any,items:any[],itemAssignments:any[],people:any[],roles:any[]){
  const projItems=items.filter(i=>i.parent_project===project.name&&i.start_date&&i.end_date)
  const rows:any[]=[]
  for(const it of projItems){
    const asg=itemAssignments.filter(a=>a.item_id===it.id)
    for(const a of asg){
      const person=people.find((p:any)=>p.id===a.person_id)
      const role=roles.find((r:any)=>r.id===person?.role_id)
      const rate=rateOf(person,roles)
      const hours=a.hours||0
      const cost=hours*rate
      rows.push({item_id:it.id,item_name:it.name,item_start:it.start_date,item_end:it.end_date,person_id:a.person_id,person:person?.name||'(removed)',role_id:role?.id,role:role?.name||'—',rate,hours,cost})
    }
  }
  const byRoleMap=new Map<string,number>()
  rows.forEach(r=>byRoleMap.set(r.role,(byRoleMap.get(r.role)||0)+r.cost))
  return{total:rows.reduce((a,r)=>a+r.cost,0),rows,byRole:[...byRoleMap.entries()].map(([role,cost])=>({role,cost}))}
}
// Spreads a fixed hours figure evenly across an item's working days, then buckets by
// calendar month — for reporting only; the headline cost (hours×rate) never depends on this.
function monthlyHoursCost(totalHours:number,rate:number,itemStart:string,itemEnd:string){
  const totalDays=workingDays(itemStart,itemEnd)
  if(totalDays<=0||!totalHours)return[] as{key:string,cost:number}[]
  const perDay=totalHours/totalDays
  const out:{key:string,cost:number}[]=[]
  for(const sl of monthSlices(itemStart,itemEnd)){
    const days=workingDays(sl.start,sl.end)
    if(days>0)out.push({key:sl.key,cost:perDay*days*rate})
  }
  return out
}
// Plan-vs-actual for one person on one project — the comparison shown while assigning.
function personProjectForecastHours(project:any,personId:any,projectRoles:any[]){
  if(!project?.start_date)return null
  const end=project.end_date||localISO(new Date(Date.now()+180*86400000))
  const days=workingDays(project.start_date,end)
  const rows=projectRoles.filter((r:any)=>r.project_id===project.id&&r.person_id===personId)
  if(!rows.length)return null
  return rows.reduce((sum:number,r:any)=>sum+days*8*(r.allocation_pct/100),0)
}
function personProjectActualHours(project:any,personId:any,items:any[],itemAssignments:any[]){
  const ids=new Set(items.filter((i:any)=>i.parent_project===project.name).map((i:any)=>i.id))
  return itemAssignments.filter((a:any)=>a.person_id===personId&&ids.has(a.item_id)).reduce((s:number,a:any)=>s+(a.hours||0),0)
}
function nextItemId(items){
  const max=items.reduce((m,i)=>{
    const match=/^RTL-(\d+)$/.exec(i.item_id||'')
    return match?Math.max(m,parseInt(match[1],10)):m
  },0)
  return `RTL-${String(max+1).padStart(3,'0')}`
}
function rice(item) {
  if(!item.reach||!item.impact||!item.confidence) return null
  const ew=item.effort==='S'?1:item.effort==='M'?2:item.effort==='L'?3:5
  return ((item.reach*item.impact*item.confidence)/ew).toFixed(2)
}

const sel={background:'#1E3048',color:'#F4F6F8',border:'1px solid #243447',borderRadius:6,padding:'5px 10px',fontSize:12,cursor:'pointer'}
const TH={padding:'8px 12px',color:'#7A8FA6',fontSize:11,fontWeight:700,letterSpacing:1,textAlign:'left' as const,borderBottom:'1px solid #243447',whiteSpace:'nowrap' as const}
const TD={padding:'8px 12px',borderBottom:'1px solid #243447',fontSize:12,verticalAlign:'middle' as const}

// ── PROJECTS TAB ─────────────────────────────────────────────────────────
function ViolationRow({v,project,fmt,d}:{v:any,project:any,fmt:any,d:any}) {
  const [open,setOpen]=useState(false)
  const [editStart,setEditStart]=useState(v.start_date||'')
  const [editEnd,setEditEnd]=useState(v.end_date||'')
  const [saving,setSaving]=useState(false)
  const beforeStart=d(v.start_date)&&d(project.start_date)&&d(v.start_date)<d(project.start_date)
  const afterEnd=d(v.end_date)&&d(project.end_date)&&d(v.end_date)>d(project.end_date)
  const startOk=!d(editStart)||!d(project.start_date)||d(editStart)>=d(project.start_date)
  const endOk=!d(editEnd)||!d(project.end_date)||d(editEnd)<=d(project.end_date)
  async function saveItem(){
    setSaving(true)
    await supabase.from('items').update({start_date:editStart,end_date:editEnd}).eq('id',v.id)
    setSaving(false);setOpen(false)
  }
  return(
    <div style={{marginBottom:8,borderRadius:6,overflow:'hidden',border:'1px solid rgba(192,57,43,0.25)'}}>
      <div onClick={()=>setOpen(o=>!o)}
        style={{display:'flex',alignItems:'center',gap:8,padding:'8px 10px',cursor:'pointer',background:open?'rgba(192,57,43,0.12)':'transparent',fontSize:11,flexWrap:'wrap' as const}}
        onMouseEnter={e=>(e.currentTarget.style.background='rgba(192,57,43,0.1)')}
        onMouseLeave={e=>(e.currentTarget.style.background=open?'rgba(192,57,43,0.12)':'transparent')}>
        <span style={{color:'#7A8FA6',fontFamily:'monospace',flexShrink:0}}>{v.item_id}</span>
        <span style={{color:'#F4F6F8',fontWeight:600,flexShrink:0}}>{v.name}</span>
        <span style={{color:'#E74C3C',flex:1}}>
          {beforeStart&&`starts ${fmt(v.start_date)} — before initiative start`}
          {beforeStart&&afterEnd&&' · '}
          {afterEnd&&`ends ${fmt(v.end_date)} — after initiative end`}
        </span>
        <span style={{color:'#C8973A',fontSize:11,flexShrink:0,fontWeight:600}}>{open?'▲ Close':'✏️ Fix dates'}</span>
      </div>
      {open&&(
        <div style={{padding:'12px 10px',background:'rgba(0,0,0,0.25)',borderTop:'1px solid rgba(192,57,43,0.2)'}}>
          <div style={{fontSize:10,color:'#7A8FA6',marginBottom:10}}>
            Initiative window: <span style={{color:'#C8973A',fontWeight:700}}>{fmt(project.start_date)} → {fmt(project.end_date)}</span>
          </div>
          <div style={{display:'flex',gap:10,alignItems:'flex-end',flexWrap:'wrap' as const}}>
            <div>
              <div style={{fontSize:10,color:'#7A8FA6',marginBottom:3}}>Start Date</div>
              <input type="date" value={editStart} onChange={e=>setEditStart(e.target.value)}
                style={{background:'#1E3048',color:startOk?'#F4F6F8':'#E74C3C',border:`1px solid ${startOk?'#243447':'#E74C3C'}`,borderRadius:6,padding:'5px 8px',fontSize:12}}/>
            </div>
            <div>
              <div style={{fontSize:10,color:'#7A8FA6',marginBottom:3}}>End Date</div>
              <input type="date" value={editEnd} onChange={e=>setEditEnd(e.target.value)}
                style={{background:'#1E3048',color:endOk?'#F4F6F8':'#E74C3C',border:`1px solid ${endOk?'#243447':'#E74C3C'}`,borderRadius:6,padding:'5px 8px',fontSize:12}}/>
            </div>
            <button onClick={saveItem} disabled={saving}
              style={{background:'#C8973A',color:'#0D1B2A',border:'none',borderRadius:6,padding:'6px 14px',fontWeight:700,cursor:'pointer',fontSize:12,opacity:saving?0.7:1}}>
              {saving?'Saving...':'Save'}
            </button>
            <button onClick={()=>setOpen(false)}
              style={{background:'#1E3048',color:'#F4F6F8',border:'1px solid #243447',borderRadius:6,padding:'6px 10px',fontSize:11,cursor:'pointer'}}>
              Cancel
            </button>
          </div>
          <div style={{marginTop:8,fontSize:10}}>
            {!startOk&&<div style={{color:'#E74C3C'}}>⚠️ Start still before initiative start ({fmt(project.start_date)})</div>}
            {!endOk&&<div style={{color:'#E74C3C'}}>⚠️ End still after initiative end ({fmt(project.end_date)})</div>}
            {startOk&&endOk&&editStart&&editEnd&&<div style={{color:'#27AE60'}}>✓ Dates are within the initiative window</div>}
          </div>
        </div>
      )}
    </div>
  )
}
function AssignPicker({available,onAdd}:any){
  const[pid,setPid]=useState('')
  const[days,setDays]=useState('1')
  return(
    <div style={{display:'flex',gap:5}}>
      <select value={pid} onChange={e=>setPid(e.target.value)} style={{flex:1,minWidth:0,background:'#0D1B2A',border:'1px dashed #243447',borderRadius:5,color:'#7A8FA6',fontSize:10,padding:'4px 6px'}}>
        <option value="">+ Assign person…</option>
        {available.map((p:any)=><option key={p.id} value={p.id}>{p.name}</option>)}
      </select>
      <input type="number" step="0.5" value={days} onChange={e=>setDays(e.target.value)} title="Days" style={{width:52,background:'#0D1B2A',border:'1px dashed #243447',borderRadius:5,color:'#F4F6F8',fontSize:10,padding:'4px 4px'}}/>
      <span style={{color:'#7A8FA6',fontSize:9,alignSelf:'center'}}>d</span>
      <button onClick={()=>{if(pid){onAdd(pid,parseFloat(days)||0);setPid('');setDays('1')}}} disabled={!pid} style={{background:'#5DADE2',border:'none',borderRadius:5,color:'#0D1B2A',fontSize:10,fontWeight:700,padding:'4px 10px',cursor:'pointer',opacity:pid?1:0.5}}>+</button>
    </div>
  )
}
// Planned or proposed: a proposed initiative is an idea not yet agreed. Shown as a dashed orange bar
// on the roadmap and labelled PROPOSED in the decks.
const PROPOSED_C='#E07B2A'
const isProposed=(p:any)=>p?.planning_state==='proposed'
function PlanStateToggle({p,onChange,size=10}:{p:any,onChange:(fields:any)=>void,size?:number}){
  const cur=isProposed(p)?'proposed':'planned'
  return(
    <span style={{display:'inline-flex',gap:0,flexShrink:0}} title="Planned: agreed and on the plan. Proposed: an idea not yet agreed (dashed orange on the roadmap, labelled PROPOSED in the decks).">
      {([['planned','Planned'],['proposed','Proposed']] as const).map(([k,label],i)=>{
        const on=cur===k,c=k==='proposed'?PROPOSED_C:'#27AE60'
        return <button key={k} onClick={()=>{if(!on)onChange({planning_state:k,...(p.planning_state==='bau'?{work_type:'sustain'}:{})})}}
          style={{background:on?`${c}2E`:'transparent',color:on?c:'#7A8FA6',border:`1px ${k==='proposed'&&on?'dashed':'solid'} ${on?c:'#243447'}`,borderRadius:i===0?'4px 0 0 4px':'0 4px 4px 0',marginLeft:i?-1:0,padding:'3px 8px',fontSize:size,fontWeight:700,cursor:on?'default':'pointer'}}>{label}</button>
      })}
    </span>)
}

function ProjectDetail({project,items,setItems,projects,setProjects,milestones,setMilestones,tasks,setTasks,onClose,d,fmt,ccrs=[],ccrItems=[],roles=[],people=[],projectRoles=[],setProjectRoles,itemAssignments=[],setItemAssignments,sprints=[],epics=[],setEpics,releases=[]}:any) {
  async function updProjectField(fields:any){
    setProjects((prev:any[])=>prev.map(p=>p.id===project.id?{...p,...fields}:p))
    await supabase.from('projects').update(fields).eq('id',project.id)
  }
  // Changing a project's size should carry existing roster rows along — but only ones still
  // sitting at the OLD default. A row someone deliberately typed a custom % into is a real
  // choice, not a placeholder, so it's left alone.
  async function changeEffort(newEffort:string){
    const oldDefault=EFFORT_ALLOC[project.effort]??0
    const newDefault=EFFORT_ALLOC[newEffort]??0
    const toUpdate=projectRoles.filter((r:any)=>r.project_id===project.id&&r.allocation_pct===oldDefault&&r.allocation_pct!==newDefault)
    await updProjectField({effort:newEffort||null})
    if(toUpdate.length){
      setProjectRoles((prev:any[])=>prev.map((r:any)=>toUpdate.some((t:any)=>t.id===r.id)?{...r,allocation_pct:newDefault}:r))
      await supabase.from('project_roles').update({allocation_pct:newDefault}).in('id',toUpdate.map((r:any)=>r.id))
    }
  }
  const [pdCcrExp,setPdCcrExp]=useState<any>({})
  const [pdAsgOpen,setPdAsgOpen]=useState<any>({}) // item.id -> assignment editor open
  // Allocation % auto-defaults from the project's effort size (S=25/M=50/L=75/XL=100) — still
  // freely editable per row, this just kills the "type a number from thin air" step for the common case.
  const effortDefault=String(EFFORT_ALLOC[project.effort]??0)
  const [prTeam,setPrTeam]=useState('');const [prPerson,setPrPerson]=useState('');const [prRole,setPrRole]=useState('');const [prHead,setPrHead]=useState('1');const [prAlloc,setPrAlloc]=useState(effortDefault)
  useEffect(()=>{setPrAlloc(effortDefault)},[project.effort])
  async function addProjectRole(){
    // Named path: a specific roster person (their role/rate come with them — real capacity)
    if(prPerson){
      const person=people.find((p:any)=>p.id===prPerson)
      const{data,error}=await supabase.from('project_roles').insert({project_id:project.id,role_id:person?.role_id||null,person_id:prPerson,headcount:1,allocation_pct:parseFloat(prAlloc)||100}).select().single()
      if(error){alert('Failed to add: '+error.message);return}
      if(data){setProjectRoles((prev:any[])=>[...prev,data]);setPrTeam('');setPrPerson('');setPrAlloc(effortDefault)}
      return
    }
    // Generic path: role-only placeholder for early-stage forecasting before staffing is known
    if(!prRole)return
    const{data,error}=await supabase.from('project_roles').insert({project_id:project.id,role_id:prRole,person_id:null,headcount:parseFloat(prHead)||1,allocation_pct:parseFloat(prAlloc)||100}).select().single()
    if(error){alert('Failed to add role: '+error.message);return}
    if(data){setProjectRoles((prev:any[])=>[...prev,data]);setPrRole('');setPrHead('1');setPrAlloc(effortDefault)}
  }
  async function updProjectRole(id:any,fields:any){
    setProjectRoles((prev:any[])=>prev.map(r=>r.id===id?{...r,...fields}:r))
    await supabase.from('project_roles').update(fields).eq('id',id)
  }
  async function removeProjectRole(id:any){
    setProjectRoles((prev:any[])=>prev.filter(r=>r.id!==id))
    await supabase.from('project_roles').delete().eq('id',id)
  }
  // Same resync as Sprints — editing an assignment from the Project side must shrink/grow
  // the item's real end date identically, since it's the same underlying record either way.
  async function resyncItemDates(itemId:any,nextAssignments:any[]){
    const item=items.find((it:any)=>it.id===itemId)
    if(!item?.sprint_id)return
    const sprint=sprints.find((s:any)=>s.id===item.sprint_id)
    if(!sprint)return
    const forItem=nextAssignments.filter((a:any)=>a.item_id===itemId)
    const newEnd=computeItemEndFromAssignments(sprint.start_date,sprint.end_date,forItem)
    // Re-anchor start_date to the sprint's real start too, not just end_date — a Roadmap
    // drag (or any other direct date edit) can move start_date on its own without going
    // through sprint placement, which silently breaks the date math from here on since
    // end_date gets computed relative to whatever start_date now says, not the sprint's
    // actual start. Pinning both every time this runs closes that drift for good.
    if(newEnd===item.end_date&&item.start_date===sprint.start_date)return
    setItems((prev:any[])=>prev.map((it:any)=>it.id===itemId?{...it,start_date:sprint.start_date,end_date:newEnd}:it))
    await supabase.from('items').update({start_date:sprint.start_date,end_date:newEnd}).eq('id',itemId)
  }
  async function addAssignment(itemId:any,personId:any,days:number){
    if(!personId)return
    const{data,error}=await supabase.from('item_assignments').insert({item_id:itemId,person_id:personId,hours:days*8}).select().single()
    if(error){alert('Failed to assign: '+error.message);return}
    if(data){
      const next=[...itemAssignments,data]
      setItemAssignments(next)
      await resyncItemDates(itemId,next)
    }
  }
  async function updAssignment(id:any,itemId:any,fields:any){
    const next=itemAssignments.map((a:any)=>a.id===id?{...a,...fields}:a)
    setItemAssignments(next)
    await supabase.from('item_assignments').update(fields).eq('id',id)
    await resyncItemDates(itemId,next)
  }
  async function removeAssignment(id:any,itemId:any){
    const next=itemAssignments.filter((a:any)=>a.id!==id)
    setItemAssignments(next)
    await supabase.from('item_assignments').delete().eq('id',id)
    await resyncItemDates(itemId,next)
  }
  const mobileP=useIsMobile()
  const [pdTitle,setPdTitle]=useState('')
  const [pdDate,setPdDate]=useState('')
  // Commit-with-dates: for ∞/undated projects, ask for item dates inline instead of refusing
  const [cmtId,setCmtId]=useState<any>(null)
  const [cmtStart,setCmtStart]=useState('')
  const [cmtEnd,setCmtEnd]=useState('')
  function startCommit(item:any){
    const today=new Date();const iso=(d:Date)=>`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`
    const plus30=new Date(+today+30*86400000)
    setCmtStart(project.start_date&&project.start_date>iso(today)?project.start_date:iso(today))
    setCmtEnd(iso(plus30))
    setCmtId(item.id)
  }
  async function confirmCommit(){
    if(!cmtId||!cmtStart||!cmtEnd)return
    if(cmtEnd<cmtStart){alert('End date is before start date.');return}
    const updates={start_date:cmtStart,end_date:cmtEnd}
    setItems(items.map(i=>i.id===cmtId?{...i,...updates}:i))
    setCmtId(null)
    await supabase.from('items').update(updates).eq('id',cmtId)
  }
  async function submitPdTask(){
    if(!pdTitle.trim())return
    const ok=await addProjectTask(setTasks,project.id,pdTitle,pdDate||null,spaceOf(project))
    if(ok){setPdTitle('');setPdDate('')}
  }
  const [addingItem,setAddingItem]=useState(false)
  const [savingItem,setSavingItem]=useState(false)
  const [newItem,setNewItem]=useState({name:'',priority:'P3',swimlane:'POS',effort:'M',status:'Backlog',request_type:'Enhancement',region:'',vendor:'Deckers',description:''})
  const [addingMilestone,setAddingMilestone]=useState(false)
  const [savingMilestone,setSavingMilestone]=useState(false)
  const [milestoneForm,setMilestoneForm]=useState({name:'',date:'',type:'Milestone',color:'#C8973A',notes:'',completed:false})
  const COLORS=['#C0392B','#D4820A','#2E86AB','#27AE60','#8E44AD','#E74C3C','#C8973A','#1ABC9C','#2C3E50','#E67E22']
  const swimlaneOpts=[...new Set([...SWIMLANES,...items.map(i=>i.swimlane).filter(Boolean)])]

  const projectItems=items.filter(i=>i.parent_project===project.name).sort((a,b)=>{
    const pa=PRIORITY_ORDER[a.priority]??4,pb=PRIORITY_ORDER[b.priority]??4
    if(pa!==pb) return pa-pb
    if(a.start_date&&b.start_date) return new Date(a.start_date).getTime()-new Date(b.start_date).getTime()
    if(a.start_date) return -1
    if(b.start_date) return 1
    return 0
  })
  // Any closed status (Done, Will Not Implement, …) goes under Done, not the active lists
  const doneItems=projectItems.filter(i=>isClosed(i))
  const withDates=projectItems.filter(i=>!isClosed(i)&&i.start_date&&i.end_date)
  const noDates=projectItems.filter(i=>!isClosed(i)&&(!i.start_date||!i.end_date))
  const projectMilestones=milestones.filter(m=>m.project_id===project.id).sort((a,b)=>new Date(a.date).getTime()-new Date(b.date).getTime())
  const ragColor=RAG_COLORS[project.rag]||'#27AE60'

  async function saveNewItem(){
    if(!newItem.name.trim()) return
    setSavingItem(true)
    const iid=nextItemId(items)
    const{data,error}=await supabase.from('items').insert({
      item_id:iid,name:newItem.name,description:newItem.description,
      priority:newItem.priority,swimlane:newItem.swimlane,team:project.team,
      effort:newItem.effort,status:newItem.status,request_type:newItem.request_type,
      region:newItem.region,vendor:newItem.vendor,parent_project:project.name,
      flagged:false,sort_order:items.length,space:spaceOf(project),
    }).select().single()
    if(error){alert('Failed to add item: '+error.message);setSavingItem(false);return}
    if(data) setItems([...items,data])
    setSavingItem(false);setAddingItem(false)
    setNewItem({name:'',priority:'P3',swimlane:'POS',effort:'M',status:'Backlog',request_type:'Enhancement',region:'',vendor:'Deckers',description:''})
  }
  async function saveMilestone(){
    if(!milestoneForm.name.trim()||!milestoneForm.date) return
    setSavingMilestone(true)
    const{data}=await supabase.from('milestones').insert({
      ...milestoneForm,project_id:project.id,
      sort_order:projectMilestones.length,space:spaceOf(project),
    }).select().single()
    if(data) setMilestones([...milestones,data])
    setSavingMilestone(false);setAddingMilestone(false)
    setMilestoneForm({name:'',date:'',type:'Milestone',color:'#C8973A',notes:'',completed:false})
  }

  async function toggleMilestone(m){
    const v=!m.completed
    setMilestones(milestones.map(ms=>ms.id===m.id?{...ms,completed:v}:ms))
    await supabase.from('milestones').update({completed:v}).eq('id',m.id)
  }

  async function deleteMilestone(id){
    if(!confirm('Delete this milestone?')) return
    setMilestones(milestones.filter(m=>m.id!==id))
    await supabase.from('milestones').delete().eq('id',id)
  }

  const [editMsId,setEditMsId]=useState<any>(null)
  const [editMs,setEditMs]=useState<any>({name:'',date:'',type:'Milestone',notes:''})
  async function saveEditMs(){
    if(!editMsId||!editMs.name.trim()||!editMs.date)return
    const upd={name:editMs.name.trim(),date:editMs.date,type:editMs.type,notes:editMs.notes||null}
    setMilestones(milestones.map(m=>m.id===editMsId?{...m,...upd}:m))
    setEditMsId(null)
    const{error}=await supabase.from('milestones').update(upd).eq('id',editMsId)
    if(error)alert('Failed to save milestone: '+error.message)
  }

  return(
    <div style={{width:mobileP?'100%':440,flexShrink:mobileP?1:0,...(mobileP?{flex:1,minWidth:0}:{}),background:'#0D1B2A',display:'flex',flexDirection:'column',overflow:'hidden',borderLeft:mobileP?'none':'1px solid #243447'}}>

      {/* Header */}
      <div style={{padding:'14px 16px',borderBottom:'1px solid #243447',background:'#162436',display:'flex',alignItems:'center',gap:10,flexShrink:0}}>
        <div style={{width:12,height:12,borderRadius:2,background:project.color||'#2E86AB',flexShrink:0}}/>
        <div style={{flex:1,minWidth:0}}>
          <div style={{fontSize:14,fontWeight:700,color:'#F4F6F8',overflow:'hidden',whiteSpace:'nowrap' as const,textOverflow:'ellipsis'}}>{project.name}</div>
          <div style={{fontSize:11,color:'#7A8FA6',marginTop:1,display:'flex',alignItems:'center',gap:8}}>{projectItems.length} items · {projectMilestones.length} milestones
            <IntakeBubble x={project} apply={(f:any)=>setProjects((p:any[])=>p.map((r:any)=>r.id===project.id?{...r,...f}:r))}/>
            <JiraChip kind="project" x={project} add apply={(f:any)=>setProjects((p:any[])=>p.map((r:any)=>r.id===project.id?{...r,...f}:r))}/><JiraChip link="jpd" kind="project" x={project} add apply={(f:any)=>setProjects((p:any[])=>p.map((r:any)=>r.id===project.id?{...r,...f}:r))}/></div>
          <div style={{marginTop:4}}><TagEditor value={project.tags||[]} onChange={v=>setProjectTags(setProjects,project,v)} size={10} max={8} placeholder="+ Tag"/></div>
        </div>
        <span style={{color:ragColor,fontSize:14}}>{project.rag==='Green'?'🟢':project.rag==='Amber'?'🟡':project.rag==='Red'?'🔴':'⚪'}</span>
        <button onClick={onClose} style={{background:'none',border:'none',cursor:'pointer',fontSize:20,color:'#7A8FA6',padding:'0 4px'}}>×</button>
      </div>

      <div style={{flex:1,overflowY:'auto'}}>

        {/* Change requests for this project */}
        {spaceOf(project)==='work'&&(()=>{
          const projCcrs=(ccrs as any[]).filter((c:any)=>c.project_id===project.id)
          if(!projCcrs.length)return null
          const stClr=(st:string)=>st==='To Create'?'#E8B95A':st==='Opened'?'#5DADE2':st==='Approved'?'#27AE60':st==='Rejected'?'#E74C3C':'#7A8FA6'
          return(
            <div style={{padding:'14px 16px',borderBottom:'1px solid #243447'}}>
              <div style={{fontSize:12,fontWeight:700,color:'#5DADE2',letterSpacing:1,marginBottom:8}}>📋 CHANGE REQUESTS ({projCcrs.length})</div>
              {projCcrs.map((c:any)=>{
                const linked=(ccrItems as any[]).filter((l:any)=>l.ccr_id===c.id).map((l:any)=>items.find((x:any)=>x.id===l.item_id)).filter(Boolean)
                const exp=pdCcrExp[c.id]
                return(
                  <div key={c.id} style={{marginBottom:6}}>
                    <div onClick={()=>setPdCcrExp((e:any)=>({...e,[c.id]:!e[c.id]}))} style={{display:'flex',alignItems:'center',gap:7,cursor:'pointer'}}>
                      <span style={{fontSize:9,color:'#7A8FA6'}}>{exp?'▾':'▸'}</span>
                      <span style={{fontSize:11,fontWeight:700,color:'#F4F6F8',flex:1,overflow:'hidden',whiteSpace:'nowrap' as const,textOverflow:'ellipsis'}}>{c.title}</span>
                      {c.ccr_number&&<span onClick={e=>{e.stopPropagation();navigator.clipboard.writeText(c.ccr_number)}} title="Click to copy" style={{fontSize:9,fontFamily:'monospace',color:'#5DADE2',border:'1px solid #24445E',borderRadius:3,padding:'0 4px',cursor:'copy',flexShrink:0}}>{c.ccr_number}</span>}
                      <span style={{fontSize:9,fontWeight:700,color:stClr(c.status),flexShrink:0}}>{c.status.toUpperCase()}</span>
                    </div>
                    {exp&&(
                      <div style={{margin:'4px 0 0 20px'}}>
                        {linked.length===0&&<div style={{fontSize:10,color:'#7A8FA6',fontStyle:'italic'}}>No items attached</div>}
                        {linked.map((it:any)=>(
                          <div key={it.id} style={{display:'flex',alignItems:'center',gap:6,fontSize:10,padding:'1px 0'}}>
                            <span style={{fontFamily:'monospace',color:'#7A8FA6'}}>{it.item_id}</span>
                            <span style={{color:'#C8C8D4',flex:1,overflow:'hidden',whiteSpace:'nowrap' as const,textOverflow:'ellipsis'}}>{rt(it.request_type)} {it.name}</span>
                            <span style={{fontSize:8,fontWeight:700,color:sc(it.status),flexShrink:0}}>{it.status}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          )
        })()}

        {/* Budget */}
        {spaceOf(project)==='work'&&(()=>{
          const fc=projectForecast(project,projectRoles,roles,items,people)
          const ac=projectActual(project,items,itemAssignments,people,roles)
          const projRoleRows=projectRoles.filter((r:any)=>r.project_id===project.id)
          const bStatus=project.budget_status||'draft'
          const bType=project.budget_type||'build'
          // CapEx/OpEx split of the forecast — respects budget type per-row via each row's role
          let fcCapex=0,fcOpex=0
          fc.byRole.forEach((b:any)=>{const role=roles.find((r:any)=>r.id===b.role_id);const sp=splitCapexOpex(b.cost,role,bType);fcCapex+=sp.capex;fcOpex+=sp.opex})
          const stClr=(s:string)=>s==='approved'?'#27AE60':s==='requested'?'#5DADE2':s==='rejected'?'#E74C3C':'#7A8FA6'
          return(
            <div style={{padding:'14px 16px',borderBottom:'1px solid #243447'}}>
              <div style={{display:'flex',alignItems:'center',gap:8,marginBottom:8}}>
                <span style={{fontSize:12,fontWeight:700,color:'#27AE60',letterSpacing:1}}>$ BUDGET</span>
                <div style={{display:'flex',gap:3,marginLeft:8}}>
                  {[['build','🔨 Build'],['support','🛠 Support']].map(([k,label])=>(
                    <button key={k} onClick={()=>updProjectField({budget_type:k})} title={k==='support'?'Nothing capitalized here — everyone bills 100% OpEx':'Role-based CapEx/OpEx split applies'}
                      style={{background:bType===k?'#1E3048':'transparent',color:bType===k?'#F4F6F8':'#7A8FA6',border:'1px solid '+(bType===k?'#3A4A5E':'#243447'),borderRadius:5,padding:'2px 8px',fontSize:9,fontWeight:700,cursor:'pointer'}}>{label}</button>
                  ))}
                </div>
                <div style={{display:'flex',gap:3}} title="Work type: New, Sustain (tech debt, stabilization & enhancements) or SaaS deliverable">
                  {[['new','✦ New'],['sustain','⟳ Sustain'],['saas','☁ SaaS']].map(([k,label])=>{
                    const on=workTypeOfProject(project)===k
                    return <button key={k} onClick={()=>updProjectField({work_type:k,...(project.planning_state==='bau'?{planning_state:'planned'}:{})})}
                      style={{background:on?(k==='new'?'#1E3048':(WT_COLOR as any)[k].bg):'transparent',color:on?'#F4F6F8':'#7A8FA6',border:'1px solid '+(on?'#3A4A5E':'#243447'),borderRadius:5,padding:'2px 8px',fontSize:9,fontWeight:700,cursor:'pointer'}}>{label}</button>
                  })}
                </div>
                <PlanStateToggle p={project} size={9} onChange={updProjectField}/>
                <select value={project.effort||''} onChange={e=>changeEffort(e.target.value)} title="Effort — sets the default allocation % for roster rows below. Changing it also updates any existing row still at the old default."
                  style={{background:project.effort?'#1E3048':'rgba(231,76,60,0.12)',border:'1px solid '+(project.effort?'#3A4A5E':'#E74C3C'),borderRadius:5,color:'#F4F6F8',fontSize:9,fontWeight:700,padding:'2px 6px',cursor:'pointer'}}>
                  <option value="">Effort not set — 0%</option>
                  {EFFORTS.map(e=><option key={e} value={e}>{e} ({EFFORT_ALLOC[e]}%)</option>)}
                </select>
                <span title="The monthly release this initiative goes live in"><ReleaseSelect value={project.release_month} releases={releases} onChange={(v:any)=>updProjectField({release_month:v})}
                  style={{background:'#1E3048',border:'1px solid #3A4A5E',borderRadius:5,color:project.release_month?'#5DADE2':'#7A8FA6',fontSize:9,fontWeight:700,padding:'2px 6px',cursor:'pointer',maxWidth:150}}/></span>
                <span style={{marginLeft:'auto',fontSize:9,fontWeight:700,color:stClr(bStatus),border:'1px solid '+stClr(bStatus),borderRadius:8,padding:'1px 8px'}}>{bStatus.toUpperCase()}</span>
              </div>
              <div style={{display:'flex',gap:6,marginBottom:10}}>
                {bStatus==='draft'&&<button onClick={()=>updProjectField({budget_status:'requested'})} style={{background:'#5DADE2',border:'none',borderRadius:5,color:'#0D1B2A',fontSize:10,fontWeight:700,padding:'4px 10px',cursor:'pointer'}}>Submit for Approval</button>}
                {bStatus==='requested'&&<>
                  <button onClick={()=>updProjectField({budget_status:'approved'})} style={{background:'#27AE60',border:'none',borderRadius:5,color:'#fff',fontSize:10,fontWeight:700,padding:'4px 10px',cursor:'pointer'}}>Approve</button>
                  <button onClick={()=>updProjectField({budget_status:'rejected'})} style={{background:'#E74C3C',border:'none',borderRadius:5,color:'#fff',fontSize:10,fontWeight:700,padding:'4px 10px',cursor:'pointer'}}>Reject</button>
                </>}
                {bStatus==='rejected'&&<button onClick={()=>updProjectField({budget_status:'draft'})} style={{background:'none',border:'1px solid #243447',borderRadius:5,color:'#7A8FA6',fontSize:10,padding:'4px 8px',cursor:'pointer'}}>Revise & Resubmit</button>}
                {bStatus==='approved'&&<button onClick={()=>updProjectField({budget_status:'draft'})} style={{background:'none',border:'1px solid #243447',borderRadius:5,color:'#7A8FA6',fontSize:10,padding:'4px 8px',cursor:'pointer'}}>Withdraw</button>}
              </div>
              {fc.unset?(
                <div style={{fontSize:10,color:'#7A8FA6',fontStyle:'italic',marginBottom:8}}>Set initiative start/end dates to forecast a budget.</div>
              ):(
                <>
                <div style={{display:'flex',gap:16,fontSize:11,marginBottom:4}}>
                  <span style={{color:'#7A8FA6'}}>Forecast: <b style={{color:'#5DADE2'}}>{fmtUSD(fc.total)}</b></span>
                  <span style={{color:'#7A8FA6'}}>Actual: <b style={{color:ac.total>fc.total?'#E74C3C':'#27AE60'}}>{fmtUSD(ac.total)}</b></span>
                </div>
                <div style={{fontSize:10,color:'#7A8FA6',marginBottom:10}}>CapEx <b style={{color:'#F4F6F8'}}>{fmtUSD(fcCapex)}</b> / OpEx <b style={{color:'#F4F6F8'}}>{fmtUSD(fcOpex)}</b>{bStatus!=='approved'&&<span style={{fontStyle:'italic'}}> — won't count against the quarterly budget until approved</span>}</div>
                </>
              )}
              {projRoleRows.map((r:any)=>{
                const role=roles.find((x:any)=>x.id===r.role_id)
                const person=r.person_id?people.find((p:any)=>p.id===r.person_id):null
                return(
                  <div key={r.id} style={{display:'flex',alignItems:'center',gap:6,fontSize:10,marginBottom:5}}>
                    <span style={{color:'#F4F6F8',flex:1}}>
                      {person?<>{person.name} <span style={{color:'#7A8FA6'}}>· {role?.name||'—'}{person.team?' · '+person.team:''}</span></>
                        :<>{role?.name||'(role removed)'} <span style={{color:'#7A8FA6',fontStyle:'italic'}}>· unassigned</span></>}
                    </span>
                    {!person&&<>
                      <input type="number" value={r.headcount} onChange={e=>updProjectRole(r.id,{headcount:parseFloat(e.target.value)||1})} style={{width:38,background:'#0D1B2A',border:'1px solid #243447',borderRadius:4,color:'#F4F6F8',padding:'2px 4px',fontSize:10}}/>
                      <span style={{color:'#7A8FA6'}}>×</span>
                    </>}
                    <input type="number" value={r.allocation_pct} onChange={e=>updProjectRole(r.id,{allocation_pct:parseFloat(e.target.value)||0})} style={{width:44,background:'#0D1B2A',border:'1px solid #243447',borderRadius:4,color:'#F4F6F8',padding:'2px 4px',fontSize:10}}/>
                    <span style={{color:'#7A8FA6'}}>%</span>
                    <button onClick={()=>removeProjectRole(r.id)} style={{background:'none',border:'none',color:'#3A4A5E',fontSize:11,cursor:'pointer'}}>✕</button>
                  </div>
                )
              })}
              <div style={{display:'flex',gap:5,marginTop:6,flexWrap:'wrap' as const}}>
                <select value={prTeam} onChange={e=>{setPrTeam(e.target.value);setPrPerson('');setPrRole('')}} style={{background:'#0D1B2A',border:'1px dashed #243447',borderRadius:5,color:'#7A8FA6',fontSize:10,padding:'4px 6px'}}>
                  <option value="">Team…</option>
                  {[...new Set([...TEAMS,...people.map((p:any)=>p.team).filter(Boolean)])].map(t=><option key={t} value={t}>{t}</option>)}
                </select>
                <select value={prPerson} onChange={e=>setPrPerson(e.target.value)} disabled={!prTeam}
                  style={{flex:1,minWidth:120,background:'#0D1B2A',border:'1px dashed #243447',borderRadius:5,color:'#7A8FA6',fontSize:10,padding:'4px 6px',opacity:prTeam?1:0.5}}>
                  <option value="">+ Named person on {prTeam||'…'}</option>
                  {people.filter((p:any)=>p.active&&p.team===prTeam).map((p:any)=><option key={p.id} value={p.id}>{p.name} ({roles.find((r:any)=>r.id===p.role_id)?.name||'no role'})</option>)}
                </select>
                <span style={{color:'#7A8FA6',fontSize:9,alignSelf:'center'}}>or</span>
                <select value={prRole} onChange={e=>{setPrRole(e.target.value);setPrPerson('')}} style={{background:'#0D1B2A',border:'1px dashed #243447',borderRadius:5,color:'#7A8FA6',fontSize:10,padding:'4px 6px'}}>
                  <option value="">Generic role (unassigned)…</option>
                  {roles.map((r:any)=><option key={r.id} value={r.id}>{r.name}</option>)}
                </select>
                {!prPerson&&<input type="number" value={prHead} onChange={e=>setPrHead(e.target.value)} title="Headcount" style={{width:38,background:'#0D1B2A',border:'1px dashed #243447',borderRadius:5,color:'#F4F6F8',fontSize:10,padding:'4px 4px'}}/>}
                <input type="number" value={prAlloc} onChange={e=>setPrAlloc(e.target.value)} title={`Allocation % — defaulted from this initiative's Effort (${project.effort||'not set'})`} style={{width:44,background:'#0D1B2A',border:'1px dashed #243447',borderRadius:5,color:'#F4F6F8',fontSize:10,padding:'4px 4px'}}/>
                <button onClick={addProjectRole} disabled={!prPerson&&!prRole} style={{background:'#27AE60',border:'none',borderRadius:5,color:'#fff',fontSize:10,fontWeight:700,padding:'4px 9px',cursor:'pointer',opacity:(prPerson||prRole)?1:0.5}}>+</button>
              </div>
            </div>
          )
        })()}

        {/* Milestones */}
        <div style={{padding:'14px 16px',borderBottom:'1px solid #243447'}}>
          <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',marginBottom:10}}>
            <div style={{fontSize:12,fontWeight:700,color:'#C8973A',letterSpacing:1}}>🏁 MILESTONES</div>
            <button onClick={()=>setAddingMilestone(a=>!a)}
              style={{background:addingMilestone?'#1E3048':'#C8973A',color:addingMilestone?'#C8973A':'#0D1B2A',border:addingMilestone?'1px solid #C8973A':'none',borderRadius:5,padding:'3px 10px',fontSize:11,fontWeight:700,cursor:'pointer'}}>
              {addingMilestone?'Cancel':'+ Add'}
            </button>
          </div>

          {addingMilestone&&(
            <div style={{background:'#162436',border:'1px solid #243447',borderRadius:8,padding:14,marginBottom:12}}>
              <div style={{display:'flex',flexDirection:'column',gap:10}}>
                <div>
                  <div style={{fontSize:10,color:'#7A8FA6',marginBottom:3}}>Name *</div>
                  <input value={milestoneForm.name} onChange={e=>setMilestoneForm(p=>({...p,name:e.target.value}))} placeholder="e.g. Go-Live"
                    style={{width:'100%',background:'#1E3048',color:'#F4F6F8',border:'1px solid #243447',borderRadius:5,padding:'6px 8px',fontSize:12,boxSizing:'border-box' as const}}/>
                </div>
                <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:8}}>
                  <div>
                    <div style={{fontSize:10,color:'#7A8FA6',marginBottom:3}}>Date *</div>
                    <input type="date" value={milestoneForm.date} onChange={e=>setMilestoneForm(p=>({...p,date:e.target.value}))}
                      style={{width:'100%',background:'#1E3048',color:'#F4F6F8',border:'1px solid #243447',borderRadius:5,padding:'6px 8px',fontSize:12,boxSizing:'border-box' as const}}/>
                  </div>
                  <div>
                    <div style={{fontSize:10,color:'#7A8FA6',marginBottom:3}}>Type</div>
                    <MilestoneTypeSelect value={milestoneForm.type} onChange={v=>setMilestoneForm(p=>({...p,type:v}))}
                      style={{width:'100%',background:'#1E3048',color:'#F4F6F8',border:'1px solid #243447',borderRadius:5,padding:'5px 6px',fontSize:12}}/>
                  </div>
                </div>
                <div>
                  <div style={{fontSize:10,color:'#7A8FA6',marginBottom:5}}>Color</div>
                  <div style={{display:'flex',gap:6,flexWrap:'wrap' as const}}>
                    {COLORS.map(c=><div key={c} onClick={()=>setMilestoneForm(p=>({...p,color:c}))} style={{width:22,height:22,borderRadius:4,background:c,cursor:'pointer',border:milestoneForm.color===c?'2px solid #F4F6F8':'2px solid transparent'}}/>)}
                  </div>
                </div>
                <div>
                  <div style={{fontSize:10,color:'#7A8FA6',marginBottom:3}}>Notes</div>
                  <input value={milestoneForm.notes} onChange={e=>setMilestoneForm(p=>({...p,notes:e.target.value}))} placeholder="Optional..."
                    style={{width:'100%',background:'#1E3048',color:'#F4F6F8',border:'1px solid #243447',borderRadius:5,padding:'6px 8px',fontSize:12,boxSizing:'border-box' as const}}/>
                </div>
              </div>
              <div style={{display:'flex',gap:6,justifyContent:'flex-end',marginTop:10}}>
                <button onClick={()=>setAddingMilestone(false)} style={{...sel,fontSize:11,padding:'4px 10px'}}>Cancel</button>
                <button onClick={saveMilestone} disabled={savingMilestone||!milestoneForm.name.trim()||!milestoneForm.date}
                  style={{background:'#C8973A',color:'#0D1B2A',border:'none',borderRadius:5,padding:'4px 14px',fontWeight:700,cursor:'pointer',fontSize:11,opacity:savingMilestone?0.7:1}}>
                  {savingMilestone?'Saving...':'Save'}
                </button>
              </div>
            </div>
          )}

          {projectMilestones.length===0&&!addingMilestone&&(
            <div style={{fontSize:11,color:'#7A8FA6',fontStyle:'italic',textAlign:'center' as const,padding:'10px 0'}}>No milestones yet</div>
          )}

          {projectMilestones.map(m=>{
            const isPast=d(m.date)&&d(m.date)<new Date()
            const daysAway=d(m.date)?Math.round((d(m.date).getTime()-new Date().getTime())/(1000*60*60*24)):null
            return(
              <div key={m.id} style={{display:'flex',alignItems:'flex-start',gap:8,padding:'8px 10px',background:m.completed?'rgba(39,174,96,0.05)':'#162436',borderRadius:6,marginBottom:5,borderTop:`1px solid ${m.completed?'rgba(39,174,96,0.2)':'#243447'}`,borderRight:`1px solid ${m.completed?'rgba(39,174,96,0.2)':'#243447'}`,borderBottom:`1px solid ${m.completed?'rgba(39,174,96,0.2)':'#243447'}`,borderLeft:`3px solid ${m.color||'#C8973A'}`}}>
                <button onClick={()=>toggleMilestone(m)}
                  style={{width:16,height:16,borderRadius:3,border:`2px solid ${m.color||'#C8973A'}`,background:m.completed?m.color||'#C8973A':'transparent',cursor:'pointer',flexShrink:0,marginTop:2,display:'flex',alignItems:'center',justifyContent:'center',fontSize:10,color:'#fff'}}>
                  {m.completed&&'✓'}
                </button>
                {editMsId===m.id?(
                  <div style={{flex:1,minWidth:0}} onClick={e=>e.stopPropagation()}>
                    <div style={{display:'flex',gap:6,marginBottom:6}}>
                      <input value={editMs.name} onChange={e=>setEditMs((p:any)=>({...p,name:e.target.value}))} onKeyDown={e=>{if(e.key==='Enter')saveEditMs()}} autoFocus
                        style={{flex:1,background:'#0F1C2B',border:'1px solid #243447',borderRadius:5,color:'#F4F6F8',fontSize:12,padding:'4px 8px'}}/>
                      <input type="date" value={editMs.date} onChange={e=>setEditMs((p:any)=>({...p,date:e.target.value}))}
                        style={{background:'#0F1C2B',border:'1px solid #243447',borderRadius:5,color:'#F4F6F8',fontSize:11,padding:'4px 6px'}}/>
                      <MilestoneTypeSelect value={editMs.type} onChange={v=>setEditMs((p:any)=>({...p,type:v}))}
                        style={{background:'#0F1C2B',border:'1px solid #243447',borderRadius:5,color:'#F4F6F8',fontSize:11,padding:'4px 4px'}}/>
                    </div>
                    <div style={{display:'flex',gap:6,alignItems:'center'}}>
                      <input value={editMs.notes||''} onChange={e=>setEditMs((p:any)=>({...p,notes:e.target.value}))} placeholder="Notes..."
                        style={{flex:1,background:'#0F1C2B',border:'1px solid #243447',borderRadius:5,color:'#F4F6F8',fontSize:11,padding:'4px 8px'}}/>
                      <button onClick={()=>setEditMsId(null)} style={{background:'none',border:'1px solid #243447',borderRadius:5,color:'#7A8FA6',fontSize:10,padding:'3px 9px',cursor:'pointer'}}>Cancel</button>
                      <button onClick={saveEditMs} disabled={!editMs.name.trim()||!editMs.date} style={{background:'#C8973A',border:'none',borderRadius:5,color:'#0D1B2A',fontSize:10,fontWeight:700,padding:'3px 11px',cursor:'pointer',opacity:!editMs.name.trim()||!editMs.date?0.5:1}}>Save</button>
                    </div>
                  </div>
                ):(
                <div style={{flex:1,minWidth:0,cursor:'pointer'}} title="Click to edit name, date, type, and notes"
                  onClick={()=>{setEditMsId(m.id);setEditMs({name:m.name||'',date:m.date||'',type:m.type||'Milestone',notes:m.notes||''})}}>
                  <div style={{display:'flex',alignItems:'center',gap:6,flexWrap:'wrap' as const}}>
                    <span style={{fontSize:12,color:m.completed?'#7A8FA6':'#F4F6F8',fontWeight:600,textDecoration:m.completed?'line-through':'none'}}>{m.name}</span>
                    <span style={{background:'#1E3048',color:'#7A8FA6',borderRadius:3,padding:'1px 5px',fontSize:9}}>{m.type}</span>
                  </div>
                  <div style={{display:'flex',gap:8,marginTop:3,fontSize:10,alignItems:'center'}}>
                    <span style={{color:isPast&&!m.completed?'#E74C3C':'#7A8FA6',fontWeight:isPast&&!m.completed?700:400}}>{fmt(m.date)}</span>
                    {!m.completed&&daysAway!==null&&daysAway<14&&(
                      <span style={{color:daysAway<0?'#E74C3C':daysAway<7?'#D4820A':'#C8973A',fontWeight:700}}>
                        {daysAway<0?`${Math.abs(daysAway)}d overdue`:daysAway===0?'Today!':`${daysAway}d away`}
                      </span>
                    )}
                    {m.notes&&<span style={{color:'#7A8FA6',fontStyle:'italic',overflow:'hidden',whiteSpace:'nowrap' as const,textOverflow:'ellipsis',maxWidth:150}}>{m.notes}</span>}
                  </div>
                </div>
                )}
                <button onClick={()=>deleteMilestone(m.id)}
                  style={{background:'none',border:'none',cursor:'pointer',color:'#7A8FA6',fontSize:14,padding:'0 2px',flexShrink:0}}
                  onMouseEnter={e=>(e.currentTarget.style.color='#E74C3C')}
                  onMouseLeave={e=>(e.currentTarget.style.color='#7A8FA6')}>×</button>
              </div>
            )
          })}
        </div>

        {/* My tasks — personal reminders for this project */}
        <div style={{padding:'14px 16px',borderBottom:'1px solid #243447'}}>
          <div style={{fontSize:12,fontWeight:700,color:'#C8973A',letterSpacing:1,marginBottom:10}}>☑ MY TASKS ({(tasks||[]).filter((t:any)=>t.project_id===project.id&&!t.done).length})</div>
          {(tasks||[]).filter((t:any)=>t.project_id===project.id&&!t.done).sort((a:any,b:any)=>(a.due_date||'9999')<(b.due_date||'9999')?-1:1).map((t:any)=>{
            const overdue=t.due_date&&+new Date(t.due_date+'T12:00:00')<Date.now()
            return(
              <div key={t.id} style={{display:'flex',alignItems:'center',gap:7,fontSize:12,marginBottom:4}}>
                <input type="checkbox" checked={false} onChange={()=>toggleProjectTask(setTasks,t)} style={{cursor:'pointer'}}/>
                <span style={{color:'#F4F6F8',flex:1}}>{t.title}</span>
                {t.due_date&&<span style={{color:overdue?'#E74C3C':'#C8973A',fontWeight:700,fontSize:10}}>{overdue?'⚠ ':''}{t.due_date}</span>}
                <button onClick={()=>deleteProjectTask(setTasks,t)} style={{background:'none',border:'none',color:'#3A4A5E',fontSize:11,cursor:'pointer',padding:0}}>✕</button>
              </div>
            )
          })}
          <div style={{display:'flex',gap:6,marginTop:6}}>
            <input placeholder="New reminder..." value={pdTitle} onChange={e=>setPdTitle(e.target.value)} onKeyDown={e=>{if(e.key==='Enter')submitPdTask()}}
              style={{flex:1,background:'#0F1C2B',border:'1px solid #243447',borderRadius:6,color:'#F4F6F8',fontSize:11,padding:'5px 8px'}}/>
            <input type="date" value={pdDate} onChange={e=>setPdDate(e.target.value)} style={{background:'#0F1C2B',border:'1px solid #243447',borderRadius:6,color:'#F4F6F8',fontSize:11,padding:'5px 8px'}}/>
            <button onClick={submitPdTask} disabled={!pdTitle.trim()} style={{background:'#C8973A',border:'none',borderRadius:6,color:'#0D1B2A',fontSize:11,fontWeight:700,padding:'5px 12px',cursor:'pointer',opacity:!pdTitle.trim()?0.5:1}}>+ Add</button>
          </div>
        </div>

        {/* Epics — group this project's items */}
        {setEpics&&<EpicsSection project={project} items={items} setItems={setItems} epics={epics} setEpics={setEpics}/>}

        {/* Committed items */}
        <div style={{padding:'14px 16px',borderBottom:'1px solid #243447'}}>
          <div style={{fontSize:12,fontWeight:700,color:'#2E86AB',letterSpacing:1,marginBottom:10}}>📅 COMMITTED ({withDates.length})</div>
          {withDates.length===0&&<div style={{fontSize:11,color:'#7A8FA6',fontStyle:'italic'}}>No items with dates assigned</div>}
          {withDates.map(item=>{
            const pclr=pc(item.priority)
            const daysLeft=item.end_date?Math.round((new Date(item.end_date+'T12:00:00').getTime()-new Date().getTime())/(1000*60*60*24)):null
            return(
              <div key={item.id} style={{background:'#162436',borderTop:'1px solid #243447',borderRight:'1px solid #243447',borderBottom:'1px solid #243447',borderLeft:`3px solid ${pclr.bg}`,borderRadius:6,padding:'8px 10px',marginBottom:6}}>
                <div style={{display:'flex',alignItems:'center',gap:6,marginBottom:3,flexWrap:'wrap' as const}}>
                  <span style={{background:pclr.bg,color:'#fff',padding:'1px 5px',borderRadius:3,fontSize:9,fontWeight:700}}>{item.priority}</span>
                  <span style={{fontSize:10,color:'#7A8FA6',fontFamily:'monospace'}}>{item.item_id}</span>
                  <span style={{fontSize:11,color:'#F4F6F8',fontWeight:600,flex:1,overflow:'hidden',whiteSpace:'nowrap' as const,textOverflow:'ellipsis'}}>{rt(item.request_type)} {item.name}</span>
                  {item.effort&&<span style={{fontSize:9,color:'#7A8FA6'}}>{item.effort}</span>}
                </div>
                <div style={{display:'flex',gap:10,fontSize:10,color:'#7A8FA6',alignItems:'center'}}>
                  <span>📅 {new Date(item.start_date+'T12:00:00').toLocaleDateString('default',{month:'short',day:'numeric'})} → {new Date(item.end_date+'T12:00:00').toLocaleDateString('default',{month:'short',day:'numeric',year:'2-digit'})}</span>
                  {daysLeft!==null&&<span style={{color:daysLeft<0?'#E74C3C':daysLeft<14?'#D4820A':'#7A8FA6',fontWeight:daysLeft<14?700:400}}>{daysLeft<0?`${Math.abs(daysLeft)}d overdue`:daysLeft===0?'Due today':`${daysLeft}d left`}</span>}
                  <select value={item.status||''} onClick={e=>e.stopPropagation()}
                    onChange={e=>applyItemStatus(items,setItems,item.id,e.target.value)}
                    style={{background:'#0F1C2B',border:'1px solid #243447',borderRadius:4,color:sc(item.status),fontSize:10,padding:'1px 4px',cursor:'pointer',fontFamily:'inherit'}}>
                    {statusesFor(spaceOf(project)).map(st=><option key={st} value={st}>{st}</option>)}
                  </select>
                  {spaceOf(project)==='work'&&(
                    <button onClick={()=>setPdAsgOpen((e:any)=>({...e,[item.id]:!e[item.id]}))} title="Assign people — actual cost"
                      style={{background:'none',border:'1px solid #243447',borderRadius:4,padding:'2px 7px',fontSize:9,color:'#7A8FA6',cursor:'pointer',flexShrink:0}}>👥 {itemAssignments.filter((a:any)=>a.item_id===item.id).length||''}</button>
                  )}
                  <button
                    onClick={async()=>{
                      setItems(items.map(i=>i.id===item.id?{...i,start_date:null,end_date:null}:i))
                      await supabase.from('items').update({start_date:null,end_date:null}).eq('id',item.id)
                    }}
                    style={{marginLeft:spaceOf(project)==='work'?0:'auto',background:'none',border:'1px solid #243447',borderRadius:4,padding:'2px 7px',fontSize:9,color:'#7A8FA6',cursor:'pointer',flexShrink:0}}
                    onMouseEnter={e=>{e.currentTarget.style.borderColor='#E74C3C';e.currentTarget.style.color='#E74C3C'}}
                    onMouseLeave={e=>{e.currentTarget.style.borderColor='#243447';e.currentTarget.style.color='#7A8FA6'}}>
                    ✕ Uncommit
                  </button>
                </div>
                {pdAsgOpen[item.id]&&(()=>{
                  const asg=itemAssignments.filter((a:any)=>a.item_id===item.id)
                  const itemCost=asg.reduce((sum:number,a:any)=>{const p=people.find((x:any)=>x.id===a.person_id);return sum+(a.hours||0)*rateOf(p,roles)},0)
                  const itemDays=asg.reduce((sum:number,a:any)=>sum+(a.hours||0),0)/8
                  const available=people.filter((p:any)=>p.active&&!asg.some((a:any)=>a.person_id===p.id))
                  return(
                    <div style={{marginTop:6,paddingTop:6,borderTop:'1px dashed #243447'}}>
                      {asg.map((a:any)=>{
                        const p=people.find((x:any)=>x.id===a.person_id)
                        const role=roles.find((r:any)=>r.id===p?.role_id)
                        const cost=(a.hours||0)*rateOf(p,roles)
                        const planHrs=personProjectForecastHours(project,a.person_id,projectRoles)
                        const actualHrs=personProjectActualHours(project,a.person_id,items,itemAssignments)
                        const over=planHrs!=null?actualHrs-planHrs:null
                        return(
                          <div key={a.id} style={{marginBottom:6}}>
                            <div style={{display:'flex',alignItems:'center',gap:6,fontSize:10}}>
                              <span style={{color:'#F4F6F8',flex:1}}>{p?.name||'(removed)'} <span style={{color:'#7A8FA6'}}>· {role?.name||'—'}</span></span>
                              <input type="number" step="0.5" value={Math.round((a.hours||0)/8*100)/100} onChange={e=>updAssignment(a.id,a.item_id,{hours:(parseFloat(e.target.value)||0)*8})} style={{width:48,background:'#0D1B2A',border:'1px solid #243447',borderRadius:4,color:'#F4F6F8',padding:'2px 4px',fontSize:10}}/>
                              <span style={{color:'#7A8FA6'}}>days</span>
                              <span style={{color:'#5DADE2',width:64,textAlign:'right' as const}}>{fmtUSD(cost)}</span>
                              <button onClick={()=>removeAssignment(a.id,a.item_id)} style={{background:'none',border:'none',color:'#3A4A5E',fontSize:11,cursor:'pointer'}}>✕</button>
                            </div>
                            {planHrs!=null&&(()=>{
                              const planD=planHrs/8,actualD=actualHrs/8,overD=over!=null?over/8:null
                              return(
                                <div style={{fontSize:9,color:(overD||0)>0?'#E74C3C':'#7A8FA6',marginTop:1,paddingLeft:2}}>
                                  Plan: {Math.round(planD*10)/10}d across this initiative · Assigned so far: {Math.round(actualD*10)/10}d{(overD||0)>0?` — ${Math.round(overD!*10)/10}d over plan`:actualD<planD?` (${Math.round((planD-actualD)*10)/10}d remaining)`:''}
                                </div>
                              )
                            })()}
                          </div>
                        )
                      })}
                      {asg.length>0&&<div style={{fontSize:10,color:'#7A8FA6',textAlign:'right' as const,marginBottom:6}}>Item total: <b style={{color:'#F4F6F8'}}>{fmtUSD(itemCost)}</b> ({Math.round(itemDays*10)/10}d)</div>}
                      <AssignPicker available={available} onAdd={(pid:any,hrs:number)=>addAssignment(item.id,pid,hrs)}/>
                    </div>
                  )
                })()}
              </div>
            )
          })}
        </div>

        {/* Backlog items + add form */}
        <div style={{padding:'14px 16px'}}>
          <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',marginBottom:10}}>
            <div style={{fontSize:12,fontWeight:700,color:'#7A8FA6',letterSpacing:1}}>📋 BACKLOG ({noDates.length})</div>
            <button onClick={()=>setAddingItem(a=>!a)}
              style={{background:addingItem?'#1E3048':'#C8973A',color:addingItem?'#C8973A':'#0D1B2A',border:addingItem?'1px solid #C8973A':'none',borderRadius:5,padding:'3px 10px',fontSize:11,fontWeight:700,cursor:'pointer'}}>
              {addingItem?'Cancel':'+ Add Item'}
            </button>
          </div>

          {addingItem&&(
            <div style={{background:'#162436',border:'1px solid #C8973A',borderRadius:8,padding:14,marginBottom:12}}>
              <div style={{fontSize:12,fontWeight:700,color:'#F4F6F8',marginBottom:10}}>New Item → {project.name}</div>
              <div style={{display:'flex',flexDirection:'column',gap:10}}>
                <div>
                  <div style={{fontSize:10,color:'#7A8FA6',marginBottom:3}}>Item Name *</div>
                  <input value={newItem.name} onChange={e=>setNewItem(p=>({...p,name:e.target.value}))} placeholder="Describe the work item..."
                    style={{width:'100%',background:'#1E3048',color:'#F4F6F8',border:'1px solid #243447',borderRadius:5,padding:'7px 8px',fontSize:12,boxSizing:'border-box' as const}}/>
                </div>
                <div>
                  <div style={{fontSize:10,color:'#7A8FA6',marginBottom:3}}>Description</div>
                  <textarea value={newItem.description} onChange={e=>setNewItem(p=>({...p,description:e.target.value}))} rows={2} placeholder="Optional details..."
                    style={{width:'100%',background:'#1E3048',color:'#F4F6F8',border:'1px solid #243447',borderRadius:5,padding:'7px 8px',fontSize:12,boxSizing:'border-box' as const,resize:'vertical' as const,fontFamily:'inherit'}}/>
                </div>
                <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:8}}>
                  {([
                    ['Priority','priority',PRIORITIES],
                    ['Swimlane','swimlane',swimlaneOpts],
                    ['Effort','effort',EFFORTS],
                    ['Request Type','request_type',REQUEST_TYPES],
                    ['Status','status',STATUSES],
                    ['Vendor','vendor',['Deckers','Salesforce','GreyOrange','Legion','SafeSize','ID.me','Adyen','Agilence','Boomi']],
                  ] as [string,string,string[]][]).map(([label,field,opts])=>(
                    <div key={field}>
                      <div style={{fontSize:10,color:'#7A8FA6',marginBottom:3}}>{label}</div>
                      <select value={newItem[field]} onChange={e=>setNewItem(p=>({...p,[field]:e.target.value}))}
                        style={{width:'100%',background:'#1E3048',color:'#F4F6F8',border:'1px solid #243447',borderRadius:5,padding:'5px 6px',fontSize:11}}>
                        {opts.map(o=><option key={o}>{o}</option>)}
                      </select>
                    </div>
                  ))}
                </div>
                <div style={{background:'#1E3048',borderRadius:5,padding:'6px 8px',fontSize:10,color:'#7A8FA6'}}>
                  Team: <span style={{color:'#F4F6F8',fontWeight:600}}>{project.team}</span> · Parent: <span style={{color:'#C8973A',fontWeight:600}}>{project.name}</span>
                </div>
              </div>
              <div style={{display:'flex',gap:6,justifyContent:'flex-end',marginTop:12}}>
                <button onClick={()=>setAddingItem(false)} style={{...sel,fontSize:11,padding:'5px 12px'}}>Cancel</button>
                <button onClick={saveNewItem} disabled={savingItem||!newItem.name.trim()}
                  style={{background:'#C8973A',color:'#0D1B2A',border:'none',borderRadius:5,padding:'5px 16px',fontWeight:700,cursor:'pointer',fontSize:12,opacity:savingItem?0.7:1}}>
                  {savingItem?'Saving...':'Add to Backlog'}
                </button>
              </div>
            </div>
          )}

          {noDates.length===0&&!addingItem&&(
            <div style={{fontSize:11,color:'#7A8FA6',fontStyle:'italic',textAlign:'center' as const,padding:'10px 0'}}>No backlog items</div>
          )}

          {noDates.map(item=>{
            const pclr=pc(item.priority)
            return(
              <div key={item.id} style={{background:'#162436',borderTop:'1px solid #243447',borderRight:'1px solid #243447',borderBottom:'1px solid #243447',borderLeft:`3px solid ${pclr.bg}`,borderRadius:6,padding:'8px 10px',marginBottom:5}}>
                <div style={{display:'flex',alignItems:'center',gap:6,flexWrap:'wrap' as const}}>
                  <span style={{background:pclr.bg,color:'#fff',padding:'1px 5px',borderRadius:3,fontSize:9,fontWeight:700}}>{item.priority}</span>
                  <span style={{fontSize:10,color:'#7A8FA6',fontFamily:'monospace'}}>{item.item_id}</span>
                  <span style={{fontSize:11,color:'#C8C8D4',flex:1,overflow:'hidden',whiteSpace:'nowrap' as const,textOverflow:'ellipsis'}}>{rt(item.request_type)} {item.name}</span>
                  <select value={item.status||''} onClick={e=>e.stopPropagation()}
                    onChange={e=>applyItemStatus(items,setItems,item.id,e.target.value)}
                    style={{background:'#0F1C2B',border:'1px solid #243447',borderRadius:4,color:sc(item.status),fontSize:10,padding:'1px 4px',cursor:'pointer',fontFamily:'inherit',flexShrink:0}}>
                    {statusesFor(spaceOf(project)).map(st=><option key={st} value={st}>{st}</option>)}
                  </select>
                  <button
                    onClick={async()=>{
                      if(!project.start_date||!project.end_date){
                        startCommit(item)
                        return
                      }
                      const updates={start_date:project.start_date,end_date:project.end_date}
                      setItems(items.map(i=>i.id===item.id?{...i,...updates}:i))
                      await supabase.from('items').update(updates).eq('id',item.id)
                    }}
                    style={{background:'#27AE60',color:'#fff',border:'none',borderRadius:4,padding:'2px 8px',fontSize:9,fontWeight:700,cursor:'pointer',flexShrink:0,whiteSpace:'nowrap' as const}}>
                    ✓ Commit
                  </button>
                </div>
                {cmtId===item.id&&(
                  <div onClick={e=>e.stopPropagation()} style={{display:'flex',gap:5,alignItems:'center',marginTop:6,padding:'5px 7px',border:'1px solid #27AE60',borderRadius:6,background:'rgba(39,174,96,0.06)'}}>
                    <span style={{fontSize:9,color:'#27AE60',fontWeight:700}}>{project.ongoing?'∞ initiative — set item dates:':'Initiative undated — set item dates:'}</span>
                    <input type="date" value={cmtStart} onChange={e=>setCmtStart(e.target.value)} style={{background:'#0F1C2B',border:'1px solid #243447',borderRadius:4,color:'#F4F6F8',fontSize:10,padding:'2px 5px'}}/>
                    <span style={{color:'#7A8FA6',fontSize:10}}>→</span>
                    <input type="date" value={cmtEnd} onChange={e=>setCmtEnd(e.target.value)} style={{background:'#0F1C2B',border:'1px solid #243447',borderRadius:4,color:'#F4F6F8',fontSize:10,padding:'2px 5px'}}/>
                    <button onClick={confirmCommit} style={{background:'#27AE60',border:'none',borderRadius:4,color:'#fff',fontSize:9,fontWeight:700,padding:'3px 9px',cursor:'pointer'}}>✓ Commit</button>
                    <button onClick={()=>setCmtId(null)} style={{background:'none',border:'1px solid #243447',borderRadius:4,color:'#7A8FA6',fontSize:9,padding:'3px 7px',cursor:'pointer'}}>Cancel</button>
                  </div>
                )}
                {item.description&&<div style={{fontSize:10,color:'#7A8FA6',marginTop:3,overflow:'hidden',whiteSpace:'nowrap' as const,textOverflow:'ellipsis'}}>{item.description}</div>}
              </div>
            )
          })}
        </div>

        {/* Done items */}
        {doneItems.length>0&&(
          <div style={{padding:'14px 16px',borderTop:'1px solid #243447'}}>
            <div style={{fontSize:12,fontWeight:700,color:'#16A085',letterSpacing:1,marginBottom:10}}>✓ DONE ({doneItems.length})</div>
            {doneItems.map(item=>(
              <div key={item.id} style={{display:'flex',alignItems:'center',gap:6,padding:'5px 10px',background:'#12202F',border:'1px solid #1A2838',borderRadius:6,marginBottom:4,opacity:0.75}}>
                <span style={{fontSize:10,color:'#7A8FA6',fontFamily:'monospace',flexShrink:0}}>{item.item_id}</span>
                <span style={{fontSize:11,color:'#9AABBC',flex:1,overflow:'hidden',whiteSpace:'nowrap' as const,textOverflow:'ellipsis',textDecoration:'line-through',textDecorationColor:'#3A4A5E'}}>{rt(item.request_type)} {item.name}</span>
                {item.end_date&&<span style={{fontSize:9,color:'#7A8FA6',flexShrink:0}}>{item.end_date}</span>}
                <select value={item.status||''} onClick={e=>e.stopPropagation()}
                  onChange={e=>applyItemStatus(items,setItems,item.id,e.target.value)}
                  style={{background:'#0F1C2B',border:'1px solid #243447',borderRadius:4,color:'#16A085',fontSize:10,padding:'1px 4px',cursor:'pointer',fontFamily:'inherit',flexShrink:0}}>
                  {statusesFor(spaceOf(project)).map(st=><option key={st} value={st}>{st}</option>)}
                </select>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
// Save an initiative's tags
async function setProjectTags(setProjects:any,p:any,tags:string[]){
  setProjects((prev:any[])=>prev.map((r:any)=>r.id===p.id?{...r,tags}:r))
  const{error}=await supabase.from('projects').update({tags}).eq('id',p.id)
  if(error)alert('Failed to save the tags: '+error.message)
}
function Projects({items,setItems,projects,setProjects,milestones,setMilestones,tasks,setTasks,space,ccrs,ccrItems,roles=[],people=[],projectRoles=[],setProjectRoles,itemAssignments=[],setItemAssignments,sprints=[],selectedProject,setSelectedProject,epics=[],setEpics,releases=[]}:{items:any[],setItems:any,projects:any[],setProjects:any,milestones:any[],setMilestones:any,tasks:any[],setTasks:any,space:string,ccrs:any[],ccrItems:any[],roles?:any[],people?:any[],projectRoles?:any[],setProjectRoles?:any,itemAssignments?:any[],setItemAssignments?:any,sprints?:any[],selectedProject:any,setSelectedProject:any,epics?:any[],setEpics?:any,releases?:any[]}) {
  const mobile=useIsMobile()
  const [adding,setAdding]=useState(false)
  const [editing,setEditing]=useState(null)
  const [saving,setSaving]=useState(false)
  const [filterTeam,setFilterTeam]=useState('All')
  const [filterRAG,setFilterRAG]=useState('All')
  const [filterTag,setFilterTag]=useState('All')
  const allTags=useTags()
  const [dragId,setDragId]=useState(null)
  const [dragOverId,setDragOverId]=useState(null)
  const [addingMilestone,setAddingMilestone]=useState(false)
  const [milestoneForm,setMilestoneForm]=useState({name:'',date:'',type:'Milestone',color:'#C8973A',notes:'',completed:false})
  const [savingMilestone,setSavingMilestone]=useState(false)
  const COLORS=['#C0392B','#D4820A','#2E86AB','#27AE60','#8E44AD','#E74C3C','#C8973A','#1ABC9C','#2C3E50','#E67E22']
  const empty={name:'',description:'',priority:'P3',status:space==='home'?'Planning':'Backlog',rag:'Green',team:'Consumer Experience',effort:'',start_date:'',end_date:'',color:'#2E86AB',ongoing:false}
  const [form,setForm]=useState({...empty})
  

  const filtered=projects.filter(p=>{
    if(isProjectDone(p)) return false // completed/cancelled live in the Done tab
    if(filterTeam!=='All'&&p.team!==filterTeam) return false
    if(filterRAG!=='All'&&p.rag!==filterRAG) return false
    if(filterTag==='__none'?(p.tags||[]).length>0:filterTag!=='All'&&!(p.tags||[]).includes(filterTag)) return false
    return true
  }).sort((a,b)=>(a.sort_order??999)-(b.sort_order??999)) // pure manual order — drag has full control; priority is a badge/filter, not a pin

  function d(str){return str?new Date(str+'T12:00:00'):null}
  function fmt(str){return d(str)?.toLocaleDateString('default',{month:'short',day:'numeric',year:'numeric'})||'—'}

  function getViolations(project) {
    if(!project.start_date||!project.end_date) return []
    const children=items.filter(i=>i.parent_project===project.name&&i.start_date&&i.end_date)
    return children.filter(i=>d(i.start_date)<d(project.start_date)||d(i.end_date)>d(project.end_date))
  }

  function getProjectMilestones(project){
    return milestones.filter(m=>m.project_id===project.id).sort((a,b)=>new Date(a.date).getTime()-new Date(b.date).getTime())
  }
  async function dropProject(targetId){
    if(!dragId||dragId===targetId) return
    const dragged=projects.find(p=>p.id===dragId)
    if(!dragged){setDragId(null);setDragOverId(null);return}
    const visible=filtered.map(p=>p.id)
    const fi=visible.indexOf(dragId),ti=visible.indexOf(targetId)
    if(fi===-1||ti===-1){setDragId(null);setDragOverId(null);return}
    const down=fi<ti
    // Splice into the GLOBAL project order; write only rows whose sort_order changed, in parallel
    const all=[...projects].sort((a,b)=>(a.sort_order??999)-(b.sort_order??999))
    const without=all.filter(p=>p.id!==dragId)
    const gIdx=without.findIndex(p=>p.id===targetId)
    const pos=gIdx===-1?without.length:(down?gIdx+1:gIdx)
    const reordered=[...without.slice(0,pos),dragged,...without.slice(pos)]
    const updated=reordered.map((p,idx)=>({...p,sort_order:idx}))
    const changed=updated.filter(u=>{const o=projects.find(p=>p.id===u.id);return o&&o.sort_order!==u.sort_order})
    setProjects(projects.map(p=>{const u=changed.find(u=>u.id===p.id);return u?{...p,sort_order:u.sort_order}:p}))
    setDragId(null);setDragOverId(null)
    Promise.all(changed.map(u=>supabase.from('projects').update({sort_order:u.sort_order}).eq('id',u.id))).then()
  }

  function getProjectItems(project){
    return items.filter(i=>i.parent_project===project.name).sort((a,b)=>{
      const pa=PRIORITY_ORDER[a.priority]??4,pb=PRIORITY_ORDER[b.priority]??4
      if(pa!==pb) return pa-pb
      if(a.start_date&&b.start_date) return new Date(a.start_date).getTime()-new Date(b.start_date).getTime()
      if(a.start_date) return -1
      if(b.start_date) return 1
      return 0
    })
  }

  async function saveProject() {
    if(!form.name.trim()) return
    setSaving(true)
    // Empty strings are invalid for Postgres date columns — send null instead
    const payload={...form,name:form.name.trim(),start_date:form.start_date||null,end_date:form.ongoing?null:(form.end_date||null)}
    if(editing) {
      const oldName=editing.name
      const newName=payload.name.trim()
      const{data,error}=await supabase.from('projects').update({...payload,updated_at:new Date().toISOString()}).eq('id',editing.id).select().single()
      if(error){alert('Failed to save initiative: '+error.message);setSaving(false);return}
      if(data) setProjects(projects.map(p=>p.id===editing.id?data:p))
      // Items link to projects by name — a rename must cascade or every item is orphaned
      if(oldName&&newName&&oldName!==newName){
        setItems(items.map(i=>i.parent_project===oldName?{...i,parent_project:newName}:i))
        const{error:cascErr}=await supabase.from('items').update({parent_project:newName}).eq('parent_project',oldName)
        if(cascErr)alert('Initiative renamed, but re-linking its items failed: '+cascErr.message+'\nRe-open and re-save the initiative to retry.')
      }
      await maybeCloseItems({...editing,name:newName},payload.status)
      setEditing(null)
    } else {
      const{data,error}=await supabase.from('projects').insert({...payload,sort_order:projects.length,space}).select().single()
      if(error){alert('Failed to create initiative: '+error.message);setSaving(false);return}
      if(data) setProjects([...projects,data])
      setAdding(false)
    }
    setSaving(false);setForm({...empty})
  }

  async function deleteProject(id) {
    const proj=projects.find(p=>p.id===id)
    if(!proj) return
    const its=items.filter(i=>i.parent_project===proj.name)
    const ms=milestones.filter(m=>m.project_id===id).length
    const tk=tasks.filter(t=>t.project_id===id).length
    const extras=[ms&&`${ms} milestone${ms!==1?'s':''}`,tk&&`${tk} task${tk!==1?'s':''}`].filter(Boolean)
    if(!confirm(`Delete "${proj.name}"?`
      +(its.length?`\n\nIts ${its.length} item${its.length!==1?'s':''} stay in the backlog with no initiative.`:'')
      +`\n\nThis also permanently deletes its ${extras.length?extras.join(', ')+', ':''}budget roles, epics and dependencies.`)) return
    const{error}=await supabase.from('projects').delete().eq('id',id)
    if(error){alert('Failed to delete initiative: '+error.message);return}
    setProjects(projects.filter(p=>p.id!==id))
    setMilestones(milestones.filter(m=>m.project_id!==id))
    setTasks((prev:any[])=>prev.filter(t=>t.project_id!==id))
    if(setProjectRoles)setProjectRoles((prev:any[])=>prev.filter(r=>r.project_id!==id))
    if(setEpics)setEpics((prev:any[])=>prev.filter(e=>e.project_id!==id))
    if(selectedProject?.id===id) setSelectedProject(null)
    // Items link to projects by name, so detach them or they'd point at a project that's gone
    if(its.length){
      setItems(items.map(i=>i.parent_project===proj.name?{...i,parent_project:null,epic_id:null}:i))
      const{error:itemErr}=await supabase.from('items').update({parent_project:null,epic_id:null}).eq('parent_project',proj.name).eq('space',spaceOf(proj))
      if(itemErr)alert('The initiative was deleted, but unlinking its items failed: '+itemErr.message)
    }
  }

  async function maybeCloseItems(project:any,newStatus:string){
    // Fires when a project transitions into a terminal status
    if(!PROJECT_TERMINAL.includes(newStatus)||PROJECT_TERMINAL.includes(project.status)) return
    const open=items.filter(i=>i.parent_project===project.name&&!ITEM_TERMINAL.includes(i.status))
    if(!open.length) return
    const home=spaceOf(project)==='home'
    const itemStatus=(newStatus==='Cancelled'||newStatus==='Killed')?(home?"Won't Do":'Killed'):'Done'
    const yes=confirm(`"${project.name}" is now ${newStatus}. Also mark its ${open.length} open item${open.length!==1?'s':''} as ${itemStatus}?\n\nOK — close the items (they move to the Done tab)\nCancel — leave them in the backlog`)
    if(yes) await closeItemsForProject(items,setItems,project.name,itemStatus)
  }
  async function updateField(id,field,val) {
    const project=projects.find(p=>p.id===id)
    setProjects(projects.map(p=>p.id===id?{...p,[field]:val}:p))
    if(selectedProject?.id===id) setSelectedProject(p=>({...p,[field]:val}))
    await supabase.from('projects').update({[field]:val}).eq('id',id)
    if(field==='status'&&project) await maybeCloseItems(project,val)
  }

  function startEdit(project) {
    setEditing(project)
    setForm({name:project.name,description:project.description||'',priority:project.priority,status:project.status,rag:project.rag,team:project.team,effort:project.effort||'',start_date:project.start_date||'',end_date:project.end_date||'',color:project.color||'#2E86AB',ongoing:!!project.ongoing})
    setAdding(true)
  }

  async function saveMilestone(){
    if(!milestoneForm.name.trim()||!milestoneForm.date||!selectedProject) return
    setSavingMilestone(true)
    const{data}=await supabase.from('milestones').insert({...milestoneForm,project_id:selectedProject.id,sort_order:milestones.filter(m=>m.project_id===selectedProject.id).length,space:spaceOf(selectedProject)}).select().single()
    if(data) setMilestones([...milestones,data])
    setSavingMilestone(false);setAddingMilestone(false)
    setMilestoneForm({name:'',date:'',type:'Milestone',color:'#C8973A',notes:'',completed:false})
  }

  async function toggleMilestone(m){
    const updated={...m,completed:!m.completed}
    setMilestones(milestones.map(ms=>ms.id===m.id?updated:ms))
    await supabase.from('milestones').update({completed:!m.completed}).eq('id',m.id)
  }

  async function deleteMilestone(id){
    if(!confirm('Delete this milestone?')) return
    setMilestones(milestones.filter(m=>m.id!==id))
    await supabase.from('milestones').delete().eq('id',id)
  }

  const totalViolations=projects.reduce((acc,p)=>acc+getViolations(p).length,0)

  return(
    <div style={{display:'flex',height:'100%',overflow:'hidden'}}>

      {/* Project list */}
      <div style={{flex:1,minWidth:0,display:(mobile&&selectedProject)?'none':'flex',flexDirection:'column',overflow:'hidden',borderRight:(selectedProject&&!mobile)?'1px solid #243447':'none'}}>

        {/* Controls */}
        <div style={{display:'flex',gap:8,padding:'10px 20px',borderBottom:'1px solid #243447',alignItems:'center',background:'#162436',flexWrap:'wrap' as const}}>
          <select value={filterTeam} onChange={e=>setFilterTeam(e.target.value)} style={sel}>
            <option value="All">All Teams</option>{TEAMS.map(t=><option key={t}>{t}</option>)}
          </select>
          <select value={filterRAG} onChange={e=>setFilterRAG(e.target.value)} style={sel}>
            <option value="All">All RAG</option>
            <option value="Green">🟢 Green</option>
            <option value="Amber">🟡 Amber</option>
            <option value="Red">🔴 Red</option>
          </select>
          <select value={filterTag} onChange={e=>setFilterTag(e.target.value)} title="Filter by tag" style={{...sel,color:filterTag==='All'?undefined:'#5DADE2'}}>
            <option value="All">All Tags</option><option value="__none">No tag</option>
            {allTags.map(t=><option key={t.name} value={t.name}># {t.name}</option>)}
          </select>
          {totalViolations>0&&(
            <div style={{background:'rgba(192,57,43,0.15)',border:'1px solid rgba(192,57,43,0.4)',borderRadius:6,padding:'5px 12px',fontSize:12,color:'#E74C3C'}}>
              ⚠️ {totalViolations} timeline violation{totalViolations!==1?'s':''}
            </div>
          )}
          <div style={{marginLeft:'auto'}}>
            <button onClick={()=>{setAdding(true);setEditing(null);setForm({...empty})}}
              style={{background:'#C8973A',color:'#0D1B2A',border:'none',borderRadius:6,padding:'5px 14px',fontSize:12,fontWeight:700,cursor:'pointer'}}>
              + New Initiative
            </button>
          </div>
        </div>

        {/* Stats */}
        <div style={{display:'flex',gap:12,padding:'10px 20px',borderBottom:'1px solid #243447',background:'#0D1B2A',flexWrap:'wrap' as const}}>
          {[
            ['Total',projects.length,'#7A8FA6'],
            ['🟢 Green',projects.filter(p=>p.rag==='Green').length,'#27AE60'],
            ['🟡 Amber',projects.filter(p=>p.rag==='Amber').length,'#D4820A'],
            ['🔴 Red',projects.filter(p=>p.rag==='Red').length,'#C0392B'],
            ['In Progress',projects.filter(p=>p.status==='In Progress').length,'#2E86AB'],
            ['Ready',projects.filter(p=>p.status==='Ready').length,'#8E44AD'],
            ['Backlog',projects.filter(p=>p.status==='Backlog').length,'#7A8FA6'],
          ].map(([label,val,color]:[string,number,string])=>(
            <div key={label} style={{background:'#162436',border:'1px solid #243447',borderRadius:8,padding:'8px 14px',display:'flex',gap:8,alignItems:'center'}}>
              <span style={{fontSize:18,fontWeight:700,color}}>{val}</span>
              <span style={{fontSize:11,color:'#7A8FA6'}}>{label}</span>
            </div>
          ))}
        </div>

        {/* Cards */}
        <div style={{flex:1,overflowY:'auto',padding:20,display:'flex',flexDirection:'column',gap:10}}>
          {filtered.map(project=>{
            const violations=getViolations(project)
            const children=items.filter(i=>i.parent_project===project.name)
            const projectMilestones=getProjectMilestones(project)
            const ragColor=RAG_COLORS[project.rag]||'#27AE60'
            const pclr=pc(project.priority)
            const ps=d(project.start_date),pe=d(project.end_date)
            const now=new Date()
            const daysTotal=ps&&pe?Math.round((pe.getTime()-ps.getTime())/(1000*60*60*24)):null
            const daysLeft=pe?Math.round((pe.getTime()-now.getTime())/(1000*60*60*24)):null
            const progress=ps&&pe?Math.max(0,Math.min(100,Math.round((now.getTime()-ps.getTime())/(pe.getTime()-ps.getTime())*100))):0
            const isSelected=selectedProject?.id===project.id

            const edgeClr=dragOverId===project.id?'#C8973A':isSelected?'#C8973A':violations.length>0?'rgba(192,57,43,0.5)':'#243447'
            return(
              <div key={project.id}
              draggable
              onDragStart={()=>setDragId(project.id)}
              onDragOver={e=>{e.preventDefault();setDragOverId(project.id)}}
              onDrop={()=>dropProject(project.id)}
              onDragEnd={()=>{setDragId(null);setDragOverId(null)}}
              onClick={()=>setSelectedProject(isSelected?null:project)}
              style={{background:'#162436',borderTop:`1px solid ${edgeClr}`,borderRight:`1px solid ${edgeClr}`,borderBottom:`1px solid ${edgeClr}`,borderLeft:`4px solid ${project.color||'#2E86AB'}`,borderRadius:10,padding:'14px 18px',cursor:'grab',transition:'border-color 0.15s',opacity:dragId===project.id?0.5:1}}
              onMouseEnter={e=>{if(!isSelected){const c='rgba(200,151,58,0.4)';e.currentTarget.style.borderTopColor=c;e.currentTarget.style.borderRightColor=c;e.currentTarget.style.borderBottomColor=c}}}
              onMouseLeave={e=>{if(!isSelected){const c=dragOverId===project.id?'#C8973A':violations.length>0?'rgba(192,57,43,0.5)':'#243447';e.currentTarget.style.borderTopColor=c;e.currentTarget.style.borderRightColor=c;e.currentTarget.style.borderBottomColor=c}}}>
                {/* Header */}
                <div style={{display:'flex',alignItems:'flex-start',gap:10,marginBottom:10}}>
                  <div style={{flex:1,minWidth:0}}>
                    <div style={{display:'flex',alignItems:'center',gap:8,marginBottom:3,flexWrap:'wrap' as const}}>
                      <span style={{fontSize:15,fontWeight:700,color:'#F4F6F8'}}>{project.name}</span>
                      <span style={{background:pclr.bg,color:'#fff',padding:'2px 7px',borderRadius:4,fontSize:11,fontWeight:700}}>{project.priority}</span>
                      <span style={{background:ragColor+'22',color:ragColor,border:`1px solid ${ragColor}44`,padding:'2px 8px',borderRadius:10,fontSize:11,fontWeight:700}}>
                        {project.rag==='Green'?'🟢':project.rag==='Amber'?'🟡':project.rag==='Red'?'🔴':'⚪'} {project.rag}
                      </span>
                      <span style={{color:sc(project.status),fontSize:11,fontWeight:600}}>{project.status}</span>
                      <span style={{fontSize:11,color:'#7A8FA6'}}>{teamShort(project.team)||'—'}</span>
                      <IntakeBubble x={project} size={13} apply={(f:any)=>setProjects((p:any[])=>p.map((r:any)=>r.id===project.id?{...r,...f}:r))}/>
                      <ReadinessPips kind="project" x={project} size={13} apply={(f:any)=>setProjects((p:any[])=>p.map((r:any)=>r.id===project.id?{...r,...f}:r))}/>
                      <JiraChip kind="project" x={project} size={10} apply={(f:any)=>setProjects((p:any[])=>p.map((r:any)=>r.id===project.id?{...r,...f}:r))}/><JiraChip link="jpd" kind="project" x={project} size={10} apply={(f:any)=>setProjects((p:any[])=>p.map((r:any)=>r.id===project.id?{...r,...f}:r))}/>
                      <TagEditor value={project.tags||[]} onChange={v=>setProjectTags(setProjects,project,v)} size={10} max={4}/>
                      {violations.length>0&&<span style={{background:'rgba(192,57,43,0.15)',border:'1px solid rgba(192,57,43,0.4)',borderRadius:5,padding:'2px 7px',fontSize:11,color:'#E74C3C'}}>⚠️ {violations.length} violation{violations.length!==1?'s':''}</span>}
                      {projectMilestones.length>0&&<span style={{background:'rgba(200,151,58,0.15)',border:'1px solid rgba(200,151,58,0.3)',borderRadius:5,padding:'2px 7px',fontSize:11,color:'#C8973A'}}>🏁 {projectMilestones.length} milestone{projectMilestones.length!==1?'s':''}</span>}
                    </div>
                    {project.description&&<div style={{fontSize:12,color:'#7A8FA6',lineHeight:1.4}}>{project.description}</div>}
                  </div>
                  <div style={{display:'flex',gap:5,flexShrink:0}} onClick={e=>e.stopPropagation()}>
                    <button onClick={()=>startEdit(project)} style={{...sel,fontSize:11,padding:'3px 8px'}}>Edit</button>
                    <button onClick={()=>deleteProject(project.id)} style={{...sel,fontSize:11,padding:'3px 8px',color:'#E74C3C',border:'1px solid #E74C3C'}}>Delete</button>
                  </div>
                </div>

                {/* Timeline */}
                {ps&&pe&&(
                  <div style={{marginBottom:10}}>
                    <div style={{display:'flex',justifyContent:'space-between',fontSize:11,color:'#7A8FA6',marginBottom:4}}>
                      <span>{fmt(project.start_date)}</span>
                      <span style={{color:daysLeft!==null&&daysLeft<0?'#E74C3C':daysLeft!==null&&daysLeft<30?'#E74C3C':daysLeft!==null&&daysLeft<60?'#D4820A':'#7A8FA6',fontWeight:daysLeft!==null&&daysLeft<60?700:400}}>
                        {daysLeft!==null&&daysLeft>0?`${daysLeft}d remaining`:daysLeft!==null&&daysLeft<=0?`${Math.abs(daysLeft)}d overdue`:'—'}
                      </span>
                      <span>{fmt(project.end_date)}</span>
                    </div>
                    <div style={{height:6,background:'#1E3048',borderRadius:3,overflow:'hidden',marginBottom:3,position:'relative'}}>
                      <div style={{height:'100%',width:`${progress}%`,background:project.color||'#2E86AB',borderRadius:3}}/>
                      {/* Milestone markers on timeline */}
                      {projectMilestones.map(m=>{
                        if(!d(m.date)) return null
                        const mPct=Math.max(0,Math.min(100,(d(m.date).getTime()-ps.getTime())/(pe.getTime()-ps.getTime())*100))
                        return(
                          <div key={m.id} title={`${m.name} — ${fmt(m.date)}`}
                            style={{position:'absolute',top:-3,left:`${mPct}%`,width:2,height:12,background:m.color||'#C8973A',zIndex:2,transform:'translateX(-50%)'}}/>
                        )
                      })}
                    </div>
                    <div style={{fontSize:10,color:'#7A8FA6'}}>{progress}% · {daysTotal}d total · {children.length} items · {projectMilestones.filter(m=>!m.completed).length} upcoming milestones</div>
                  </div>
                )}

                {/* Quick controls */}
                <div style={{display:'flex',gap:6,flexWrap:'wrap' as const,alignItems:'center'}} onClick={e=>e.stopPropagation()}>
                  <div style={{display:'flex',alignItems:'center',gap:3,fontSize:11}}>
                    <span style={{color:'#7A8FA6'}}>RAG:</span>
                    {['Green','Amber','Red','—'].map(r=>(
                      <button key={r} onClick={()=>updateField(project.id,'rag',r==='—'?null:r)}
                        style={{background:(project.rag===r||(!project.rag&&r==='—'))?(RAG_COLORS[r]||'#7A8FA6')+'33':'transparent',color:RAG_COLORS[r]||'#7A8FA6',border:`1px solid ${(project.rag===r||(!project.rag&&r==='—'))?(RAG_COLORS[r]||'#7A8FA6'):'#243447'}`,borderRadius:4,padding:'2px 7px',fontSize:11,cursor:'pointer',fontWeight:(project.rag===r||(!project.rag&&r==='—'))?700:400}}>
                        {r==='Green'?'🟢':r==='Amber'?'🟡':r==='Red'?'🔴':'⚪'} {r}
                      </button>
                    ))}
                  </div>
                  <select value={project.status} onChange={e=>updateField(project.id,'status',e.target.value)} style={{...sel,fontSize:11,padding:'2px 5px'}}>
                    {projectStatusesFor(space).map(s=><option key={s}>{s}</option>)}
                  </select>
                  <select value={project.priority} onChange={e=>updateField(project.id,'priority',e.target.value)} style={{...sel,fontSize:11,padding:'2px 5px'}}>
                    {PRIORITIES.map(p=><option key={p}>{p}</option>)}
                  </select>
                  <span style={{fontSize:11,color:'#7A8FA6',marginLeft:4}}>{children.length} items</span>
                  <span style={{fontSize:11,color:'#C8973A',marginLeft:4,cursor:'pointer',fontWeight:600}} onClick={()=>setSelectedProject(isSelected?null:project)}>
                    {isSelected?'▲ Close detail':'▼ View detail'}
                  </span>
                </div>

                {/* Violations */}
                {violations.length>0&&(
                  <div style={{background:'rgba(192,57,43,0.08)',border:'1px solid rgba(192,57,43,0.2)',borderRadius:6,padding:'10px 12px',marginTop:10}}>
                    <div style={{fontSize:11,fontWeight:700,color:'#E74C3C',marginBottom:8}}>
                      ⚠️ Timeline violations — window: {fmt(project.start_date)} → {fmt(project.end_date)}
                    </div>
                    {violations.map(v=><ViolationRow key={v.id} v={v} project={project} fmt={fmt} d={d}/>)}
                  </div>
                )}
              </div>
            )
          })}
          {filtered.length===0&&(
            <div style={{textAlign:'center',padding:60,color:'#7A8FA6'}}>
              <div style={{fontSize:32,marginBottom:12}}>📋</div>
              <div style={{fontSize:16,marginBottom:8}}>No initiatives yet</div>
              <div style={{fontSize:13}}>Click "+ New Initiative" to get started</div>
            </div>
          )}
        </div>
      </div>

      {/* Project detail panel */}
      {selectedProject&&(
  <ProjectDetail
    releases={releases}
    project={projects.find(p=>p.id===selectedProject.id)||selectedProject}
    epics={epics}
    setEpics={setEpics}
    items={items}
    setItems={setItems}
    projects={projects}
    setProjects={setProjects}
    milestones={milestones}
    setMilestones={setMilestones}
    tasks={tasks}
    setTasks={setTasks}
    onClose={()=>setSelectedProject(null)}
    d={d}
    fmt={fmt}
    ccrs={ccrs}
    ccrItems={ccrItems}
    roles={roles}
    people={people}
    projectRoles={projectRoles}
    setProjectRoles={setProjectRoles}
    itemAssignments={itemAssignments}
    setItemAssignments={setItemAssignments}
    sprints={sprints}
  />
)}

      {/* Add/Edit modal */}
      {adding&&(
        <div style={{position:'fixed',inset:0,background:'rgba(0,0,0,0.7)',zIndex:200,display:'flex',alignItems:'center',justifyContent:'center'}}>
          <div style={{background:'#162436',border:'1px solid #243447',borderRadius:12,padding:28,width:520,maxHeight:'85vh',overflowY:'auto'}}>
            <div style={{fontSize:16,fontWeight:700,color:'#F4F6F8',marginBottom:20}}>{editing?'Edit Initiative':'New Initiative'}</div>
            <div style={{display:'flex',flexDirection:'column',gap:14}}>
              <div>
                <div style={{fontSize:11,color:'#7A8FA6',marginBottom:4}}>Initiative Name *</div>
                <input value={form.name} onChange={e=>setForm(p=>({...p,name:e.target.value}))} placeholder="e.g. Peak Prep"
                  style={{width:'100%',background:'#1E3048',color:'#F4F6F8',border:'1px solid #243447',borderRadius:6,padding:'8px 10px',fontSize:13,boxSizing:'border-box' as const}}/>
              </div>
              <div>
                <div style={{fontSize:11,color:'#7A8FA6',marginBottom:4}}>Description</div>
                <textarea value={form.description} onChange={e=>setForm(p=>({...p,description:e.target.value}))} rows={2}
                  style={{width:'100%',background:'#1E3048',color:'#F4F6F8',border:'1px solid #243447',borderRadius:6,padding:'8px 10px',fontSize:13,boxSizing:'border-box' as const,resize:'vertical' as const,fontFamily:'inherit'}}/>
              </div>
              <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:12}}>
                {([['Priority','priority',PRIORITIES],['Status','status',projectStatusesFor(space)],['Team','team',TEAMS],['Effort','effort',EFFORTS]] as [string,string,string[]][]).map(([label,field,opts])=>(
                  <div key={field}>
                    <div style={{fontSize:11,color:'#7A8FA6',marginBottom:4}}>{label}{field==='effort'&&<span style={{color:'#7A8FA6',fontWeight:400}}> — sets default budget allocation %</span>}</div>
                    <select value={form[field]} onChange={e=>setForm(p=>({...p,[field]:e.target.value}))}
                      style={{width:'100%',background:'#1E3048',color:'#F4F6F8',border:'1px solid #243447',borderRadius:6,padding:'7px 8px',fontSize:12}}>
                      {field==='effort'&&<option value="">Not set (0%)</option>}
                      {opts.map(o=><option key={o} value={o}>{field==='effort'?`${o} (${EFFORT_ALLOC[o]}%)`:o}</option>)}
                    </select>
                  </div>
                ))}
                <div>
                  <div style={{fontSize:11,color:'#7A8FA6',marginBottom:4}}>RAG Status</div>
                  <select value={form.rag} onChange={e=>setForm(p=>({...p,rag:e.target.value}))}
                    style={{width:'100%',background:'#1E3048',color:'#F4F6F8',border:'1px solid #243447',borderRadius:6,padding:'7px 8px',fontSize:12}}>
                    <option value="Green">🟢 Green</option>
                    <option value="Amber">🟡 Amber</option>
                    <option value="Red">🔴 Red</option>
                  </select>
                </div>
                <div>
                  <div style={{fontSize:11,color:'#7A8FA6',marginBottom:4}}>Start Date</div>
                  <input type="date" value={form.start_date} onChange={e=>setForm(p=>({...p,start_date:e.target.value}))}
                    style={{width:'100%',background:'#1E3048',color:'#F4F6F8',border:'1px solid #243447',borderRadius:6,padding:'7px 10px',fontSize:12,boxSizing:'border-box' as const}}/>
                </div>
                <div>
                  <div style={{fontSize:11,color:'#7A8FA6',marginBottom:4}}>End Date</div>
                  <input type="date" value={form.end_date} disabled={!!form.ongoing} onChange={e=>setForm(p=>({...p,end_date:e.target.value}))}
                    style={{width:'100%',background:'#1E3048',color:'#F4F6F8',border:'1px solid #243447',borderRadius:6,padding:'7px 10px',fontSize:12,boxSizing:'border-box' as const,opacity:form.ongoing?0.4:1}}/>
                </div>
              </div>
              <label style={{display:'flex',alignItems:'center',gap:8,fontSize:12,color:'#F4F6F8',cursor:'pointer'}}>
                <input type="checkbox" checked={!!form.ongoing} onChange={e=>setForm(p=>({...p,ongoing:e.target.checked}))}/>
                ∞ Ongoing / open-ended — no fixed end date (long-running vendor deliverables); track via milestones
              </label>
              <div>
                <div style={{fontSize:11,color:'#7A8FA6',marginBottom:8}}>Initiative Color</div>
                <div style={{display:'flex',gap:8,flexWrap:'wrap' as const}}>
                  {COLORS.map(c=>(
                    <div key={c} onClick={()=>setForm(p=>({...p,color:c}))}
                      style={{width:28,height:28,borderRadius:6,background:c,cursor:'pointer',border:form.color===c?'3px solid #F4F6F8':'3px solid transparent'}}/>
                  ))}
                </div>
              </div>
            </div>
            <div style={{display:'flex',gap:8,justifyContent:'flex-end',marginTop:20}}>
              <button onClick={()=>{setAdding(false);setEditing(null);setForm({...empty})}} style={sel}>Cancel</button>
              <button onClick={saveProject} disabled={saving||!form.name.trim()}
                style={{background:'#C8973A',color:'#0D1B2A',border:'none',borderRadius:6,padding:'8px 20px',fontWeight:700,cursor:'pointer',fontSize:13,opacity:saving?0.7:1}}>
                {saving?'Saving...':(editing?'Save Changes':'Create Initiative')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
// ── BACKLOG ───────────────────────────────────────────────────────────────
// Top-level so its identity is stable across renders — defining it inside
// Backlog remounts the input on every keystroke and drops focus
function PanelField({label,field,type='text',selected,upd}:{label:string,field:string,type?:string,selected:any,upd:any}) {
  if(!selected) return null
  const val=selected[field]??''
  return(
    <div>
      <div style={{fontSize:11,color:'#7A8FA6',marginBottom:4,letterSpacing:0.5}}>{label}</div>
      {type==='textarea'
        ?<textarea value={val} onChange={e=>upd(selected.id,field,e.target.value)} rows={3} style={{width:'100%',background:'#1E3048',color:'#F4F6F8',border:'1px solid #243447',borderRadius:6,padding:'7px 10px',fontSize:13,boxSizing:'border-box' as const,resize:'vertical' as const,fontFamily:'inherit'}}/>
        :type==='date'
        ?<input type="date" value={val} onChange={e=>upd(selected.id,field,e.target.value)} style={{width:'100%',background:'#1E3048',color:'#F4F6F8',border:'1px solid #243447',borderRadius:6,padding:'7px 10px',fontSize:13,boxSizing:'border-box' as const}}/>
        :type==='number'
        ?<input type="number" value={val} onChange={e=>upd(selected.id,field,parseFloat(e.target.value)||null)} style={{width:'100%',background:'#1E3048',color:'#F4F6F8',border:'1px solid #243447',borderRadius:6,padding:'7px 10px',fontSize:13,boxSizing:'border-box' as const}}/>
        :<input type="text" value={val} onChange={e=>upd(selected.id,field,e.target.value)} style={{width:'100%',background:'#1E3048',color:'#F4F6F8',border:'1px solid #243447',borderRadius:6,padding:'7px 10px',fontSize:13,boxSizing:'border-box' as const}}/>
      }
    </div>
  )
}

function Backlog({mode='list',items,setItems,projects,setProjects,space,ccrs=[],ccrItems=[],setCcrItems,epics=[],setEpics,sustainPct=30,releases=[],setReleases,milestones=[],setMilestones}:{mode?:string,items:any[],setItems:any,projects:any[],setProjects:any,space:string,ccrs?:any[],ccrItems?:any[],setCcrItems?:any,epics?:any[],setEpics?:any,sustainPct?:number,releases?:any[],setReleases?:any,milestones?:any[],setMilestones?:any}) {
  // CCR membership helpers — the link is a junction row, edited from either side
  const itemCcrLink=(itemId:any)=>{const l=(ccrItems as any[]).find((x:any)=>x.item_id===itemId);return l?{link:l,ccr:(ccrs as any[]).find((c:any)=>c.id===l.ccr_id)}:null}
  async function detachItemCcr(itemId:any){
    const found=itemCcrLink(itemId);if(!found)return
    setCcrItems((prev:any[])=>prev.filter((l:any)=>l.item_id!==itemId))
    const{error}=await supabase.from('ccr_items').delete().eq('item_id',itemId)
    if(error){alert('Failed to remove CCR link: '+error.message)}
  }
  async function attachItemCcr(itemId:any,ccrId:any){
    if(!ccrId)return
    if((ccrItems as any[]).some((l:any)=>l.item_id===itemId))return
    setCcrItems((prev:any[])=>[...prev,{ccr_id:ccrId,item_id:itemId}])
    const{error}=await supabase.from('ccr_items').insert({ccr_id:ccrId,item_id:itemId})
    if(error){setCcrItems((prev:any[])=>prev.filter((l:any)=>!(l.ccr_id===ccrId&&l.item_id===itemId)));alert('Failed to link CCR: '+error.message)}
  }
 const [ft,setFt]=useState('All')
  const [fp,setFp]=useState('All')
  const [fs,setFs]=useState('All')
  const [fst,setFst]=useState('All')
  const [fpp,setFpp]=useState('All')
  const [fep,setFep]=useState('All') // epic filter: 'All' | '__none' | epic id
  const [ftag,setFtag]=useState('All') // tag filter: 'All' | '__none' | tag name
  const allTags=useTags()
  const [seg,setSegState]=useState<string>(()=>{try{return localStorage.getItem('pg_backlog_seg')||'all'}catch{return 'all'}}) // 'all' | 'new' | 'sustain'
  const setSeg=(v:string)=>{setSegState(v);try{localStorage.setItem('pg_backlog_seg',v)}catch{}}
  const wtOf=(item:any)=>workTypeOfItem(item,projects)
  const [groupBy,setGroupByState]=useState<string>(()=>{try{return localStorage.getItem('pg_backlog_group')||'none'}catch{return 'none'}})
  const setGroupBy=(v:string)=>{setGroupByState(v);try{localStorage.setItem('pg_backlog_group',v)}catch{}}
  // An epic with a project only holds stories from that project; an epic with no project yet holds any
  const epicOf=(item:any)=>{
    if(!item.epic_id)return null
    const e=(epics as any[]).find(x=>x.id===item.epic_id)
    if(!e)return null
    if(!e.project_id)return e
    // No initiative on the item: still show its epic (it takes the epic's initiative when saved)
    if(!item.parent_project)return e
    const pr=projects.find((p:any)=>p.id===e.project_id)
    return pr&&pr.name===item.parent_project?e:null
  }
  const [selEpicId,setSelEpicId]=useState<any>(null)
  const [dragEpic,setDragEpic]=useState<any>(null) // epic being dragged to a new rank
  const [overEpic,setOverEpic]=useState<any>(null)
  // List, or quarter planning for tech debt / OpEx
  const [moreF,setMoreFS]=useState<boolean>(()=>{try{return localStorage.getItem('pg_backlog_more')==='1'}catch{return false}})
  const setMoreF=(v:boolean)=>{setMoreFS(v);try{localStorage.setItem('pg_backlog_more',v?'1':'0')}catch{}}
  // The Planning tab shows the planning board; the Backlog tab the list
  const planning=mode==='plan'&&space==='work'
  const [frl,setFrl]=useState('All') // release filter: 'All' | '__none' | month
  const [relMgr,setRelMgr]=useState(false)
  const [kind,setKindState]=useState<string>(()=>{try{return localStorage.getItem('pg_backlog_kind')||'all'}catch{return 'all'}}) // 'all' | 'epics' | 'stories'
  const setKind=(v:string)=>{setKindState(v);try{localStorage.setItem('pg_backlog_kind',v)}catch{}}
  const [frt,setFrt]=useState('All')
  const [frg,setFrg]=useState('All')
  const [fvn,setFvn]=useState('All')
  const [fef,setFef]=useState('All')
  const [fsev,setFsev]=useState('All') // bug severity filter
  const [srch,setSrch]=useState('')
  // Power search (see PowerSearch): words match any column, field:value one column, -term excludes
  const intakeStages=useIntakeStages()
  const srchTerms=parseSearch(srch)
  const srchCtx={epics:epics as any[],projects,intakeStages}
  const srchMatch=(x:any,kind:'item'|'epic'='item')=>matchSearch(x,kind,srchTerms,srchCtx)
  const [sf,setSf]=useState(false)
  const [sortCol,setSortCol]=useState('priority')
  const [sortDir,setSortDir]=useState<'asc'|'desc'>('asc')
  const [did,setDid]=useState(null)
  const [doid,setDoid]=useState(null)
  const [sac,setSac]=useState(false)
  const [ncn,setNcn]=useState('')
  const [cc,setCc]=useState([])
  const [ai,setAi]=useState(false)
  const [sav,setSav]=useState(false)
  const [selected,setSelected]=useState(null)
  const [ni,setNi]=useState({name:'',priority:'P3',swimlane:'POS',team:'Consumer Experience',effort:'M',status:'Backlog',request_type:'Enhancement',region:'',vendor:'Deckers',description:''})
  const [vendors,setVendors]=useState(['Deckers','Salesforce','GreyOrange','Legion','SafeSize','ID.me','Adyen','Agilence','Boomi'])
  const [swimlaneOpts,setSwimOpts]=useState([...SWIMLANES])
  const [statusOpts,setStatusOpts]=useState([...statusesFor(space)])
  // Column order (drag the headers); saved per browser
  const {order:colOrder,move:moveCol,reset:resetCols,isDefault:colsDefault}=useBacklogColumns()
  const [dragCol,setDragCol]=useState<string|null>(null),[overCol,setOverCol]=useState<string|null>(null)
  // ── Universal CSV import: upsert by RTL id or Jira key; any provided column updates; blank cells never touch
  const [jrOpen,setJrOpen]=useState(false)
  const [jrRows,setJrRows]=useState<any[]>([])
  const [jrProj,setJrProj]=useState('')
  const [jrErr,setJrErr]=useState('')
  const [jrBusy,setJrBusy]=useState(false)
  const [jrDone,setJrDone]=useState('')
  function parseCsv(text:string):string[][]{
    // RFC-4180-ish: quoted fields may contain commas, newlines, and "" escapes
    const rows:string[][]=[];let row:string[]=[];let cur='';let q=false
    for(let i=0;i<text.length;i++){
      const ch=text[i]
      if(q){
        if(ch==='"'){if(text[i+1]==='"'){cur+='"';i++}else q=false}
        else cur+=ch
      }else{
        if(ch==='"')q=true
        else if(ch===','){row.push(cur);cur=''}
        else if(ch==='\n'||ch==='\r'){
          if(ch==='\r'&&text[i+1]==='\n')i++
          row.push(cur);cur=''
          if(row.some(c=>c.trim()!==''))rows.push(row)
          row=[]
        }
        else cur+=ch
      }
    }
    row.push(cur);if(row.some(c=>c.trim()!==''))rows.push(row)
    return rows
  }
  const normPri=(p:string)=>{
    if(/^p[1-4]$/i.test(p.trim()))return p.trim().toUpperCase()
    return /highest|blocker/i.test(p)?'P1':/high|critical|major/i.test(p)?'P2':/low/i.test(p)?'P4':/medium/i.test(p)?'P3':null
  }
  const normType=(t:string)=>{
    const exact=REQUEST_TYPES.find(x=>x.toLowerCase()===t.trim().toLowerCase())
    if(exact)return exact
    return /bug|defect/i.test(t)?'Bug':/debt|test/i.test(t)?'Tech Debt':/epic|initiative|story|task|improvement|enhancement|request|feature/i.test(t)?'Enhancement':null
  }
  const normStatus=(st:string):string|null=>{
    const exact=statusesFor(space).find(x=>x.toLowerCase()===st.trim().toLowerCase())
    if(exact)return exact
    const x=(st||'').toLowerCase()
    if(space==='home'){
      if(/done|closed|resolved|complete/.test(x))return 'Done'
      if(/progress|development|doing/.test(x))return 'In Progress'
      if(/block|wait/.test(x))return 'Waiting'
      if(/won.?t|kill|cancel/.test(x))return "Won't Do"
      return /to do|todo|open|backlog|new/.test(x)?'To Do':null
    }
    if(/kill|won.?t|cancel|will not/.test(x))return 'Killed'
    if(/done|closed|resolved|complete/.test(x))return 'Done'
    if(/release|deploy/.test(x))return 'Ready to Release'
    if(/accept|uat/.test(x))return 'Ready for Acceptance'
    if(/ready for test|ready for qa/.test(x))return 'Ready for Test'
    if(/test|qa|verification/.test(x))return 'In Test'
    if(/code review|review|pr\b/.test(x))return 'Code Review'
    if(/progress|development|doing/.test(x))return 'In Progress'
    if(/block|impedi|vendor/.test(x))return 'Blocked'
    if(/^ready|selected/.test(x))return 'Ready'
    if(/to do|todo|open|backlog|new|requirement/.test(x))return 'Backlog'
    return null
  }
  const normEffort=(e:string)=>{const u=e.trim().toUpperCase();return ['XS',...EFFORTS].includes(u)?u:null}
  const normDate=(d:string)=>{
    if(/^\d{4}-\d{2}-\d{2}$/.test(d.trim()))return d.trim()
    const t=Date.parse(d);if(isNaN(t))return null
    const dd=new Date(t);return `${dd.getFullYear()}-${String(dd.getMonth()+1).padStart(2,'0')}-${String(dd.getDate()).padStart(2,'0')}`
  }
  function analyzeCsv(text:string){
    setJrErr('');setJrDone('')
    const rows=parseCsv(text)
    if(rows.length<2){setJrErr('Could not read the file — no data rows found.');return}
    const head=rows[0].map(h=>h.trim().toLowerCase())
    const col=(re:RegExp)=>head.findIndex(h=>re.test(h))
    const cKey=col(/^(issue ?key|jira ?key|key)$/)
    const cRtl=col(/^(id|item ?id|rtl( ?id)?)$/)
    const cName=col(/^(summary|name|item|title)$/)
    const cType=col(/^(issue ?type|type|request ?type)$/)
    const cPri=col(/^(priority|pri)$/)
    const cSt=col(/^status$/)
    const cDesc=col(/^description$/)
    const cProj=col(/^(project|initiative)$/)
    const cEff=col(/^(size|effort)$/)
    const cVen=col(/^vendor$/)
    const cVDate=col(/^vendor ?(delivery ?)?date$/)
    if(cKey<0&&cRtl<0&&cName<0){setJrErr('Need at least one of: "Issue key" / "Jira Key", "ID" / "RTL ID", or "Summary" / "Name". Found: '+rows[0].join(', '));return}
    const byJira=new Map(items.filter(i=>i.jira_key).map(i=>[String(i.jira_key).toUpperCase(),i]))
    const byRtl=new Map(items.map(i=>[String(i.item_id).toUpperCase(),i]))
    const projByName=new Map(projects.map((p:any)=>[p.name.toLowerCase(),p]))
    const defaultProj=jrProj?projects.find(p=>p.id===jrProj):null
    const out=rows.slice(1).map(r=>{
      const v=(c:number)=>c>=0?(r[c]||'').trim():''
      const jira=v(cKey).toUpperCase()
      const rtl=v(cRtl).toUpperCase()
      const name=v(cName)
      const notes:string[]=[]
      // ---- match: RTL id first (authoritative), then jira key
      const byR=rtl?byRtl.get(rtl):null
      const byJ=jira?byJira.get(jira):null
      if(rtl&&!byR)return{mode:'skip',key:rtl||jira,name,reason:`RTL id ${rtl} not found — ids are system-assigned, remove the column to insert as new`}
      if(byR&&byJ&&byR.id!==byJ.id)return{mode:'skip',key:rtl,name,reason:`${rtl} and ${jira} are different items — fix the row`}
      const existing=byR||byJ
      // ---- parse provided fields (blank = not provided = untouched)
      const fields:any={}
      if(name)fields.name=name
      if(v(cType)){const t=normType(v(cType));if(t)fields.request_type=t;else notes.push(`type "${v(cType)}" not recognized`)}
      if(v(cPri)){const p=normPri(v(cPri));if(p)fields.priority=p;else notes.push(`priority "${v(cPri)}" not recognized`)}
      if(v(cSt)){const st=normStatus(v(cSt));if(st)fields.status=st;else notes.push(`status "${v(cSt)}" not recognized — keeping current`)}
      if(v(cDesc))fields.description=v(cDesc).slice(0,500)
      if(v(cEff)){const e=normEffort(v(cEff));if(e)fields.effort=e;else notes.push(`size "${v(cEff)}" not recognized`)}
      if(v(cVen))fields.vendor=v(cVen)
      if(v(cVDate)){const d=normDate(v(cVDate));if(d)fields.vendor_delivery_date=d;else notes.push(`vendor date "${v(cVDate)}" not parseable`)}
      if(v(cProj)){
        const pr:any=projByName.get(v(cProj).toLowerCase())
        if(pr){fields.parent_project=pr.name;if(pr.team)fields.team=pr.team}
        else notes.push(`initiative "${v(cProj)}" not found — ignored`)
      }
      if(jira)fields.jira_key=jira
      if(existing){
        // ---- update: keep only real changes
        const changes:any={}
        Object.keys(fields).forEach(k=>{if((existing[k]??'')!==(fields[k]??'')&&fields[k]!==existing[k])changes[k]=fields[k]})
        if(changes.vendor_delivery_date)changes.vendor_date_changed_at=new Date().toISOString()
        if(Object.keys(changes).length===0)return{mode:'skip',key:existing.item_id,name:existing.name,reason:notes.length?notes.join(' · '):'no changes'}
        const summary=Object.keys(changes).filter(k=>k!=='vendor_date_changed_at').map(k=>{
          const label=k==='parent_project'?'project':k==='request_type'?'type':k==='vendor_delivery_date'?'vendor date':k
          return `${label}: ${existing[k]||'—'} → ${changes[k]}`
        }).join(' · ')
        return{mode:'update',key:existing.item_id,name:existing.name,existingId:existing.id,existingStatus:existing.status,changes,summary,notes}
      }
      // ---- insert: needs a name
      if(!name)return{mode:'skip',key:jira||'(no key)',name:'',reason:'new row without a Summary/Name — nothing to create'}
      if(!fields.parent_project&&defaultProj){fields.parent_project=defaultProj.name;if(defaultProj.team)fields.team=defaultProj.team}
      return{mode:'insert',key:jira||'—',name,fields,notes,
        summary:[fields.request_type||'Enhancement',fields.priority||'P3',fields.status||firstStatus(space),fields.parent_project||'no initiative'].join(' · ')}
    }).filter(Boolean)
    if(!(out as any[]).some((r:any)=>r.mode!=='skip')&&(out as any[]).length===0){setJrErr('No usable rows found.');return}
    setJrRows(out as any[])
  }
  async function runImport(){
    setJrBusy(true)
    let cur=[...items]
    const inserts=jrRows.filter(r=>r.mode==='insert')
    const updates=jrRows.filter(r=>r.mode==='update')
    let inserted=0,updated=0
    if(inserts.length){
      const base=parseInt(/^RTL-(\d+)$/.exec(nextItemId(cur))![1],10)
      const payloads=inserts.map((r,ix)=>({
        item_id:`RTL-${String(base+ix).padStart(3,'0')}`,
        name:r.fields.name,description:r.fields.description||null,jira_key:r.fields.jira_key||null,
        request_type:r.fields.request_type||'Enhancement',priority:r.fields.priority||'P3',
        status:r.fields.status||(firstStatus(space)),effort:r.fields.effort||'M',
        swimlane:'POS',region:'',vendor:r.fields.vendor||'',flagged:false,
        vendor_delivery_date:r.fields.vendor_delivery_date||null,
        parent_project:r.fields.parent_project||null,team:r.fields.team||null,
        sort_order:cur.length+ix,space,
      }))
      const{data,error}=await supabase.from('items').insert(payloads).select()
      if(error){setJrErr('Insert failed: '+error.message);setJrBusy(false);return}
      if(data){setItems((prev:any[])=>[...prev,...data]);cur=[...cur,...data];inserted=data.length}
    }
    for(const r of updates){
      const{status,...rest}=r.changes
      if(Object.keys(rest).length){
        setItems((prev:any[])=>prev.map(i=>i.id===r.existingId?{...i,...rest}:i))
        cur=cur.map(i=>i.id===r.existingId?{...i,...rest}:i)
        const{error}=await supabase.from('items').update(rest).eq('id',r.existingId)
        if(error){setJrErr(`Update failed on ${r.key}: `+error.message);setJrBusy(false);return}
      }
      if(status){
        await applyItemStatus(cur,setItems,r.existingId,status)
        // mirror the same transform locally so later rows compute ranks against fresh data
        if(!ITEM_TERMINAL.includes(status)){
          cur=cur.map(i=>i.id===r.existingId?{...i,status}:i)
        }else{
          const active=cur.filter(i=>i.id!==r.existingId&&!ITEM_TERMINAL.includes(i.status)&&i.priority!=='P1'&&i.priority!=='P2')
            .sort((a,b)=>(a.committed_priority??a.sort_order??999)-(b.committed_priority??b.sort_order??999))
          const rank=new Map(active.map((i,idx)=>[i.id,idx]))
          cur=cur.map(i=>i.id===r.existingId?{...i,status,committed_priority:null}:rank.has(i.id)?{...i,committed_priority:rank.get(i.id)}:i)
        }
      }
      updated++
    }
    setJrBusy(false)
    setJrRows([])
    setJrDone(`Imported ${inserted} new item${inserted!==1?'s':''}, updated ${updated} item${updated!==1?'s':''}.`)
  }
  useEffect(()=>{setStatusOpts([...statusesFor(space)])},[space])
  const [rtOpts,setRtOpts]=useState([...REQUEST_TYPES])
  const [regionOpts,setRegionOpts]=useState(['North America','EMEA','Japan','China','Global','NA/EMEA/JP'])

  // Parent options driven by projects table
  // Initiatives to pick from: open ones, A–Z (an item already on a closed one keeps showing it)
  const parentOpts=projects.filter((p:any)=>!PROJECT_TERMINAL.includes(p.status)).map((p:any)=>p.name).sort((a:string,b:string)=>a.localeCompare(b))

  const fc=items.filter(i=>i.flagged&&!isClosed(i)).length

  function sortVal(item,col){
    switch(col){
      case 'priority': return PRIORITY_ORDER[item.priority]??4
      case 'item_id': return item.item_id||''
      case 'name': return item.name?.toLowerCase()||''
      case 'swimlane': return item.swimlane?.toLowerCase()||''
      case 'status': return item.status?.toLowerCase()||''
      case 'team': return item.team?.toLowerCase()||''
      case 'effort': return ['S','M','L','XL'].indexOf(item.effort)
      case 'parent_project': return item.parent_project?.toLowerCase()||'zzz'
      case 'epic': return epicOf(item)?.name.toLowerCase()||'zzz'
      case 'work_type': return wtOf(item)
      case 'request_type': return item.request_type?.toLowerCase()||''
      case 'region': return item.region?.toLowerCase()||''
      case 'vendor': return item.vendor?.toLowerCase()||''
      case 'wsjf': return parseFloat(item.wsjf)||0
      case 'rice': return rice(item)||0
      case 'reach': return item.reach||0
      case 'impact': return item.impact||0
      case 'confidence': return item.confidence||0
      case 'start_date': return item.start_date||'9999'
      case 'end_date': return item.end_date||'9999'
      case 'committed_priority': return item.committed_priority??999
      case 'vendor_delivery_date': return item.vendor_delivery_date||'9999'
      case 'owner': return item.owner?.toLowerCase()||'zzz'
      default: return item.sort_order
    }
  }

const sorted=items.filter(i=>!isItemDone(i)).sort((a,b)=>{
    const pa=PRIORITY_ORDER[a.priority]??4,pb=PRIORITY_ORDER[b.priority]??4
    // P1/P2 always stay at top
    if(pa<=1&&pb>1) return -1
    if(pa>1&&pb<=1) return 1
    if(pa<=1&&pb<=1) return pa-pb
    // For all other sorts — use committed_priority as tiebreaker
    if(sortCol==='priority'){
      if(pa!==pb) return sortDir==='asc'?pa-pb:pb-pa
      const am=a.committed_priority??a.sort_order??999,bm=b.committed_priority??b.sort_order??999
      return am-bm
    }
    const av=sortVal(a,sortCol),bv=sortVal(b,sortCol)
    const dir=sortDir==='asc'?1:-1
    if(av<bv) return -1*dir
    if(av>bv) return 1*dir
    // Tiebreaker — committed_priority
    const am=a.committed_priority??a.sort_order??999,bm=b.committed_priority??b.sort_order??999
    return am-bm
  })

  // Manual rank entry — place item at typed position, renumber everything else
  function setRank(item,target){
    if(item.priority==='P1'||item.priority==='P2') return
    const nonP12=items.filter(i=>i.priority!=='P1'&&i.priority!=='P2'&&!isItemDone(i))
      .sort((a,b)=>(a.committed_priority??a.sort_order??999)-(b.committed_priority??b.sort_order??999))
    const without=nonP12.filter(i=>i.id!==item.id)
    const pos=Math.max(0,Math.min(isNaN(target)?0:target,without.length))
    const reordered=[...without.slice(0,pos),item,...without.slice(pos)]
    const updated=reordered.map((i,idx)=>({...i,committed_priority:idx}))
    const changed=updated.filter(u=>{const o=items.find(i=>i.id===u.id);return o&&o.committed_priority!==u.committed_priority})
    setItems(prev=>prev.map(i=>{const u=changed.find(u=>u.id===i.id);return u?{...i,committed_priority:u.committed_priority}:i}))
    Promise.all(changed.map(u=>supabase.from('items').update({committed_priority:u.committed_priority}).eq('id',u.id))).then()
  }
  // Commit / Uncommit from the Backlog row itself — same behavior as everywhere else:
  // if the item's parent project has real dates, commit straight to them; if the
  // project is undated or ∞, open an inline picker instead of guessing dates for you.
  const [bcId,setBcId]=useState<any>(null)
  const [bcStart,setBcStart]=useState('')
  const [bcEnd,setBcEnd]=useState('')
  async function commitBacklogItem(item:any){
    const proj=projects.find((p:any)=>p.name===item.parent_project)
    if(proj&&proj.start_date&&proj.end_date&&!proj.ongoing){
      const upd={start_date:proj.start_date,end_date:proj.end_date}
      setItems((prev:any[])=>prev.map((i:any)=>i.id===item.id?{...i,...upd}:i))
      await supabase.from('items').update(upd).eq('id',item.id)
      return
    }
    const today=new Date();const iso=(d:Date)=>`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`
    setBcStart(proj?.start_date&&proj.start_date>iso(today)?proj.start_date:iso(today))
    setBcEnd(iso(new Date(+today+30*86400000)))
    setBcId(item.id)
  }
  async function confirmBacklogCommit(){
    if(!bcId||!bcStart||!bcEnd)return
    if(bcEnd<bcStart){alert('End date is before start date.');return}
    const upd={start_date:bcStart,end_date:bcEnd}
    setItems((prev:any[])=>prev.map((i:any)=>i.id===bcId?{...i,...upd}:i))
    setBcId(null)
    await supabase.from('items').update(upd).eq('id',bcId)
  }
  async function uncommitBacklogItem(item:any){
    setItems((prev:any[])=>prev.map((i:any)=>i.id===item.id?{...i,start_date:null,end_date:null}:i))
    await supabase.from('items').update({start_date:null,end_date:null}).eq('id',item.id)
  }


  // Filter choices: only open work (closed items aren't in this list, so neither are closed
  // initiatives, epics or statuses)
  // Initiatives: every open one, plus any named by open stories or epics (an initiative with
  // only epics, or nothing yet, is still worth filtering to)
  const filterInits=[...new Set([
    ...sorted.map((i:any)=>i.parent_project),
    ...(epics as any[]).filter((e:any)=>spaceOf(e)===space&&!ITEM_TERMINAL.includes(e.status)).map((e:any)=>epicProject(e,projects)?.name),
    ...projects.filter((p:any)=>(p.space||'work')===space).map((p:any)=>p.name),
  ].filter(Boolean))]
    .filter(n=>{const p=projects.find((x:any)=>x.name===n);return !p||!PROJECT_TERMINAL.includes(p.status)}).sort((a:any,b:any)=>String(a).localeCompare(String(b)))
  const filterEpics=(()=>{
    const list=(epics as any[]).filter(e=>spaceOf(e)===space&&!ITEM_TERMINAL.includes(e.status))
      .map(e=>({e,pn:projects.find((p:any)=>p.id===e.project_id)?.name||''}))
      .filter(({pn})=>fpp==='All'||pn===fpp)
    const dup=new Set(list.map(x=>x.e.name).filter((n,i,a)=>a.indexOf(n)!==i))
    return list.map(x=>({e:x.e,label:dup.has(x.e.name)?`${x.e.name} (${x.pn||'no initiative'})`:x.e.name}))
      .sort((a,b)=>a.label.localeCompare(b.label))
  })()
  // Tags: how many open stories and epics use each; keep records in step on rename / delete
  const tagUses=(n:string)=>items.filter((i:any)=>!ITEM_TERMINAL.includes(i.status)&&(i.tags||[]).includes(n)).length+(epics as any[]).filter((e:any)=>!ITEM_TERMINAL.includes(e.status)&&(e.tags||[]).includes(n)).length
    +projects.filter((p:any)=>!PROJECT_TERMINAL.includes(p.status)&&(p.tags||[]).includes(n)).length
  // The tag filter: a story or epic matches on its own tags or its initiative's
  const tagMatch=(own:any,init:any)=>{const all=[...(own||[]),...(init?.tags||[])];return ftag==='All'||(ftag==='__none'?!all.length:all.includes(ftag))}
  const tagRenamed=(from:string,to:string)=>{
    const f=(x:any)=>(x.tags||[]).includes(from)?{...x,tags:x.tags.map((t:string)=>t===from?to:t)}:x
    setItems((p:any[])=>p.map(f));setEpics?.((p:any[])=>p.map(f));setProjects((p:any[])=>p.map(f));if(ftag===from)setFtag(to)
  }
  const tagDeleted=(name:string)=>{
    const f=(x:any)=>(x.tags||[]).includes(name)?{...x,tags:x.tags.filter((t:string)=>t!==name)}:x
    setItems((p:any[])=>p.map(f));setEpics?.((p:any[])=>p.map(f));setProjects((p:any[])=>p.map(f));if(ftag===name)setFtag('All')
  }
  const tagProps={uses:tagUses,onRenamed:tagRenamed,onDeleted:tagDeleted}
  // What a story inherits when its own quarter / release is empty: the quarter of its Tech
  // Debt initiative (or its epic), and its epic's release
  function inheritedPlan(it:any){
    const ep=it.epic_id?(epics as any[]).find((e:any)=>e.id===it.epic_id):null
    const bucket=projects.find((p:any)=>p.name===it.parent_project&&p.sustain_quarter)
    const q=bucket?.sustain_quarter||ep?.plan_quarter||null
    return{q,qFrom:bucket?.sustain_quarter?'initiative':'epic',rel:ep?.release_month||null,epic:ep?.name||''}
  }
  const preSeg=sorted.filter(item=>{
    if(ft!=='All'&&item.team!==ft) return false
    if(fp!=='All'&&item.priority!==fp) return false
    if(fs!=='All'&&item.swimlane!==fs) return false
    if(fst!=='All'&&item.status!==fst) return false
    if(fpp!=='All'&&item.parent_project!==fpp) return false
    if(fep==='__none'&&epicOf(item)) return false
    if(fep!=='All'&&fep!=='__none'&&epicOf(item)?.id!==fep) return false
    if(!tagMatch(item.tags,projects.find((p:any)=>p.name===item.parent_project))) return false
    if(frt!=='All'&&item.request_type!==frt) return false
    if(frg!=='All'&&item.region!==frg) return false
    if(fvn!=='All'&&item.vendor!==fvn) return false
    if(frl!=='All'&&(frl==='__none'?!!item.release_month:item.release_month!==frl)) return false
    if(fef!=='All'&&item.effort!==fef) return false
    if(fsev!=='All'&&!(isBug(item)&&(fsev==='__none'?!item.severity:item.severity===fsev))) return false
    if(sf&&!item.flagged) return false
    if(!srchMatch(item)) return false
    return true
  })
  const filtered=seg==='all'?preSeg:preSeg.filter(i=>wtOf(i)===seg)

  // Epics shown alongside stories, with the same filters (flagged applies only to stories, so
  // it hides epics), in epic rank order
  const epicProjName=(e:any)=>epicProject(e,projects)?.name||''
  const epicRankSort=(a:any,b:any)=>(a.manual_rank??1e9)-(b.manual_rank??1e9)||(PRIORITY_ORDER[a.priority]??4)-(PRIORITY_ORDER[b.priority]??4)||epicProjName(a).localeCompare(epicProjName(b))||(a.sort_order??0)-(b.sort_order??0)
  // Open epics in the current filters, before the work type tab (the tab counts include them)
  const preSegEpics=kind==='stories'||sf||fep==='__none'?[]
    :(epics as any[]).filter(e=>spaceOf(e)===space&&!ITEM_TERMINAL.includes(e.status)
      &&(ft==='All'||e.team===ft)&&(fp==='All'||e.priority===fp)&&(fst==='All'||e.status===fst)&&(fef==='All'||e.effort===fef)
      &&(fs==='All'||e.swimlane===fs)&&(frt==='All'||e.request_type===frt)&&(frg==='All'||e.region===frg)&&(fvn==='All'||e.vendor===fvn)
      &&(frl==='All'||(frl==='__none'?!e.release_month:e.release_month===frl))
      &&(fpp==='All'||epicProjName(e)===fpp)&&(fep==='All'||fep===e.id)
      &&tagMatch(e.tags,projects.find((p:any)=>p.id===e.project_id))
      &&srchMatch(e,'epic'))
      .sort(epicRankSort)
  const visibleEpics=seg==='all'?preSegEpics:preSegEpics.filter(e=>epicWorkType(e,projects)===seg)
  // Tab counts: open stories and open epics in the current filters (done stories don't count)
  const segCount=(k:string)=>{
    const st=preSeg.filter(i=>!ITEM_TERMINAL.includes(i.status)&&(k==='all'||wtOf(i)===k)).length
    const ep=preSegEpics.filter(e=>k==='all'||epicWorkType(e,projects)===k).length
    return st+ep
  }
  // Effort-weighted split of open work in the current filters (stories, plus epics with no open
  // stories counted by their own effort), against the sustain share
  const segPts:any={new:0,sustain:0}
  preSeg.filter(i=>!ITEM_TERMINAL.includes(i.status)).forEach(i=>{segPts[capacityShare(wtOf(i))]+=EFFORT_POINTS[i.effort]??2})
  preSegEpics.filter(e=>!(items as any[]).some(i=>i.epic_id===e.id&&!ITEM_TERMINAL.includes(i.status))).forEach(e=>{segPts[capacityShare(epicWorkType(e,projects))]+=EFFORT_POINTS[e.effort]??2})
  const segTotal=segPts.new+segPts.sustain
  const segNewPct=segTotal?Math.round(segPts.new/segTotal*100):null
  // Rank an epic at a position (1 = top) among the open epics, renumbering the rest
  async function rankEpic(epic:any,pos:number){
    const list=(epics as any[]).filter(e=>spaceOf(e)===space&&!ITEM_TERMINAL.includes(e.status)&&e.id!==epic.id).sort(epicRankSort)
    list.splice(Math.max(0,Math.min(list.length,pos-1)),0,epic)
    const changed=list.map((e,i)=>({e,r:i+1})).filter(({e,r})=>e.manual_rank!==r)
    setEpics((prev:any[])=>prev.map(e=>{const c=changed.find(x=>x.e.id===e.id);return c?{...e,manual_rank:c.r}:e}))
    for(const{e,r}of changed){const{error}=await supabase.from('epics').update({manual_rank:r}).eq('id',e.id);if(error){alert('Failed to rank the epic: '+error.message);return}}
  }
  function dropOnEpic(target:any){
    const d=dragEpic;setDragEpic(null);setOverEpic(null)
    if(!d||d.id===target.id)return
    const ranked=(epics as any[]).filter(e=>spaceOf(e)===space&&!ITEM_TERMINAL.includes(e.status)&&e.id!==d.id).sort(epicRankSort)
    rankEpic(d,ranked.findIndex(e=>e.id===target.id)+1)
  }
  const epicOpts={swimlanes:swimlaneOpts,requestTypes:rtOpts,regions:regionOpts,vendors}
  const selEpic=selEpicId?(epics as any[]).find(e=>e.id===selEpicId)||null:null
  const displayRows:any[]=(()=>{
    const stories=kind==='epics'?[]:filtered
    const eps=visibleEpics
    if(groupBy==='none'){
      if(!eps.length)return stories
      if(!stories.length)return eps.map(e=>({__epic:e}))
      return[{__hdr:'section',key:'s:e',label:'Epics',count:eps.length,noun:'epic'},...eps.map(e=>({__epic:e})),{__hdr:'section',key:'s:s',label:'Stories',count:stories.length,noun:'story'},...stories]
    }
    const out:any[]=[]
    const keys=[...new Set([...stories.map(i=>i.parent_project||''),...eps.map(epicProjName)])].sort((a,b)=>!a?1:!b?-1:a.localeCompare(b))
    for(const k of keys){
      const list=stories.filter(i=>(i.parent_project||'')===k)
      const pe=eps.filter(e=>epicProjName(e)===k)
      out.push({__hdr:'project',key:'p:'+k,label:k||'No initiative',count:list.length,epicCount:pe.length})
      if(groupBy!=='epic'){out.push(...pe.map(e=>({__epic:e})),...list);continue}
      // Every epic of this project that's shown, or that holds a shown story, followed by its stories
      const pr=projects.find((p:any)=>p.name===k)
      const groupEpics=(epics as any[]).filter(e=>pr?e.project_id===pr.id:(!e.project_id&&spaceOf(e)===space)).sort((a,b)=>(a.sort_order??0)-(b.sort_order??0))
      const used=new Set<any>()
      for(const e of groupEpics){
        const its=list.filter(i=>epicOf(i)?.id===e.id)
        const shown=pe.includes(e)
        if(!shown&&!its.length)continue
        its.forEach(i=>used.add(i.id))
        out.push(shown?{__epic:e}:{__hdr:'epic',key:'e:'+e.id,label:e.name,count:its.length})
        out.push(...its.map(i=>({...i,__indent:true})))
      }
      const rest=list.filter(i=>!used.has(i.id))
      if(rest.length&&used.size+pe.length>0)out.push({__hdr:'epic',key:'e:none:'+k,label:'No epic',count:rest.length,none:true})
      out.push(...rest)
    }
    return out
  })()
  async function addEpic(){
    const pr=fpp!=='All'?projects.find((p:any)=>p.name===fpp):null
    const{data,error}=await supabase.from('epics').insert({name:'New epic',project_id:pr?.id||null,team:pr?.team||null,space,status:firstStatus(space),
      sort_order:(epics as any[]).filter(e=>e.project_id===(pr?.id||null)).length}).select().single()
    if(error||!data){alert('Failed to add epic: '+(error?.message||'no row returned'));return}
    setEpics((prev:any[])=>[...prev,data]);setSelected(null);setSelEpicId(data.id)
  }
  async function deleteEpic(e:any){
    const n=items.filter(i=>i.epic_id===e.id).length
    if(!confirm(`Delete the epic "${e.name}"?${n?`\n\nIts ${n} stor${n!==1?'ies':'y'} stay in the backlog without an epic.`:''}`))return
    setEpics((prev:any[])=>prev.filter(x=>x.id!==e.id))
    setItems((prev:any[])=>prev.map(i=>i.epic_id===e.id?{...i,epic_id:null}:i))
    setSelEpicId(null)
    const{error}=await supabase.from('epics').delete().eq('id',e.id)
    if(error)alert('Failed to delete epic: '+error.message)
  }

  // Export current filtered view to Excel, always in ranked order (P1/P2 first, then committed rank)
  function exportExcel(){
    const ordered=[...filtered].sort((a,b)=>{
      const pa=PRIORITY_ORDER[a.priority]??4,pb=PRIORITY_ORDER[b.priority]??4
      if(pa<=1&&pb>1) return -1
      if(pa>1&&pb<=1) return 1
      if(pa<=1&&pb<=1) return pa-pb
      const am=a.committed_priority??a.sort_order??999,bm=b.committed_priority??b.sort_order??999
      return am-bm
    })
    const rows=ordered.map(i=>({
      'Jira Key':jiraKeyOf(i)||'','Item Name':i.name,'Description':i.description||'',
      'Priority':i.priority,'Rank':i.committed_priority??'',
      'Swimlane':i.swimlane||'','Status':i.status||'','Team':i.team||'',
      'Effort':i.effort||'','Initiative':i.parent_project||'','Epic':epicOf(i)?.name||'','Work Type':WT_LABEL[wtOf(i) as 'new'],
      'Request Type':i.request_type||'','Region':i.region||'','Vendor':i.vendor||'',
      'Vendor Date':i.vendor_delivery_date||'','WSJF':i.wsjf?parseFloat(i.wsjf):'',
      'RICE':rice(i)||'','Reach':i.reach||'','Impact':i.impact||'','Confidence':i.confidence??'',
      'Owner':i.owner||'','Start Date':i.start_date||'','End Date':i.end_date||'',
      'Flagged':i.flagged?'Yes':'','Notes':i.notes||'',
    }))
    const ws=XLSX.utils.json_to_sheet(rows)
    ws['!cols']=[{wch:13},{wch:42},{wch:50},{wch:8},{wch:6},{wch:12},{wch:22},{wch:20},{wch:7},{wch:24},{wch:16},{wch:14},{wch:12},{wch:12},{wch:7},{wch:7},{wch:7},{wch:7},{wch:10},{wch:14},{wch:11},{wch:11},{wch:8},{wch:50}]
    const wb=XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb,ws,'Backlog')
    XLSX.writeFile(wb,`backlog-${new Date().toISOString().slice(0,10)}.xlsx`)
  }

  // Timeline violation check per item
  function hasViolation(item) {
    if(!item.parent_project||!item.start_date||!item.end_date) return false
    const project=projects.find(p=>p.name===item.parent_project)
    if(!project||!project.start_date||!project.end_date) return false
    return new Date(item.start_date)<new Date(project.start_date)||new Date(item.end_date)>new Date(project.end_date)
  }

  // Epics to pick from: the item's initiative's first, then epics with no initiative, then the rest
  function epicChoices(proj:any,cur?:any){
    const all=(epics as any[]).filter((e:any)=>spaceOf(e)===space&&(!ITEM_TERMINAL.includes(e.status)||e.id===cur?.id))
    const rank=(e:any)=>proj&&e.project_id===proj.id?0:!e.project_id?1:2
    return all.sort((a:any,b:any)=>rank(a)-rank(b)||String(a.name).localeCompare(String(b.name)))
  }
  function epicLabel(e:any,proj:any){
    const pr=e.project_id&&projects.find((p:any)=>p.id===e.project_id)
    return pr&&pr.id!==proj?.id?`${e.name} · ${pr.name}`:e.name
  }
  async function upd(id,field,val) {
    if(field==='status'){
      if(selected?.id===id) setSelected(s=>({...s,status:val,...(ITEM_TERMINAL.includes(val)?{committed_priority:null}:{})}))
      await applyItemStatus(items,setItems,id,val)
      return
    }
    const extra:any=field==='vendor_delivery_date'?{vendor_date_changed_at:new Date().toISOString()}:{}
    // An epic belongs to at most one initiative. Picking an epic links the item to the epic's
    // initiative; moving the item to another initiative drops an epic that belongs elsewhere.
    if(field==='epic_id'&&val){const ep=(epics as any[]).find((e:any)=>e.id===val);const pr=ep?.project_id&&projects.find((p:any)=>p.id===ep.project_id);if(pr)extra.parent_project=pr.name}
    // Given a release, it's due by that release's scope lock
    if(field==='release_month'){const it=items.find(i=>i.id===id);if(it)Object.assign(extra,releaseEndFields(releases,it,val||null))}
    if(field==='parent_project'){const it=items.find(i=>i.id===id);const ep=it?.epic_id&&(epics as any[]).find((e:any)=>e.id===it.epic_id)
      const epProj=ep?.project_id&&projects.find((p:any)=>p.id===ep.project_id)
      if(ep&&epProj&&epProj.name!==val)extra.epic_id=null}
    setItems(items.map(i=>i.id===id?{...i,[field]:val,...extra}:i))
    if(selected?.id===id) setSelected(s=>({...s,[field]:val,...extra}))
    await supabase.from('items').update({[field]:val,...extra}).eq('id',id)
  }
  async function flag(id) {
    const item=items.find(i=>i.id===id)
    if(!item) return
    // Cycle: none -> dev -> stakeholder -> both -> none
    const cur=!item.flagged?null:(item.flag_audience||'both')
    const next=cur===null?{flagged:true,flag_audience:'dev'}
      :cur==='dev'?{flagged:true,flag_audience:'stakeholder'}
      :cur==='stakeholder'?{flagged:true,flag_audience:'both'}
      :{flagged:false,flag_audience:null}
    setItems(items.map(i=>i.id===id?{...i,...next}:i))
    if(selected?.id===id) setSelected(s=>({...s,...next}))
    await supabase.from('items').update(next).eq('id',id)
  }
  function ds(e,id){setDid(id);e.dataTransfer.effectAllowed='move'}
  function dov(e,id){e.preventDefault();setDoid(id)}
 function drop(e,tid) {
    e.preventDefault()
    if(!did||did===tid){setDid(null);setDoid(null);return}
    const dragged=items.find(i=>i.id===did)
    if(!dragged||dragged.priority==='P1'||dragged.priority==='P2'){setDid(null);setDoid(null);return}
    const visibleIds=filtered.map(i=>i.id)
    const fi=visibleIds.indexOf(did)
    const ti=visibleIds.indexOf(tid)
    if(fi===-1||ti===-1){setDid(null);setDoid(null);return}
    const down=fi<ti
    // Splice into the GLOBAL rank order — never renumber just the filtered subset
    const nonP12=items.filter(i=>i.priority!=='P1'&&i.priority!=='P2'&&!isItemDone(i))
      .sort((a,b)=>(a.committed_priority??a.sort_order??999)-(b.committed_priority??b.sort_order??999))
    const without=nonP12.filter(i=>i.id!==did)
    const gIdx=without.findIndex(i=>i.id===tid)
    const pos=gIdx===-1?0:(down?gIdx+1:gIdx) // target is P1/P2 → move to top
    const reordered=[...without.slice(0,pos),dragged,...without.slice(pos)]
    const updated=reordered.map((item,idx)=>({...item,committed_priority:idx}))
    const changed=updated.filter(u=>{const o=items.find(i=>i.id===u.id);return o&&o.committed_priority!==u.committed_priority})
    setItems(items.map(i=>{const u=changed.find(u=>u.id===i.id);return u?{...i,committed_priority:u.committed_priority}:i}))
    setDid(null);setDoid(null)
    Promise.all(changed.map(u=>supabase.from('items').update({committed_priority:u.committed_priority}).eq('id',u.id))).then()
  }
  
  
  async function addIt() {
    if(!ni.name.trim()) return
    setSav(true)
    const iid=nextItemId(items)
    const{data,error}=await supabase.from('items').insert({item_id:iid,name:ni.name,description:ni.description,priority:ni.priority,swimlane:ni.swimlane,team:ni.team,effort:ni.effort,status:ni.status,request_type:ni.request_type,severity:isBug(ni)?((ni as any).severity||null):null,region:ni.region,vendor:ni.vendor,flagged:false,sort_order:items.length,space}).select().single()
    if(error){alert('Failed to add item: '+error.message);setSav(false);return}
    if(data) setItems([...items,data])
    setSav(false);setAi(false)
    setNi({name:'',priority:'P3',swimlane:'POS',team:'Consumer Experience',effort:'M',status:'Backlog',request_type:'Enhancement',region:'',vendor:'Deckers',description:''})
  }
  async function deleteItem(id) {
    if(!confirm('Delete this item?')) return
    setItems(items.filter(i=>i.id!==id))
    setSelected(null)
    await supabase.from('items').delete().eq('id',id)
  }

  function EditableDropdown({field,value,options,setOptions,label}:{field:string,value:string,options:string[],setOptions:any,label:string}) {
    const [open,setOpen]=useState(false)
    const [search,setSearch]=useState('')
    const ref=useRef(null)
    const filtered2=options.filter(o=>o.toLowerCase().includes(search.toLowerCase()))
    const canAdd=search.trim()&&!options.find(o=>o.toLowerCase()===search.toLowerCase())&&setOptions!==null
    useEffect(()=>{
      function h(e){if(ref.current&&!ref.current.contains(e.target))setOpen(false)}
      document.addEventListener('mousedown',h)
      return()=>document.removeEventListener('mousedown',h)
    },[])
    return(
      <div ref={ref} style={{position:'relative'}}>
        <div style={{fontSize:11,color:'#7A8FA6',marginBottom:4,letterSpacing:0.5}}>{label}</div>
        <div onClick={()=>setOpen(o=>!o)} style={{background:'#1E3048',border:`1px solid ${open?'#C8973A':'#243447'}`,borderRadius:6,padding:'7px 10px',fontSize:13,color:value?'#F4F6F8':'#7A8FA6',cursor:'pointer',display:'flex',justifyContent:'space-between',alignItems:'center',userSelect:'none' as const}}>
          <span>{value||'—'}</span>
          <span style={{fontSize:10,color:'#7A8FA6',transition:'transform 0.15s',transform:open?'rotate(180deg)':'none'}}>▾</span>
        </div>
        {open&&(
          <div style={{position:'absolute',top:'100%',left:0,right:0,zIndex:999,background:'#162436',border:'1px solid #243447',borderRadius:8,marginTop:4,boxShadow:'0 8px 24px rgba(0,0,0,0.5)',maxHeight:220,overflow:'hidden',display:'flex',flexDirection:'column'}}>
            <div style={{padding:'6px 6px 4px'}}>
              <input autoFocus placeholder="Search..." value={search} onChange={e=>setSearch(e.target.value)}
                onKeyDown={e=>{
                  if(e.key==='Escape'){setOpen(false);setSearch('')}
                  if(e.key==='Enter'&&canAdd&&setOptions){setOptions(p=>[...p,search.trim()]);upd(selected.id,field,search.trim());setOpen(false);setSearch('')}
                  if(e.key==='Enter'&&!canAdd&&filtered2.length===1){upd(selected.id,field,filtered2[0]);setOpen(false);setSearch('')}
                }}
                style={{width:'100%',background:'#1E3048',color:'#F4F6F8',border:'1px solid #243447',borderRadius:5,padding:'5px 8px',fontSize:12,boxSizing:'border-box' as const}}/>
            </div>
            <div style={{overflowY:'auto',maxHeight:160}}>
              {value&&!['status','priority','request_type'].includes(field)&&!search&&(
                <div onClick={()=>{
                    // Clearing the initiative also takes the item out of an epic that belongs to it
                    if(field==='parent_project'&&selected.epic_id){
                      const ep=(epics as any[]).find((e:any)=>e.id===selected.epic_id),pr=ep?.project_id&&projects.find((p:any)=>p.id===ep.project_id)
                      if(pr&&pr.name===value&&!confirm(`Remove "${selected.name}" from ${value}?\n\nIt also leaves the epic "${ep.name}", which belongs to that initiative.`))return
                    }
                    upd(selected.id,field,null);setOpen(false);setSearch('')}}
                  style={{padding:'8px 12px',fontSize:12.5,color:'#7A8FA6',fontStyle:'italic',cursor:'pointer',borderBottom:'1px solid #243447'}}
                  onMouseEnter={e=>(e.currentTarget.style.background='rgba(255,255,255,0.06)')}
                  onMouseLeave={e=>(e.currentTarget.style.background='transparent')}>
                  ✕ {field==='parent_project'?'No initiative':field==='team'?'No team':'None'}
                </div>
              )}
              {filtered2.map(o=>(
                <div key={o} onClick={()=>{upd(selected.id,field,o);setOpen(false);setSearch('')}}
                  style={{padding:'8px 12px',fontSize:13,color:o===value?'#C8973A':'#F4F6F8',background:o===value?'rgba(200,151,58,0.12)':'transparent',cursor:'pointer',fontWeight:o===value?700:400,borderLeft:o===value?'3px solid #C8973A':'3px solid transparent'}}
                  onMouseEnter={e=>(e.currentTarget.style.background='rgba(255,255,255,0.06)')}
                  onMouseLeave={e=>(e.currentTarget.style.background=o===value?'rgba(200,151,58,0.12)':'transparent')}>
                  {o}
                </div>
              ))}
              {canAdd&&setOptions&&(
                <div onClick={()=>{setOptions(p=>[...p,search.trim()]);upd(selected.id,field,search.trim());setOpen(false);setSearch('')}}
                  style={{padding:'8px 12px',fontSize:13,color:'#27AE60',cursor:'pointer',borderTop:'1px solid #243447',display:'flex',alignItems:'center',gap:8,fontWeight:600}}
                  onMouseEnter={e=>(e.currentTarget.style.background='rgba(39,174,96,0.1)')}
                  onMouseLeave={e=>(e.currentTarget.style.background='transparent')}>
                  <span style={{fontSize:16,lineHeight:'1'}}>+</span> Add "{search.trim()}"
                </div>
              )}
              {filtered2.length===0&&!canAdd&&<div style={{padding:'8px 12px',fontSize:12,color:'#7A8FA6',fontStyle:'italic'}}>No matches</div>}
            </div>
          </div>
        )}
      </div>
    )
  }

  return(
    <div style={{display:'flex',flexDirection:'column',height:'100%'}}>
      {jrOpen&&(
        <div onClick={()=>!jrBusy&&setJrOpen(false)} style={{position:'fixed',inset:0,background:'rgba(0,0,0,0.65)',zIndex:300,display:'flex',alignItems:'center',justifyContent:'center'}}>
          <div onClick={e=>e.stopPropagation()} style={{background:'#162436',border:'1px solid #243447',borderRadius:12,width:760,maxWidth:'94vw',maxHeight:'86vh',display:'flex',flexDirection:'column' as const,padding:18,boxSizing:'border-box' as const}}>
            <div style={{display:'flex',alignItems:'center',gap:10,marginBottom:10}}>
              <span style={{fontSize:15,fontWeight:800,color:'#F4F6F8'}}>⬆ CSV Import</span>
              <button onClick={()=>setJrOpen(false)} style={{marginLeft:'auto',background:'none',border:'none',color:'#7A8FA6',fontSize:18,cursor:'pointer'}}>✕</button>
            </div>
            <div style={{fontSize:11,color:'#7A8FA6',marginBottom:10,lineHeight:1.5}}>
              Works with Jira exports or hand-built files. Match by <b>RTL ID</b> or <b>Jira Key</b> → update; no match → insert (needs a Name/Summary).
              Recognized columns: ID, Jira Key, Name, Type, Pri, Status, Description, Initiative, Size, Vendor, Vendor Date.
              Blank cells never overwrite · unrecognized values are skipped with a note, never guessed.
            </div>
            <div style={{display:'flex',gap:8,alignItems:'center',marginBottom:10,flexWrap:'wrap' as const}}>
              <input type="file" accept=".csv,text/csv" onChange={e=>{
                const f=e.target.files?.[0];if(!f)return
                const rd=new FileReader();rd.onload=()=>analyzeCsv(String(rd.result||''));rd.readAsText(f)
              }} style={{fontSize:11,color:'#7A8FA6'}}/>
              <select value={jrProj} onChange={e=>setJrProj(e.target.value)} title="Fallback initiative for new rows without an Initiative column value" style={{background:'#0D1B2A',border:'1px solid #243447',borderRadius:6,color:'#F4F6F8',fontSize:11,padding:'5px 8px',maxWidth:220}}>
                <option value="">Default initiative for new rows: none</option>
                {projects.filter(p=>!PROJECT_TERMINAL.includes(p.status)).map(p=><option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </div>
            {jrErr&&<div style={{background:'rgba(231,76,60,0.12)',border:'1px solid #E74C3C',borderRadius:6,color:'#E74C3C',fontSize:11,padding:'7px 10px',marginBottom:10}}>{jrErr}</div>}
            {jrDone&&<div style={{background:'rgba(39,174,96,0.12)',border:'1px solid #27AE60',borderRadius:6,color:'#27AE60',fontSize:12,fontWeight:700,padding:'7px 10px',marginBottom:10}}>✓ {jrDone}</div>}
            {jrRows.length>0&&(()=>{
              const ins=jrRows.filter(r=>r.mode==='insert')
              const upd=jrRows.filter(r=>r.mode==='update')
              const skip=jrRows.filter(r=>r.mode==='skip')
              return(
                <>
                <div style={{fontSize:12,color:'#F4F6F8',fontWeight:700,marginBottom:6}}>
                  {ins.length} new · {upd.length} status update{upd.length!==1?'s':''} · {skip.length} unchanged
                </div>
                <div style={{overflowY:'auto',flex:1,minHeight:0,border:'1px solid #243447',borderRadius:8}}>
                  <table style={{width:'100%',borderCollapse:'collapse' as const,fontSize:11}}>
                    <thead><tr style={{position:'sticky' as const,top:0,background:'#12202F'}}>
                      {['','Key','Item','Changes'].map(h=><th key={h} style={{textAlign:'left',padding:'5px 8px',color:'#7A8FA6',fontSize:10,borderBottom:'1px solid #243447'}}>{h}</th>)}
                    </tr></thead>
                    <tbody>
                    {jrRows.map((r,ix)=>(
                      <tr key={ix} style={{opacity:r.mode==='skip'?0.45:1,borderBottom:'1px solid #1A2838'}}>
                        <td style={{padding:'4px 8px'}}>
                          <span style={{fontSize:9,fontWeight:700,color:r.mode==='insert'?'#27AE60':r.mode==='skip'?'#7A8FA6':'#5DADE2'}}>
                            {r.mode==='insert'?'NEW':r.mode==='skip'?'SKIP':'UPD'}
                          </span>
                        </td>
                        <td style={{padding:'4px 8px',fontFamily:'monospace',color:'#5DADE2',whiteSpace:'nowrap' as const}}>{r.key}</td>
                        <td style={{padding:'4px 8px',color:'#F4F6F8',maxWidth:240,overflow:'hidden',whiteSpace:'nowrap' as const,textOverflow:'ellipsis'}}>{r.name}</td>
                        <td style={{padding:'4px 8px',color:'#C8C8D4',maxWidth:320}}>
                          {r.mode==='skip'?<span style={{fontStyle:'italic'}}>{r.reason}</span>:r.summary}
                          {r.notes?.length>0&&<div style={{fontSize:10,color:'#C8973A'}}>{r.notes.join(' · ')}</div>}
                        </td>
                      </tr>
                    ))}
                    </tbody>
                  </table>
                </div>
                <div style={{display:'flex',gap:8,marginTop:12,justifyContent:'flex-end'}}>
                  <button onClick={()=>setJrRows([])} disabled={jrBusy} style={{background:'none',border:'1px solid #243447',borderRadius:6,color:'#7A8FA6',fontSize:12,padding:'7px 14px',cursor:'pointer'}}>Clear</button>
                  <button onClick={runImport} disabled={jrBusy||(ins.length===0&&upd.length===0)} style={{background:'#5DADE2',border:'none',borderRadius:6,color:'#0D1B2A',fontSize:12,fontWeight:700,padding:'7px 18px',cursor:'pointer',opacity:jrBusy||(ins.length===0&&upd.length===0)?0.5:1}}>
                    {jrBusy?'Importing…':`Import ${ins.length} new${upd.length?` + update ${upd.length}`:''}`}
                  </button>
                </div>
                </>
              )
            })()}
          </div>
        </div>
      )}
      <div style={{display:'flex',alignItems:'center',gap:4,padding:'8px 20px 0',background:'#162436',flexWrap:'wrap' as const}}>
        {space==='work'&&<>{[{key:'all',label:'All'},...WORK_TYPES].map(t=>(
          <button key={t.key} onClick={()=>setSeg(t.key)}
            style={{background:seg===t.key?'#0D1B2A':'transparent',color:seg===t.key?'#F4F6F8':'#7A8FA6',border:'1px solid '+(seg===t.key?'#243447':'transparent'),borderBottom:seg===t.key?'2px solid '+(t.key==='sustain'?'#8FA6BC':t.key==='saas'?'#16A085':'#C8973A'):'2px solid transparent',borderRadius:'6px 6px 0 0',padding:'6px 14px',fontSize:12,fontWeight:seg===t.key?700:400,cursor:'pointer'}}>
            {t.label} <span style={{fontSize:10,color:'#7A8FA6',marginLeft:4}}>{segCount(t.key)}</span>
          </button>
        ))}
        {!planning&&<button onClick={()=>setRelMgr(true)} style={{background:'none',border:'1px solid #243447',borderRadius:6,color:'#C8C8D4',fontSize:11,padding:'5px 10px',cursor:'pointer',marginLeft:6,marginBottom:4}}>📦 Releases</button>}</>}
        <div style={{display:'flex',gap:6,marginLeft:'auto',marginBottom:4,flexWrap:'wrap' as const}}>
          {!planning&&<><button onClick={exportExcel} title="Export current view to Excel in ranked order" style={{...sel,color:'#27AE60',border:'1px solid rgba(39,174,96,0.4)'}}>⬇ Excel</button>
          <button onClick={()=>{setJrOpen(true);setJrRows([]);setJrErr('');setJrDone('')}} title="Import CSV — Jira exports or hand-built files; matches by RTL ID or Jira Key to update, inserts the rest" style={{...sel,color:'#5DADE2',border:'1px solid rgba(93,173,226,0.4)'}}>⬆ Import CSV</button>
          <button onClick={()=>setSac(true)} style={{...sel,color:'#7A8FA6'}}>+ Column</button></>}
          {setEpics&&<button onClick={addEpic} title={fpp!=='All'?`New epic in ${fpp}`:'New epic (set its initiative in the panel)'} style={{...sel,color:'#E07B2A',border:'1px solid rgba(224,123,42,0.5)',fontWeight:700}}>+ Epic</button>}
          <button onClick={()=>{setNi((p:any)=>({...p,request_type:'Bug'}));setAi(true)}} title="Log a bug: tracked like a story, with a severity" style={{background:'none',color:'#E74C3C',border:'1px solid rgba(231,76,60,0.6)',borderRadius:6,padding:'5px 12px',fontSize:12,fontWeight:700,cursor:'pointer'}}>🐞 + Bug</button>
          <button onClick={()=>{setNi((p:any)=>({...p,request_type:p.request_type==='Bug'?'Enhancement':p.request_type}));setAi(true)}} style={{background:'#C8973A',color:'#0D1B2A',border:'none',borderRadius:6,padding:'5px 14px',fontSize:12,fontWeight:700,cursor:'pointer'}}>+ Add Item</button>
        </div>
      </div>
      {!planning&&<div style={{display:'flex',flexDirection:'column',gap:6,padding:'8px 20px',borderBottom:'1px solid #243447',background:'#162436'}}>
      <div style={{display:'flex',gap:6,flexWrap:'wrap',alignItems:'center'}}>
        <input type="search" placeholder="Search… try team:cx or jpd:INT-42" value={srch} onChange={e=>setSrch(e.target.value)} onKeyDown={e=>{if(e.key==='Escape')setSrch('')}}
          title={`Filters as you type. Words match any column; every word must match.\nOne column: field:value, e.g. status:ready  intake:delivery  release:jan  team:cx  type:bug  initiative:"hoka loyalty"\nExclude: -status:done\n\nFields: ${SEARCH_FIELDS.map(f=>`${f.names[0]} (${f.label})`).join(', ')}`}
          style={{...sel,width:250}}/>
        <select value={ft} onChange={e=>setFt(e.target.value)} style={{...sel,maxWidth:150}}><option value="All">All Teams</option>{TEAMS.map(t=><option key={t}>{t}</option>)}</select>
        <select value={fp} onChange={e=>setFp(e.target.value)} style={sel}><option value="All">All Priorities</option>{PRIORITIES.map(p=><option key={p}>{p}</option>)}</select>
        <select value={fst} onChange={e=>setFst(e.target.value)} style={{...sel,maxWidth:150}}><option value="All">All Statuses</option>{statusOpts.filter(s=>!ITEM_TERMINAL.includes(s)).map(s=><option key={s}>{s}</option>)}</select>
        <select value={fpp} onChange={e=>{setFpp(e.target.value);setFep('All')}} style={{...sel,maxWidth:170}}><option value="All">All Initiatives</option>{filterInits.map(p=><option key={p}>{p}</option>)}</select>
        <select value={fep} onChange={e=>setFep(e.target.value)} style={{...sel,maxWidth:170}}>
          <option value="All">All Epics</option>
          <option value="__none">No epic</option>
          {filterEpics.map(({e,label})=><option key={e.id} value={e.id}>{label}</option>)}
        </select>
        <select value={ftag} onChange={e=>setFtag(e.target.value)} title="Filter by tag" style={{...sel,maxWidth:150,color:ftag==='All'?undefined:'#5DADE2',border:`1px solid ${ftag==='All'?'#243447':'#5DADE2'}`}}>
          <option value="All">All Tags</option>
          <option value="__none">No tag</option>
          {allTags.map(t=><option key={t.name} value={t.name}># {t.name} ({tagUses(t.name)})</option>)}
        </select>
        <button onClick={()=>setSf(f=>!f)} style={{...sel,background:sf?'#7D2D00':'#1E3048',color:sf?'#FF8C42':'#7A8FA6',border:`1px solid ${sf?'#FF8C42':'#243447'}`}}>
          🚩{fc>0&&<span style={{background:'#C8973A',color:'#0D1B2A',borderRadius:10,padding:'0 5px',fontSize:10,fontWeight:700,marginLeft:3}}>{fc}</span>}
        </button>
        {(()=>{const n=[fs,frt,frg,fvn,frl,fef,fsev].filter(v=>v!=='All').length+(groupBy!=='none'?1:0)+(kind!=='all'?1:0);return(
          <button onClick={()=>setMoreF(!moreF)} title="Swimlane, type, region, vendor, release, effort, grouping" style={{...sel,color:n?'#E07B2A':'#C8C8D4',border:`1px solid ${n?'#E07B2A':'#243447'}`,fontWeight:700}}>
            {moreF?'▴':'▾'} More filters{n?` · ${n}`:''}</button>)})()}
        {!planning&&segNewPct!=null&&(()=>{
          const target=100-sustainPct,off=Math.abs(segNewPct-target)>10
          return(
            <div title={`Open items in the current filters, weighted by effort (S=1, M=2, L=3, XL=5). Target: ${target}% new initiatives, ${sustainPct}% sustain.`}
              style={{marginLeft:'auto',display:'flex',alignItems:'center',gap:6,fontSize:11,color:'#7A8FA6',padding:0}}>
              <span style={{whiteSpace:'nowrap' as const}}>New / Sustain</span>
              <div style={{position:'relative',width:80,height:8,borderRadius:4,background:'#4A5D72',overflow:'hidden'}}>
                <div style={{width:segNewPct+'%',height:'100%',background:'#C8973A'}}/>
                <div style={{position:'absolute',left:target+'%',top:-2,bottom:-2,width:2,background:'#F4F6F8'}}/>
              </div>
              <span style={{color:off?'#D4820A':'#C8C8D4',fontWeight:700,fontVariantNumeric:'tabular-nums'}}>{segNewPct} / {100-segNewPct}</span>
              <span style={{whiteSpace:'nowrap' as const}}>target {target}/{sustainPct}</span>
            </div>
          )
        })()}
      </div>
      {moreF&&<div style={{display:'flex',gap:6,flexWrap:'wrap',alignItems:'center'}}>
        <select value={fs} onChange={e=>setFs(e.target.value)} style={sel}><option value="All">All Swimlanes</option>{swimlaneOpts.map(s=><option key={s}>{s}</option>)}</select>
        <select value={frt} onChange={e=>setFrt(e.target.value)} style={sel}><option value="All">All Types</option>{rtOpts.map(r=><option key={r}>{r}</option>)}</select>
        <select value={frg} onChange={e=>setFrg(e.target.value)} style={sel}><option value="All">All Regions</option>{regionOpts.map(r=><option key={r}>{r}</option>)}</select>
        <select value={fvn} onChange={e=>setFvn(e.target.value)} style={sel}><option value="All">All Vendors</option>{vendors.map(v=><option key={v}>{v}</option>)}</select>
        <select value={frl} onChange={e=>setFrl(e.target.value)} style={{...sel,color:frl==='All'?undefined:'#5DADE2'}}>
          <option value="All">All Releases</option>
          <option value="__none">No release</option>
          {[...new Set([...sorted.map((i:any)=>i.release_month),...(releases as any[]).filter((r:any)=>!r.no_release).map((r:any)=>r.month)].filter(Boolean))].sort().map((k:any)=><option key={k} value={k}>📦 {fmtMonthKey(k)} · {releaseText(releases,k)}</option>)}
        </select>
        <select value={fef} onChange={e=>setFef(e.target.value)} style={sel}><option value="All">All Efforts</option>{EFFORTS.map(e=><option key={e}>{e}</option>)}</select>
        <select value={fsev} onChange={e=>setFsev(e.target.value)} title="Bugs by severity" style={{...sel,color:fsev==='All'?undefined:'#E74C3C'}}><option value="All">All Severities</option>{SEVERITIES.map(sv=><option key={sv.key} value={sv.key}>🐞 {sv.label}</option>)}<option value="__none">🐞 No severity set</option></select>
        <select value={groupBy} onChange={e=>setGroupBy(e.target.value)} title="Group the list by initiative, or by initiative and epic" style={{...sel,color:groupBy==='none'?'#7A8FA6':'#E07B2A',border:`1px solid ${groupBy==='none'?'#243447':'#E07B2A'}`}}>
          <option value="none">No grouping</option>
          <option value="project">Group by initiative</option>
          <option value="epic">Group by initiative › epic</option>
        </select>
        <select value={kind} onChange={e=>setKind(e.target.value)} title="Show epics, stories or both" style={{...sel,color:kind==='all'?'#7A8FA6':'#E07B2A',border:`1px solid ${kind==='all'?'#243447':'#E07B2A'}`}}>
          <option value="all">Epics & stories</option>
          <option value="epics">Epics only</option>
          <option value="stories">Stories only</option>
        </select>
      </div>}
      </div>}

      <div style={{display:'flex',flex:1,overflow:'hidden'}}>
        {planning?(
          <QuarterPlanner workType={seg} items={items} setItems={setItems} projects={projects} setProjects={setProjects} releases={releases} setReleases={setReleases} milestones={milestones} setMilestones={setMilestones}
            epics={(epics as any[]).filter((e:any)=>spaceOf(e)===space)} setEpics={setEpics} epicWorkTypeOf={(e:any)=>epicWorkType(e,projects)}
            teams={TEAMS} workTypeOf={wtOf} onOpenItem={(i:any)=>{setSelEpicId(null);setSelected(i)}} onOpenEpic={(e:any)=>{setSelected(null);setSelEpicId(e.id)}}/>
        ):(
        <div data-backlog-table="true" style={{flex:1,overflowX:'auto',overflowY:'auto'}}>
          <InlineEditStyles/>
          <table style={{width:'100%',borderCollapse:'collapse',minWidth:1400}}>
            <thead style={{position:'sticky',top:0,zIndex:10,background:'#162436'}}>
          <tr>
                <th style={{...TH,width:32,padding:0,textAlign:'center' as const}}>{!colsDefault&&<button onClick={resetCols} title="Put the columns back in their original order" style={{background:'none',border:'none',color:'#C8973A',cursor:'pointer',fontSize:12,padding:0}}>↺</button>}</th>
                {colOrder.map(k=>BACKLOG_COLS.find(c=>c[0]===k)!).map(([col,label,w]:[string,string,number])=>(
                  <th key={col} draggable title="Click to sort · drag to move this column"
                    onDragStart={e=>{setDragCol(col);e.dataTransfer.effectAllowed='move';e.dataTransfer.setData('text/plain',col)}}
                    onDragOver={e=>{if(dragCol){e.preventDefault();if(overCol!==col)setOverCol(col)}}}
                    onDragLeave={()=>setOverCol(o=>o===col?null:o)}
                    onDrop={e=>{e.preventDefault();if(dragCol)moveCol(dragCol,col);setDragCol(null);setOverCol(null)}}
                    onDragEnd={()=>{setDragCol(null);setOverCol(null)}}
                    style={{...TH,width:w,cursor:dragCol?'grabbing':'pointer',userSelect:'none' as const,opacity:dragCol===col?0.4:1,
                      boxShadow:overCol===col&&dragCol!==col?'inset 3px 0 0 #C8973A':undefined}}
                    onClick={()=>{
                      if(sortCol===col) setSortDir(d=>d==='asc'?'desc':'asc')
                      else{setSortCol(col);setSortDir('asc')}
                    }}>
                    <div style={{display:'flex',alignItems:'center',gap:4,justifyContent:'space-between'}}>
                      <span>{label}</span>
                      <span style={{fontSize:9,color:sortCol===col?'#C8973A':'#243447',fontWeight:700}}>
                        {sortCol===col?(sortDir==='asc'?'↑':'↓'):'↕'}
                      </span>
                    </div>
                  </th>
                ))}
                <th style={{...TH,width:30}}>⚠️</th>
                <th style={{...TH,width:50}}>🚩</th>
                {cc.map(c=><th key={c.key} style={TH}>{c.label}</th>)}
              </tr>
            </thead>
            <tbody>
              {displayRows.map((item:any,idx:number)=>{
                if(item.__epic)return <EpicRow key={'epic:'+item.__epic.id} colOrder={colOrder} tagProps={tagProps} releases={releases} setItems={setItems} setEpics={setEpics} statusOpts={epicStatusesFor(space)} opts={epicOpts} onRank={rankEpic} onDragEpic={setDragEpic} onDropEpic={dropOnEpic} onOverEpic={(e:any)=>dragEpic&&setOverEpic(e.id)} dragOver={!!dragEpic&&overEpic===item.__epic.id} epic={item.__epic} projects={projects} items={items} ccCount={cc.length}
                  isSel={selEpicId===item.__epic.id} onSelect={()=>{setSelected(null);setSelEpicId(selEpicId===item.__epic.id?null:item.__epic.id)}}/>
                if(item.__hdr)return(
                  <tr key={item.key}>
                    <td colSpan={100} style={{padding:item.__hdr==='project'||item.__hdr==='section'?'9px 12px 7px':'6px 12px 5px 34px',background:item.__hdr==='project'?'#1E3048':item.__hdr==='section'?'#101C29':'#132232',borderBottom:'1px solid #243447',position:'sticky',left:0}}>
                      <span style={{display:'inline-flex',alignItems:'center',gap:8,fontSize:item.__hdr==='project'?12:11,fontWeight:700,color:item.__hdr==='project'?'#F4F6F8':item.none?'#7A8FA6':'#E07B2A'}}>
                        {item.__hdr==='project'?'◈':item.__hdr==='section'?'':item.none?'◇':'◆'} {item.__hdr==='section'?item.label.toUpperCase():item.label}
                        <span style={{fontSize:10,fontWeight:400,color:'#7A8FA6'}}>{item.__hdr==='section'?`${item.count} ${item.noun==='epic'?(item.count!==1?'epics':'epic'):(item.count!==1?'stories':'story')}`
                          :`${item.count} stor${item.count!==1?'ies':'y'}${item.epicCount?` · ${item.epicCount} epic${item.epicCount!==1?'s':''}`:''}`}</span>
                      </span>
                    </td>
                  </tr>
                )
                const r=rice(item)
                const p12=item.priority==='P1'||item.priority==='P2'
                const isSel=selected?.id===item.id
                const violation=hasViolation(item)
                const bg=isSel?'#1E3048':doid===item.id?'#1E3048':violation?'rgba(192,57,43,0.05)':item.flagged?'rgba(200,151,58,0.07)':p12?(item.priority==='P1'?'#2D1515':'#2D1E0A'):idx%2===0?'#0D1B2A':'#162436'
                const pclr=pc(item.priority)
                return(
                  <tr key={item.id} draggable
                    onDragStart={e=>ds(e,item.id)} onDragOver={e=>dov(e,item.id)}
                    onDrop={e=>drop(e,item.id)} onDragEnd={()=>{setDid(null);setDoid(null)}}
                    onClick={()=>{setSelEpicId(null);setSelected(isSel?null:item)}}
                    style={{background:bg,cursor:'pointer',borderLeft:isSel?'3px solid #C8973A':violation?'3px solid #E74C3C':'3px solid transparent'}}>
                    <td style={{...TD,color:'#243447',textAlign:'center' as const,cursor:'grab',padding:'0 4px'}} onClick={e=>e.stopPropagation()}>
                      <div style={{display:'flex',flexDirection:'column',alignItems:'center',gap:2}}>
                        <span>⠿</span>
                        {item.priority!=='P1'&&item.priority!=='P2'&&(
                          <button
                            title="Move to top of backlog"
                      onClick={e=>{
                              e.stopPropagation()
                              setRank(item,0)
                            }}
                            style={{background:'none',border:'none',cursor:'pointer',fontSize:10,color:'#C8973A',padding:0,lineHeight:1,opacity:0.6}}
                            onMouseEnter={e=>(e.currentTarget.style.opacity='1')}
                            onMouseLeave={e=>(e.currentTarget.style.opacity='0.6')}>
                            ⬆
                          </button>
                        )}
                      </div>
                    </td>
                    {inColumnOrder(colOrder,{
                      tags:<td style={{...TD,maxWidth:180}}><TagEditor value={item.tags||[]} onChange={v=>upd(item.id,'tags',v)} {...tagProps}/></td>,
                      item_id:<td style={{...TD,color:'#7A8FA6',fontFamily:'monospace',fontSize:10,whiteSpace:'nowrap' as const}}>{item.item_id}</td>,
                      name:<td style={{...TD,minWidth:300,paddingLeft:item.__indent?30:12,borderLeft:item.__indent?'2px solid rgba(224,123,42,0.35)':undefined}}>
                      <div style={{fontSize:12,color:'#F4F6F8',fontWeight:isSel?700:400,lineHeight:1.35,marginBottom:3,display:'flex',alignItems:'flex-start',gap:4}}>{rt(item.request_type)&&<span style={{flexShrink:0}}>{rt(item.request_type)}</span>}<span style={{minWidth:0}}><InlineText value={item.name} width={220} onSave={v=>v&&upd(item.id,'name',v)}>{item.name}</InlineText></span></div>
                      <div style={{display:'flex',alignItems:'center',gap:4,flexWrap:'wrap' as const,rowGap:3}}>
                        <IntakeBubble kind="item" x={item} size={12} apply={f=>setItems((p:any[])=>p.map(r=>r.id===item.id?{...r,...f}:r))}/><ReadinessPips kind="item" x={item} apply={f=>setItems((p:any[])=>p.map(r=>r.id===item.id?{...r,...f}:r))} size={12}/><JiraChip kind="item" x={item} apply={f=>setItems((p:any[])=>p.map(r=>r.id===item.id?{...r,...f}:r))} size={10}/><JiraChip link="jpd" kind="item" x={item} apply={f=>setItems((p:any[])=>p.map(r=>r.id===item.id?{...r,...f}:r))} size={10}/>
                        {item.start_date&&item.end_date
                          ?<span onClick={e=>{e.stopPropagation();uncommitBacklogItem(item)}} title={`Committed: ${item.start_date} → ${item.end_date} — click to uncommit`}
                              style={{background:'rgba(39,174,96,0.15)',color:'#27AE60',border:'1px solid rgba(39,174,96,0.4)',borderRadius:4,padding:'1px 6px',fontSize:9,fontWeight:700,flexShrink:0,cursor:'pointer'}}>
                              ✓ committed
                            </span>
                          :!ITEM_TERMINAL.includes(item.status)&&(
                            <span className="pg-empty" onClick={e=>{e.stopPropagation();commitBacklogItem(item)}} title="Commit — set real dates, either from the initiative's timeline or your own"
                              style={{background:'none',color:'#7A8FA6',border:'1px dashed #243447',borderRadius:4,padding:'1px 6px',fontSize:9,fontWeight:700,flexShrink:0,cursor:'pointer'}}>
                              + Commit
                            </span>
                          )}
                      </div>
                      {bcId===item.id&&(
                        <div onClick={e=>e.stopPropagation()} style={{display:'flex',gap:5,alignItems:'center',margin:'4px 0',padding:'5px 7px',border:'1px solid #27AE60',borderRadius:6,background:'rgba(39,174,96,0.06)',flexWrap:'wrap' as const}}>
                          <span style={{fontSize:9,color:'#27AE60',fontWeight:700}}>Set dates:</span>
                          <input type="date" value={bcStart} onChange={e=>setBcStart(e.target.value)} style={{background:'#0D1B2A',border:'1px solid #243447',borderRadius:4,color:'#F4F6F8',fontSize:10,padding:'2px 5px'}}/>
                          <span style={{color:'#7A8FA6',fontSize:10}}>→</span>
                          <input type="date" value={bcEnd} onChange={e=>setBcEnd(e.target.value)} style={{background:'#0D1B2A',border:'1px solid #243447',borderRadius:4,color:'#F4F6F8',fontSize:10,padding:'2px 5px'}}/>
                          <button onClick={confirmBacklogCommit} style={{background:'#27AE60',border:'none',borderRadius:4,color:'#fff',fontSize:9,fontWeight:700,padding:'3px 9px',cursor:'pointer'}}>✓ Commit</button>
                          <button onClick={()=>setBcId(null)} style={{background:'none',border:'1px solid #243447',borderRadius:4,color:'#7A8FA6',fontSize:9,padding:'3px 7px',cursor:'pointer'}}>Cancel</button>
                        </div>
                      )}
                      {item.description&&<div style={{color:'#7A8FA6',fontSize:10,marginTop:1,maxWidth:220,overflow:'hidden',whiteSpace:'nowrap',textOverflow:'ellipsis'}}>{item.description}</div>}
                    </td>,
                      parent_project:<td style={{...TD,fontSize:11,color:item.parent_project?'#F4F6F8':'#7A8FA6',minWidth:110}}>
                      <InlineSelect value={item.parent_project||''} options={[{value:'',label:'No initiative'},...[...parentOpts].sort().map((n:string)=>({value:n,label:n}))]} onChange={v=>upd(item.id,'parent_project',v||null)}>{item.parent_project||'—'}</InlineSelect></td>,
                      epic:<td style={TD}>{(()=>{const ep=epicOf(item);const proj=projects.find((p:any)=>p.name===item.parent_project)
                      const opts=epicChoices(proj,ep)
                      return <InlineSelect value={ep?.id||''} title="Click to change the epic. Picking one links the item to the epic's initiative."
                        options={[{value:'',label:'No epic'},...opts.map((e:any)=>({value:e.id,label:epicLabel(e,proj)}))]} onChange={v=>upd(item.id,'epic_id',v||null)}>{ep
                      ?<span title={`Epic: ${ep.name}`} style={{display:'inline-flex',alignItems:'center',gap:4,fontSize:11,color:'#E07B2A',border:'1px solid rgba(224,123,42,0.45)',background:'rgba(224,123,42,0.1)',borderRadius:4,padding:'1px 6px',maxWidth:150,overflow:'hidden',whiteSpace:'nowrap' as const,textOverflow:'ellipsis'}}>◆ {ep.name}</span>
                      :<span style={{fontSize:11,color:'#3A4A5E'}}>—</span>}</InlineSelect>})()}</td>,
                      work_type:<td style={TD}><InlineSelect value={item.work_type||''} title="Work type: automatic follows the initiative or request type"
                      options={[{value:'',label:`Automatic (${WT_LABEL[wtOf({...item,work_type:null}) as 'new']})`},...WORK_TYPE_KEYS.map(k=>({value:k,label:WT_LABEL[k]}))]} onChange={v=>upd(item.id,'work_type',v)}><WorkTag wt={wtOf(item)}/></InlineSelect></td>,
                      release_month:<td style={TD}><InlineSelect value={item.release_month||''} options={releaseOptions(releases,item.release_month)} onChange={v=>upd(item.id,'release_month',v)}>{item.release_month?<span title={`${fmtMonthKey(item.release_month)} release · ${releaseText(releases,item.release_month)}`} style={{fontSize:10,fontWeight:700,color:releaseOf(releases,item.release_month)?.no_release?'#D4820A':'#5DADE2',border:'1px solid rgba(93,173,226,0.4)',borderRadius:4,padding:'1px 6px',whiteSpace:'nowrap' as const}}>📦 {fmtMonthKey(item.release_month)}</span>:(()=>{const inh=inheritedPlan(item);return inh.rel
                        ?<span title={`No release of its own: ships in ${fmtMonthKey(inh.rel)} with its epic, ${inh.epic}. Click to set one.`} style={{fontSize:10,fontWeight:700,color:'#5DADE2',opacity:0.75,border:'1px dashed rgba(93,173,226,0.5)',borderRadius:4,padding:'1px 6px',whiteSpace:'nowrap' as const}}>📦 {fmtMonthKey(inh.rel)} · epic</span>
                        :<span style={{fontSize:11,color:'#3A4A5E'}}>—</span>})()}</InlineSelect></td>,
                      priority:<td style={TD}><InlineSelect value={item.priority} options={PRIORITIES} onChange={v=>v&&upd(item.id,'priority',v)}><span style={{background:pclr.bg,color:pclr.text,borderRadius:4,padding:'2px 8px',fontSize:10,fontWeight:700,whiteSpace:'nowrap' as const}}>{item.priority}</span></InlineSelect></td>,
                      committed_priority:<td style={{...TD,textAlign:'center' as const,padding:'0 4px'}} onClick={e=>e.stopPropagation()}>
                      {(item.priority==='P1'||item.priority==='P2')
                        ? <span style={{fontSize:11,color:'#7A8FA6'}}>—</span>
                        : <input key={`rk-${item.id}-${item.committed_priority}`} type="number" min={0} defaultValue={item.committed_priority??''}
                            onKeyDown={e=>{if(e.key==='Enter'){setRank(item,parseInt(e.currentTarget.value,10));e.currentTarget.blur()}}}
                            onBlur={e=>{const v=parseInt(e.target.value,10);if(!isNaN(v)&&v!==item.committed_priority)setRank(item,v)}}
                            style={{width:44,background:'transparent',border:'1px solid #243447',borderRadius:4,color:'#C8973A',fontWeight:700,fontSize:11,textAlign:'center' as const,padding:'2px 0'}}/>}
                    </td>,
                      swimlane:<td style={{...TD,fontSize:11,color:'#7A8FA6'}}><InlineSelect value={item.swimlane||''} options={[{value:'',label:'—'},...swimlaneOpts.map((o:string)=>({value:o,label:o}))]} onChange={v=>upd(item.id,'swimlane',v)}>{item.swimlane||'—'}</InlineSelect></td>,
                      status:<td style={{...TD,whiteSpace:'nowrap' as const}}><InlineSelect value={item.status} options={statusOpts} onChange={v=>v&&upd(item.id,'status',v)}><span style={{color:sc(item.status),fontSize:11,fontWeight:600}}>{item.status}</span></InlineSelect></td>,
                      team:<td style={{...TD,fontSize:10,color:'#7A8FA6'}}><InlineSelect value={item.team||''} options={[{value:'',label:'—'},...TEAMS.map(t=>({value:t,label:t}))]} onChange={v=>upd(item.id,'team',v)}>{teamShort(item.team)||'—'}</InlineSelect></td>,
                      effort:<td style={{...TD,textAlign:'center' as const,fontSize:11}}><InlineSelect value={item.effort||''} options={[{value:'',label:'—'},...EFFORTS.map(o=>({value:o,label:o}))]} onChange={v=>upd(item.id,'effort',v)}>{item.effort||'—'}</InlineSelect></td>,
                      request_type:<td style={{...TD,fontSize:11,color:'#7A8FA6'}}><span style={{display:'inline-flex',alignItems:'center',gap:5}}>
                      <InlineSelect value={item.request_type||''} options={[{value:'',label:'—'},...rtOpts.map((o:string)=>({value:o,label:o}))]} onChange={v=>upd(item.id,'request_type',v)}>{isBug(item)?<BugTag item={{request_type:'Bug'}}/>:(item.request_type||'—')}</InlineSelect>
                      {isBug(item)&&<InlineSelect value={item.severity||''} title="Severity" options={[{value:'',label:'No severity'},...SEVERITIES.map(sv=>({value:sv.key,label:sv.label}))]} onChange={v=>upd(item.id,'severity',v)}>
                        {sevOf(item.severity)?<span style={{fontSize:10,fontWeight:800,color:sevOf(item.severity)!.color,border:`1px solid ${sevOf(item.severity)!.color}`,borderRadius:4,padding:'0 5px'}}>{sevOf(item.severity)!.label}</span>:<span style={{fontSize:10,color:'#E74C3C',border:'1px dashed #E74C3C',borderRadius:4,padding:'0 5px'}}>+ severity</span>}
                      </InlineSelect>}
                    </span></td>,
                      region:<td style={{...TD,fontSize:11,color:'#7A8FA6'}}><InlineSelect value={item.region||''} options={[{value:'',label:'—'},...regionOpts.map((o:string)=>({value:o,label:o}))]} onChange={v=>upd(item.id,'region',v)}>{item.region||'—'}</InlineSelect></td>,
                      vendor:<td style={{...TD,fontSize:11,color:'#7A8FA6'}}><InlineSelect value={item.vendor||''} options={[{value:'',label:'—'},...vendors.map((o:string)=>({value:o,label:o}))]} onChange={v=>upd(item.id,'vendor',v)}>{item.vendor||'—'}</InlineSelect></td>,
                      vendor_delivery_date:<td style={{...TD,fontSize:11,color:'#7A8FA6'}}><InlineDate value={item.vendor_delivery_date} onSave={v=>upd(item.id,'vendor_delivery_date',v)}/></td>,
                      wsjf:<td style={{...TD,color:item.wsjf?'#E8B95A':'#7A8FA6',fontWeight:item.wsjf?700:400,fontSize:11}}>{item.wsjf?parseFloat(item.wsjf).toFixed(1):'—'}</td>,
                      rice:<td style={{...TD,color:r?'#27AE60':'#7A8FA6',fontWeight:r?700:400,fontSize:11}}>{r||'—'}</td>,
                      reach:<td style={{...TD,textAlign:'center' as const,fontSize:11,color:'#7A8FA6'}}>{item.reach||'—'}</td>,
                      impact:<td style={{...TD,textAlign:'center' as const,fontSize:11,color:'#7A8FA6'}}>{item.impact||'—'}</td>,
                      confidence:<td style={{...TD,textAlign:'center' as const,fontSize:11,color:'#7A8FA6'}}>{item.confidence?`${Math.round(item.confidence*100)}%`:'—'}</td>,
                      owner:<td style={{...TD,fontSize:11,color:'#7A8FA6'}}><InlineText value={item.owner} width={110} onSave={v=>upd(item.id,'owner',v)}>{item.owner||'—'}</InlineText></td>,
                      start_date:<td style={{...TD,fontSize:11,color:'#7A8FA6'}}><InlineDate value={item.start_date} onSave={v=>upd(item.id,'start_date',v)}/></td>,
                      end_date:<td style={{...TD,fontSize:11,color:'#7A8FA6'}}><InlineDate value={item.end_date} onSave={v=>upd(item.id,'end_date',v)}/></td>
                    })}
                    <td style={{...TD,textAlign:'center' as const}}>
                      {violation&&<span title="Outside initiative timeline" style={{fontSize:14}}>⚠️</span>}
                    </td>
                    <td style={{...TD,textAlign:'center' as const}} onClick={e=>{e.stopPropagation();flag(item.id)}}>
                      <button title={item.flagged?`Flagged: ${item.flag_audience||'both'} — click to cycle`:'Click to flag for dev'} style={{background:'none',border:'none',cursor:'pointer',fontSize:15,opacity:item.flagged?1:0.25,whiteSpace:'nowrap' as const}}>🚩{item.flagged&&<span style={{fontSize:9,fontWeight:800,color:'#C8973A',verticalAlign:'top'}}>{flagLabel(item)}</span>}</button>
                    </td>
                    {cc.map(c=><td key={c.key} style={TD}><input placeholder="—" style={{background:'transparent',color:'#F4F6F8',border:'none',fontSize:12,width:70}}/></td>)}
                  </tr>
                )
              })}
            </tbody>
          </table>
          {displayRows.length===0&&<div style={{textAlign:'center',padding:60,color:'#7A8FA6'}}>No epics or stories match your filters.</div>}
        </div>
        )}

        {relMgr&&<ReleasesManager releases={releases} setReleases={setReleases} onClose={()=>setRelMgr(false)}
          counts={(k:string)=>[...items,...projects,...(epics as any[])].filter((x:any)=>x.release_month===k).length}/>}
        {selEpic&&<EpicPanel key={selEpic.id} releases={releases} opts={epicOpts} epic={selEpic} projects={projects} items={items} setItems={setItems} setEpics={setEpics}
          statusOpts={epicStatusesFor(space)} priorities={['P1','P2','P3','P4']} teams={TEAMS} efforts={EFFORTS}
          onClose={()=>setSelEpicId(null)} onDelete={()=>deleteEpic(selEpic)}
          onConvert={async()=>{const it=await convertEpicToStory(selEpic,{projects,items,setItems,setEpics,nextId:nextItemId(items)});if(it){setSelEpicId(null);setSelected(it)}}}/>}
        {selected&&!selEpic&&(
          <div style={{width:320,borderLeft:'1px solid #243447',background:'#162436',overflowY:'auto',flexShrink:0,display:'flex',flexDirection:'column'}}>
            <div style={{padding:'14px 16px',borderBottom:'1px solid #243447',display:'flex',alignItems:'center',gap:8,flexShrink:0}}>
              <div style={{flex:1}}>
                <div style={{fontSize:10,color:'#7A8FA6',fontFamily:'monospace',display:'flex',alignItems:'center',gap:8}}>{selected.item_id}
                  <JiraChip kind="item" x={selected} add size={10} apply={(f:any)=>{setItems((p:any[])=>p.map((r:any)=>r.id===selected.id?{...r,...f}:r));setSelected((sl:any)=>sl&&sl.id===selected.id?{...sl,...f}:sl)}}/><JiraChip link="jpd" kind="item" x={selected} add size={10} apply={(f:any)=>{setItems((p:any[])=>p.map((r:any)=>r.id===selected.id?{...r,...f}:r));setSelected((sl:any)=>sl&&sl.id===selected.id?{...sl,...f}:sl)}}/>
                  <IntakeBubble kind="item" x={selected} size={11} apply={(f:any)=>{setItems((p:any[])=>p.map((r:any)=>r.id===selected.id?{...r,...f}:r));setSelected((sl:any)=>sl&&sl.id===selected.id?{...sl,...f}:sl)}}/></div>
                <div style={{fontSize:13,fontWeight:700,color:'#F4F6F8',marginTop:2,lineHeight:1.3}}>{selected.name}</div>
              </div>
              {hasViolation(selected)&&<span title="Outside initiative timeline" style={{fontSize:16}}>⚠️</span>}
              <button onClick={()=>flag(selected.id)} title={selected.flagged?`Flagged: ${selected.flag_audience||'both'} — click to cycle`:'Click to flag for dev'} style={{background:'none',border:'none',cursor:'pointer',fontSize:18,opacity:selected.flagged?1:0.3}}>🚩{selected.flagged&&<span style={{fontSize:10,fontWeight:800,color:'#C8973A',verticalAlign:'top'}}>{flagLabel(selected)}</span>}</button>
              <button onClick={()=>setSelected(null)} style={{background:'none',border:'none',cursor:'pointer',fontSize:20,color:'#7A8FA6'}}>×</button>
            </div>
            {hasViolation(selected)&&(()=>{
              const proj=projects.find(p=>p.name===selected.parent_project)
              return proj?(
                <div style={{padding:'8px 16px',background:'rgba(192,57,43,0.1)',borderBottom:'1px solid rgba(192,57,43,0.3)',fontSize:11,color:'#E74C3C'}}>
                  ⚠️ Outside initiative window: {proj.start_date} → {proj.end_date}
                </div>
              ):null
            })()}
            <div style={{padding:16,display:'flex',flexDirection:'column',gap:14,flex:1}}>
              <PanelField selected={selected} upd={upd} label="Item Name" field="name"/>
              <div>
                <div style={{fontSize:11,color:'#7A8FA6',marginBottom:4,letterSpacing:0.5}}>TAGS</div>
                <TagEditor value={selected.tags||[]} onChange={v=>upd(selected.id,'tags',v)} size={11} max={20} placeholder="+ Add a tag" {...tagProps}/>
              </div>
              <PanelField selected={selected} upd={upd} label="Description" field="description" type="textarea"/>
              <EditableDropdown field="priority" value={selected.priority} options={PRIORITIES} setOptions={null} label="Priority"/>
              <EditableDropdown field="team" value={selected.team} options={TEAMS} setOptions={null} label="Dev Team"/>
              <EditableDropdown field="swimlane" value={selected.swimlane} options={swimlaneOpts} setOptions={setSwimOpts} label="Swimlane"/>
              <EditableDropdown field="status" value={selected.status} options={statusOpts} setOptions={setStatusOpts} label="Status"/>
              <EditableDropdown field="effort" value={selected.effort} options={EFFORTS} setOptions={null} label="Effort"/>
              <div>
                <div style={{fontSize:11,color:'#7A8FA6',marginBottom:4,letterSpacing:0.5}}>TYPE</div>
                <div style={{display:'flex',gap:4}}>
                  {([['story','▪ Story','#5DADE2'],['bug','🐞 Bug','#E74C3C']] as [string,string,string][]).map(([k,l,c])=>{const on=(k==='bug')===isBug(selected);return(
                    <button key={k} onClick={()=>{if(!on)upd(selected.id,'request_type',k==='bug'?'Bug':'Enhancement')}} title={on?'':k==='bug'?'Make this a bug':'Make this a story (Enhancement)'}
                      style={{flex:1,background:on?`${c}22`:'transparent',border:`1px solid ${on?c:'#243447'}`,borderRadius:6,color:on?c:'#7A8FA6',fontSize:12,fontWeight:700,padding:'6px 0',cursor:on?'default':'pointer'}}>{l}</button>)})}
                </div>
              </div>
              <EditableDropdown field="request_type" value={selected.request_type} options={rtOpts} setOptions={setRtOpts} label="Request Type"/>
              <NoteMentions kind="i" id={selected.id}/>
              {isBug(selected)&&<div>
                <div style={{fontSize:11,color:'#E74C3C',marginBottom:4,letterSpacing:0.5,fontWeight:700}}>🐞 SEVERITY</div>
                <select value={selected.severity||''} onChange={e=>upd(selected.id,'severity',e.target.value||null)}
                  style={{width:'100%',background:'#1E3048',color:sevOf(selected.severity)?.color||'#F4F6F8',border:`1px solid ${sevOf(selected.severity)?.color||'#243447'}`,borderRadius:6,padding:'7px 10px',fontSize:13,fontWeight:700,cursor:'pointer'}}>
                  <option value="">Not set</option>{SEVERITIES.map(sv=><option key={sv.key} value={sv.key}>{sv.label}</option>)}
                </select>
              </div>}
              <EditableDropdown field="region" value={selected.region} options={regionOpts} setOptions={setRegionOpts} label="Region"/>
              <EditableDropdown field="vendor" value={selected.vendor} options={vendors} setOptions={setVendors} label="Vendor"/>
              <EditableDropdown field="parent_project" value={selected.parent_project} options={parentOpts} setOptions={null} label="Parent Initiative"/>
              {(()=>{
                const proj=projects.find((p:any)=>p.name===selected.parent_project)
                const cur=(epics as any[]).find((e:any)=>e.id===selected.epic_id)
                const opts=epicChoices(proj,cur)
                return(
                  <div>
                    <div style={{fontSize:11,color:'#7A8FA6',marginBottom:4,letterSpacing:0.5}}>EPIC</div>
                    <select value={cur?selected.epic_id:''} onChange={e=>upd(selected.id,'epic_id',e.target.value||null)}
                      title="Picking an epic links this item to the epic's initiative"
                      style={{width:'100%',background:'#1E3048',color:'#F4F6F8',border:'1px solid #243447',borderRadius:6,padding:'7px 10px',fontSize:13,cursor:'pointer'}}>
                      <option value="">{opts.length?'No epic':'No epics yet'}</option>
                      {opts.map(e=><option key={e.id} value={e.id}>{epicLabel(e,proj)}</option>)}
                    </select>
                  </div>
                )
              })()}
              {(()=>{
                // A story with no quarter / release of its own is worked in its Tech Debt
                // initiative's quarter (or its epic's) and ships with its epic: say so
                const inh=inheritedPlan(selected)
                const sel={width:'100%',background:'#1E3048',color:'#F4F6F8',border:'1px solid #243447',borderRadius:6,padding:'7px 10px',fontSize:13,cursor:'pointer'}
                const note=(t:string)=><div style={{fontSize:10.5,color:'#5DADE2',marginTop:4,lineHeight:1.35}}>↳ {t}</div>
                return(
                <div style={{display:'flex',gap:8}}>
                  <div style={{flex:1}} title="The quarter it's worked in. Plan on Backlog › Planning to also file tech debt under the quarter's Tech Debt initiative.">
                    <div style={{fontSize:11,color:'#7A8FA6',marginBottom:4,letterSpacing:0.5}}>QUARTER</div>
                    <QuarterSelect value={selected.plan_quarter} onChange={(v:any)=>upd(selected.id,'plan_quarter',v)} style={{...sel,color:!selected.plan_quarter&&inh.q?'#5DADE2':sel.color}}
                      emptyLabel={!selected.plan_quarter&&inh.q?`↳ ${inh.q.replace('-',' ')}`:undefined}/>
                    {!selected.plan_quarter&&inh.q&&note(`Worked in ${inh.q.replace('-',' ')}: from ${inh.qFrom==='initiative'?`its initiative, ${selected.parent_project}`:`its epic, ${inh.epic}`}`)}
                  </div>
                  <div style={{flex:1}}>
                    <div style={{fontSize:11,color:'#7A8FA6',marginBottom:4,letterSpacing:0.5}}>RELEASE</div>
                    <ReleaseSelect value={selected.release_month} releases={releases} onChange={(v:any)=>upd(selected.id,'release_month',v)} style={{...sel,color:!selected.release_month&&inh.rel?'#5DADE2':sel.color}}
                      emptyLabel={!selected.release_month&&inh.rel?`↳ ${fmtMonthKey(inh.rel)}`:undefined}/>
                    {!selected.release_month&&inh.rel&&note(`Ships in ${fmtMonthKey(inh.rel)} with its epic, ${inh.epic}. Pick a release to ship it separately.`)}
                  </div>
                </div>)})()}
              {space==='work'&&(()=>{
                const proj=projects.find((p:any)=>p.name===selected.parent_project)
                const auto=proj?workTypeOfProject(proj):(SUSTAIN_REQUEST_TYPES.includes(selected.request_type)?'sustain':'new')
                const name=(k:string)=>k==='sustain'?'Sustain (tech debt, stabilization & enhancements)':(WT_LABEL as any)[k]||'New'
                return(
                  <div>
                    <div style={{fontSize:11,color:'#7A8FA6',marginBottom:4,letterSpacing:0.5}}>WORK TYPE</div>
                    <select value={selected.work_type||''} onChange={e=>upd(selected.id,'work_type',e.target.value||null)}
                      style={{width:'100%',background:'#1E3048',color:'#F4F6F8',border:'1px solid #243447',borderRadius:6,padding:'7px 10px',fontSize:13,cursor:'pointer'}}>
                      <option value="">Automatic: {name(auto)}{proj?' (from initiative)':' (from request type)'}</option>
                      <option value="new">New</option>
                      <option value="sustain">Sustain (tech debt, stabilization & enhancements)</option>
                      <option value="saas">SaaS deliverable</option>
                    </select>
                  </div>
                )
              })()}
              <button onClick={async()=>{const e=await convertStoryToEpic(selected,{projects,setItems,setEpics,epics});if(e){setSelected(null);setSelEpicId(e.id)}}}
                title="Turn this story into an epic that can hold other stories"
                style={{background:'none',border:'1px solid rgba(224,123,42,0.5)',borderRadius:6,color:'#E07B2A',fontSize:12,fontWeight:700,padding:'7px 0',cursor:'pointer'}}>◆ Convert to an epic</button>
              <PanelField selected={selected} upd={upd} label="Owner" field="owner"/>
              <PanelField selected={selected} upd={upd} label="Dependency" field="dependency"/>
              <PanelField selected={selected} upd={upd} label="Vendor Delivery Date" field="vendor_delivery_date" type="date"/>
              {space==='work'&&(()=>{
                const found=itemCcrLink(selected.id)
                const stClr=(st:string)=>st==='To Create'?'#E8B95A':st==='Opened'?'#5DADE2':st==='Approved'?'#27AE60':st==='Rejected'?'#E74C3C':'#7A8FA6'
                return(
                  <div>
                    <div style={{fontSize:11,color:'#7A8FA6',marginBottom:4,letterSpacing:0.5}}>CCR</div>
                    {found?(
                      <div style={{display:'flex',alignItems:'center',gap:7,background:'#1E3048',border:'1px solid #243447',borderRadius:6,padding:'7px 10px'}}>
                        <span onClick={()=>found.ccr?.ccr_number&&navigator.clipboard.writeText(found.ccr.ccr_number)} title={found.ccr?.ccr_number?'Click to copy':undefined}
                          style={{fontFamily:'monospace',fontSize:12,color:'#5DADE2',cursor:found.ccr?.ccr_number?'copy':'default'}}>
                          {found.ccr?.ccr_number||found.ccr?.title||'(deleted CCR)'}
                        </span>
                        {found.ccr&&<span style={{fontSize:9,fontWeight:700,color:stClr(found.ccr.status)}}>{found.ccr.status.toUpperCase()}</span>}
                        {found.ccr&&!found.ccr.ccr_number&&<span style={{fontSize:10,color:'#7A8FA6',overflow:'hidden',whiteSpace:'nowrap' as const,textOverflow:'ellipsis'}}></span>}
                        <button onClick={()=>detachItemCcr(selected.id)} title="Remove this item from the CCR — everywhere in the app"
                          style={{marginLeft:'auto',background:'none',border:'1px solid rgba(231,76,60,0.4)',borderRadius:4,color:'#E74C3C',fontSize:10,fontWeight:700,padding:'2px 8px',cursor:'pointer'}}>✕ Remove</button>
                      </div>
                    ):(
                      <select value="" onChange={e=>attachItemCcr(selected.id,e.target.value)}
                        style={{width:'100%',boxSizing:'border-box' as const,background:'#1E3048',border:'1px dashed #243447',borderRadius:6,color:'#7A8FA6',fontSize:12,padding:'7px 10px',cursor:'pointer'}}>
                        <option value="">— Not in a CCR — attach to…</option>
                        {(ccrs as any[]).filter((c:any)=>c.status!=='Closed').map((c:any)=><option key={c.id} value={c.id}>{c.ccr_number?c.ccr_number+' — ':''}{c.title} ({c.status})</option>)}
                        {(ccrs as any[]).filter((c:any)=>c.status==='Closed').map((c:any)=><option key={c.id} value={c.id}>{c.ccr_number?c.ccr_number+' — ':''}{c.title} (Closed)</option>)}
                      </select>
                    )}
                  </div>
                )
              })()}
              <PanelField selected={selected} upd={upd} label="Notes" field="notes" type="textarea"/>
              <div style={{borderTop:'1px solid #243447',paddingTop:14}}>
                <div style={{fontSize:11,fontWeight:700,color:'#7A8FA6',letterSpacing:1,marginBottom:12}}>RICE SCORING</div>
                <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:10}}>
                  <PanelField selected={selected} upd={upd} label="Reach (1-5)" field="reach" type="number"/>
                  <PanelField selected={selected} upd={upd} label="Impact (1-5)" field="impact" type="number"/>
                </div>
                <div style={{marginTop:10}}>
                  <EditableDropdown field="confidence" value={selected.confidence?`${Math.round(selected.confidence*100)}%`:''} options={['20%','50%','80%','100%']} setOptions={null} label="Confidence"/>
                </div>
                {rice(selected)&&(
                  <div style={{marginTop:10,background:'#1E3048',borderRadius:8,padding:'10px 12px',display:'flex',justifyContent:'space-between',alignItems:'center'}}>
                    <span style={{fontSize:12,color:'#7A8FA6'}}>RICE Score</span>
                    <span style={{fontSize:18,fontWeight:700,color:'#27AE60'}}>{rice(selected)}</span>
                  </div>
                )}
              </div>
              <div style={{borderTop:'1px solid #243447',paddingTop:14}}>
                <div style={{fontSize:11,fontWeight:700,color:'#7A8FA6',letterSpacing:1,marginBottom:12}}>ROADMAP</div>
                <div style={{display:'flex',flexDirection:'column',gap:10}}>
                  <PanelField selected={selected} upd={upd} label="Start Date" field="start_date" type="date"/>
                  <PanelField selected={selected} upd={upd} label="End Date" field="end_date" type="date"/>
                </div>
              </div>
              <div style={{borderTop:'1px solid #243447',paddingTop:14}}>
                <div style={{fontSize:11,fontWeight:700,color:'#7A8FA6',letterSpacing:1,marginBottom:12}}>SCORING</div>
                <PanelField selected={selected} upd={upd} label="Manual Rank" field="manual_rank" type="number"/>
              </div>
            </div>
            <div style={{padding:'12px 16px',borderTop:'1px solid #243447',flexShrink:0}}>
              <button onClick={()=>deleteItem(selected.id)} style={{width:'100%',background:'transparent',border:'1px solid #C0392B',color:'#C0392B',borderRadius:6,padding:'8px',fontSize:12,cursor:'pointer',fontWeight:600}}>Delete Item</button>
            </div>
          </div>
        )}
      </div>

      <div style={{display:'flex',gap:24,padding:'8px 20px',borderTop:'1px solid #243447',background:'#162436',fontSize:12,color:'#7A8FA6',flexShrink:0}}>
        <span>{filtered.length} of {items.length} items</span>
        <span>P1: {items.filter(i=>i.priority==='P1').length}</span>
        <span>P2: {items.filter(i=>i.priority==='P2').length}</span>
        <span style={{color:fc>0?'#C8973A':'#7A8FA6'}}>🚩 {fc} flagged</span>
        {selected&&<span style={{marginLeft:'auto',color:'#C8973A'}}>Editing: {selected.item_id}</span>}
      </div>

      {sac&&(
        <div style={{position:'fixed',inset:0,background:'rgba(0,0,0,0.6)',zIndex:100,display:'flex',alignItems:'center',justifyContent:'center'}}>
          <div style={{background:'#162436',border:'1px solid #243447',borderRadius:12,padding:24,width:320}}>
            <div style={{fontSize:16,fontWeight:700,color:'#F4F6F8',marginBottom:16}}>Add Custom Column</div>
            <input autoFocus placeholder="Column name..." value={ncn} onChange={e=>setNcn(e.target.value)}
              onKeyDown={e=>{if(e.key==='Enter'&&ncn.trim()){setCc(p=>[...p,{key:ncn.toLowerCase().replace(/\s+/g,'_'),label:ncn}]);setNcn('');setSac(false)};if(e.key==='Escape')setSac(false)}}
              style={{width:'100%',background:'#1E3048',color:'#F4F6F8',border:'1px solid #243447',borderRadius:6,padding:'8px 12px',fontSize:13,boxSizing:'border-box' as const}}/>
            <div style={{display:'flex',gap:8,marginTop:16,justifyContent:'flex-end'}}>
              <button onClick={()=>setSac(false)} style={sel}>Cancel</button>
              <button onClick={()=>{if(ncn.trim()){setCc(p=>[...p,{key:ncn.toLowerCase().replace(/\s+/g,'_'),label:ncn}]);setNcn('');setSac(false)}}} style={{background:'#C8973A',color:'#0D1B2A',border:'none',borderRadius:6,padding:'6px 16px',fontWeight:700,cursor:'pointer'}}>Add</button>
            </div>
          </div>
        </div>
      )}

      {ai&&(
        <div style={{position:'fixed',inset:0,background:'rgba(0,0,0,0.6)',zIndex:100,display:'flex',alignItems:'center',justifyContent:'center'}}>
          <div style={{background:'#162436',border:'1px solid #243447',borderRadius:12,padding:28,width:480,maxHeight:'80vh',overflowY:'auto'}}>
            <div style={{fontSize:16,fontWeight:700,color:isBug(ni)?'#E74C3C':'#F4F6F8',marginBottom:20}}>{isBug(ni)?'🐞 New Bug':'New Backlog Item'}</div>
            {[['Item Name','name'],['Description','description']].map(([label,field])=>(
              <div key={field} style={{marginBottom:12}}>
                <div style={{fontSize:11,color:'#7A8FA6',marginBottom:4}}>{label}</div>
                <input value={ni[field]} onChange={e=>setNi(p=>({...p,[field]:e.target.value}))} style={{width:'100%',background:'#1E3048',color:'#F4F6F8',border:'1px solid #243447',borderRadius:6,padding:'7px 10px',fontSize:13,boxSizing:'border-box' as const}}/>
              </div>
            ))}
            <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:12,marginBottom:12}}>
              {([['Priority','priority',PRIORITIES],['Team','team',TEAMS],['Swimlane','swimlane',swimlaneOpts],['Status','status',statusOpts],['Effort','effort',EFFORTS],['Request Type','request_type',rtOpts],['Region','region',regionOpts],['Vendor','vendor',vendors]] as [string,string,string[]][]).map(([label,field,opts])=>(
                <div key={field}>
                  <div style={{fontSize:11,color:'#7A8FA6',marginBottom:4}}>{label}</div>
                  <select value={(ni as any)[field]} onChange={e=>setNi((p:any)=>({...p,[field]:e.target.value}))} style={{width:'100%',background:'#1E3048',color:'#F4F6F8',border:'1px solid #243447',borderRadius:6,padding:'6px 8px',fontSize:12}}>{opts.map(o=><option key={o}>{o}</option>)}</select>
                </div>
              ))}
            </div>
            {isBug(ni)&&<div style={{marginBottom:12}}>
              <div style={{fontSize:11,color:'#E74C3C',marginBottom:4,fontWeight:700}}>🐞 Severity</div>
              <div style={{display:'flex',gap:6}}>{SEVERITIES.map(sv=>(
                <button key={sv.key} onClick={()=>setNi((p:any)=>({...p,severity:p.severity===sv.key?'':sv.key}))}
                  style={{flex:1,background:(ni as any).severity===sv.key?sv.color:'transparent',color:(ni as any).severity===sv.key?'#0D1B2A':sv.color,border:`1px solid ${sv.color}`,borderRadius:6,padding:'6px 0',fontSize:11,fontWeight:800,cursor:'pointer'}}>{sv.label}</button>))}</div>
            </div>}
            <div style={{display:'flex',gap:8,justifyContent:'flex-end',marginTop:8}}>
              <button onClick={()=>setAi(false)} style={sel}>Cancel</button>
              <button onClick={addIt} disabled={sav} style={{background:'#C8973A',color:'#0D1B2A',border:'none',borderRadius:6,padding:'8px 20px',fontWeight:700,cursor:'pointer',fontSize:13}}>{sav?'Saving...':'Add Item'}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

// ── ROADMAP ───────────────────────────────────────────────────────────────
function Roadmap({items,setItems,projects,setProjects,milestones,setMilestones,tasks=[],setTasks,sprints=[],itemAssignments=[],projectRoles=[],people=[],roles=[],onOpenProject,deps=[],setDeps,releases=[],setReleases,epics=[],setEpics,strategies=[],tracks=[],trackGoals=[],strategyItems=[]}:{strategies?:any[],tracks?:any[],trackGoals?:any[],strategyItems?:any[],items:any[],projects:any[],setItems:any,setProjects:any,milestones:any[],setMilestones?:any,tasks?:any[],setTasks?:any,sprints?:any[],itemAssignments?:any[],projectRoles?:any[],people?:any[],roles?:any[],onOpenProject?:(p:any)=>void,deps?:any[],setDeps?:any,releases?:any[],setReleases?:any,epics?:any[],setEpics?:any}) {
  const [showSprints,setShowSprints]=useState(false)
  const {keyDates,addKeyDate,updKeyDate,delKeyDate}=useKeyDates() // shared key dates (store openings…), same as on the Strategy tab
  const [kdEdit,setKdEdit]=useState<string|null>(null) // 'new', or the id of the key date being edited
  const [showReleases,setShowReleasesState]=useState<boolean>(()=>{try{return localStorage.getItem('pg_rm_releases')!=='0'}catch{return true}})
  const setShowReleases=(v:boolean)=>{setShowReleasesState(v);try{localStorage.setItem('pg_rm_releases',v?'1':'0')}catch{}}
  // Scope locks: lines, flags and the past-lock count (on by default)
  const [showLock,setShowLockState]=useState<boolean>(()=>{try{return localStorage.getItem('pg_rm_lock')!=='0'}catch{return true}})
  const setShowLock=(v:boolean)=>{setShowLockState(v);try{localStorage.setItem('pg_rm_lock',v?'1':'0')}catch{}}
  // What dragged bar ends snap to: whole days, months, fiscal quarters, or release scope locks
  const [snapMode,setSnapModeState]=useState<'day'|'month'|'quarter'|'lock'|'release'>(()=>{try{return (localStorage.getItem('pg_rm_snap') as any)||'day'}catch{return 'day'}})
  const setSnapMode=(v:any)=>{setSnapModeState(v);try{localStorage.setItem('pg_rm_snap',v)}catch{}}
  const [relPopover,setRelPopover]=useState<any>(null) // month key of the clicked release
  const [lockHover,setLockHover]=useState<string|null>(null) // month key of the scope-lock marker under the mouse
  // Epics as rows under their initiative, each with its stories
  // Initiatives open to their epics, and epics to their stories and bugs (like Strategy). Off
  // lists stories straight under their initiative.
  const [showEpicsRm,setShowEpicsRmState]=useState<boolean>(()=>{try{return localStorage.getItem('pg_rm_epics2')!=='0'}catch{return true}})
  const setShowEpicsRm=(v:boolean)=>{setShowEpicsRmState(v);try{localStorage.setItem('pg_rm_epics2',v?'1':'0')}catch{}}
  // Undated initiatives, epics and stories as rows to click a date onto
  const [showUndated,setShowUndatedState]=useState<boolean>(()=>{try{return localStorage.getItem('pg_rm_undated')!=='0'}catch{return true}})
  const setShowUndated=(v:boolean)=>{setShowUndatedState(v);try{localStorage.setItem('pg_rm_undated',v?'1':'0')}catch{}}
  // A 📦 release marker being dragged to another month: {kind, x, startX, baseX, cur}
  const [relDrag,setRelDragS]=useState<any>(null)
  const relDragRef=useRef<any>(null)
  const setRelDrag=(v:any)=>{relDragRef.current=v;setRelDragS(v)}
  // Timeline (the Gantt) or the monthly release calendar
  const [rmView,setRmViewState]=useState<string>(()=>{try{return localStorage.getItem('pg_rm_view')||'timeline'}catch{return 'timeline'}})
  const setRmView=(v:string)=>{setRmViewState(v);try{localStorage.setItem('pg_rm_view',v)}catch{}}
  const [relMgr,setRelMgr]=useState(false)
  const [sprintPopover,setSprintPopover]=useState<any>(null) // {start_date,end_date} of clicked band
  const [view,setView]=useState('quarter')
  const [colorBy,setColorBy]=useState('status')
  const [ft,setFt]=useState('All')
  const roadmapTeams=[...new Set([...TEAMS,...people.map((p:any)=>p.team).filter(Boolean),...projects.map((p:any)=>p.team).filter(Boolean)])]
  // In-place project quick-view — same RAG/Status/Priority/Team/Effort/date editing as
  // the Desk quick-view modal, so clicking a project on Roadmap edits it right there
  // instead of navigating away. A "Full Details →" link inside it still reaches the
  // complete ProjectDetail panel (budget, CCRs, tasks) for anything deeper.
  const [quickProject,setQuickProject]=useState<any>(null)
  // Quick view for an epic, story or bug (same idea as the initiative's): {kind:'epic'|'item', id}
  const [quickWork,setQuickWork]=useState<{kind:'epic'|'item',id:string}|null>(null)
  async function updateQuickProject(fields:any){
    if(!quickProject)return
    const wasTerminal=PROJECT_TERMINAL.includes(quickProject.status)
    setProjects((prev:any[])=>prev.map((p:any)=>p.id===quickProject.id?{...p,...fields}:p))
    setQuickProject((p:any)=>({...p,...fields}))
    const{error}=await supabase.from('projects').update(fields).eq('id',quickProject.id)
    if(error){alert('Failed to update initiative: '+error.message);return}
    if(fields.status&&PROJECT_TERMINAL.includes(fields.status)&&!wasTerminal){
      const open=items.filter((i:any)=>i.parent_project===quickProject.name&&!ITEM_TERMINAL.includes(i.status))
      if(open.length){
        const home=spaceOf(quickProject)==='home'
        const itemStatus=(fields.status==='Cancelled'||fields.status==='Killed')?(home?"Won't Do":'Killed'):'Done'
        const yes=confirm(`"${quickProject.name}" is now ${fields.status}. Also mark its ${open.length} open item${open.length!==1?'s':''} as ${itemStatus}?\n\nOK — close the items (they move to the Done tab)\nCancel — leave them in the backlog`)
        if(yes)await closeItemsForProject(items,setItems,quickProject.name,itemStatus)
      }
    }
  }
  // Milestones, tasks, commit/uncommit, and quick-add-item state for the quick-view —
  // same behavior as Desk's modal, scoped locally here (qp = quick project) so both
  // copies can coexist without colliding.
  const [qpMsName,setQpMsName]=useState('')
  const [qpMsDate,setQpMsDate]=useState('')
  const [qpMvTitle,setQpMvTitle]=useState('')
  const [qpMvDate,setQpMvDate]=useState('')
  const [qpQiName,setQpQiName]=useState('')
  const [qpQiPri,setQpQiPri]=useState('P3')
  const [qpQiType,setQpQiType]=useState('Enhancement')
  const [qpMcId,setQpMcId]=useState<any>(null)
  const [qpMcStart,setQpMcStart]=useState('')
  const [qpMcEnd,setQpMcEnd]=useState('')
  async function qpToggleMs(m:any){
    const v=!m.completed
    setMilestones((prev:any[])=>prev.map((x:any)=>x.id===m.id?{...x,completed:v}:x))
    await supabase.from('milestones').update({completed:v}).eq('id',m.id)
  }
  async function qpAddMs(){
    if(!qpMsName.trim()||!qpMsDate||!quickProject)return
    const{data,error}=await supabase.from('milestones').insert({project_id:quickProject.id,name:qpMsName.trim(),date:qpMsDate,type:'milestone',completed:false,sort_order:milestones.filter((m:any)=>m.project_id===quickProject.id).length,space:spaceOf(quickProject)}).select().single()
    if(error){alert('Failed to add milestone: '+error.message);return}
    if(data){setMilestones((prev:any[])=>[...prev,data]);setQpMsName('');setQpMsDate('')}
  }
  async function qpSubmitTask(){
    if(!qpMvTitle.trim()||!quickProject)return
    const ok=await addProjectTask(setTasks,quickProject.id,qpMvTitle,qpMvDate||null,spaceOf(quickProject))
    if(ok){setQpMvTitle('');setQpMvDate('')}
  }
  async function qpSubmitQuickItem(){
    if(!qpQiName.trim()||!quickProject)return
    const iid=nextItemId(items)
    const{data,error}=await supabase.from('items').insert({
      item_id:iid,name:qpQiName.trim(),description:'',priority:qpQiPri,request_type:qpQiType,
      swimlane:'POS',team:quickProject.team||'Consumer Experience',effort:'M',status:firstStatus(spaceOf(quickProject)),
      region:'',vendor:'Deckers',parent_project:quickProject.name,flagged:false,sort_order:items.length,space:spaceOf(quickProject),
    }).select().single()
    if(error){alert('Failed to add item: '+error.message);return}
    if(data){setItems((prev:any[])=>[...prev,data]);setQpQiName('');setQpQiPri('P3');setQpQiType('Enhancement')}
  }
  async function qpCommitItem(i:any){
    if(!quickProject.start_date||!quickProject.end_date){
      const today=new Date();const iso=(d:Date)=>`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`
      setQpMcStart(quickProject.start_date&&quickProject.start_date>iso(today)?quickProject.start_date:iso(today))
      setQpMcEnd(iso(new Date(+today+30*86400000)))
      setQpMcId(i.id)
      return
    }
    const upd={start_date:quickProject.start_date,end_date:quickProject.end_date}
    setItems((prev:any[])=>prev.map((x:any)=>x.id===i.id?{...x,...upd}:x))
    await supabase.from('items').update(upd).eq('id',i.id)
  }
  async function qpConfirmCommit(){
    if(!qpMcId||!qpMcStart||!qpMcEnd)return
    if(qpMcEnd<qpMcStart){alert('End date is before start date.');return}
    const upd={start_date:qpMcStart,end_date:qpMcEnd}
    setItems((prev:any[])=>prev.map((x:any)=>x.id===qpMcId?{...x,...upd}:x))
    setQpMcId(null)
    await supabase.from('items').update(upd).eq('id',qpMcId)
  }
  async function qpUncommitItem(i:any){
    setItems((prev:any[])=>prev.map((x:any)=>x.id===i.id?{...x,start_date:null,end_date:null}:x))
    await supabase.from('items').update({start_date:null,end_date:null}).eq('id',i.id)
  }
  const [zoom,setZoom]=useState(1)
  const [editing,setEditing]=useState(null)
  const [editForm,setEditForm]=useState({name:'',start_date:'',end_date:'',roadmap_color:'',status:'',priority:'',effort:''})
  const [saving,setSaving]=useState(false)
  const [sortBy,setSortBy]=useState('start_date')
  const [sortDir,setSortDir]=useState('asc')
  // Group the roadmap by the promoted strategy's tracks, by team, or not at all
  const [groupBy,setGroupByS]=useState<'tracks'|'teams'|'none'>(()=>{try{return (localStorage.getItem('pg_rm_group') as any)||'tracks'}catch{return 'tracks'}})
  const setGroupBy=(v:any)=>{setGroupByS(v);try{localStorage.setItem('pg_rm_group',v)}catch{}}
  const [collapsed,setCollapsed]=useState(null)
  const [showSettings,setShowSettings]=useState(false)
  // Code freeze: the promoted strategy's freeze months (set on the Strategy tab), every year
  const freezeStrategy=(strategies as any[]).filter((x:any)=>x.promoted_at).sort((a:any,b:any)=>String(b.promoted_at).localeCompare(String(a.promoted_at)))[0]||null
  const freezeMonths:number[]=freezeStrategy?.freeze_months||[10,11,12]
  const mobileR=useIsMobile()
  const [backlogOpen,setBacklogOpen]=useState(true)
  const [discussionOpen,setDiscussionOpen]=useState(true)
  // On mobile, side panels start collapsed so the Gantt owns the screen
  useEffect(()=>{if(mobileR){setBacklogOpen(false);setDiscussionOpen(false)}},[mobileR])
  const [discussNoteId,setDiscussNoteId]=useState(null)
  const [discussNoteDraft,setDiscussNoteDraft]=useState('')
  const [detailItem,setDetailItem]=useState(null)

  async function updItem(id,field,val){
    const extra=field==='vendor_delivery_date'?{vendor_date_changed_at:new Date().toISOString()}:{}
    setItems((prev:any[])=>prev.map(i=>i.id===id?{...i,[field]:val,...extra}:i))
    setDetailItem((d:any)=>d&&d.id===id?{...d,[field]:val,...extra}:d)
    await supabase.from('items').update({[field]:val,...extra}).eq('id',id)
  }
  const [projectsPanelOpen,setProjectsPanelOpen]=useState(true)
  const [backlogSectionOpen,setBacklogSectionOpen]=useState(true)
  const [dragOverProject,setDragOverProject]=useState(null)
  const [dragOverCol,setDragOverCol]=useState(null)
  const [draggingBar,setDraggingBar]=useState(null)
  const [draggingEdge,setDraggingEdge]=useState(null)
  const [draggingProjectOver,setDraggingProjectOver]=useState(false)
  const [dragTooltip,setDragTooltip]=useState(null)
  const [backlogHover,setBacklogHover]=useState(false)
  const ganttRef=useRef(null)
  // The part of the timeline in view, so a row whose bar is scrolled out of sight can say where it is
  const [scrollView,setScrollView]=useState({l:0,w:0})
  const svRaf=useRef<any>(null)
  const readScrollView=()=>{
    if(svRaf.current)return
    svRaf.current=requestAnimationFrame(()=>{svRaf.current=null;const g:any=ganttRef.current;if(g)setScrollView(v=>v.l===g.scrollLeft&&v.w===g.clientWidth?v:{l:g.scrollLeft,w:g.clientWidth})})
  }
  useEffect(()=>{readScrollView();window.addEventListener('resize',readScrollView);return()=>window.removeEventListener('resize',readScrollView)},[])
  const depRef=useRef<HTMLDivElement>(null)
  // Dependency lines between projects and items (same table the Strategy roadmap draws)
  const depName=(key:string)=>{const[t,id]=key.split(':');if(t==='project')return projects.find((p:any)=>p.id===id)?.name||'(project)';if(t==='epic')return (epics as any[]).find((e:any)=>e.id===id)?.name||'(epic)';const it=items.find((i:any)=>i.id===id);return it?`${it.item_id} ${it.name}`:'(item)'}
  // An epic's dates: its own, or the span of its dated stories (as its bar is drawn)
  const epicSpan=(e:any)=>{if(e.start_date&&e.end_date)return{s:e.start_date,e:e.end_date};const st=items.filter((i:any)=>i.epic_id===e.id&&i.start_date&&i.end_date);return st.length?{s:st.map((i:any)=>i.start_date).sort()[0],e:st.map((i:any)=>i.end_date).sort().slice(-1)[0]}:null}
  const depDates=(key:string)=>{const[t,id]=key.split(':');if(t==='epic'){const e=(epics as any[]).find((x:any)=>x.id===id);return e?epicSpan(e):null}const x=t==='project'?projects.find((p:any)=>p.id===id):items.find((i:any)=>i.id===id);return x?{s:x.start_date,e:x.ongoing?null:x.end_date}:null}
  const depBad=(d:any)=>{const a=depDates(depKey(d.blocker_type,d.blocker_id)),b=depDates(depKey(d.blocked_type,d.blocked_id));return !!(a?.e&&b?.s&&b.s<=a.e)}
  const roadmapDeps=deps as any[] // initiatives, epics and stories (lines are drawn between whichever bars are on screen)
  const labelRef=useRef(null)
  const scrollAnchorRef=useRef<string|null>(null) // ISO date the view was centered on, captured just before a zoom change
  const barDragState=useRef(null)
  const today=new Date()

  // Closed stories and bugs aren't on the roadmap (they're on the Done tab)
  const filteredItems=items.filter(i=>(ft==='All'||i.team===ft)&&!isClosed(i))
  const withDates=filteredItems.filter(i=>i.start_date&&i.end_date)
  const noDates=filteredItems.filter(i=>!i.start_date||!i.end_date)
  const uncommitted=[...noDates].sort((a,b)=>{
    const pa=PRIORITY_ORDER[a.priority]??4,pb=PRIORITY_ORDER[b.priority]??4
    // P1/P2 always stay at top
    if(pa<=1&&pb>1) return -1
    if(pa>1&&pb<=1) return 1
    if(pa<=1&&pb<=1) return pa-pb
    // Everything else — committed rank order
    const am=a.committed_priority??a.sort_order??999,bm=b.committed_priority??b.sort_order??999
    return am-bm
  })
  const [hideDone,setHideDone]=useState(true) // closed initiatives off the roadmap unless asked for
  // Every open initiative is on the roadmap, including a quarter's TD/SE/Bugs plan with nothing
  // in it yet (its bar shows the capacity set aside), matching the Backlog's initiative list
  const filteredProjects=projects.filter(p=>(ft==='All'||p.team===ft)&&(!hideDone||!PROJECT_TERMINAL.includes(p.status)))
  const flaggedItems=items.filter(flagStk) // roadmap discussion = stakeholder audience

  async function saveDiscussNote(item){
    setItems((prev:any[])=>prev.map(i=>i.id===item.id?{...i,notes:discussNoteDraft}:i))
    setDiscussNoteId(null)
    await supabase.from('items').update({notes:discussNoteDraft}).eq('id',item.id)
  }

  function ragColor(rag){return rag==='Red'?'#C0392B':rag==='Amber'?'#D4820A':'#27AE60'}
  function ragBg(rag){return rag==='Red'?'rgba(192,57,43,0.14)':rag==='Amber'?'rgba(212,130,10,0.14)':'rgba(39,174,96,0.08)'}
  function ragBorder(rag){return rag==='Red'?'rgba(192,57,43,0.6)':rag==='Amber'?'rgba(212,130,10,0.6)':'rgba(39,174,96,0.4)'}

  const undatedOpen=(i:any)=>(!i.start_date||!i.end_date)&&!ITEM_TERMINAL.includes(i.status)
  const groups=filteredProjects.map(project=>{
    const children=[...withDates.filter(i=>i.parent_project===project.name),...(showUndated?noDates.filter(i=>i.parent_project===project.name&&undatedOpen(i)):[])]
    const violations=children.filter(i=>{
      if(!project.start_date||!project.end_date||!i.start_date||!i.end_date) return false
      return new Date(i.start_date+'T12:00:00')<new Date(project.start_date+'T12:00:00')||new Date(i.end_date+'T12:00:00')>new Date(project.end_date+'T12:00:00')
    })
    return{...project,items:children,violations,bar_start:project.start_date,bar_end:project.ongoing?(project.end_date||'9999-12-31'):project.end_date}
  }).filter((g:any)=>g.items.length>0||(g.bar_start&&g.bar_end)||(showUndated&&!PROJECT_TERMINAL.includes(g.status)&&!g.sustain_quarter)).sort((a:any,b:any)=>{
    // Ongoing (∞) projects always pin to the bottom regardless of sort
    if(!!a.ongoing!==!!b.ongoing) return a.ongoing?1:-1
    let av,bv
    if(sortBy==='start_date'){av=new Date((a.bar_start||'9999')+'T12:00:00');bv=new Date((b.bar_start||'9999')+'T12:00:00')}
    else if(sortBy==='end_date'){av=new Date((a.bar_end||'9999')+'T12:00:00');bv=new Date((b.bar_end||'9999')+'T12:00:00')}
    else if(sortBy==='name'){av=a.name.toLowerCase();bv=b.name.toLowerCase()}
    else if(sortBy==='rag'){av=['Red','Amber','Green'].indexOf(a.rag);bv=['Red','Amber','Green'].indexOf(b.rag)}
    else{av=new Date((a.bar_start||'9999')+'T12:00:00');bv=new Date((b.bar_start||'9999')+'T12:00:00')}
    if(av<bv) return sortDir==='asc'?-1:1
    if(av>bv) return sortDir==='asc'?1:-1
    return 0
  })

  // ── Bands from the promoted strategy (read-only here; edit them on the Strategy tab) ──
  const promoted=(strategies as any[]).filter((s:any)=>s.promoted_at).sort((a:any,b:any)=>String(b.promoted_at).localeCompare(String(a.promoted_at)))[0]||null
  const pTracks=promoted?(tracks as any[]).filter((t:any)=>t.strategy_id===promoted.id).sort((a:any,b:any)=>(a.sort_order??0)-(b.sort_order??0)):[]
  const trackOfProj=new Map<string,string>()
  if(promoted)(strategyItems as any[]).forEach((r:any)=>{if(r.strategy_id===promoted.id&&r.item_type==='project'&&r.track_id)trackOfProj.set(r.item_id,r.track_id)})
  const grouping=groupBy==='tracks'&&!pTracks.length?'none':groupBy
  const bandOf=(g:any):string=>{
    if(grouping==='teams')return g.team?'team:'+g.team:'team:'
    if(g.sustain_quarter)return 'sustain'
    const t=trackOfProj.get(g.id);return t&&pTracks.some((x:any)=>x.id===t)?'track:'+t:'none'
  }
  const bandOrder=grouping==='teams'
    ?[...TEAMS.map(t=>'team:'+t),...[...new Set(groups.map((g:any)=>g.team).filter((t:any)=>t&&!TEAMS.includes(t)))].map(t=>'team:'+t),'team:']
    :[...pTracks.map((t:any)=>'track:'+t.id),'sustain','none']
  if(grouping!=='none')groups.sort((a:any,b:any)=>bandOrder.indexOf(bandOf(a))-bandOrder.indexOf(bandOf(b)))
  // Initiatives in the same group (work that runs together) stay together, where the group's first
  // member falls, within their band
  {
    const out:any[]=[],done=new Set<string>()
    for(const g of groups){
      if(!g.group_name){out.push(g);continue}
      const k=(grouping!=='none'?bandOf(g):'')+'|'+g.group_name
      if(done.has(k))continue
      done.add(k);out.push(...groups.filter((x:any)=>x.group_name===g.group_name&&(grouping==='none'||bandOf(x)===bandOf(g))))
    }
    groups.splice(0,groups.length,...out)
  }
  const GROUP_H=22
  // A group's header: its name on the left, a bracket over its members' span on the bars side
  function groupHeader(group:any,gi:number,side:'label'|'bars'){
    const gn=group.group_name
    if(!gn)return null
    const prev=groups[gi-1]
    if(gi>0&&prev.group_name===gn&&(grouping==='none'||bandOf(prev)===bandOf(group)))return null
    const members=groups.filter((x:any)=>x.group_name===gn&&(grouping==='none'||bandOf(x)===bandOf(group)))
    if(side==='label')return(
      <div key={'gh-'+group.id} title={`${gn}: ${members.map((m:any)=>m.name).join(', ')}. Same initiative.`}
        style={{height:GROUP_H,boxSizing:'border-box' as const,display:'flex',alignItems:'center',gap:6,padding:'0 10px 0 14px',borderBottom:'1px solid #243447',borderLeft:'3px solid #C8973A',background:'rgba(200,151,58,0.06)'}}>
        <span style={{fontSize:10.5,fontWeight:700,fontStyle:'italic',color:'#C8973A',overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap' as const}}>{gn} · Same Initiative</span>
        <span style={{fontSize:9.5,color:'#7A8FA6',flexShrink:0}}>{members.length}</span>
      </div>)
    const xs=members.filter((m:any)=>m.bar_start).map((m:any)=>({a:pct(m.bar_start),b:m.ongoing||!m.bar_end?TOTAL_W:pct(m.bar_end)}))
    const a=xs.length?Math.min(...xs.map((x:any)=>x.a)):0,b=xs.length?Math.max(...xs.map((x:any)=>x.b)):0
    return(
      <div key={'ghb-'+group.id} style={{height:GROUP_H,boxSizing:'border-box' as const,borderBottom:'1px solid #243447',position:'relative',background:'rgba(200,151,58,0.04)'}}>
        {xs.length>0&&<div style={{position:'absolute',left:a,width:Math.max(4,b-a),top:10,height:8,borderTop:'2px solid #C8973A',borderLeft:'2px solid #C8973A',borderRight:'2px solid #C8973A',boxSizing:'border-box' as const,pointerEvents:'none'}}/>}
      </div>)
  }
  const bandInfo=(key:string)=>{
    if(key.startsWith('track:')){const t=pTracks.find((x:any)=>x.id===key.slice(6));return{name:t?.name||'Track',desc:t?.description||'',color:t?.color||'#7A8FA6',dark:true,track:t}}
    if(key.startsWith('team:')){const t=key.slice(5),tm=teamOf(t);return{name:t||'No team',desc:tm?.status==='proposed'?`Proposed team${tm.start_fy?` · from FY${String(tm.start_fy).slice(2)}`:''}`:'',color:t?teamColor(t,'#3A4A5E'):'#3A4A5E',dark:!!t&&teamInk(t)==='#0D1B2A'}}
    if(key==='sustain')return{name:'Tech debt & quarter plans',desc:'Each quarter’s tech debt / sustain work',color:'#3A4A5E',dark:false}
    return{name:'Not on a track',desc:promoted?`Not placed on a track in ${promoted.name}`:'',color:'#3A4A5E',dark:false}
  }
  const BAND_H=26
  const bandCount=(key:string)=>groups.filter((g:any)=>bandOf(g)===key).length
  function bandHeader(key:string,side:'label'|'bars'){
    const b=bandInfo(key),closed=!!getCollapsed()['band:'+key],ink=b.dark?'#0D1B2A':'#E1E7EE'
    if(side==='label')return(
      <div key={'bh-'+key} onClick={()=>toggleCollapse('band:'+key)} title={`${b.name}${b.desc?' — '+b.desc:''}${grouping==='tracks'&&promoted?`\nFrom ${promoted.name} (the promoted strategy). Edit tracks on the Strategy tab.`:''}`}
        style={{height:BAND_H,boxSizing:'border-box' as const,background:b.color,display:'flex',alignItems:'center',gap:6,padding:'0 10px',cursor:'pointer',color:ink,borderBottom:'1px solid #0D1B2A'}}>
        <span style={{fontSize:10}}>{closed?'▸':'▾'}</span>
        <span style={{fontSize:11,fontWeight:800,letterSpacing:1,whiteSpace:'nowrap' as const,overflow:'hidden',textOverflow:'ellipsis'}}>{b.name.toUpperCase()}</span>
        <span style={{fontSize:10,fontWeight:700,opacity:0.7,flexShrink:0}}>· {bandCount(key)}</span>
      </div>)
    // Bars side: the band's colour across the timeline, with the track's goal for each fiscal year
    const goals=b.track?(trackGoals as any[]).filter((g:any)=>g.track_id===b.track.id&&g.goal).sort((a:any,c:any)=>a.fy-c.fy):[]
    return(
      <div key={'bb-'+key} onClick={()=>toggleCollapse('band:'+key)} style={{height:BAND_H,boxSizing:'border-box' as const,background:b.color,position:'relative',cursor:'pointer',borderBottom:'1px solid #0D1B2A',overflowX:'clip' as any}}>
        {b.desc&&!goals.length&&<span style={{position:'sticky',left:10,top:0,display:'inline-block',lineHeight:`${BAND_H}px`,fontSize:10.5,fontWeight:600,color:ink,opacity:0.85,whiteSpace:'nowrap' as const}}>{b.desc}</span>}
        {goals.map((g:any)=>{
          const x0=pct(`${g.fy-1}-04-01`),x1=pct(`${g.fy}-03-31`)
          if(x1<0||x0>TOTAL_W)return null
          const l=Math.max(0,x0),w=Math.min(TOTAL_W,x1)-l
          return <span key={g.fy} title={`FY${String(g.fy).slice(2)} goal: ${g.goal}`} style={{position:'absolute',left:l,width:w,top:0,bottom:0,display:'flex',alignItems:'center',padding:'0 10px',boxSizing:'border-box' as const,borderLeft:'1px solid rgba(13,27,42,0.25)',fontSize:10.5,color:ink,whiteSpace:'nowrap' as const,overflowX:'clip' as any}}>
            {/* stays in view while the year is on screen */}
            <span style={{position:'sticky',left:10,overflow:'hidden',textOverflow:'ellipsis',maxWidth:'100%'}}><b style={{marginRight:5}}>FY{String(g.fy).slice(2)}</b>{g.goal}</span></span>
        })}
      </div>)
  }
  // Wrap one initiative's rows with its band header (when it's the first in its band)
  function withBand(group:any,gi:number,side:'label'|'bars',render:()=>any){
    if(grouping==='none')return <Fragment key={'w'+side+group.id}>{groupHeader(group,gi,side)}{render()}</Fragment>
    const key=bandOf(group),first=gi===0||bandOf(groups[gi-1])!==key
    return <Fragment key={'w'+side+group.id}>{first&&bandHeader(key,side)}{!getCollapsed()['band:'+key]&&<>{groupHeader(group,gi,side)}{render()}</>}</Fragment>
  }
  const orphans=withDates.filter(i=>!i.parent_project||!projects.find(p=>p.name===i.parent_project))
  // An initiative's rows: each epic (its own dates, or the span of its dated stories) with its
  // stories under it, then stories with no epic. Done epics show only while they have stories here.
  function roadmapRows(group:any,childItems:any[]){
    if(!showEpicsRm)return childItems.map(item=>({kind:'item',item}))
    const gEpics=(epics as any[]).filter((e:any)=>e.project_id===group.id&&(e.space||'work')===(group.space||'work'))
    const storiesOf=(e:any)=>childItems.filter(i=>i.epic_id===e.id)
    const extent=(e:any)=>{
      if(e.start_date&&e.end_date)return{s:e.start_date,e:e.end_date,derived:false}
      const st=storiesOf(e).filter((i:any)=>i.start_date&&i.end_date);if(!st.length)return null
      return{s:st.map(i=>i.start_date).sort()[0],e:st.map(i=>i.end_date).sort().slice(-1)[0],derived:true}
    }
    const shown=gEpics.filter((e:any)=>!isClosed(e)).map((e:any)=>({e,ext:extent(e)}))
      .sort((a:any,b:any)=>(a.ext?.s||'9999').localeCompare(b.ext?.s||'9999')||(a.e.sort_order??0)-(b.e.sort_order??0))
    const rows:any[]=[]
    for(const{e,ext}of shown){
      const st=storiesOf(e)
      rows.push({kind:'epic',epic:e,ext,count:st.length})
      if(!epicClosed(e.id))st.forEach(item=>rows.push({kind:'item',item,inEpic:true}))
    }
    const inShown=new Set(shown.map((x:any)=>x.e.id))
    childItems.filter(i=>!inShown.has(i.epic_id)).forEach(item=>rows.push({kind:'item',item}))
    return rows
  }
  const totalViolations=groups.reduce((acc,g:any)=>acc+g.violations.length,0)

  function getCollapsed(){
    if(collapsed===null){
      const all={}
      groups.forEach((g:any)=>all[g.id]=true)
      all['__nodates']=true;all['__orphans']=true
      return all
    }
    return collapsed
  }
  function toggleCollapse(key){const c=getCollapsed();setCollapsed({...c,[key]:!c[key]})}
  // Epics start closed: open one to see its stories and bugs
  const epicClosed=(id:any)=>getCollapsed()['ep:'+id]!==false
  function toggleEpic(id:any){const c=getCollapsed();setCollapsed({...c,['ep:'+id]:!epicClosed(id)})}
  function collapseAll(){const all={};groups.forEach((g:any)=>all[g.id]=true);all['__nodates']=true;all['__orphans']=true;setCollapsed(all)}
  function expandAll(){const all:any={};(epics as any[]).forEach((e:any)=>all['ep:'+e.id]=false);setCollapsed(all)}

  function buildCols(){
    // Does the column s..e touch a freeze month?
    function isCF(s,e){
      if(!freezeMonths.length)return false
      const d=new Date(s.getFullYear(),s.getMonth(),1)
      while(d<=e){if(freezeMonths.includes(d.getMonth()+1))return true;d.setMonth(d.getMonth()+1)}
      return false
    }
    const allDates=[
      ...items.filter(i=>i.start_date).map(i=>new Date(i.start_date+'T12:00:00')),
      ...items.filter(i=>i.end_date).map(i=>new Date(i.end_date+'T12:00:00')),
      ...projects.filter(p=>p.start_date).map(p=>new Date(p.start_date+'T12:00:00')),
      ...projects.filter(p=>p.end_date).map(p=>new Date(p.end_date+'T12:00:00')),
      ...(epics as any[]).filter((e:any)=>e.start_date).map((e:any)=>new Date(e.start_date+'T12:00:00')),
      ...(epics as any[]).filter((e:any)=>e.end_date).map((e:any)=>new Date(e.end_date+'T12:00:00')),
    ]
    const earliest=allDates.length>0?new Date(Math.min(...allDates.map(d=>d.getTime()))):new Date()
    const latest=allDates.length>0?new Date(Math.max(...allDates.map(d=>d.getTime()))):new Date()
    const rangeStart=new Date(earliest);rangeStart.setMonth(rangeStart.getMonth()-3)
    const rangeEnd=new Date(latest);rangeEnd.setMonth(rangeEnd.getMonth()+3)
    const qStart=new Date(rangeStart.getFullYear(),Math.floor(rangeStart.getMonth()/3)*3,1)
    const qEnd=new Date(rangeEnd.getFullYear(),Math.floor(rangeEnd.getMonth()/3)*3+3,0)
    if(view==='day'){
      const cols=[];let d=new Date(qStart)
      while(d<=qEnd){
        const de=new Date(d)
        const isMonthStart=d.getDate()===1
        cols.push({key:d.toISOString(),label:isMonthStart?d.toLocaleString('default',{month:'short',day:'numeric'}):`${d.getDate()}`,start:new Date(d),end:de,isCodeFreeze:isCF(new Date(d),de),isWeekend:d.getDay()===0||d.getDay()===6})
        d.setDate(d.getDate()+1)
      }
      return cols
    }else if(view==='week'){
      const cols=[];let d=new Date(qStart)
      while(d<=qEnd){const we=new Date(d);we.setDate(we.getDate()+6);cols.push({key:d.toISOString(),label:`${d.getMonth()+1}/${d.getDate()}/${String(d.getFullYear()).slice(2)}`,start:new Date(d),end:we,isCodeFreeze:isCF(new Date(d),we)});d.setDate(d.getDate()+7)}
      return cols
    }else if(view==='month'){
      const cols=[];let d=new Date(qStart.getFullYear(),qStart.getMonth(),1)
      while(d<=qEnd){const ms=new Date(d.getFullYear(),d.getMonth(),1);const me=new Date(d.getFullYear(),d.getMonth()+1,0);cols.push({key:`${d.getFullYear()}-${d.getMonth()}`,label:d.toLocaleString('default',{month:'short',year:'2-digit'}),start:ms,end:me,isCodeFreeze:isCF(ms,me)});d.setMonth(d.getMonth()+1)}
      return cols
    }else if(view==='quarter'){
      const cols=[];let y=qStart.getFullYear();let q=Math.floor(qStart.getMonth()/3)
      const endY=qEnd.getFullYear();const endQ=Math.floor(qEnd.getMonth()/3)
      while(y<endY||(y===endY&&q<=endQ)){
        const ms=new Date(y,q*3,1);const me=new Date(y,q*3+3,0)
        const fy=ms.getMonth()<3?y:y+1
        const fyq=q===0?4:q===1?1:q===2?2:3
        const qLabel=`Q${fyq} FY${String(fy).slice(2)}`;const cf=isCF(ms,me)
        cols.push({key:`${y}-Q${q}`,label:cf?`${qLabel} 🔒`:qLabel,start:ms,end:me,isCodeFreeze:cf})
        q++;if(q>3){q=0;y++}
      }
      return cols
    }else{
      const cols=[];let y=qStart.getFullYear()
      while(y<=qEnd.getFullYear()+1){
        const ms=new Date(y,3,1);const me=new Date(y+1,2,31)
        if(me>=qStart&&ms<=qEnd){cols.push({key:`FY${y+1}`,label:`FY ${y+1}`,start:ms,end:me,isCodeFreeze:false})}
        y++
      }
      return cols
    }
  }

  const cols=buildCols()
  const totalStart=cols[0]?.start
  const totalEnd=cols[cols.length-1]?.end
  const totalMs=totalEnd.getTime()-totalStart.getTime()
  const COL_W=view==='day'?32*zoom:view==='week'?60*zoom:view==='month'?100*zoom:view==='quarter'?200*zoom:300*zoom
  const TOTAL_W=cols.length*COL_W

  function pct(dateStr){return(new Date(dateStr+'T12:00:00').getTime()-totalStart.getTime())/totalMs*TOTAL_W}
  function barPx(s,e){return Math.max(2,(new Date(e+'T12:00:00').getTime()-totalStart.getTime())/totalMs*TOTAL_W-pct(s))}
  // Short bars (a few days at Quarter zoom) stay wide enough to grab, with narrower end handles
  // so the middle can still be dragged
  const MIN_BAR=28
  const edgeW=(w:number)=>w<48?Math.max(5,Math.floor(w/4)):8
  // A bar scrolled out of view: a note at that edge of the row with its dates; click to go to it
  function offscreenHint(s:string|null|undefined,e:string|null|undefined,top:number){
    if(!s||!e||!scrollView.w)return null
    const x0=pct(s),x1=Math.max(x0+8,pct(e)+1),vl=scrollView.l,vr=scrollView.l+scrollView.w
    const side=x0>vr-4?'right':x1<vl+4?'left':null
    if(!side)return null
    const fmt=(d:string)=>{const[y,m]=d.split('-').map(Number);return `${MONTHS_SHORT[m-1]} ${y}`}
    const go=(ev:any)=>{ev.stopPropagation();const g:any=ganttRef.current;if(g)g.scrollTo({left:Math.max(0,x0-Math.min(COL_W,g.clientWidth*0.15)),behavior:'smooth'})}
    return(
      <span onClick={go} title="Its bar is outside the part of the timeline in view. Click to scroll to it."
        style={{position:'absolute',top,left:side==='right'?vr-10:vl+10,transform:side==='right'?'translateX(-100%)':undefined,zIndex:4,cursor:'pointer',
          fontSize:10,fontWeight:700,color:'#8FA6BC',background:'#0D1B2A',border:'1px solid #3A4A5E',borderRadius:10,padding:'1px 8px',whiteSpace:'nowrap' as const}}>
        {side==='left'?'◂ ':''}{fmt(s)} → {fmt(e)}{side==='right'?' ▸':''}</span>)
  }
  function todayPx(){return Math.max(0,Math.min(TOTAL_W,(today.getTime()-totalStart.getTime())/totalMs*TOTAL_W))}
  const isoLocal=(d:Date)=>`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`
  const kdPx=(iso:string)=>iso>=isoLocal(totalStart)&&iso<=isoLocal(totalEnd)?pct(iso):null
  // Restore scroll position to the same DATE after a zoom/view change — without this,
  // switching Week→Month (or moving the zoom slider) silently jumps back to the very
  // start of the timeline instead of staying where you were looking.
  useEffect(()=>{
    if(scrollAnchorRef.current&&ganttRef.current){
      const newPx=pct(scrollAnchorRef.current)
      ;(ganttRef.current as any).scrollLeft=Math.max(0,newPx)
      scrollAnchorRef.current=null
    }
  },[view,zoom,cols.length])
  // Open on today: today sits a little in from the left edge, so there's a bit of the past
  // for context and the rest of the screen is what's coming up
  const scrollToToday=()=>{const g=ganttRef.current as any;if(g)g.scrollLeft=Math.max(0,todayPx()-Math.min(COL_W*0.6,g.clientWidth*0.15))}
  const openedRef=useRef(false)
  useEffect(()=>{
    if(openedRef.current||!ganttRef.current||!cols.length||!projects.length)return
    openedRef.current=true;scrollToToday()
  })
  // Sprint windows, deduped by exact date match (two teams sharing a cadence collapse
  // into one band) and given their real "Sprint N" ordinal — computed once, shared by
  // both the background shading (inside the scrollable body) and the dedicated label
  // ruler (in the sticky header area, so it's never obscured by bars or milestones).
  const sprintBandSps=(()=>{
    const uniq=new Map<string,any[]>()
    // Respects the same team filter (ft) as the projects/items lists above — filtered
    // to Operational Efficiency should show ONLY Operational Efficiency's sprints, not
    // every team's merged together.
    const relevantSprints=ft==='All'?sprints:sprints.filter((sp:any)=>sp.team===ft)
    for(const sp of relevantSprints){
      const key=`${sp.start_date}|${sp.end_date}`
      if(!uniq.has(key))uniq.set(key,[])
      uniq.get(key)!.push(sp)
    }
    return uniq
  })()
  const ordinalOf=(sp:any)=>sprints.filter((s:any)=>s.team===sp.team).sort((a:any,b:any)=>a.start_date<b.start_date?-1:1).findIndex((s:any)=>s.id===sp.id)+1
  // Initials from each word in the team name — works for any custom team ("Retail
  // Program" → "RP"), not just the two built-in ones.
  const teamAbbrev=(team:string)=>team?team.split(' ').map((w:string)=>w[0]).join('').toUpperCase():'?'
  const sprintBands=[...sprintBandSps.entries()].sort((a,b)=>a[0]<b[0]?-1:1).map(([key,sps],ix)=>{
    const[start,end]=key.split('|')
    // Labeled per TEAM, not just a bare ordinal — a shared date window might be CE's
    // 3rd sprint and OE's 1st at the same time, and a team with fewer sprints created
    // should never look like it has one it doesn't.
    const label=sps.map((sp:any)=>`${teamAbbrev(sp.team)} ${sprintLabel(sp,ordinalOf(sp))}`).join(' · ')
    return{key,start,end,ix,label}
  })
  // Local calendar date (toISOString would shift it a day for anyone east of UTC)
  function dateToStr(d){return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`}
  function fmtD(str){return new Date(str+'T12:00:00').toLocaleDateString('default',{month:'short',day:'numeric',year:'numeric'})}

  function handleGanttDragOver(e,projectName,col){e.preventDefault();setDragOverProject(projectName);setDragOverCol(col.key)}
  function handleGanttDragLeave(){setDragOverProject(null);setDragOverCol(null)}
  async function handleGanttDrop(e,projectName,col){
    e.preventDefault()
    const draggedProjectId=e.dataTransfer.getData('projectId')
    if(draggedProjectId){
      const updates={start_date:dateToStr(col.start),end_date:dateToStr(col.end)}
      const before=projects.find((p:any)=>p.id===draggedProjectId)
      setProjects((prev:any[])=>prev.map(p=>p.id===draggedProjectId?{...p,...updates}:p))
      setDragOverProject(null);setDragOverCol(null)
      const{error}=await supabase.from('projects').update(updates).eq('id',draggedProjectId)
      if(error){alert('Failed to save the dates: '+error.message);if(before)setProjects((prev:any[])=>prev.map(p=>p.id===draggedProjectId?{...p,start_date:before.start_date,end_date:before.end_date}:p))}
      return
    }
    const itemId=e.dataTransfer.getData('itemId')
    if(!itemId){setDragOverProject(null);setDragOverCol(null);return}
    // Dates only: the initiative a story belongs to is never changed by where it's dropped
    const updates={start_date:dateToStr(col.start),end_date:dateToStr(col.end)}
    const before=items.find((i:any)=>i.id===itemId)
    setItems((prev:any[])=>prev.map(i=>i.id===itemId?{...i,...updates}:i))
    setDragOverProject(null);setDragOverCol(null)
    const{error}=await supabase.from('items').update(updates).eq('id',itemId)
    if(error){alert('Failed to save the dates: '+error.message);if(before)setItems((prev:any[])=>prev.map(i=>i.id===itemId?{...i,start_date:before.start_date,end_date:before.end_date}:i))}
  }

  // Tracks whether an actual DRAG happened (moved past a few pixels), separately from
  // React's `draggingBar` state. State updates are async/batched, so a plain click's
  // onClick can end up reading a STALE `draggingBar` value from just before the click
  // even started, incorrectly treating an ordinary click as a drag and silently
  // swallowing it. A plain ref has no such timing ambiguity — always accurate the
  // instant it's read, regardless of React's render/commit schedule.
  const justDraggedRef=useRef(false)
  // Dragging a bar: the middle moves it, the ends change its start or end. Days snap to whole
  // days; Escape cancels and puts everything back. Nothing is saved until the mouse is let go,
  // and only if something actually moved.
  // - A story or initiative moves on its own (Shift-drag an initiative to move its epics and
  //   stories with it).
  // - An epic moves with its dated stories. An epic dated by its stories (dashed) moves them;
  //   stretching it gives the epic dates of its own.
  const DAY_MS=86400000
  const shiftISO=(iso:string,days:number)=>dateToStr(new Date(new Date(iso+'T12:00:00').getTime()+days*DAY_MS))
  function startDrag(e:any,kind:'item'|'project'|'epic',x:any,type:string,o:{s?:string,e?:string,derived?:boolean}={}){
    e.preventDefault();e.stopPropagation()
    if(!ganttRef.current)return
    justDraggedRef.current=false
    const s0=o.s||x.start_date,e0=o.e||x.end_date
    if(!s0||!e0)return
    // What moves along with it
    let followers:any[]=[]
    if(type==='move'&&kind==='epic')followers=items.filter((i:any)=>i.epic_id===x.id&&i.start_date&&i.end_date).map((i:any)=>({kind:'item',id:i.id,s:i.start_date,e:i.end_date}))
    if(type==='move'&&kind==='project'&&e.shiftKey)followers=[
      ...items.filter((i:any)=>i.parent_project===x.name&&i.start_date&&i.end_date).map((i:any)=>({kind:'item',id:i.id,s:i.start_date,e:i.end_date})),
      ...(epics as any[]).filter((ep:any)=>ep.project_id===x.id&&ep.start_date&&ep.end_date).map((ep:any)=>({kind:'epic',id:ep.id,s:ep.start_date,e:ep.end_date}))]
    barDragState.current={kind,id:x.id,item:x,type,startX:e.clientX,origStart:s0,origEnd:e0,derived:!!o.derived,followers,delta:0,ns:s0,ne:e0,containerWidth:TOTAL_W,
      orig:{start_date:x.start_date??null,end_date:x.end_date??null}}
    setDraggingBar(x.id);if(type!=='move')setDraggingEdge(type)
  }
  const startBarDrag=(e:any,item:any,type:string)=>startDrag(e,'item',item,type)
  const startProjectBarDrag=(e:any,project:any,type:string)=>startDrag(e,'project',project,type)

  useEffect(()=>{
    const apply=(kind:string,id:any,fields:any)=>{
      if(kind==='project')setProjects((prev:any[])=>prev.map(p=>p.id===id?{...p,...fields}:p))
      else if(kind==='epic')setEpics?.((prev:any[])=>prev.map(p=>p.id===id?{...p,...fields}:p))
      else setItems((prev:any[])=>prev.map(p=>p.id===id?{...p,...fields}:p))
    }
    const tableOf=(kind:string)=>kind==='project'?'projects':kind==='epic'?'epics':'items'
    function end(){barDragState.current=null;setDraggingBar(null);setDraggingEdge(null);setDragTooltip(null)}
    function restore(st:any){
      apply(st.kind,st.id,st.orig)
      for(const f of st.followers)apply(f.kind,f.id,{start_date:f.s,end_date:f.e})
    }
    function onMouseMove(e:any){
      const st:any=barDragState.current;if(!st)return
      const dx=e.clientX-st.startX
      if(Math.abs(dx)>3)justDraggedRef.current=true
      const pxPerDay=st.containerWidth/(totalMs/DAY_MS)
      const d=Math.round(dx/pxPerDay)
      let ns=st.origStart,ne=st.origEnd
      if(st.type==='move'){ns=shiftISO(st.origStart,d);ne=shiftISO(st.origEnd,d)}
      else if(st.type==='left'){const c=shiftISO(st.origStart,d);if(c<=st.origEnd)ns=c}
      else if(st.type==='right'){const c=shiftISO(st.origEnd,d);if(c>=st.origStart)ne=c}
      st.snapped=null
      if(snapMode==='month'||snapMode==='quarter'){
        // Starts land on the 1st, ends on the last day; a moved bar keeps its length in whole
        // months or quarters. Fiscal quarters (Apr, Jul, Oct, Jan) line up with calendar ones.
        const step=snapMode==='quarter'?3:1,sn=(x:number)=>Math.round(x/step)*step
        const dim=(y:number,m:number)=>new Date(y,m,0).getDate()
        const sPos=(iso:string)=>{const[y,m,dd]=iso.split('-').map(Number);return y*12+m-1+(dd-1)/dim(y,m)}
        const ePos=(iso:string)=>{const[y,m,dd]=iso.split('-').map(Number);return y*12+m-1+dd/dim(y,m)}
        const mStart=(a:number)=>`${Math.floor(a/12)}-${String(a%12+1).padStart(2,'0')}-01`
        const mEnd=(a:number)=>{const y=Math.floor(a/12),m=a%12+1;return `${y}-${String(m).padStart(2,'0')}-${String(dim(y,m)).padStart(2,'0')}`}
        if(st.type==='move'){const len=Math.max(step,sn(ePos(st.origEnd)-sPos(st.origStart))),a=sn(sPos(ns));ns=mStart(a);ne=mEnd(a+len-1)}
        else if(st.type==='left'){const a=Math.min(sn(sPos(ns)),Math.ceil(ePos(ne)/step)*step-step);ns=mStart(a)}
        else if(st.type==='right'){const b=Math.max(sn(ePos(ne)),Math.floor(sPos(ns)/step)*step+step);ne=mEnd(b-1)}
      }else if((st.type==='right'||st.type==='move')&&(snapMode==='release'?releaseDatesAll.length:lockDatesAll.length&&(snapMode==='lock'||showLock))){
        // Releases / scope locks: in those modes the end always goes to the nearest one;
        // otherwise (by day) it snaps to a scope-lock line within a few pixels
        const targets=snapMode==='release'?releaseDatesAll:lockDatesAll
        const xOf=(iso:string)=>(new Date(iso+'T12:00:00').getTime()-totalStart.getTime())/totalMs*TOTAL_W
        const nx=xOf(ne)
        let best:string|null=null,bd=snapMode==='lock'||snapMode==='release'?Infinity:Math.max(6,pxPerDay*0.6)
        st.snapKind=snapMode==='release'?'release':'lock'
        for(const L of targets){if(st.type==='right'&&L<ns)continue;const dd=Math.abs(xOf(L)-nx);if(dd<bd){bd=dd;best=L}}
        if(best&&best!==ne){
          const shift=Math.round((new Date(best+'T12:00:00').getTime()-new Date(ne+'T12:00:00').getTime())/DAY_MS)
          if(st.type==='move'){ns=shiftISO(ns,shift);ne=best}else ne=best
        }
        if(best)st.snapped=best
      }
      st.delta=st.type==='move'?Math.round((new Date(ns+'T12:00:00').getTime()-new Date(st.origStart+'T12:00:00').getTime())/DAY_MS):0;st.ns=ns;st.ne=ne
      // An epic dated by its stories that's only moved stays dated by them
      if(!(st.kind==='epic'&&st.derived&&st.type==='move'))apply(st.kind,st.id,{start_date:ns,end_date:ne})
      for(const f of st.followers)apply(f.kind,f.id,{start_date:shiftISO(f.s,st.delta),end_date:shiftISO(f.e,st.delta)})
      setDragTooltip({x:e.clientX,y:e.clientY,start:ns,end:ne,count:st.followers.length,snapped:st.snapped,snapKind:st.snapKind})
    }
    async function onMouseUp(){
      const st:any=barDragState.current;if(!st)return
      if(!justDraggedRef.current||(st.ns===st.origStart&&st.ne===st.origEnd)){end();return}
      // A story moved out of its sprint's dates: take it out of the sprint, or put it back
      if(st.kind==='item'&&st.item.sprint_id){
        const sp=sprints.find((x:any)=>x.id===st.item.sprint_id)
        if(sp&&(st.ns>sp.end_date||st.ne<sp.start_date)){
          if(!confirm(`"${st.item.name}" is now outside its sprint (${sp.start_date} – ${sp.end_date}). Take it out of the sprint?`)){restore(st);end();return}
          apply('item',st.id,{sprint_id:null})
          const{error}=await supabase.from('items').update({sprint_id:null}).eq('id',st.id)
          if(error){alert('Failed to save: '+error.message);restore(st);end();return}
        }
      }
      const writes:any[]=[]
      if(!(st.kind==='epic'&&st.derived&&st.type==='move'))writes.push([st.kind,st.id,{start_date:st.ns,end_date:st.ne}])
      for(const f of st.followers)if(st.delta)writes.push([f.kind,f.id,{start_date:shiftISO(f.s,st.delta),end_date:shiftISO(f.e,st.delta)}])
      end()
      const results=await Promise.all(writes.map(([k,id,fields])=>supabase.from(tableOf(k)).update(k==='epic'?fields:{...fields,updated_at:new Date().toISOString()}).eq('id',id)))
      const bad=results.find(r=>r.error)
      if(bad){alert('Failed to save the new dates: '+bad.error!.message);restore(st)}
    }
    function onKey(e:KeyboardEvent){
      const st:any=barDragState.current
      if(e.key==='Escape'&&st){restore(st);end()}
    }
    window.addEventListener('mousemove',onMouseMove)
    window.addEventListener('mouseup',onMouseUp)
    window.addEventListener('keydown',onKey)
    return()=>{window.removeEventListener('mousemove',onMouseMove);window.removeEventListener('mouseup',onMouseUp);window.removeEventListener('keydown',onKey)}
  },[items,projects,epics,sprints,totalMs,TOTAL_W,releases,showLock,snapMode])

  // ── Releases on the timeline ──
  // Each row shows the release its work ships in: a 📦 marker at the release date, with a
  // dashed line from where the work ends (red when it ships before the work ends). Each
  // initiative's row shows how far its work ships ("ships through …"). Assign a release from
  // the 📦 chip by the name on the left.
  const relDateOf=(k:string)=>releaseOf(releases,k)?.release_date||(()=>{const[y,m]=k.split('-').map(Number);return `${k}-${String(new Date(y,m,0).getDate()).padStart(2,'0')}`})()
  const inRange=(d:string)=>{const t=new Date(d+'T12:00:00');return t>=totalStart&&t<=totalEnd}
  function relMarker(k:string|null|undefined,workEnd:string|null|undefined,top:number,o:{label?:string,muted?:boolean,earlyTop?:number,kind?:'item'|'epic'|'project',x?:any}={}){
    if(!k)return null
    const d=relDateOf(k);if(!inRange(d))return null
    const dragging=!!o.x&&relDrag?.x?.id===o.x.id&&relDrag?.kind===o.kind
    const rx=dragging?relDrag.cur:pct(d),ex=workEnd&&inRange(workEnd)?pct(workEnd):null
    const early=!!workEnd&&d<workEnd,clr=early?'#E74C3C':'#5DADE2'
    const nm=MONTHS_SHORT[Number(k.split('-')[1])-1]
    return(<>
      {ex!=null&&rx>ex+2&&<div style={{position:'absolute',top,left:ex,width:rx-ex,borderTop:`1.5px dashed ${o.muted?'rgba(93,173,226,0.45)':'rgba(93,173,226,0.8)'}`,zIndex:3,pointerEvents:'none'}}/>}
      <div title={`${o.label||'Ships in'} the ${fmtMonthKey(k)} release (${d})${early?' — before the work ends':''}${o.x?'\nDrag to another month to change the release':''}`}
        onMouseDown={o.x?(ev:any)=>{ev.preventDefault();ev.stopPropagation();setRelDrag({kind:o.kind,x:o.x,startX:ev.clientX,baseX:rx,cur:rx})}:undefined}
        style={{position:'absolute',top:(early&&o.earlyTop!=null?o.earlyTop:top)-8,left:rx,transform:'translateX(-50%)',zIndex:dragging?6:2,background:early?'rgba(231,76,60,0.18)':'#0D1B2A',border:`1px solid ${clr}`,borderRadius:8,
          padding:'0 5px',fontSize:9,fontWeight:800,color:clr,whiteSpace:'nowrap' as const,lineHeight:'15px',pointerEvents:'auto',cursor:o.x?(dragging?'grabbing':'ew-resize'):'default',boxShadow:dragging?'0 0 0 2px #5DADE2':undefined}}>
          📦 {o.label?`${o.label} `:''}{dragging?MONTHS_SHORT[Number(relMonthAt(relDrag.cur).split('-')[1])-1]:nm}</div>
    </>)
  }
  // The release month at a point on the timeline: that date's month, or the next month that
  // has a release when it's a code freeze
  const relMonthAt=(px:number)=>{
    const d=new Date(totalStart.getTime()+px/TOTAL_W*totalMs)
    let y=d.getFullYear(),m=d.getMonth()+1
    for(let n=0;n<18;n++){const k=`${y}-${String(m).padStart(2,'0')}`;if(!releaseOf(releases,k)?.no_release)return k;m++;if(m>12){m=1;y++}}
    return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}`
  }
  useEffect(()=>{
    if(!relDrag)return
    const move=(e:MouseEvent)=>{const r=relDragRef.current;if(r)setRelDrag({...r,cur:Math.max(0,Math.min(TOTAL_W,r.baseX+e.clientX-r.startX))})}
    const up=()=>{const r=relDragRef.current;setRelDrag(null);if(r&&Math.abs(r.cur-r.baseX)>3){const k=relMonthAt(r.cur);if(k!==r.x.release_month)setReleaseOf(r.kind,r.x,k)}}
    const key=(e:KeyboardEvent)=>{if(e.key==='Escape')setRelDrag(null)}
    window.addEventListener('mousemove',move);window.addEventListener('mouseup',up);window.addEventListener('keydown',key)
    return()=>{window.removeEventListener('mousemove',move);window.removeEventListener('mouseup',up);window.removeEventListener('keydown',key)}
  },[relDrag?.x?.id,relDrag?.kind])
  async function setReleaseOf(kind:'item'|'epic'|'project',x:any,month:string|null){
    if(month&&releaseOf(releases,month)?.no_release){alert(`${fmtMonthKey(month)} has no release. Pick another month.`);return}
    if((x.release_month||null)===month)return
    if(kind==='epic'&&setEpics){await setEpicRelease(x,month,{items,setItems,setEpics,releases});return}
    const t=kind==='project'?'projects':kind==='epic'?'epics':'items'
    const apply=(k:string,id:any,f:any)=>k==='project'?setProjects((p:any[])=>p.map(r=>r.id===id?{...r,...f}:r)):k==='epic'?setEpics?.((p:any[])=>p.map(r=>r.id===id?{...r,...f}:r)):setItems((p:any[])=>p.map(r=>r.id===id?{...r,...f}:r))
    // A story or bug is due by its new release's scope lock (an initiative keeps its own dates)
    const f:any={release_month:month,...(kind==='item'?releaseEndFields(releases,x,month):{})}
    apply(kind,x.id,f)
    const{error}=await supabase.from(t).update(f).eq('id',x.id)
    if(error){alert('Failed to save the release: '+error.message);apply(kind,x.id,{release_month:x.release_month||null,start_date:x.start_date??null,end_date:x.end_date??null});return}
    // An epic's open stories that shipped with it follow it
    if(kind==='epic'){
      const st=items.filter((i:any)=>i.epic_id===x.id&&!ITEM_TERMINAL.includes(i.status)&&(!i.release_month||i.release_month===x.release_month))
      if(st.length){setItems((p:any[])=>p.map(r=>st.some((z:any)=>z.id===r.id)?{...r,release_month:month}:r));await supabase.from('items').update({release_month:month}).in('id',st.map((z:any)=>z.id))}
    }
  }
  // The 📦 chip by a name: shows the release and changes it
  const relChip=(kind:'item'|'epic'|'project',x:any)=>(
    <span onClick={e=>e.stopPropagation()} style={{marginLeft:'auto',flexShrink:0}}>
      <InlineSelect value={x.release_month||''} options={releaseOptions(releases,x.release_month)} onChange={(v:any)=>setReleaseOf(kind,x,v||null)}
        title={x.release_month?`Ships in the ${fmtMonthKey(x.release_month)} release · click to change`:'Not in a release · click to assign one'}>
        {x.release_month?<span style={{fontSize:9,fontWeight:800,color:'#5DADE2',border:'1px solid rgba(93,173,226,0.5)',borderRadius:8,padding:'0 5px',whiteSpace:'nowrap' as const}}>📦 {MONTHS_SHORT[Number(x.release_month.split('-')[1])-1]} {String(x.release_month).slice(2,4)}</span>
          :<span className="pg-empty" style={{fontSize:9,color:'#7A8FA6',border:'1px dashed #3A4A5E',borderRadius:8,padding:'0 5px',whiteSpace:'nowrap' as const}}>📦 +</span>}
      </InlineSelect>
    </span>
  )
  // How far an initiative's work ships: the latest release of it and its open epics and stories
  const shipsThrough=(g:any)=>{
    const ks=[g.release_month,...(epics as any[]).filter((e:any)=>e.project_id===g.id&&!ITEM_TERMINAL.includes(e.status)).map((e:any)=>e.release_month),
      ...items.filter((i:any)=>i.parent_project===g.name&&!ITEM_TERMINAL.includes(i.status)).map((i:any)=>i.release_month)].filter(Boolean).sort()
    return ks.length?ks[ks.length-1]:null
  }

  // Click a column on an undated row to place it there (that column's dates); then drag to adjust
  async function placeAt(kind:'item'|'project'|'epic',x:any,col:any){
    const fields={start_date:dateToStr(col.start),end_date:dateToStr(col.end)}
    if(kind==='project')setProjects((prev:any[])=>prev.map(p=>p.id===x.id?{...p,...fields}:p))
    else if(kind==='epic')setEpics?.((prev:any[])=>prev.map(p=>p.id===x.id?{...p,...fields}:p))
    else setItems((prev:any[])=>prev.map(p=>p.id===x.id?{...p,...fields}:p))
    const{error}=await supabase.from(kind==='project'?'projects':kind==='epic'?'epics':'items').update(fields).eq('id',x.id)
    if(error){
      alert('Failed to save the dates: '+error.message)
      const back={start_date:x.start_date??null,end_date:x.end_date??null}
      if(kind==='project')setProjects((prev:any[])=>prev.map(p=>p.id===x.id?{...p,...back}:p))
      else if(kind==='epic')setEpics?.((prev:any[])=>prev.map(p=>p.id===x.id?{...p,...back}:p))
      else setItems((prev:any[])=>prev.map(p=>p.id===x.id?{...p,...back}:p))
    }
  }

  async function saveEdit(){
    if(!editing) return;setSaving(true)
    const fields={start_date:editForm.start_date,end_date:editForm.end_date,roadmap_color:editForm.roadmap_color,name:editForm.name,status:editForm.status,priority:editForm.priority,effort:editForm.effort}
    setItems(items.map(i=>i.id===editing.id?{...i,...fields}:i))
    await supabase.from('items').update(fields).eq('id',editing.id)
    setSaving(false);setEditing(null)
  }

  const COLORS=['#C0392B','#D4820A','#2E86AB','#27AE60','#8E44AD','#E74C3C','#C8973A','#1ABC9C','#2C3E50','#E67E22']
  const ROW_H=40,PARENT_H=52

  // Monthly releases in view: dated ones at their date; tagged months without a date yet at
  // the month's end (dashed); months marked as having no release are left out
  const relMarks=(()=>{
    if(!showReleases)return[]
    const keys=new Set<string>([...(releases as any[]).map((r:any)=>r.month),...[...items,...projects,...(epics as any[])].map((x:any)=>x.release_month).filter(Boolean)])
    return[...keys].map(k=>{
      const r=releaseOf(releases,k)
      if(r?.no_release)return null
      const[y,m]=k.split('-').map(Number)
      const date=r?.release_date||`${k}-${String(new Date(y,m,0).getDate()).padStart(2,'0')}`
      const d=new Date(date+'T12:00:00')
      if(d<totalStart||d>totalEnd)return null
      return{k,date,dated:!!r?.release_date,x:pct(date)}
    }).filter(Boolean) as any[]
  })()
  // Scope locks of the releases in view: a teal dashed line; bar ends snap to them when dragged
  const lockMarks=(releases as any[]).filter((r:any)=>!r.no_release&&r.scope_lock_date&&inRange(r.scope_lock_date))
    .map((r:any)=>({k:r.month,date:r.scope_lock_date,x:pct(r.scope_lock_date)}))
  const lockDatesAll=(releases as any[]).filter((r:any)=>!r.no_release&&r.scope_lock_date).map((r:any)=>r.scope_lock_date as string)
  const releaseDatesAll=(releases as any[]).filter((r:any)=>!r.no_release&&r.release_date).map((r:any)=>r.release_date as string)
  // Release chips close together (e.g. Jan 9 and Feb 1) go on a second lane instead of overlapping
  const relTagged=(k:string)=>projects.filter((p:any)=>p.release_month===k&&!isClosed(p)).length+(epics as any[]).filter((e:any)=>e.release_month===k&&!isClosed(e)).length+items.filter((i:any)=>i.release_month===k&&!isClosed(i)).length
  const relLane=(()=>{
    const m=new Map<string,number>(),ends=[-1e9,-1e9]
    for(const r of [...relMarks].sort((a:any,b:any)=>a.x-b.x)){
      const n=relTagged(r.k),w=46+(n?String(n).length*7+12:0)
      const lane=r.x-w/2>ends[0]+4?0:r.x-w/2>ends[1]+4?1:0
      ends[lane]=r.x+w/2;m.set(r.k,lane)
    }
    return m
  })()
  const relTwoLanes=[...relLane.values()].some(v=>v===1)
  const REL_H=relTwoLanes?42:24
  function CfShading(){
    return(
      <>{relMarks.map((r:any)=><div key={'rel-'+r.k} style={{position:'absolute',top:0,bottom:0,left:r.x,width:0,borderLeft:`1px ${r.dated?'solid':'dashed'} rgba(93,173,226,0.45)`,zIndex:1,pointerEvents:'none'}}/>)}
      {showLock&&lockMarks.map((l:any)=><div key={'lock-'+l.k} style={{position:'absolute',top:0,bottom:0,left:l.x,width:0,borderLeft:`${lockHover===l.k?3:2}px dashed ${LOCK_CLR}`,opacity:lockHover===l.k?1:0.6,zIndex:1,pointerEvents:'none'}}/>)}
      {cols.map((col,ci)=>(
        <Fragment key={`sh-${col.key}`}>
          {col.isCodeFreeze&&<div style={{position:'absolute',top:0,bottom:0,left:ci*COL_W,width:COL_W,background:'rgba(192,57,43,0.07)',zIndex:0,borderLeft:'1px dashed rgba(192,57,43,0.3)',borderRight:'1px dashed rgba(192,57,43,0.3)',pointerEvents:'none'}}/>}
          {/* Weekend columns shaded full-height too — at Day zoom this is the difference
              between losing your place scrolling through rows and always knowing which
              day you're looking at without reading a single label. */}
          {col.isWeekend&&!col.isCodeFreeze&&<div style={{position:'absolute',top:0,bottom:0,left:ci*COL_W,width:COL_W,background:'rgba(10,20,32,0.35)',zIndex:0,pointerEvents:'none'}}/>}
        </Fragment>
      ))}</>
    )
  }

  function GanttBar({item,groupColor,isViolation}:{item:any,groupColor:string,isViolation:boolean}){
    if(!item.start_date||!item.end_date)return <span style={{position:'sticky',left:8,display:'inline-block',marginTop:12,fontSize:10,color:'#7A8FA6',fontStyle:'italic',pointerEvents:'none',zIndex:3}}>▪ {item.name}: no dates — click a column in this row to place it</span>
    const isDragging=draggingBar===item.id
    const isTerminal=ITEM_TERMINAL.includes(item.status)
    const itemColor=colorBy==='status'?sc(item.status):(item.roadmap_color||groupColor)
    const leftPx=pct(item.start_date)
    const widthPx=Math.max(MIN_BAR,barPx(item.start_date,item.end_date)),ew=edgeW(widthPx)
    return(<>
      {offscreenHint(item.start_date,item.end_date,ROW_H/2-9)}
      <div data-dep-key={depKey('item',item.id)} title={`${item.name}\n${item.start_date} → ${item.end_date}`} style={{position:'absolute',top:6,height:28,left:leftPx,width:widthPx,zIndex:3,opacity:isDragging?0.6:isTerminal?0.75:1}}>
        <div className="pg-rs" onMouseDown={e=>startBarDrag(e,item,'left')} style={{position:'absolute',left:0,top:0,bottom:0,width:ew,cursor:'ew-resize',zIndex:5,borderRadius:'4px 0 0 4px'}}/>
        <div draggable onDragStart={e=>{e.dataTransfer.setData('itemId',item.id);e.dataTransfer.effectAllowed='move'}}
          onMouseDown={e=>startBarDrag(e,item,'move')}
          title="Drag to reschedule — click the item's name on the left to edit it"
          style={{position:'absolute',left:0,right:0,top:0,bottom:0,background:isTerminal?'repeating-linear-gradient(45deg,#2E3D4E,#2E3D4E 8px,#26333F 8px,#26333F 16px)':isViolation?'#C0392B':itemColor,borderRadius:5,display:'flex',alignItems:'center',padding:'0 12px',fontSize:10,fontWeight:600,color:isTerminal?'#8FA3B8':'#fff',overflow:'hidden',whiteSpace:'nowrap' as const,cursor:isDragging?'grabbing':'grab',border:isTerminal?'1px solid #3A4A5E':isViolation?'1px dashed #ff6b6b':'none',boxShadow:isTerminal?'none':isDragging?'0 4px 12px rgba(0,0,0,0.5)':'none'}}>
          {item.sprint_id&&(()=>{
            const sp=sprints.find((s:any)=>s.id===item.sprint_id)
            if(!sp)return null
            const ord=sprints.filter((s:any)=>s.team===sp.team).sort((a:any,b:any)=>a.start_date<b.start_date?-1:1).findIndex((s:any)=>s.id===sp.id)+1
            return<span style={{background:'rgba(0,0,0,0.35)',borderRadius:3,padding:'0 4px',marginRight:5,fontSize:9,flexShrink:0}}>S{ord}</span>
          })()}
          {isBug(item)&&<span style={{marginRight:5,flexShrink:0}}><BugTag item={item} compact/></span>}{item.name}
        </div>
        <div className="pg-rs" onMouseDown={e=>startBarDrag(e,item,'right')} style={{position:'absolute',right:0,top:0,bottom:0,width:ew,cursor:'ew-resize',zIndex:5,borderRadius:'0 4px 4px 0'}}/>
        {setDeps&&!isDragging&&<DepHandle k={depKey('item',item.id)}/>}
      </div>
    </>)
  }

  return(
    <div style={{display:'flex',flexDirection:'column',height:'100%'}}>
      {/* Controls */}
      <div style={{display:'flex',gap:8,padding:'10px 20px',borderBottom:'1px solid #243447',alignItems:'center',background:'#162436',flexWrap:'wrap' as const}}>
        <div style={{display:'flex',border:'1px solid #243447',borderRadius:6,overflow:'hidden'}}>
          {[['timeline','◫ Timeline'],['calendar','📦 Release calendar']].map(([k,l])=>(
            <button key={k} onClick={()=>setRmView(k)} style={{background:rmView===k?'#C8973A':'#1E3048',color:rmView===k?'#0D1B2A':'#C8C8D4',border:'none',padding:'5px 12px',fontSize:12,fontWeight:700,cursor:'pointer'}}>{l}</button>
          ))}
        </div>
        <select value={ft} onChange={e=>setFt(e.target.value)} style={sel}><option value="All">All Teams</option>{roadmapTeams.map(t=><option key={t}>{t}</option>)}</select>
        {rmView==='timeline'&&<>
        <div style={{display:'flex',gap:3}}>
          {(mobileR?[['month','Month'],['quarter','Quarter']]:[['day','Day'],['week','Week'],['month','Month'],['quarter','Quarter'],['year','Year']]).map(([k,label])=>(
            <button key={k} onClick={()=>{
                if(ganttRef.current){
                  const px=(ganttRef.current as any).scrollLeft
                  scrollAnchorRef.current=localISO(new Date(totalStart.getTime()+(px/TOTAL_W)*totalMs))
                }
                setView(k)
              }} style={{background:view===k?'#C8973A':'#1E3048',color:view===k?'#0D1B2A':'#7A8FA6',border:`1px solid ${view===k?'#C8973A':'#243447'}`,borderRadius:6,padding:'4px 12px',fontSize:12,cursor:'pointer',fontWeight:view===k?700:400}}>{label}</button>
          ))}
        </div>
        <div style={{display:'flex',alignItems:'center',gap:6}}>
          <span style={{fontSize:11,color:'#7A8FA6'}}>Color</span>
          <div style={{display:'flex',gap:3}}>
            {[['project','Initiative'],['status','Status']].map(([k,label])=>(
              <button key={k} onClick={()=>setColorBy(k)} style={{background:colorBy===k?'#C8973A':'#1E3048',color:colorBy===k?'#0D1B2A':'#7A8FA6',border:`1px solid ${colorBy===k?'#C8973A':'#243447'}`,borderRadius:6,padding:'3px 8px',fontSize:11,cursor:'pointer',fontWeight:colorBy===k?700:400}}>{label}</button>
            ))}
          </div>
        </div>
        {!mobileR&&<div style={{display:'flex',alignItems:'center',gap:6}}>
          <span style={{fontSize:11,color:'#7A8FA6'}}>Group</span>
          <select value={grouping} onChange={e=>setGroupBy(e.target.value)} title={promoted?`Tracks and teams from ${promoted.name}, the promoted strategy${promoted.promoted_at?` (promoted ${new Date(promoted.promoted_at).toLocaleDateString()})`:''}. Edit them on the Strategy tab.`:'Promote a strategy to group by its tracks'}
            style={{...sel,fontSize:11,padding:'4px 8px'}}>
            <option value="tracks" disabled={!pTracks.length}>{promoted?`Tracks · ${promoted.name}`:'Tracks (no promoted strategy)'}</option>
            <option value="teams">Teams</option>
            <option value="none">No grouping</option>
          </select>
          <span style={{fontSize:11,color:'#7A8FA6'}}>Sort</span>
          <select value={sortBy} onChange={e=>setSortBy(e.target.value)} style={{...sel,fontSize:11,padding:'4px 8px'}}>
            <option value="start_date">Start Date</option>
            <option value="end_date">End Date</option>
            <option value="name">Name</option>
            <option value="rag">RAG Status</option>
          </select>
          <button onClick={()=>setSortDir(d=>d==='asc'?'desc':'asc')} style={{...sel,fontSize:13,padding:'3px 10px'}}>{sortDir==='asc'?'↑':'↓'}</button>
        </div>}
        <label style={{display:'flex',alignItems:'center',gap:5,fontSize:11,color:'#7A8FA6',cursor:'pointer',whiteSpace:'nowrap' as const}} title="Remove Complete/Cancelled initiatives from the board">
          <input type="checkbox" checked={hideDone} onChange={e=>setHideDone(e.target.checked)} style={{accentColor:'#C8973A'}}/>Hide completed
        </label>
        <label style={{display:'flex',alignItems:'center',gap:5,fontSize:11,color:'#7A8FA6',cursor:'pointer',whiteSpace:'nowrap' as const}} title="Show initiatives, epics and stories with no dates yet: click a column in their row to place them, then drag to adjust">
          <input type="checkbox" checked={showUndated} onChange={e=>setShowUndated(e.target.checked)} style={{accentColor:'#C8973A'}}/>Undated
        </label>
        <label style={{display:'flex',alignItems:'center',gap:5,fontSize:11,color:'#7A8FA6',cursor:'pointer',whiteSpace:'nowrap' as const}} title="Overlay sprint windows on the timeline">
          <input type="checkbox" checked={showSprints} onChange={e=>setShowSprints(e.target.checked)} style={{accentColor:'#C8973A'}}/>Sprints
        </label>
        <label style={{display:'flex',alignItems:'center',gap:5,fontSize:12,color:'#7A8FA6',cursor:'pointer'}} title="Show each initiative's epics, with their stories under them">
          <input type="checkbox" checked={showEpicsRm} onChange={e=>setShowEpicsRm(e.target.checked)} style={{accentColor:'#E07B2A'}}/>Epics
        </label>
        <label style={{display:'flex',alignItems:'center',gap:5,fontSize:12,color:'#7A8FA6',cursor:'pointer'}} title="Show the monthly releases">
          <input type="checkbox" checked={showReleases} onChange={e=>setShowReleases(e.target.checked)} style={{accentColor:'#5DADE2'}}/>Releases
        </label>
        <label style={{display:'flex',alignItems:'center',gap:5,fontSize:12,color:'#7A8FA6',cursor:'pointer'}} title="Show each release's scope lock: the line, and red flags on work planned to end after it">
          <input type="checkbox" checked={showLock} onChange={e=>setShowLock(e.target.checked)} style={{accentColor:LOCK_CLR}}/>🔒 Scope lock
        </label>
        <select value={snapMode} onChange={e=>setSnapMode(e.target.value)} title="What dragged bars snap to"
          style={{background:'#1E3048',border:'1px solid #243447',borderRadius:6,color:'#C8C8D4',fontSize:11,padding:'3px 6px',cursor:'pointer'}}>
          <option value="day">Snap to days</option>
          <option value="month">Snap to months</option>
          <option value="quarter">Snap to quarters</option>
          <option value="lock">Snap to scope locks</option>
          <option value="release">Snap to releases</option>
        </select>
        <button onClick={()=>setKdEdit('new')} title="Add a key date: a company milestone (e.g. a store opening) shown on every roadmap and strategy"
          style={{background:'none',border:'1px solid #243447',borderRadius:6,color:'#B07CE0',fontSize:11,fontWeight:700,padding:'3px 8px',cursor:'pointer'}}>◆ Key date</button>
        {showReleases&&setReleases&&<button onClick={()=>setRelMgr(true)} style={{background:'none',border:'1px solid #243447',borderRadius:6,color:'#C8C8D4',fontSize:11,padding:'3px 8px',cursor:'pointer'}}>📦 Set dates</button>}
        {!mobileR&&<div style={{display:'flex',alignItems:'center',gap:6}}>
          <span style={{fontSize:12,color:'#7A8FA6'}}>Zoom</span>
          <input type="range" min={0.5} max={3} step={0.1} value={zoom} onChange={e=>{
              if(ganttRef.current){
                const px=(ganttRef.current as any).scrollLeft
                scrollAnchorRef.current=localISO(new Date(totalStart.getTime()+(px/TOTAL_W)*totalMs))
              }
              setZoom(parseFloat(e.target.value))
            }} style={{width:90,accentColor:'#C8973A'}}/>
          <button onClick={()=>setZoom(1)} style={{...sel,fontSize:11,padding:'3px 8px'}}>Fit</button>
          <button onClick={scrollToToday} title="Scroll to today" style={{...sel,fontSize:11,padding:'3px 8px',color:'#C8973A'}}>Today</button>
        </div>}
        {!mobileR&&<div style={{display:'flex',gap:6}}>
          <button onClick={expandAll} style={{...sel,fontSize:11,padding:'3px 10px'}}>Expand All</button>
          <button onClick={collapseAll} style={{...sel,fontSize:11,padding:'3px 10px'}}>Collapse All</button>
        </div>}
        {!mobileR&&<button onClick={()=>setShowSettings(true)} style={{...sel,fontSize:11,padding:'4px 10px',color:'#E74C3C',border:'1px solid #E74C3C'}}>🔒 Code Freeze</button>}
        {totalViolations>0&&<div style={{background:'rgba(192,57,43,0.15)',border:'1px solid rgba(192,57,43,0.4)',borderRadius:6,padding:'4px 10px',fontSize:11,color:'#E74C3C'}}>⚠️ {totalViolations} violation{totalViolations!==1?'s':''}</div>}
        {!mobileR&&<div style={{display:'flex',gap:10,fontSize:11,marginLeft:'auto',color:'#7A8FA6',alignItems:'center'}}>
          <span style={{whiteSpace:'nowrap' as const}}>{groups.length} initiatives · {withDates.length} committed · {uncommitted.length} backlog</span>
          <span style={{display:'flex',gap:8,flexWrap:'wrap' as const,alignItems:'center',justifyContent:'flex-end',opacity:0.85}}>
            {[...new Set(withDates.map(i=>i.status).filter(Boolean))].map((st:any)=>(
              <span key={st} style={{fontSize:9,color:sc(st),fontWeight:700,whiteSpace:'nowrap' as const}}>● {st}</span>
            ))}
          </span>
          <span style={{display:'flex',alignItems:'center',gap:3}}><span style={{width:2,height:10,background:'#E74C3C',display:'inline-block'}}/> Today</span>
          {showLock&&lockMarks.length>0&&<span title="Scope lock: everything in the release must be Ready to Release by this date. Bar ends can snap to it." style={{display:'flex',alignItems:'center',gap:3}}><span style={{width:0,height:10,borderLeft:`2px dashed ${LOCK_CLR}`,display:'inline-block'}}/> Scope lock</span>}
          {keyDates.length>0&&<span title="Company key dates, managed on the Strategy tab" style={{display:'flex',alignItems:'center',gap:3}}><span style={{color:'#B07CE0'}}>◆</span> Key date</span>}
        </div>}
        </>}
      </div>

      {rmView==='calendar'&&<>
        <ReleaseCalendar releases={releases} setReleases={setReleases} projects={projects} epics={epics} items={items} team={ft} onSetRelease={(k:any,x:any,m:any)=>setReleaseOf(k,x,m)}
          onOpenProject={onOpenProject} onSetDates={setReleases?()=>setRelMgr(true):undefined}/>
        {relMgr&&setReleases&&<ReleasesManager releases={releases} setReleases={setReleases} onClose={()=>setRelMgr(false)}
          counts={(k:string)=>[...items,...projects,...(epics as any[])].filter((x:any)=>x.release_month===k).length}/>}
      </>}
      <div style={{display:rmView==='calendar'?'none':'flex',flex:1,overflow:'hidden'}}>
        {/* Discussion panel */}
        <div style={{borderRight:'1px solid #243447',background:'#162436',flexShrink:0,display:'flex',flexDirection:'column',transition:'width 0.2s',width:discussionOpen?(discussNoteId?300:200):32,minWidth:32,overflow:'hidden'}}>
          <button onClick={()=>setDiscussionOpen(o=>!o)} style={{background:'none',border:'none',borderBottom:'1px solid #243447',cursor:'pointer',padding:'10px 8px',display:'flex',alignItems:'center',gap:6,color:'#C8973A',fontSize:11,fontWeight:700,letterSpacing:1,whiteSpace:'nowrap' as const,width:'100%',flexShrink:0}}>
            <span style={{fontSize:12}}>{discussionOpen?'◀':'▶'}</span>
            {discussionOpen&&<span>🚩 DISCUSSION ({flaggedItems.length})</span>}
          </button>
          {discussionOpen&&(
            <div style={{overflowY:'auto',flex:1,padding:10}}>
              {flaggedItems.length===0&&<div style={{fontSize:11,color:'#7A8FA6',fontStyle:'italic',padding:4}}>No flagged items</div>}
              {flaggedItems.map(item=>{
                const noteOpen=discussNoteId===item.id
                return(
                <div key={item.id}
                  onClick={()=>{if(!noteOpen){setDiscussNoteId(item.id);setDiscussNoteDraft(item.notes||'')}}}
                  style={{background:'#1E3048',border:noteOpen?'1px solid #C8973A':'1px solid rgba(200,151,58,0.3)',borderRadius:6,padding:'6px 8px',marginBottom:6,cursor:noteOpen?'default':'pointer'}}>
                  <div style={{fontSize:10,color:'#7A8FA6',fontFamily:'monospace'}}>{item.item_id}</div>
                  <div style={{fontSize:11,color:'#F4F6F8',marginTop:2,lineHeight:1.3}}>{rt(item.request_type)} {item.name}</div>
                  <div style={{marginTop:4,display:'flex',alignItems:'center',gap:6}}>
                    <span style={{background:pc(item.priority).bg,color:'#fff',padding:'1px 6px',borderRadius:3,fontSize:9,fontWeight:700}}>{item.priority}</span>
                    {item.notes&&!noteOpen&&<span title="Has notes" style={{fontSize:10}}>📝</span>}
                  </div>
                  {item.notes&&!noteOpen&&(
                    <div style={{fontSize:10,color:'#7A8FA6',fontStyle:'italic',marginTop:4,lineHeight:1.35,overflow:'hidden',display:'-webkit-box',WebkitLineClamp:3,WebkitBoxOrient:'vertical' as const}}>{item.notes}</div>
                  )}
                  {noteOpen&&(
                    <div style={{marginTop:6}} onClick={e=>e.stopPropagation()}>
                      <textarea value={discussNoteDraft} onChange={e=>setDiscussNoteDraft(e.target.value)} rows={5} autoFocus placeholder="Discussion notes..."
                        style={{width:'100%',boxSizing:'border-box' as const,background:'#0D1B2A',border:'1px solid #243447',borderRadius:4,color:'#F4F6F8',fontSize:11,padding:6,resize:'vertical' as const,fontFamily:'inherit',lineHeight:1.4}}/>
                      <div style={{display:'flex',gap:6,marginTop:4,justifyContent:'flex-end'}}>
                        <button onClick={()=>setDiscussNoteId(null)} style={{background:'none',border:'1px solid #243447',borderRadius:4,color:'#7A8FA6',fontSize:10,padding:'3px 8px',cursor:'pointer'}}>Cancel</button>
                        <button onClick={()=>saveDiscussNote(item)} style={{background:'#C8973A',border:'none',borderRadius:4,color:'#0D1B2A',fontSize:10,fontWeight:700,padding:'3px 10px',cursor:'pointer'}}>Save</button>
                      </div>
                    </div>
                  )}
                </div>
                )
              })}
            </div>
          )}
        </div>

        {/* Gantt — frozen label + scrollable bars */}
        <div style={{flex:1,display:'flex',overflow:'hidden',position:'relative',userSelect:draggingBar?'none':'auto' as const}}>

          {/* Frozen label column */}
          <div style={{width:300,flexShrink:0,overflowY:'hidden',borderRight:'1px solid #243447',zIndex:6,background:'#0D1B2A',boxShadow:'4px 0 12px rgba(0,0,0,0.6)',display:'flex',flexDirection:'column'}}>
            <div style={{height:36,flexShrink:0,background:'#162436',borderBottom:'1px solid #243447',padding:'0 12px',fontSize:11,fontWeight:700,color:'#7A8FA6',letterSpacing:1,display:'flex',alignItems:'center'}}>
              INITIATIVE / ITEM
            </div>
            {/* Matching spacer for the sprint ruler on the bar side — without this, the
                label column and the bars fall out of sync by exactly the ruler's height
                the moment Sprints is toggled on. */}
            {showSprints&&sprintBands.length>0&&<div style={{height:24,flexShrink:0,background:'#0D1B2A',borderBottom:'1px solid #243447'}}/>}
            {/* Same for the releases strip */}
            {showReleases&&relMarks.length>0&&<div style={{height:REL_H,flexShrink:0,background:'#0D1B2A',borderBottom:'1px solid #243447',display:'flex',alignItems:'center',padding:'0 12px',fontSize:9.5,fontWeight:700,color:'#5DADE2',letterSpacing:0.8}}>📦 RELEASES</div>}
            <div ref={labelRef} style={{flex:1,overflowY:'hidden'}}>
              {groups.map((group:any,gi:number)=>withBand(group,gi,'label',()=>{
                const isCollapsed=getCollapsed()[group.id]
                const childItems=[...group.items].sort((a,b)=>(!a.start_date&&!b.start_date?0:!a.start_date?1:!b.start_date?-1:a.start_date.localeCompare(b.start_date)))
                const rc=ragColor(group.rag)
                const rb=ragBg(group.rag)
                const rbd=ragBorder(group.rag)
                return(
                  <div key={group.id}>
                    <div data-row="" style={{height:PARENT_H,background:PROJECT_TERMINAL.includes(group.status)?'rgba(122,143,166,0.05)':rb,borderBottom:'1px solid #243447',borderTop:`2px solid ${PROJECT_TERMINAL.includes(group.status)?'#3A4A5E':rbd}`,...(group.group_name?{borderLeft:'3px solid #C8973A'}:{}),display:'flex',alignItems:'center',padding:'0 8px',gap:6,opacity:PROJECT_TERMINAL.includes(group.status)?0.6:1}}>
                      <button onClick={()=>toggleCollapse(group.id)} style={{background:'none',border:'none',cursor:'pointer',color:'#C8973A',fontSize:14,padding:'2px 4px',lineHeight:1,flexShrink:0}}>
                        {isCollapsed?'▶':'▼'}
                      </button>
                      <div style={{overflow:'hidden',flex:1,minWidth:0}}>
                        <div title={group.name} style={{display:'flex',alignItems:'center',gap:5,marginBottom:2,minWidth:0}}>
                          <span onClick={()=>setQuickProject(group)} title="Click to edit this initiative" style={{fontSize:12,fontWeight:700,color:'#F4F6F8',overflow:'hidden',whiteSpace:'nowrap' as const,textOverflow:'ellipsis',minWidth:0,cursor:'pointer'}}>{group.name}{group.ongoing?' ∞':''}</span>
                          <span style={{fontSize:10,color:rc,fontWeight:700,flexShrink:0}}>{group.rag==='Green'?'🟢':group.rag==='Amber'?'🟡':group.rag==='Red'?'🔴':'⚪'}</span>
                          {group.violations.length>0&&<span style={{fontSize:9,color:'#E74C3C',flexShrink:0}}>⚠️</span>}
                          <span data-row="" style={{marginLeft:'auto',display:'inline-flex',gap:3,flexShrink:0}}><JiraChip kind="project" x={group} compact add size={9} apply={(f:any)=>setProjects((p:any[])=>p.map((r:any)=>r.id===group.id?{...r,...f}:r))}/><JiraChip link="jpd" kind="project" x={group} compact add size={9} apply={(f:any)=>setProjects((p:any[])=>p.map((r:any)=>r.id===group.id?{...r,...f}:r))}/></span>
                        </div>
                        <div style={{display:'flex',alignItems:'center',gap:5,fontSize:9,color:'#7A8FA6',minWidth:0,overflow:'hidden',whiteSpace:'nowrap' as const}}>
                          <span title={`${childItems.length} committed · ${group.status}`} style={{flex:1,minWidth:0,overflow:'hidden',textOverflow:'ellipsis'}}>{isProposed(group)&&<b style={{color:PROPOSED_C,fontWeight:800}}>Proposed · </b>}{childItems.length} committed · {group.status}</span>
                          <span style={{display:'inline-flex',alignItems:'center',gap:4,flexShrink:0}}>
                            {relChip('project',group)}<IntakeBubble x={group} size={11} maxName={58} apply={f=>setProjects((p:any[])=>p.map(r=>r.id===group.id?{...r,...f}:r))}/><ReadinessPips kind="project" x={group} apply={f=>setProjects((p:any[])=>p.map(r=>r.id===group.id?{...r,...f}:r))} size={11}/>
                          </span>
                        </div>
                      </div>
                    </div>
                    {!isCollapsed&&roadmapRows(group,childItems).map((r:any,idx:number)=>{
                      if(r.kind==='epic'){const e=r.epic,closed=epicClosed(e.id);return(
                        <div key={'ep'+e.id} title={`Epic: ${e.name}`} style={{height:ROW_H,borderBottom:'1px solid #243447',background:'rgba(224,123,42,0.06)',borderLeft:'3px solid #E07B2A',display:'flex',alignItems:'center',padding:'0 8px 0 14px',gap:6}}>
                          {r.count>0?<button onClick={()=>toggleEpic(e.id)} title={`${closed?'Show':'Hide'} its ${r.count} stor${r.count===1?'y':'ies'}`} style={{background:'none',border:'none',cursor:'pointer',color:'#E07B2A',fontSize:10,padding:'2px',width:14,flexShrink:0}}>{closed?'▶':'▼'}</button>:<span style={{width:14,flexShrink:0}}/>}
                          <div onClick={()=>setQuickWork({kind:'epic',id:e.id})} title="Click for quick edits to this epic" style={{overflow:'hidden',flex:1,minWidth:0,cursor:'pointer'}}>
                            <div style={{display:'flex',alignItems:'center',gap:4,minWidth:0}}><div style={{fontSize:11,fontWeight:700,color:'#F4F6F8',overflow:'hidden',whiteSpace:'nowrap' as const,textOverflow:'ellipsis',minWidth:0,flex:1}}><span style={{color:'#E07B2A'}}>◆</span> {e.name}</div><span data-row="" style={{display:'inline-flex',gap:3,flexShrink:0}}><JiraChip kind="epic" x={e} compact add size={9} apply={(f:any)=>setEpics?.((p:any[])=>p.map((r:any)=>r.id===e.id?{...r,...f}:r))}/><JiraChip link="jpd" kind="epic" x={e} compact add size={9} apply={(f:any)=>setEpics?.((p:any[])=>p.map((r:any)=>r.id===e.id?{...r,...f}:r))}/></span></div>
                            <div data-row="" style={{display:'flex',alignItems:'center',gap:5,fontSize:9,color:'#7A8FA6',whiteSpace:'nowrap' as const}}>
                              <span style={{flex:1,minWidth:0,overflow:'hidden',textOverflow:'ellipsis'}}>EPIC · {r.count} stor{r.count===1?'y':'ies'} · <span style={{color:sc(e.status),fontWeight:700}}>{e.status||'Backlog'}</span></span>
                              <span style={{display:'inline-flex',alignItems:'center',gap:4,flexShrink:0}}>{relChip('epic',e)}<IntakeBubble kind="epic" x={e} size={11} apply={f=>setEpics?.((p:any[])=>p.map(r=>r.id===e.id?{...r,...f}:r))}/><ReadinessPips kind="epic" x={e} apply={f=>setEpics?.((p:any[])=>p.map(r=>r.id===e.id?{...r,...f}:r))} size={11}/></span>
                            </div>
                          </div>
                        </div>
                      )}
                      const item=r.item
                      const isViolation=!!group.violations.find((v:any)=>v.id===item.id)
                      return(
                        <div key={item.id} onClick={()=>setQuickWork({kind:'item',id:item.id})}
                          title={`Click for quick edits to this ${isBug(item)?'bug':'story'}`}
                          style={{height:ROW_H,borderBottom:'1px solid #243447',background:isViolation?'rgba(192,57,43,0.05)':idx%2===0?'#0D1B2A':'#111D2C',display:'flex',alignItems:'center',padding:r.inEpic?'0 8px 0 40px':'0 8px 0 28px',gap:6,cursor:'pointer',borderLeft:r.inEpic?'3px solid rgba(224,123,42,0.35)':undefined}}>
                          <div style={{width:1,height:20,background:'#243447',flexShrink:0}}/>
                          <span style={{background:pc(item.priority).bg,color:'#fff',padding:'1px 5px',borderRadius:3,fontSize:9,fontWeight:700,flexShrink:0}}>{item.priority}</span>
                          <div style={{overflow:'hidden',flex:1,minWidth:0}}>
                            <div style={{display:'flex',alignItems:'center',gap:4,minWidth:0}}><div style={{fontSize:11,color:isViolation?'#E74C3C':'#C8C8D4',overflow:'hidden',whiteSpace:'nowrap' as const,textOverflow:'ellipsis',minWidth:0,flex:1}}>{rt(item.request_type)} {item.name}{isViolation?' ⚠️':''}</div><span data-row="" style={{display:'inline-flex',gap:3,flexShrink:0}}><JiraChip kind="item" x={item} compact add size={9} apply={(f:any)=>setItems((p:any[])=>p.map((r:any)=>r.id===item.id?{...r,...f}:r))}/><JiraChip link="jpd" kind="item" x={item} compact add size={9} apply={(f:any)=>setItems((p:any[])=>p.map((r:any)=>r.id===item.id?{...r,...f}:r))}/></span></div>
                            <div data-row="" style={{display:'flex',alignItems:'center',gap:5,fontSize:9,color:'#7A8FA6',whiteSpace:'nowrap' as const}}>
                              <span style={{flex:1,minWidth:0,overflow:'hidden',textOverflow:'ellipsis'}}><span style={{fontFamily:'monospace'}}>{item.item_id}</span> <span style={{color:sc(item.status),fontWeight:700}}>● {item.status}</span></span>
                              <span style={{display:'inline-flex',alignItems:'center',gap:4,flexShrink:0}}>{relChip('item',item)}<IntakeBubble kind="item" x={item} size={11} apply={f=>setItems((p:any[])=>p.map(r=>r.id===item.id?{...r,...f}:r))}/><ReadinessPips kind="item" x={item} apply={f=>setItems((p:any[])=>p.map(r=>r.id===item.id?{...r,...f}:r))} size={11}/></span>
                            </div>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                )
              }))}
              {orphans.length>0&&(
                <div>
                  <div style={{height:PARENT_H,background:'rgba(122,143,166,0.08)',borderBottom:'1px solid #243447',borderTop:'2px solid #243447',display:'flex',alignItems:'center',padding:'0 8px',gap:8}}>
                    <button onClick={()=>toggleCollapse('__orphans')} style={{background:'none',border:'none',cursor:'pointer',color:'#7A8FA6',fontSize:14,padding:'2px 4px',lineHeight:1,flexShrink:0}}>
                      {getCollapsed()['__orphans']?'▶':'▼'}
                    </button>
                    <div>
                      <div style={{fontSize:12,fontWeight:700,color:'#7A8FA6'}}>No Initiative Assigned</div>
                      <div style={{fontSize:10,color:'#7A8FA6'}}>{orphans.length} items</div>
                    </div>
                  </div>
                  {!getCollapsed()['__orphans']&&orphans.map((item,idx)=>(
                    <div key={item.id} onClick={()=>setQuickWork({kind:'item',id:item.id})} title={`Click for quick edits to this ${isBug(item)?'bug':'story'}`} style={{height:ROW_H,borderBottom:'1px solid #243447',background:idx%2===0?'#0D1B2A':'#111D2C',display:'flex',alignItems:'center',padding:'0 8px 0 28px',gap:6,cursor:'pointer'}}>
                      <span style={{background:pc(item.priority).bg,color:'#fff',padding:'1px 5px',borderRadius:3,fontSize:9,fontWeight:700}}>{item.priority}</span>
                      <div style={{overflow:'hidden'}}>
                        <div style={{fontSize:11,color:'#C8C8D4',overflow:'hidden',whiteSpace:'nowrap' as const,textOverflow:'ellipsis',maxWidth:140}}>{rt(item.request_type)} {item.name}</div>
                        <div style={{fontSize:9,color:'#7A8FA6',fontFamily:'monospace'}}>{item.item_id}</div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
              <div style={{height:28,borderTop:'1px solid #243447',background:'#162436'}}/>
            </div>
          </div>

          {/* Scrollable bar area */}
          <div ref={ganttRef}
            style={{flex:1,overflowX:'auto',overflowY:'auto',position:'relative'}}
            onScroll={e=>{if(labelRef.current)(labelRef.current as any).scrollTop=e.currentTarget.scrollTop;setSprintPopover(null);readScrollView()}}
            onDragOver={e=>{e.preventDefault();setDraggingProjectOver(true)}}
            onDragLeave={e=>{if(!e.currentTarget.contains(e.relatedTarget as Node))setDraggingProjectOver(false)}}
            onDrop={async e=>{
              e.preventDefault();setDraggingProjectOver(false)
              const draggedProjectId=e.dataTransfer.getData('projectId')
              if(!draggedProjectId) return
              const gantt=ganttRef.current as any
              const rect=gantt.getBoundingClientRect()
              const x=e.clientX-rect.left+gantt.scrollLeft
              const colIdx=Math.max(0,Math.min(cols.length-1,Math.floor(x/COL_W)))
              const col=cols[colIdx]
              const updates={start_date:dateToStr(col.start),end_date:dateToStr(col.end)}
              const before=projects.find((p:any)=>p.id===draggedProjectId)
              setProjects((prev:any[])=>prev.map(p=>p.id===draggedProjectId?{...p,...updates}:p))
              const{error}=await supabase.from('projects').update(updates).eq('id',draggedProjectId)
              if(error){alert('Failed to save the dates: '+error.message);if(before)setProjects((prev:any[])=>prev.map(p=>p.id===draggedProjectId?{...p,start_date:before.start_date,end_date:before.end_date}:p))}
            }}
>
            {sprintPopover&&(()=>{
              const relevant=(sprintPopover.sps as any[])
              return(
                <div onClick={e=>e.stopPropagation()} style={{position:'absolute',left:Math.max(4,pct(sprintPopover.start_date)),top:30,zIndex:20,background:'#12202F',border:'1px solid #C8973A',borderRadius:10,padding:'12px 16px',minWidth:280,boxShadow:'0 8px 24px rgba(0,0,0,0.5)'}}>
                  <div style={{display:'flex',alignItems:'center',gap:8,marginBottom:8}}>
                    <span style={{fontSize:12,fontWeight:700,color:'#F4F6F8'}}>{sprintPopover.start_date} – {sprintPopover.end_date}</span>
                    <button onClick={()=>setSprintPopover(null)} style={{marginLeft:'auto',background:'none',border:'none',color:'#7A8FA6',fontSize:14,cursor:'pointer'}}>✕</button>
                  </div>
                  {relevant.map((sp:any)=>{
                    const stats=sprintStats(sp,items,itemAssignments,projects,projectRoles,people,roles)
                    const teamSprintsSameTeam=sprints.filter((s:any)=>s.team===sp.team).sort((a:any,b:any)=>a.start_date<b.start_date?-1:1)
                    const ord=teamSprintsSameTeam.findIndex((s:any)=>s.id===sp.id)+1
                    return(
                      <div key={sp.id} style={{marginBottom:8,paddingBottom:8,borderBottom:'1px solid #243447'}}>
                        <div style={{fontSize:11,fontWeight:700,color:'#5DADE2',marginBottom:3}}>{sp.team} — {sprintLabel(sp,ord)}</div>
                        <div style={{fontSize:11,color:'#7A8FA6'}}>Demand <b style={{color:'#F4F6F8'}}>{stats.demand.toFixed(1)}d</b> · Supply <b style={{color:'#F4F6F8'}}>{stats.supply.toFixed(1)}d</b> · <span style={{color:stats.room<0?'#E74C3C':'#27AE60',fontWeight:700}}>{stats.room>=0?'+':''}{stats.room.toFixed(1)}d room</span></div>
                        {stats.projectRisks.length>0&&(
                          <div style={{fontSize:10,color:'#E74C3C',marginTop:3}}>⚠ {stats.atRiskItems.length} committed item{stats.atRiskItems.length!==1?'s':''} due this sprint not yet in the plan</div>
                        )}
                      </div>
                    )
                  })}
                </div>
              )
            })()}
            {draggingProjectOver&&(
              <div style={{position:'absolute',inset:0,zIndex:50,display:'flex',alignItems:'center',justifyContent:'center',background:'rgba(46,134,171,0.08)',border:'3px dashed #2E86AB',borderRadius:8,pointerEvents:'none'}}>
                <div style={{background:'#162436',border:'2px solid #2E86AB',borderRadius:12,padding:'16px 32px',fontSize:14,fontWeight:700,color:'#2E86AB',textAlign:'center' as const}}>
                  <div style={{fontSize:24,marginBottom:8}}>◈</div>Drop to place on roadmap
                </div>
              </div>
            )}
            <div ref={depRef} style={{minWidth:TOTAL_W,position:'relative'}}>
              <style>{'.pg-rs{transition:background .1s}.pg-rs:hover{background:rgba(255,255,255,0.28)}.pg-place{cursor:copy}.pg-place:hover{background:rgba(200,151,58,0.14)!important}'}</style>
              {setDeps&&<DependencyLayer containerRef={depRef} deps={roadmapDeps} isBad={depBad} label={depName}
                onCreate={(a:string,b:string)=>createDependency(a,b,deps as any[],setDeps)}
                onDelete={(d:any)=>{if(confirm(`Remove the dependency ${depName(depKey(d.blocker_type,d.blocker_id))} → ${depName(depKey(d.blocked_type,d.blocked_id))}?`))deleteDependency(d,setDeps)}}/>}
              {showSprints&&sprintBands.map(({key,start,end,ix}:any)=>{
                const x1=pct(start),x2=pct(end)
                return(
                  <div key={key} onClick={()=>setSprintPopover(sprintPopover?.start_date===start?null:{start_date:start,end_date:end,sps:sprintBandSps.get(key)})}
                    title="Click for team capacity in this sprint"
                    style={{position:'absolute',left:x1,width:Math.max(4,x2-x1),top:0,bottom:0,background:ix%2===0?'rgba(200,151,58,0.06)':'rgba(93,173,226,0.06)',borderLeft:'2px solid #C8973A',cursor:'pointer',zIndex:1}}/>
                )
              })}

              {/* Key dates: a line down the roadmap, and a flag that hangs under the header without
                  shifting the rows (they line up with the name column on the left) */}
              <div style={{position:'absolute',inset:0,pointerEvents:'none',zIndex:2}}><KeyDateLines keyDates={keyDates} x={kdPx}/></div>

              {/* Header */}
              <div style={{display:'flex',position:'sticky',top:0,zIndex:10,background:'#162436',borderBottom:'1px solid #243447',height:36}}>
                {cols.map(col=>(
                  <div key={col.key} style={{width:COL_W,flexShrink:0,borderRight:'1px solid #243447',padding:'6px 4px',fontSize:10,fontWeight:700,color:col.isCodeFreeze?'#E74C3C':col.isWeekend?'#3A4A5E':'#C8973A',textAlign:'center' as const,overflow:'hidden',whiteSpace:'nowrap' as const,background:col.isCodeFreeze?'rgba(192,57,43,0.12)':col.isWeekend?'rgba(10,20,32,0.5)':'transparent',display:'flex',flexDirection:'column',alignItems:'center',justifyContent:'center'}}>
                    {col.label}
                    {col.isCodeFreeze&&<div style={{fontSize:8,color:'#E74C3C',marginTop:1}}>CODE FREEZE</div>}
                  </div>
                ))}
              </div>

              {/* Sprint ruler — its own dedicated sticky strip right under the date header,
                  so labels are always visible and never behind project bars or milestones. */}
              {showSprints&&sprintBands.length>0&&(
                <div style={{position:'sticky' as const,top:36,zIndex:9,height:24,background:'#0D1B2A',borderBottom:'1px solid #243447'}}>
                  {sprintBands.map((b:any)=>(
                    <div key={b.key} onClick={()=>setSprintPopover(sprintPopover?.start_date===b.start?null:{start_date:b.start,end_date:b.end,sps:sprintBandSps.get(b.key)})}
                      title="Click for team capacity in this sprint"
                      style={{position:'absolute',left:pct(b.start),top:0,bottom:0,display:'flex',alignItems:'center',gap:6,cursor:'pointer',borderLeft:'2px solid #C8973A',paddingLeft:5}}>
                      <span style={{background:'#C8973A',color:'#0D1B2A',fontSize:10,fontWeight:800,padding:'2px 7px',borderRadius:4,whiteSpace:'nowrap' as const}}>{b.label}</span>
                      <span style={{fontSize:9,color:'#E8B95A',fontWeight:600,whiteSpace:'nowrap' as const}}>{b.start} – {b.end}</span>
                    </div>
                  ))}
                </div>
              )}

              {showReleases&&relMarks.length>0&&(
                <div style={{position:'sticky' as const,top:showSprints&&sprintBands.length>0?60:36,zIndex:9,height:REL_H,background:'#0D1B2A',borderBottom:'1px solid #243447'}}>
                  {showLock&&lockMarks.map((l:any)=>(
                    <div key={'lk-'+l.k} onMouseEnter={()=>setLockHover(l.k)} onMouseLeave={()=>setLockHover(h=>h===l.k?null:h)}
                      style={{position:'absolute',left:l.x,bottom:-2,transform:'translateX(-50%)',fontSize:11,lineHeight:1,color:LOCK_CLR,zIndex:lockHover===l.k?12:2,cursor:'default',padding:'4px 5px 0'}}>▼
                      {lockHover===l.k&&(()=>{const[,m,d]=l.date.split('-').map(Number);const rd=releaseOf(releases,l.k)?.release_date;return(
                        <div style={{position:'absolute',top:'100%',left:'50%',transform:'translateX(-50%)',marginTop:4,background:'#0D1B2A',border:`1px solid ${LOCK_CLR}`,borderRadius:6,padding:'4px 8px',whiteSpace:'nowrap' as const,boxShadow:'0 4px 14px rgba(0,0,0,0.45)',pointerEvents:'none'}}>
                          <div style={{fontSize:11,fontWeight:800,color:LOCK_CLR}}>🔒 Scope lock · {MONTHS_SHORT[m-1]} {d}</div>
                          <div style={{fontSize:10,color:'#C8C8D4',marginTop:1}}>{fmtMonthKey(l.k)} release{rd?` (goes out ${MONTHS_SHORT[Number(rd.split('-')[1])-1]} ${Number(rd.split('-')[2])})`:''}</div>
                          <div style={{fontSize:9.5,color:'#7A8FA6',marginTop:1}}>Everything in it must be Ready to Release by then</div>
                        </div>)})()}
                    </div>
                  ))}
                  {relMarks.map((r:any)=>{
                    const tagged=[...projects.filter((p:any)=>p.release_month===r.k&&!isClosed(p)).map((p:any)=>({kind:'Initiative',name:p.name})),
                      ...(epics as any[]).filter((e:any)=>e.release_month===r.k&&!isClosed(e)).map((e:any)=>({kind:'Epic',name:e.name})),
                      ...items.filter((i:any)=>i.release_month===r.k&&!isClosed(i)).map((i:any)=>({kind:isBug(i)?'Bug':'Story',name:i.name,id:i.item_id}))]
                    return(
                      <div key={r.k} style={{position:'absolute',left:r.x,top:relTwoLanes?(relLane.get(r.k)?21:3):0,height:relTwoLanes?18:24,transform:'translateX(-50%)',display:'flex',alignItems:'center',zIndex:relPopover===r.k?2:1}}>
                        <span onClick={()=>setRelPopover(relPopover===r.k?null:r.k)} title={`${fmtMonthKey(r.k)} release${r.dated?' · '+r.date:' · date not set'}\n${tagged.length} tagged. Click for the list.`}
                          style={{background:r.dated?'#5DADE2':'transparent',color:r.dated?'#0D1B2A':'#5DADE2',border:'1px '+(r.dated?'solid':'dashed')+' #5DADE2',fontSize:10,fontWeight:800,padding:'1px 7px',borderRadius:10,whiteSpace:'nowrap' as const,cursor:'pointer'}}>
                          📦 {fmtMonthKey(r.k).slice(0,3)}{tagged.length?` · ${tagged.length}`:''}
                        </span>
                        {relPopover===r.k&&(
                          <div onClick={e=>e.stopPropagation()} style={{position:'absolute',top:24,left:'50%',transform:'translateX(-50%)',background:'#162436',border:'1px solid #5DADE2',borderRadius:8,padding:'10px 12px',width:280,maxHeight:320,overflowY:'auto',zIndex:30,boxShadow:'0 8px 24px rgba(0,0,0,0.5)'}}>
                            <div style={{display:'flex',alignItems:'center',marginBottom:6}}>
                              <span style={{fontSize:12,fontWeight:800,color:'#F4F6F8',flex:1}}>📦 {fmtMonthKey(r.k)} release</span>
                              <button onClick={()=>setRelPopover(null)} style={{background:'none',border:'none',color:'#7A8FA6',cursor:'pointer',fontSize:16}}>×</button>
                            </div>
                            <div style={{fontSize:11,color:'#7A8FA6',marginBottom:6}}>{r.dated?r.date:'Date not set yet'}</div>
                            {tagged.map((t:any,ix:number)=>(
                              <div key={ix} style={{display:'flex',gap:6,fontSize:11,padding:'3px 0',borderTop:'1px solid #1C2C3F'}}>
                                <span style={{color:t.kind==='Initiative'?'#C8973A':t.kind==='Epic'?'#E07B2A':'#7A8FA6',fontSize:9.5,fontWeight:700,width:58,flexShrink:0}}>{t.kind.toUpperCase()}</span>
                                <span style={{color:'#F4F6F8'}}>{t.id?<span style={{color:'#7A8FA6',fontFamily:'monospace'}}>{t.id} </span>:null}{t.name}</span>
                              </div>
                            ))}
                            {!tagged.length&&<div style={{fontSize:11,color:'#3A4A5E',fontStyle:'italic'}}>Nothing tagged to this release yet.</div>}
                          </div>
                        )}
                      </div>
                    )
                  })}
                </div>
              )}
              {relMgr&&setReleases&&<ReleasesManager releases={releases} setReleases={setReleases} onClose={()=>setRelMgr(false)}
                counts={(k:string)=>[...items,...projects,...(epics as any[])].filter((x:any)=>x.release_month===k).length}/>}

              {keyDates.length>0&&(
                <div style={{position:'sticky' as const,top:36+(showSprints&&sprintBands.length>0?24:0)+(showReleases&&relMarks.length>0?REL_H:0),zIndex:9,height:0}}>
                  <div style={{position:'absolute',left:0,top:2,width:TOTAL_W,height:20}}><KeyDateFlags keyDates={keyDates} x={kdPx} height={20} selected={kdEdit} onClick={(k:any)=>setKdEdit(k.id)}/></div>
                </div>
              )}

              {/* Project groups */}
              {groups.map((group:any,gi:number)=>withBand(group,gi,'bars',()=>{
                const isCollapsed=getCollapsed()[group.id]
                const childItems=[...group.items].sort((a,b)=>(!a.start_date&&!b.start_date?0:!a.start_date?1:!b.start_date?-1:a.start_date.localeCompare(b.start_date)))
                const rc=ragColor(group.rag)
                const rb=ragBg(group.rag)
                const rbd=ragBorder(group.rag)
                return(
                  <div key={group.id} data-project-id={group.id} data-project-name={group.name}>
                    {/* Parent bar row */}
                    <div style={{height:PARENT_H,background:rb,borderBottom:'1px solid #243447',borderTop:`2px solid ${rbd}`,position:'relative'}}>
                      <div style={{position:'absolute',top:0,bottom:0,left:todayPx(),width:2,background:'#E74C3C',opacity:0.5,zIndex:1,pointerEvents:'none'}}/>
                      <CfShading/>
                      {cols.map((col,ci)=>(
                        <div key={col.key} className={!group.bar_start?'pg-place':undefined}
                          style={{position:'absolute',top:0,bottom:0,left:ci*COL_W,width:COL_W,zIndex:2,background:dragOverProject===group.name&&dragOverCol===col.key?'rgba(200,151,58,0.2)':undefined}}
                          onDragOver={e=>handleGanttDragOver(e,group.name,col)}
                          onDragLeave={handleGanttDragLeave}
                          onDrop={e=>handleGanttDrop(e,group.name,col)}
                          onClick={!group.bar_start?()=>placeAt('project',group,col):undefined}
                          title={!group.bar_start?`Place "${group.name}" in ${col.label}`:undefined}/>
                      ))}
                      {!group.bar_start&&<span style={{position:'sticky',left:8,display:'inline-block',marginTop:18,fontSize:10.5,color:'#7A8FA6',fontStyle:'italic',pointerEvents:'none',zIndex:3}}>◈ No dates yet — click a column in this row to place it, then drag its ends</span>}
                      {group.bar_start&&group.bar_end&&(
                        <div data-dep-key={depKey('project',group.id)} style={{position:'absolute',top:10,height:32,left:pct(group.bar_start),width:group.ongoing?Math.max(cols.length*COL_W-pct(group.bar_start),8):barPx(group.bar_start,group.bar_end),zIndex:3,minWidth:8}}>
                          <div className="pg-rs" onMouseDown={e=>startProjectBarDrag(e,group,'left')} style={{position:'absolute',left:0,top:0,bottom:0,width:10,cursor:'ew-resize',zIndex:5,borderRadius:'4px 0 0 4px'}}/>
                          <div draggable onDragStart={e=>{e.dataTransfer.setData('projectId',group.id);e.dataTransfer.effectAllowed='move'}}
                            onMouseDown={e=>startProjectBarDrag(e,group,'move')}
                            style={{position:'absolute',left:0,right:0,top:0,bottom:0,background:PROJECT_TERMINAL.includes(group.status)?'repeating-linear-gradient(45deg,#2E3D4E,#2E3D4E 8px,#26333F 8px,#26333F 16px)':isProposed(group)?'rgba(224,123,42,0.28)':group.ongoing?`linear-gradient(90deg, ${rc} 0%, ${rc} 55%, ${rc}33 100%)`:rc,borderRadius:6,display:'flex',alignItems:'center',padding:'0 14px',fontSize:11,fontWeight:700,color:PROJECT_TERMINAL.includes(group.status)?'#8FA3B8':'#fff',overflow:'hidden',whiteSpace:'nowrap' as const,opacity:draggingBar===group.id?0.7:PROJECT_TERMINAL.includes(group.status)?0.75:0.9,border:PROJECT_TERMINAL.includes(group.status)?'1px solid #3A4A5E':isProposed(group)?`1.5px dashed ${PROPOSED_C}`:group.ongoing?'1px dashed rgba(255,255,255,0.45)':group.violations.length>0?'2px dashed rgba(255,255,255,0.5)':'none',boxShadow:PROJECT_TERMINAL.includes(group.status)?'none':`0 2px 8px ${rc}55`,cursor:draggingBar===group.id?'grabbing':'grab'}}>
                            {PROJECT_TERMINAL.includes(group.status)?(group.status==='Cancelled'||group.status==='Killed'?'✕':'✓'):group.rag==='Red'?'🔴':group.rag==='Amber'?'🟡':group.rag==='Green'?'🟢':'⚪'} {group.name}{group.ongoing?' ∞':''}{PROJECT_TERMINAL.includes(group.status)?` — ${group.status}`:''}
                            {!PROJECT_TERMINAL.includes(group.status)&&isProposed(group)&&<span style={{marginLeft:8,fontSize:8.5,fontWeight:800,letterSpacing:1,color:PROPOSED_C}}>PROPOSED</span>}
                            {!PROJECT_TERMINAL.includes(group.status)&&group.violations.length>0&&<span style={{marginLeft:6,fontSize:10}}>⚠️</span>}
                          </div>
                          <div className="pg-rs" onMouseDown={e=>startProjectBarDrag(e,group,'right')} style={{position:'absolute',right:0,top:0,bottom:0,width:10,cursor:'ew-resize',zIndex:5,borderRadius:'0 4px 4px 0'}}/>
                          {setDeps&&!group.ongoing&&<DepHandle k={depKey('project',group.id)}/>}
                        </div>
                      )}
                      {(()=>{
                        // The initiative's own go-live, then how far its work ships
                        const thr=shipsThrough(group),endD=group.ongoing?null:group.bar_end
                        return<>
                          {thr&&thr!==group.release_month&&relMarker(thr,endD,PARENT_H-9,{label:'ships through',muted:true})}
                          {relMarker(group.release_month,endD,PARENT_H-9,{label:'go-live',kind:'project',x:group})}
                          {offscreenHint(group.bar_start,group.ongoing?null:group.bar_end,PARENT_H/2-9)}
                        </>
                      })()}
                      {milestones.filter(m=>m.project_id===group.id&&m.date).map(m=>{
                        const mPx=pct(m.date)
                        const isPast=new Date(m.date+'T12:00:00')<today
                        return(
                          <div key={m.id} title={`${m.name} — ${fmtD(m.date)}${m.notes?' · '+m.notes:''}`}
                            style={{position:'absolute',top:4,left:mPx,transform:'translateX(-50%)',zIndex:6,pointerEvents:'none'}}>
                            <div style={{width:12,height:12,background:m.completed?'#27AE60':isPast&&!m.completed?'#E74C3C':m.color||'#C8973A',transform:'rotate(45deg)',border:'2px solid #0D1B2A',opacity:isPast&&!m.completed?0.6:1}}/>
                            <div style={{position:'absolute',top:16,left:'50%',transform:'translateX(-50%)',background:'#0D1B2A',border:`1px solid ${m.color||'#C8973A'}`,borderRadius:3,padding:'1px 5px',fontSize:8,color:m.completed?'#27AE60':m.color||'#C8973A',whiteSpace:'nowrap' as const,fontWeight:700,maxWidth:80,overflow:'hidden',textOverflow:'ellipsis'}}>
                              {m.completed?'✓ ':''}{m.name}
                            </div>
                          </div>
                        )
                      })}
                    </div>
                    {/* Child rows */}
                    {!isCollapsed&&roadmapRows(group,childItems).map((r:any,idx:number)=>{
                      if(r.kind==='epic'){const e=r.epic,x=r.ext,w=x?Math.max(MIN_BAR,barPx(x.s,x.e)):0,ew=edgeW(w);return(
                        <div key={'ep'+e.id} style={{height:ROW_H,borderBottom:'1px solid #243447',background:'rgba(224,123,42,0.04)',position:'relative'}}>
                          <div style={{position:'absolute',top:0,bottom:0,left:todayPx(),width:2,background:'#E74C3C',opacity:0.3,zIndex:1,pointerEvents:'none'}}/>
                          <CfShading/>
                          {x?(
                            <div data-dep-key={depKey('epic',e.id)} title={`◆ ${e.name}\n${x.s} → ${x.e}${x.derived?'\nDates from its stories: dragging moves them; stretching gives the epic its own dates':'\nDrag to move it with its stories; drag an end to change its dates'}`}
                              style={{position:'absolute',top:11,height:18,left:pct(x.s),width:w,zIndex:3,boxSizing:'border-box' as const,borderRadius:9,
                                background:x.derived?'rgba(224,123,42,0.12)':'rgba(224,123,42,0.7)',border:x.derived?'1.5px dashed #E07B2A':'none',
                                display:'flex',alignItems:'center',padding:'0 10px',fontSize:10,fontWeight:700,color:x.derived?'#E07B2A':'#fff',overflow:'visible',whiteSpace:'nowrap' as const,opacity:draggingBar===e.id?0.6:ITEM_TERMINAL.includes(e.status)?0.5:1}}>
                              <div className="pg-rs" onMouseDown={ev=>startDrag(ev,'epic',e,'left',{s:x.s,e:x.e,derived:x.derived})} style={{position:'absolute',left:0,top:0,bottom:0,width:ew,cursor:'ew-resize',zIndex:5,borderRadius:'9px 0 0 9px'}}/>
                              <div onMouseDown={ev=>startDrag(ev,'epic',e,'move',{s:x.s,e:x.e,derived:x.derived})} style={{position:'absolute',left:ew,right:ew,top:0,bottom:0,cursor:draggingBar===e.id?'grabbing':'grab',zIndex:4}}/>
                              <span style={{overflow:'hidden',textOverflow:'ellipsis',pointerEvents:'none'}}>◆ {e.name}</span>
                              <div className="pg-rs" onMouseDown={ev=>startDrag(ev,'epic',e,'right',{s:x.s,e:x.e,derived:x.derived})} style={{position:'absolute',right:0,top:0,bottom:0,width:ew,cursor:'ew-resize',zIndex:5,borderRadius:'0 9px 9px 0'}}/>
                              {setDeps&&draggingBar!==e.id&&<DepHandle k={depKey('epic',e.id)} size={8}/>}
                            </div>
                          ):null}
                          {relMarker(e.release_month,x?.e,ROW_H/2,{earlyTop:ROW_H-8,kind:'epic',x:e})}
                          {x&&offscreenHint(x.s,x.e,ROW_H/2-9)}
                          {!x&&<>
                            {cols.map((col,ci)=><div key={col.key} className="pg-place" onClick={()=>placeAt('epic',e,col)} title={`Place "${e.name}" in ${col.label}`} style={{position:'absolute',top:0,bottom:0,left:ci*COL_W,width:COL_W,zIndex:2}}/>)}
                            <span style={{position:'sticky',left:8,display:'inline-block',marginTop:13,fontSize:10,color:'#7A8FA6',fontStyle:'italic',pointerEvents:'none',zIndex:3}}>◆ {e.name}: no dates — click a column in this row to place it</span>
                          </>}
                        </div>
                      )}
                      const item=r.item
                      const isViolation=!!group.violations.find((v:any)=>v.id===item.id)
                      return(
                        <div key={item.id} style={{height:ROW_H,borderBottom:'1px solid #243447',background:isViolation?'rgba(192,57,43,0.05)':idx%2===0?'#0D1B2A':'#111D2C',position:'relative'}}>
                          <div style={{position:'absolute',top:0,bottom:0,left:todayPx(),width:2,background:'#E74C3C',opacity:0.3,zIndex:1,pointerEvents:'none'}}/>
                          <CfShading/>
                          {cols.map((col,ci)=>(
                            <div key={col.key}
                              style={{position:'absolute',top:0,bottom:0,left:ci*COL_W,width:COL_W,borderRight:'1px solid rgba(36,52,71,0.4)',background:dragOverProject===group.name&&dragOverCol===col.key?'rgba(200,151,58,0.1)':'transparent'}}
                              onDragOver={e=>handleGanttDragOver(e,group.name,col)}
                              onDragLeave={handleGanttDragLeave}
                              onDrop={e=>handleGanttDrop(e,group.name,col)}
                              onClick={!item.start_date||!item.end_date?()=>placeAt('item',item,col):undefined}
                              title={!item.start_date||!item.end_date?`Place "${item.name}" in ${col.label}`:undefined}
                              className={!item.start_date||!item.end_date?'pg-place':undefined}/>
                          ))}
                          <GanttBar item={item} groupColor={ragColor(group.rag)} isViolation={isViolation}/>
                          {relMarker(item.release_month,item.end_date,ROW_H/2,{earlyTop:ROW_H-5,kind:'item',x:item})}
                        </div>
                      )
                    })}
                  </div>
                )
              }))}

              {/* Orphans */}
              {orphans.length>0&&(
                <div>
                  <div style={{height:PARENT_H,background:'rgba(122,143,166,0.08)',borderBottom:'1px solid #243447',borderTop:'2px solid #243447',position:'relative'}}>
                    <div style={{position:'absolute',top:0,bottom:0,left:todayPx(),width:2,background:'#E74C3C',opacity:0.3,zIndex:1,pointerEvents:'none'}}/>
                    {cols.map((col,ci)=>(
                      <div key={col.key}
                        style={{position:'absolute',top:0,bottom:0,left:ci*COL_W,width:COL_W,background:dragOverProject===''&&dragOverCol===col.key?'rgba(200,151,58,0.15)':'transparent'}}
                        onDragOver={e=>handleGanttDragOver(e,'',col)}
                        onDragLeave={handleGanttDragLeave}
                        onDrop={e=>handleGanttDrop(e,'',col)}/>
                    ))}
                  </div>
                  {!getCollapsed()['__orphans']&&orphans.map((item,idx)=>(
                    <div key={item.id} style={{height:ROW_H,borderBottom:'1px solid #243447',background:idx%2===0?'#0D1B2A':'#111D2C',position:'relative'}}>
                      <div style={{position:'absolute',top:0,bottom:0,left:todayPx(),width:2,background:'#E74C3C',opacity:0.3,zIndex:1,pointerEvents:'none'}}/>
                      <CfShading/>
                      {cols.map((col,ci)=>(
                        <div key={col.key}
                          style={{position:'absolute',top:0,bottom:0,left:ci*COL_W,width:COL_W,borderRight:'1px solid rgba(36,52,71,0.4)',background:dragOverProject===''&&dragOverCol===col.key?'rgba(200,151,58,0.1)':'transparent'}}
                          onDragOver={e=>handleGanttDragOver(e,'',col)}
                          onDragLeave={handleGanttDragLeave}
                          onDrop={e=>handleGanttDrop(e,'',col)}/>
                      ))}
                      <GanttBar item={item} groupColor='#7A8FA6' isViolation={false}/>
                      {relMarker(item.release_month,item.end_date,ROW_H/2,{earlyTop:ROW_H-5,kind:'item',x:item})}
                    </div>
                  ))}
                </div>
              )}

              {/* Today footer */}
              <div style={{height:28,borderTop:'1px solid #243447',background:'#162436',position:'relative'}}>
                <div style={{position:'absolute',top:0,bottom:0,left:todayPx(),width:2,background:'#E74C3C',opacity:0.6}}/>
                <div style={{position:'absolute',top:4,left:todayPx()+6,fontSize:10,color:'#E74C3C',fontWeight:700,whiteSpace:'nowrap' as const}}>Today — {today.toLocaleDateString()}</div>
              </div>
            </div>
          </div>
        </div>

        {/* Items and initiatives are planned on the Planning tab, not here */}

      </div>

      {/* Drag tooltip */}
      {dragTooltip&&(
        <div style={{position:'fixed',left:dragTooltip.x+16,top:dragTooltip.y-44,background:'#0D1B2A',border:'1px solid #C8973A',borderRadius:8,padding:'6px 12px',fontSize:12,color:'#F4F6F8',zIndex:2000,pointerEvents:'none',whiteSpace:'nowrap' as const,boxShadow:'0 4px 16px rgba(0,0,0,0.6)'}}>
          <div style={{display:'flex',alignItems:'center',gap:8}}>
            <span style={{color:'#C8973A',fontWeight:700}}>{fmtD(dragTooltip.start)}</span>
            <span style={{color:'#7A8FA6'}}>→</span>
            <span style={{color:'#C8973A',fontWeight:700}}>{fmtD(dragTooltip.end)}</span>
            <span style={{color:'#7A8FA6',fontSize:10,marginLeft:4}}>{Math.round((new Date(dragTooltip.end+'T12:00:00').getTime()-new Date(dragTooltip.start+'T12:00:00').getTime())/(1000*60*60*24))}d</span>
            {dragTooltip.count>0&&<span style={{color:'#E07B2A',fontSize:10}}>+ {dragTooltip.count} moving with it</span>}
            {dragTooltip.snapped&&dragTooltip.snapKind==='release'&&<span style={{color:'#5DADE2',fontSize:10,fontWeight:700}}>📦 on the {(()=>{const rl=(releases as any[]).find((x:any)=>x.release_date===dragTooltip.snapped&&!x.no_release);return rl?fmtMonthKey(rl.month)+' ':''})()}release</span>}
            {dragTooltip.snapped&&dragTooltip.snapKind!=='release'&&<span style={{color:LOCK_CLR,fontSize:10,fontWeight:700}}>🔒 on the {(()=>{const rl=(releases as any[]).find((x:any)=>x.scope_lock_date===dragTooltip.snapped);return rl?fmtMonthKey(rl.month)+' release\'s ':''})()}scope lock</span>}
            <span style={{color:'#3A4A5E',fontSize:10}}>Esc to cancel</span>
          </div>
        </div>
      )}

      {/* Edit modal */}
      {editing&&(
        <div style={{position:'fixed',inset:0,background:'rgba(0,0,0,0.7)',zIndex:200,display:'flex',alignItems:'center',justifyContent:'center'}}>
          <div style={{background:'#162436',border:'1px solid #243447',borderRadius:12,padding:28,width:460}}>
            <div style={{fontSize:16,fontWeight:700,color:'#F4F6F8',marginBottom:4}}>Edit Item</div>
            <div style={{fontSize:10,color:'#7A8FA6',fontFamily:'monospace',marginBottom:20}}>{editing.item_id} · {editing.parent_project||'No initiative'}</div>
            <div style={{marginBottom:12}}>
              <div style={{fontSize:11,color:'#7A8FA6',marginBottom:4}}>Name</div>
              <input value={editForm.name} onChange={e=>setEditForm(p=>({...p,name:e.target.value}))} style={{width:'100%',background:'#1E3048',color:'#F4F6F8',border:'1px solid #243447',borderRadius:6,padding:'7px 10px',fontSize:13,boxSizing:'border-box' as const}}/>
            </div>
            <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:12,marginBottom:12}}>
              <div>
                <div style={{fontSize:11,color:'#7A8FA6',marginBottom:4}}>Start Date</div>
                <input type="date" value={editForm.start_date} onChange={e=>setEditForm(p=>({...p,start_date:e.target.value}))} style={{width:'100%',background:'#1E3048',color:'#F4F6F8',border:'1px solid #243447',borderRadius:6,padding:'7px 10px',fontSize:12,boxSizing:'border-box' as const}}/>
              </div>
              <div>
                <div style={{fontSize:11,color:'#7A8FA6',marginBottom:4}}>End Date</div>
                <input type="date" value={editForm.end_date} onChange={e=>setEditForm(p=>({...p,end_date:e.target.value}))} style={{width:'100%',background:'#1E3048',color:'#F4F6F8',border:'1px solid #243447',borderRadius:6,padding:'7px 10px',fontSize:12,boxSizing:'border-box' as const}}/>
              </div>
            </div>
            <div style={{display:'grid',gridTemplateColumns:'1fr 1fr 1fr',gap:12,marginBottom:12}}>
              <div>
                <div style={{fontSize:11,color:'#7A8FA6',marginBottom:4}}>Status</div>
                <select value={editForm.status} onChange={e=>setEditForm(p=>({...p,status:e.target.value}))} style={{width:'100%',background:'#1E3048',color:'#F4F6F8',border:'1px solid #243447',borderRadius:6,padding:'7px 6px',fontSize:12}}>
                  {STATUSES.map(st=><option key={st} value={st}>{st}</option>)}
                </select>
              </div>
              <div>
                <div style={{fontSize:11,color:'#7A8FA6',marginBottom:4}}>Priority</div>
                <select value={editForm.priority} onChange={e=>setEditForm(p=>({...p,priority:e.target.value}))} style={{width:'100%',background:'#1E3048',color:'#F4F6F8',border:'1px solid #243447',borderRadius:6,padding:'7px 6px',fontSize:12}}>
                  {PRIORITIES.map(pr=><option key={pr} value={pr}>{pr}</option>)}
                </select>
              </div>
              <div>
                <div style={{fontSize:11,color:'#7A8FA6',marginBottom:4}}>Effort</div>
                <select value={editForm.effort} onChange={e=>setEditForm(p=>({...p,effort:e.target.value}))} style={{width:'100%',background:'#1E3048',color:'#F4F6F8',border:'1px solid #243447',borderRadius:6,padding:'7px 6px',fontSize:12}}>
                  {EFFORTS.map(ef=><option key={ef} value={ef}>{ef}</option>)}
                </select>
              </div>
            </div>
            <div style={{marginBottom:12}}>
              <div style={{fontSize:11,color:'#7A8FA6',marginBottom:4}}>Assign to Initiative</div>
              <select value={editing.parent_project||''} onChange={async e=>{
                const v=e.target.value
                setEditing({...editing,parent_project:v})
                setItems(items.map(i=>i.id===editing.id?{...i,parent_project:v}:i))
                await supabase.from('items').update({parent_project:v}).eq('id',editing.id)
              }} style={{width:'100%',background:'#1E3048',color:'#F4F6F8',border:'1px solid #243447',borderRadius:6,padding:'7px 8px',fontSize:12}}>
                <option value="">— No initiative —</option>
                {projects.map(p=><option key={p.id} value={p.name}>{p.name}</option>)}
              </select>
            </div>
            <div style={{marginBottom:20}}>
              <div style={{fontSize:11,color:'#7A8FA6',marginBottom:8}}>Bar Color</div>
              <div style={{display:'flex',gap:8,flexWrap:'wrap' as const}}>
                {COLORS.map(c=><div key={c} onClick={()=>setEditForm(p=>({...p,roadmap_color:c}))} style={{width:28,height:28,borderRadius:6,background:c,cursor:'pointer',border:editForm.roadmap_color===c?'3px solid #F4F6F8':'3px solid transparent'}}/>)}
              </div>
            </div>
            <div style={{display:'flex',gap:8,justifyContent:'space-between'}}>
              <button onClick={async()=>{
                if(confirm('Remove from roadmap?')){
                  setItems(items.map(i=>i.id===editing.id?{...i,start_date:null,end_date:null}:i))
                  await supabase.from('items').update({start_date:null,end_date:null}).eq('id',editing.id)
                  setEditing(null)
                }
              }} style={{...sel,color:'#E74C3C',border:'1px solid #E74C3C',fontSize:11}}>Remove from Roadmap</button>
              <div style={{display:'flex',gap:8}}>
                <button onClick={()=>setEditing(null)} style={sel}>Cancel</button>
                <button onClick={saveEdit} disabled={saving} style={{background:'#C8973A',color:'#0D1B2A',border:'none',borderRadius:6,padding:'8px 20px',fontWeight:700,cursor:'pointer',fontSize:13,opacity:saving?0.7:1}}>{saving?'Saving...':'Save'}</button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Code freeze settings */}
      {showSettings&&(
        <div style={{position:'fixed',inset:0,background:'rgba(0,0,0,0.7)',zIndex:200,display:'flex',alignItems:'center',justifyContent:'center'}}>
          <div style={{background:'#162436',border:'1px solid #243447',borderRadius:12,padding:28,width:420}}>
            <div style={{fontSize:16,fontWeight:700,color:'#F4F6F8',marginBottom:4}}>🔒 Code Freeze Window</div>
            <div style={{fontSize:12,color:'#7A8FA6',marginBottom:16,lineHeight:1.5}}>The roadmap shades these months in red every year. They come from {freezeStrategy?<b style={{color:'#F4F6F8'}}>{freezeStrategy.name}</b>:'the default'}, the promoted strategy; change them on the Strategy tab under Strategy settings › Code-freeze months, so the Strategy checks and the roadmap agree.</div>
            <div style={{display:'flex',flexWrap:'wrap' as const,gap:5,marginBottom:20}}>
              {MONTHS_SHORT.map((m,ix)=>{const on=freezeMonths.includes(ix+1);return(
                <span key={m} style={{fontSize:11,padding:'4px 8px',borderRadius:5,border:'1px solid '+(on?'rgba(231,76,60,0.6)':'#243447'),background:on?'rgba(231,76,60,0.15)':'transparent',color:on?'#E74C3C':'#5B6B7E',fontWeight:on?700:400}}>{m}</span>)})}
            </div>
            <div style={{display:'flex',gap:8,justifyContent:'flex-end'}}>
              <button onClick={()=>setShowSettings(false)} style={{background:'#C8973A',color:'#0D1B2A',border:'none',borderRadius:6,padding:'8px 20px',fontWeight:700,cursor:'pointer',fontSize:13}}>Done</button>
            </div>
          </div>
        </div>
      )}
      {quickWork&&(()=>{
        const qx:any=quickWork.kind==='epic'?(epics as any[]).find((e:any)=>e.id===quickWork.id):items.find((i:any)=>i.id===quickWork.id)
        const sp=spaceOf(qx)
        return <WorkQuickView key={quickWork.kind+quickWork.id} kind={quickWork.kind} id={quickWork.id} items={items} setItems={setItems} epics={epics as any[]} setEpics={setEpics||(()=>{})} projects={projects} releases={releases}
          teams={roadmapTeams} itemStatuses={statusesFor(sp)} epicStatuses={epicStatusesFor(sp)} priorities={PRIORITIES} efforts={['XS',...EFFORTS]}
          setItemStatus={(id:string,v:string)=>applyItemStatus(items,setItems,id,v)} newItemId={()=>nextItemId(items)} firstStatus={firstStatus(sp)}
          onOpen={(k:any,id:string)=>setQuickWork({kind:k,id})} onOpenProject={(pr:any)=>{setQuickWork(null);setQuickProject(pr)}} onClose={()=>setQuickWork(null)}/>
      })()}
      {kdEdit&&(()=>{
        const k=kdEdit==='new'?null:keyDates.find((x:any)=>x.id===kdEdit)
        if(kdEdit!=='new'&&!k)return null
        return(
          <div onClick={()=>setKdEdit(null)} style={{position:'fixed',inset:0,background:'rgba(0,0,0,0.6)',zIndex:250,display:'flex',alignItems:'center',justifyContent:'center'}}>
            <div onClick={e=>e.stopPropagation()} style={{background:'#162436',border:'1px solid #243447',borderRadius:12,width:400,maxWidth:'94vw',padding:16,boxSizing:'border-box' as const}}>
              <div style={{display:'flex',alignItems:'center',marginBottom:6}}>
                <span style={{fontSize:15,fontWeight:800,color:'#F4F6F8'}}><span style={{color:k?.color||'#B07CE0'}}>◆</span> {k?k.name:'New key date'}</span>
                <button onClick={()=>setKdEdit(null)} style={{marginLeft:'auto',background:'none',border:'none',color:'#7A8FA6',fontSize:18,cursor:'pointer',lineHeight:1}}>✕</button>
              </div>
              <div style={{fontSize:11,color:'#7A8FA6',marginBottom:12,lineHeight:1.45}}>{k?`${fmtKeyDate(k.date)} · `:''}A company milestone, like a store opening. It shows on every roadmap and strategy. Link the initiatives driving toward it on the Strategy tab, to be warned when one would finish late.</div>
              <KeyDateForm key={kdEdit} initial={k||undefined} saveLabel={k?'Save':'Add'} onCancel={()=>setKdEdit(null)}
                onSave={async(f:any)=>{if(k)await updKeyDate(k.id,{name:f.name.trim(),date:f.date,color:f.color,note:f.note.trim()||null});else await addKeyDate(f);setKdEdit(null)}}/>
              {k&&<button onClick={async()=>{if(confirm(`Delete the key date "${k.name}"?\n\nIt's removed from every roadmap and strategy, with its links.`)){await delKeyDate(k.id);setKdEdit(null)}}}
                style={{marginTop:10,width:'100%',background:'transparent',color:'#E74C3C',border:'1px solid rgba(231,76,60,0.4)',borderRadius:5,padding:'6px 0',fontSize:12,cursor:'pointer'}}>Delete key date</button>}
            </div>
          </div>
        )
      })()}
      {/* Backlog item detail modal */}
      {detailItem&&(
        <div onClick={()=>setDetailItem(null)} style={{position:'fixed',inset:0,background:'rgba(0,0,0,0.6)',zIndex:200,display:'flex',alignItems:'center',justifyContent:'center'}}>
          <div onClick={e=>e.stopPropagation()} style={{background:'#162436',border:'1px solid #243447',borderRadius:12,width:520,maxWidth:'92vw',maxHeight:'85vh',overflowY:'auto',padding:20}}>
            <div style={{display:'flex',alignItems:'center',gap:8,marginBottom:4}}>
              <span style={{background:pc(detailItem.priority).bg,color:'#fff',padding:'2px 8px',borderRadius:4,fontSize:11,fontWeight:700}}>{detailItem.priority}</span>
              <span style={{fontSize:12,color:'#7A8FA6',fontFamily:'monospace'}}>{detailItem.item_id}</span>
              {detailItem.status&&<span style={{fontSize:11,fontWeight:700,color:sc(detailItem.status)}}>{detailItem.status}</span>}
              {detailItem.committed_priority!=null&&<span style={{fontSize:11,color:'#C8973A',fontWeight:700}}>Rank {detailItem.committed_priority}</span>}
              <button onClick={()=>setDetailItem(null)} style={{marginLeft:'auto',background:'none',border:'none',color:'#7A8FA6',fontSize:18,cursor:'pointer',lineHeight:1}}>✕</button>
            </div>
            <div style={{display:'flex',flexWrap:'wrap' as const,gap:6,margin:'8px 0 14px'}}>
              {[['Swimlane',detailItem.swimlane],['Team',detailItem.team],['Effort',detailItem.effort],['Type',detailItem.request_type],['Region',detailItem.region],['Vendor',detailItem.vendor],['Initiative',detailItem.parent_project],['WSJF',detailItem.wsjf?parseFloat(detailItem.wsjf).toFixed(1):null],['RICE',rice(detailItem)]].filter(([,v])=>v).map(([k,v])=>(
                <span key={k as string} style={{background:'#1E3048',border:'1px solid #243447',borderRadius:4,padding:'3px 8px',fontSize:10,color:'#7A8FA6'}}>{k}: <span style={{color:'#F4F6F8',fontWeight:600}}>{v}</span></span>
              ))}
            </div>
            <div style={{display:'flex',flexDirection:'column' as const,gap:12}}>
              <PanelField selected={detailItem} upd={updItem} label="Item Name" field="name"/>
              <PanelField selected={detailItem} upd={updItem} label="Description" field="description" type="textarea"/>
              <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:12}}>
                <PanelField selected={detailItem} upd={updItem} label="Owner" field="owner"/>
                <PanelField selected={detailItem} upd={updItem} label="Vendor Delivery Date" field="vendor_delivery_date" type="date"/>
                <PanelField selected={detailItem} upd={updItem} label="Start Date" field="start_date" type="date"/>
                <PanelField selected={detailItem} upd={updItem} label="End Date" field="end_date" type="date"/>
              </div>
              <PanelField selected={detailItem} upd={updItem} label="Dependency" field="dependency"/>
              <PanelField selected={detailItem} upd={updItem} label="Notes" field="notes" type="textarea"/>
            </div>
          </div>
        </div>
      )}
      {quickProject&&(()=>{
        const pms=milestones.filter((m:any)=>m.project_id===quickProject.id).sort((a:any,b:any)=>a.date<b.date?-1:1)
        const pis=items.filter((i:any)=>i.parent_project===quickProject.name)
        const committedN=pis.filter((i:any)=>!isClosed(i)&&i.start_date&&i.end_date).length
        return(
        <div onClick={()=>setQuickProject(null)} style={{position:'fixed',inset:0,background:'rgba(0,0,0,0.6)',zIndex:250,display:'flex',alignItems:'center',justifyContent:'center'}}>
          <div onClick={e=>e.stopPropagation()} style={{background:'#162436',border:'1px solid #243447',borderRadius:12,width:520,maxWidth:'94vw',maxHeight:'86vh',overflowY:'auto',padding:16,boxSizing:'border-box' as const}}>
            <div style={{display:'flex',alignItems:'center',gap:10,marginBottom:8}}>
              <span style={{width:12,height:12,borderRadius:3,background:quickProject.color||'#3A4A5E'}}/>
              <span style={{fontSize:16,fontWeight:800,color:'#F4F6F8'}}>{quickProject.name}</span>
              <div style={{display:'flex',gap:3}}>
                {(['Green','Amber','Red','—'] as string[]).map(r=>{
                  const active=quickProject.rag===r||(!quickProject.rag&&r==='—')
                  const clr=r==='Green'?'#27AE60':r==='Amber'?'#E8B95A':r==='Red'?'#E74C3C':'#7A8FA6'
                  return(
                    <button key={r} onClick={()=>updateQuickProject({rag:r==='—'?null:r})} title={r==='—'?'No RAG':r}
                      style={{background:active?clr+'33':'transparent',border:'1px solid '+(active?clr:'#243447'),borderRadius:4,padding:'1px 6px',fontSize:10,cursor:'pointer',lineHeight:1.5}}>
                      {r==='Green'?'🟢':r==='Amber'?'🟡':r==='Red'?'🔴':'⚪'}
                    </button>
                  )
                })}
              </div>
              <button onClick={()=>setQuickProject(null)} style={{marginLeft:'auto',background:'none',border:'none',color:'#7A8FA6',fontSize:18,cursor:'pointer',lineHeight:1}}>✕</button>
            </div>
            <div style={{display:'flex',gap:6,flexWrap:'wrap' as const,marginBottom:10,alignItems:'center'}}>
              <select value={quickProject.status||''} onChange={e=>updateQuickProject({status:e.target.value})} title="Status"
                style={{background:'#1E3048',border:'1px solid #243447',borderRadius:4,color:'#F4F6F8',fontSize:10,fontWeight:600,padding:'3px 6px',cursor:'pointer'}}>
                {projectStatusesFor(spaceOf(quickProject)).map((st:string)=><option key={st} value={st}>{st}</option>)}
              </select>
              <select value={quickProject.priority||''} onChange={e=>updateQuickProject({priority:e.target.value})} title="Priority"
                style={{background:'#1E3048',border:'1px solid #243447',borderRadius:4,color:'#F4F6F8',fontSize:10,fontWeight:600,padding:'3px 6px',cursor:'pointer'}}>
                {PRIORITIES.map(p=><option key={p} value={p}>{p}</option>)}
              </select>
              {spaceOf(quickProject)==='work'&&(
                <select value={quickProject.team||''} onChange={e=>updateQuickProject({team:e.target.value})} title="Team"
                  style={{background:'#1E3048',border:'1px solid #243447',borderRadius:4,color:'#F4F6F8',fontSize:10,fontWeight:600,padding:'3px 6px',cursor:'pointer'}}>
                  {roadmapTeams.map((t:string)=><option key={t} value={t}>{t}</option>)}
                </select>
              )}
              <select value={quickProject.effort||''} onChange={e=>updateQuickProject({effort:e.target.value})} title="Effort — sets the default per-person budget allocation %"
                style={{background:'#1E3048',border:'1px solid #243447',borderRadius:4,color:'#F4F6F8',fontSize:10,fontWeight:600,padding:'3px 6px',cursor:'pointer'}}>
                <option value="">Effort…</option>
                {EFFORTS.map(e=><option key={e} value={e}>{e} ({EFFORT_ALLOC[e]}%)</option>)}
              </select>
              <input type="date" value={quickProject.start_date||''} onChange={e=>updateQuickProject({start_date:e.target.value||null})} title="Start date"
                style={{background:'#1E3048',border:'1px solid #243447',borderRadius:4,color:'#F4F6F8',fontSize:10,padding:'2px 5px'}}/>
              <span style={{color:'#7A8FA6',fontSize:10}}>→</span>
              <input type="date" value={quickProject.end_date||''} disabled={!!quickProject.ongoing} onChange={e=>updateQuickProject({end_date:e.target.value||null})} title="End date"
                style={{background:'#1E3048',border:'1px solid #243447',borderRadius:4,color:'#F4F6F8',fontSize:10,padding:'2px 5px',opacity:quickProject.ongoing?0.4:1}}/>
              <label style={{display:'flex',alignItems:'center',gap:4,fontSize:10,color:'#7A8FA6',cursor:'pointer'}} title="Ongoing — no fixed end date">
                <input type="checkbox" checked={!!quickProject.ongoing} onChange={e=>updateQuickProject({ongoing:e.target.checked,...(e.target.checked?{end_date:null}:{})})}/>∞
              </label>
              <span style={{background:'#1E3048',border:'1px solid #243447',borderRadius:4,padding:'3px 8px',fontSize:10,color:'#7A8FA6'}}>Items: <span style={{color:'#F4F6F8',fontWeight:600}}>{committedN} committed / {pis.length}</span></span>
              <JiraChip kind="project" x={quickProject} add size={10} apply={(f:any)=>{setProjects((p:any[])=>p.map((r:any)=>r.id===quickProject.id?{...r,...f}:r));setQuickProject((q:any)=>q&&{...q,...f})}}/><JiraChip link="jpd" kind="project" x={quickProject} add size={10} apply={(f:any)=>{setProjects((p:any[])=>p.map((r:any)=>r.id===quickProject.id?{...r,...f}:r));setQuickProject((q:any)=>q&&{...q,...f})}}/>
              <PlanStateToggle p={quickProject} onChange={updateQuickProject}/>
              {/* Group: initiatives that run together, shown together on the roadmap */}
              <input key={'grp-'+quickProject.id} list="pg-groups" defaultValue={quickProject.group_name||''} placeholder="Group…" title="Group: initiatives that are part of the same initiative are shown together on the roadmap. Pick one or type a new name; clear it to ungroup."
                onBlur={e=>{const v=e.target.value.trim()||null;if(v!==(quickProject.group_name||null))updateQuickProject({group_name:v})}} onKeyDown={e=>{if(e.key==='Enter')(e.target as HTMLInputElement).blur()}}
                style={{background:'#1E3048',border:'1px solid '+(quickProject.group_name?'#C8973A':'#243447'),borderRadius:4,color:quickProject.group_name?'#C8973A':'#F4F6F8',fontSize:10,fontWeight:600,padding:'3px 6px',width:130}}/>
              <datalist id="pg-groups">{[...new Set(projects.map((p:any)=>p.group_name).filter(Boolean))].sort().map((g:any)=><option key={g} value={g}/>)}</datalist>
            </div>
            {quickProject.description&&<div style={{fontSize:12,color:'#B8C4D0',lineHeight:1.5,marginBottom:12}}>{quickProject.description}</div>}
            <div style={{marginBottom:12}}>
              <div style={{fontSize:10,fontWeight:700,letterSpacing:1,color:'#C8973A',marginBottom:5}}>MILESTONES</div>
              {pms.length===0&&<div style={{fontSize:11,color:'#7A8FA6',fontStyle:'italic',marginBottom:4}}>None yet.</div>}
              {pms.map((m:any)=>{
                const clr=m.completed?'#27AE60':(+new Date(m.date+'T12:00:00')<Date.now()?'#E74C3C':'#C8973A')
                return(
                  <div key={m.id} style={{display:'flex',alignItems:'center',gap:8,fontSize:11,marginBottom:4}}>
                    <input type="checkbox" checked={!!m.completed} onChange={()=>qpToggleMs(m)} style={{cursor:'pointer'}}/>
                    <span style={{color:clr,fontWeight:700}}>{m.completed?'✓':'◇'}</span>
                    <span style={{color:m.completed?'#7A8FA6':'#F4F6F8',textDecoration:m.completed?'line-through':'none'}}>{m.name}</span>
                    <span style={{color:'#7A8FA6',marginLeft:'auto'}}>{m.date}</span>
                  </div>
                )
              })}
              <div style={{display:'flex',gap:6,marginTop:6}}>
                <input placeholder="New milestone..." value={qpMsName} onChange={e=>setQpMsName(e.target.value)}
                  style={{flex:1,background:'#0D1B2A',border:'1px solid #243447',borderRadius:6,color:'#F4F6F8',fontSize:11,padding:'5px 8px'}}/>
                <input type="date" value={qpMsDate} onChange={e=>setQpMsDate(e.target.value)}
                  style={{background:'#0D1B2A',border:'1px solid #243447',borderRadius:6,color:'#F4F6F8',fontSize:11,padding:'5px 8px'}}/>
                <button onClick={qpAddMs} disabled={!qpMsName.trim()||!qpMsDate} style={{background:'#C8973A',border:'none',borderRadius:6,color:'#0D1B2A',fontSize:11,fontWeight:700,padding:'5px 12px',cursor:'pointer',opacity:!qpMsName.trim()||!qpMsDate?0.5:1}}>+ Add</button>
              </div>
            </div>
            {(()=>{
              const pTasks=tasks.filter((t:any)=>t.project_id===quickProject.id&&!t.done).sort((a:any,b:any)=>(a.due_date||'9999')<(b.due_date||'9999')?-1:1)
              return(
                <div style={{marginBottom:12}}>
                  <div style={{fontSize:10,fontWeight:700,letterSpacing:1,color:'#C8973A',marginBottom:5}}>☑ MY TASKS</div>
                  {pTasks.length===0&&<div style={{fontSize:11,color:'#7A8FA6',fontStyle:'italic',marginBottom:4}}>No open tasks</div>}
                  {pTasks.map((t:any)=>{
                    const overdue=t.due_date&&+new Date(t.due_date+'T12:00:00')<Date.now()
                    return(
                      <div key={t.id} style={{display:'flex',alignItems:'center',gap:7,fontSize:11,marginBottom:3}}>
                        <input type="checkbox" checked={false} onChange={()=>toggleProjectTask(setTasks,t)} style={{cursor:'pointer'}}/>
                        <span style={{color:'#F4F6F8',flex:1}}>{t.title}</span>
                        {t.due_date&&<span style={{color:overdue?'#E74C3C':'#C8973A',fontWeight:700,fontSize:10}}>{overdue?'⚠ ':''}{t.due_date}</span>}
                        <button onClick={()=>deleteProjectTask(setTasks,t)} style={{background:'none',border:'none',color:'#3A4A5E',fontSize:11,cursor:'pointer',padding:0}}>✕</button>
                      </div>
                    )
                  })}
                  <div style={{display:'flex',gap:6,marginTop:5}}>
                    <input placeholder="New task..." value={qpMvTitle} onChange={e=>setQpMvTitle(e.target.value)} onKeyDown={e=>{if(e.key==='Enter')qpSubmitTask()}}
                      style={{flex:1,background:'#0D1B2A',border:'1px solid #243447',borderRadius:6,color:'#F4F6F8',fontSize:11,padding:'5px 8px'}}/>
                    <input type="date" value={qpMvDate} onChange={e=>setQpMvDate(e.target.value)} style={{background:'#0D1B2A',border:'1px solid #243447',borderRadius:6,color:'#F4F6F8',fontSize:11,padding:'5px 8px'}}/>
                    <button onClick={qpSubmitTask} disabled={!qpMvTitle.trim()} style={{background:'#C8973A',border:'none',borderRadius:6,color:'#0D1B2A',fontSize:11,fontWeight:700,padding:'5px 12px',cursor:'pointer',opacity:!qpMvTitle.trim()?0.5:1}}>+ Add</button>
                  </div>
                </div>
              )
            })()}
            {(()=>{
              const doneP=pis.filter((i:any)=>isClosed(i))
              const committedList=pis.filter((i:any)=>!isClosed(i)&&i.start_date&&i.end_date)
              const uncommittedP=pis.filter((i:any)=>!isClosed(i)&&!(i.start_date&&i.end_date))
              const committedI=(i:any)=>!!(i.start_date&&i.end_date)
              const row=(i:any)=>(
                <div key={i.id} style={{display:'flex',alignItems:'center',gap:8,fontSize:11,marginBottom:3}}>
                  <span style={{color:'#7A8FA6',fontFamily:'monospace',fontSize:10,flexShrink:0}}>{i.item_id}</span>
                  <span style={{color:'#F4F6F8',flex:1}}>{rt(i.request_type)} {i.name}</span>
                  <select value={i.status||''} onChange={e=>applyItemStatus(items,setItems,i.id,e.target.value)}
                    style={{background:'#0D1B2A',border:'1px solid #243447',borderRadius:4,color:sc(i.status),fontSize:10,padding:'1px 4px',cursor:'pointer',fontFamily:'inherit',flexShrink:0}}>
                    {statusesFor(spaceOf(i)).map((st:string)=><option key={st} value={st}>{st}</option>)}
                  </select>
                  {i.end_date&&<span style={{color:'#7A8FA6',fontSize:10,flexShrink:0}}>{i.end_date}</span>}
                  {committedI(i)
                    ?<button onClick={()=>qpUncommitItem(i)} title="Uncommit — clear dates, return to backlog" style={{background:'none',border:'1px solid rgba(231,76,60,0.4)',borderRadius:4,color:'#E74C3C',fontSize:9,fontWeight:700,padding:'1px 7px',cursor:'pointer',flexShrink:0}}>✕ Uncommit</button>
                    :<button onClick={()=>qpCommitItem(i)} title="Commit — set dates to the initiative timeline" style={{background:'none',border:'1px solid rgba(39,174,96,0.4)',borderRadius:4,color:'#27AE60',fontSize:9,fontWeight:700,padding:'1px 7px',cursor:'pointer',flexShrink:0}}>✓ Commit</button>}
                </div>
              )
              const rowWithCommit=(i:any)=>(
                <div key={i.id}>
                  {row(i)}
                  {qpMcId===i.id&&(
                    <div style={{display:'flex',gap:5,alignItems:'center',margin:'2px 0 6px',padding:'5px 7px',border:'1px solid #27AE60',borderRadius:6,background:'rgba(39,174,96,0.06)',flexWrap:'wrap' as const}}>
                      <span style={{fontSize:9,color:'#27AE60',fontWeight:700}}>{quickProject.ongoing?'∞ initiative — set item dates:':'Initiative undated — set item dates:'}</span>
                      <input type="date" value={qpMcStart} onChange={e=>setQpMcStart(e.target.value)} style={{background:'#0D1B2A',border:'1px solid #243447',borderRadius:4,color:'#F4F6F8',fontSize:10,padding:'2px 5px'}}/>
                      <span style={{color:'#7A8FA6',fontSize:10}}>→</span>
                      <input type="date" value={qpMcEnd} onChange={e=>setQpMcEnd(e.target.value)} style={{background:'#0D1B2A',border:'1px solid #243447',borderRadius:4,color:'#F4F6F8',fontSize:10,padding:'2px 5px'}}/>
                      <button onClick={qpConfirmCommit} style={{background:'#27AE60',border:'none',borderRadius:4,color:'#fff',fontSize:9,fontWeight:700,padding:'3px 9px',cursor:'pointer'}}>✓ Commit</button>
                      <button onClick={()=>setQpMcId(null)} style={{background:'none',border:'1px solid #243447',borderRadius:4,color:'#7A8FA6',fontSize:9,padding:'3px 7px',cursor:'pointer'}}>Cancel</button>
                    </div>
                  )}
                </div>
              )
              return(<>
                {committedList.length>0&&(
                  <div style={{marginBottom:12}}>
                    <div style={{fontSize:10,fontWeight:700,letterSpacing:1,color:'#27AE60',marginBottom:5}}>✓ COMMITTED ({committedList.length})</div>
                    {[...committedList].sort((a:any,b:any)=>a.end_date<b.end_date?-1:1).map(row)}
                  </div>
                )}
                {uncommittedP.length>0&&(
                  <div style={{marginBottom:12}}>
                    <div style={{fontSize:10,fontWeight:700,letterSpacing:1,color:'#C8973A',marginBottom:5}}>◌ NOT COMMITTED ({uncommittedP.length})</div>
                    {uncommittedP.map(rowWithCommit)}
                  </div>
                )}
                {doneP.length>0&&(
                  <div style={{marginBottom:12}}>
                    <div style={{fontSize:10,fontWeight:700,letterSpacing:1,color:'#16A085',marginBottom:5}}>✓ DONE ({doneP.length})</div>
                    {doneP.map((i:any)=>(
                      <div key={i.id} style={{display:'flex',alignItems:'center',gap:8,fontSize:11,marginBottom:3,opacity:0.7}}>
                        <span style={{color:'#7A8FA6',fontFamily:'monospace',fontSize:10,flexShrink:0}}>{i.item_id}</span>
                        <span style={{color:'#9AABBC',flex:1,textDecoration:'line-through',textDecorationColor:'#3A4A5E'}}>{rt(i.request_type)} {i.name}</span>
                        <select value={i.status||''} onChange={e=>applyItemStatus(items,setItems,i.id,e.target.value)}
                          style={{background:'#0D1B2A',border:'1px solid #243447',borderRadius:4,color:'#16A085',fontSize:10,padding:'1px 4px',cursor:'pointer',fontFamily:'inherit',flexShrink:0}}>
                          {statusesFor(spaceOf(i)).map((st:string)=><option key={st} value={st}>{st}</option>)}
                        </select>
                        {i.end_date&&<span style={{color:'#7A8FA6',fontSize:10,flexShrink:0}}>{i.end_date}</span>}
                      </div>
                    ))}
                  </div>
                )}
              </>)
            })()}
            <div style={{borderTop:'1px solid #243447',marginTop:14,paddingTop:10}}>
              <div style={{fontSize:10,fontWeight:700,letterSpacing:1,color:'#7A8FA6',marginBottom:6}}>+ ADD ITEM TO THIS INITIATIVE</div>
              <div style={{display:'flex',gap:6}}>
                <input placeholder="New item name..." value={qpQiName} onChange={e=>setQpQiName(e.target.value)} onKeyDown={e=>{if(e.key==='Enter')qpSubmitQuickItem()}}
                  style={{flex:1,background:'#0D1B2A',border:'1px solid #243447',borderRadius:6,color:'#F4F6F8',fontSize:11,padding:'5px 8px'}}/>
                <select value={qpQiPri} onChange={e=>setQpQiPri(e.target.value)} style={{background:'#0D1B2A',border:'1px solid #243447',borderRadius:6,color:'#F4F6F8',fontSize:11,padding:'5px 6px'}}>
                  {PRIORITIES.map(p=><option key={p} value={p}>{p}</option>)}
                </select>
                <select value={qpQiType} onChange={e=>setQpQiType(e.target.value)} style={{background:'#0D1B2A',border:'1px solid #243447',borderRadius:6,color:'#F4F6F8',fontSize:11,padding:'5px 6px'}}>
                  {REQUEST_TYPES.map(t=><option key={t} value={t}>{rt(t)} {t}</option>)}
                </select>
                <button onClick={qpSubmitQuickItem} disabled={!qpQiName.trim()} style={{background:'#C8973A',border:'none',borderRadius:6,color:'#0D1B2A',fontSize:11,fontWeight:700,padding:'5px 12px',cursor:'pointer',opacity:!qpQiName.trim()?0.5:1}}>+ Add</button>
              </div>
              <div style={{fontSize:9,color:'#5C6E80',marginTop:4}}>Lands uncommitted with defaults (New · M · {'{'}team from initiative{'}'}) — refine in the Backlog anytime</div>
            </div>
          </div>
        </div>
        )
      })()}
    </div>
  )
}
// ── STAKEHOLDER ───────────────────────────────────────────────────────────
// ── TEAMS ─────────────────────────────────────────────────────────────────
// Read-only per-team work queue. All editing happens in Backlog/Projects/Roadmap.
function ComposeUpdate({projects,milestones,items,onClose}:{projects:any[],milestones:any[],items:any[],onClose:any}) {
  const active=projects.filter(p=>!PROJECT_TERMINAL.includes(p.status))
  const [sel,setSel]=useState(()=>new Set(active.map(p=>p.id)))
  const [drafts,setDrafts]=useState<any>({})
  const [last,setLast]=useState<any>({})
  const [saving,setSaving]=useState(false)
  const [previewHtml,setPreviewHtml]=useState<string|null>(null)
  const [copied,setCopied]=useState(false)
  const savedRef=useRef<any>({}) // project_id -> 'update|blockers' already saved this session

  useEffect(()=>{(async()=>{
    const{data}=await supabase.from('project_updates').select('*').order('created_at',{ascending:false})
    if(data){const m:any={};data.forEach((u:any)=>{if(!m[u.project_id])m[u.project_id]=u});setLast(m)}
  })()},[])

  const toggle=(id:any)=>setSel(prev=>{const n=new Set(prev);n.has(id)?n.delete(id):n.add(id);return n})
  const setDraft=(id:any,field:string,val:string)=>setDrafts((d:any)=>({...d,[id]:{...d[id],[field]:val}}))
  const RAGC:any={Green:'#27AE60',Amber:'#B8860B',Red:'#C0392B'}
  const fmtD=(str:string)=>str?new Date(str+'T12:00:00').toLocaleDateString('default',{month:'short',day:'numeric'}):''

  async function generate(){
    setSaving(true)
    const hs=(t:string)=>(t||'').replace(/ /g,'&nbsp;')
    const selected=active.filter(p=>sel.has(p.id))
    // Save new updates for history
    // Only save text that changed since the last Generate in this session (Back → Generate again won't duplicate history)
    const sig=(id:any)=>`${(drafts[id]?.update||'').trim()}|${(drafts[id]?.blockers||'').trim()}`
    const toSave=selected.filter(p=>((drafts[p.id]?.update||'').trim()||(drafts[p.id]?.blockers||'').trim())&&savedRef.current[p.id]!==sig(p.id))
    const inserts=toSave.map(p=>({project_id:p.id,update_text:(drafts[p.id]?.update||'').trim()||null,blockers:(drafts[p.id]?.blockers||'').trim()||null}))
    if(inserts.length){const{error}=await supabase.from('project_updates').insert(inserts);if(error)alert('Failed to save updates: '+error.message);else toSave.forEach(p=>{savedRef.current[p.id]=sig(p.id)})}
    // Build email HTML — deliberately plain "typed in Outlook + pasted Excel tables" styling
    const today=new Date().toLocaleDateString('default',{month:'long',day:'numeric',year:'numeric'})
    const g=selected.filter(p=>p.rag==='Green').length,a=selected.filter(p=>p.rag==='Amber').length,r=selected.filter(p=>p.rag==='Red').length
    const upcoming=milestones
      .filter(m=>!m.completed&&selected.some(p=>p.id===m.project_id))
      .sort((x,y)=>x.date<y.date?-1:1)
    const RAGT:any={Green:'#217346',Amber:'#B8860B',Red:'#C0392B'}
    const PCLRT:any={P1:'#C0392B',P2:'#C55A11',P3:'#2E5E8C',P4:'#595959'}
    const ragTxt=(rg:string)=>`<span style="color:${RAGT[rg]||'#7F7F7F'};font-weight:bold;">${rg||'—'}</span>`
    const priTxt=(pr:string)=>`<span style="color:${PCLRT[pr]||'#595959'};font-weight:bold;">${pr||''}</span>`
    // Excel-paste table styling
    const TD_='padding:3px 7px;border:1px solid #D9D9D9;font-size:13px;color:#222222;vertical-align:top;'
    const TH_='padding:3px 7px;border:1px solid #D9D9D9;font-size:13px;color:#222222;background:#F2F2F2;font-weight:bold;text-align:left;'
    const H2='font-size:18px;font-weight:bold;color:#1F1F1F;margin:26px 0 10px;border-bottom:3px solid #1F1F1F;padding-bottom:4px;'

    // Roadmap grid (Excel-style)
    const dated=selected.filter(p=>(p.start_date&&p.end_date)||(p.ongoing&&p.start_date))
    let roadmapHtml=''
    if(dated.length){
      const m0=(dstr:string)=>{const x=new Date(dstr+'T12:00:00');return new Date(x.getFullYear(),x.getMonth(),1)}
      const curM=new Date(new Date().getFullYear(),new Date().getMonth(),1)
      const floor=new Date(curM.getFullYear(),curM.getMonth()-1,1)
      let minM=Math.max(Math.min(...dated.map(p=>+m0(p.start_date)),+curM),+floor)
      const maxTarget=Math.max(...dated.filter(p=>p.end_date).map(p=>+m0(p.end_date)),+curM)
      const months:Date[]=[]
      {const d=new Date(minM);let n=0;while(+d<=maxTarget&&n<12){months.push(new Date(d));d.setMonth(d.getMonth()+1);n++}}
      const idxOf=(dstr:string)=>{const t=+m0(dstr);let i=-1;months.forEach((m,j)=>{if(+m===t)i=j});return i}
      const datedSorted=[...dated].sort((a,b)=>(!!a.ongoing===!!b.ongoing)?0:(a.ongoing?1:-1))
      const rows=datedSorted.map(p=>{
        const si=+m0(p.start_date),ei=p.ongoing?+months[months.length-1]:+m0(p.end_date)
        const msMonths=new Set(milestones.filter(m=>m.project_id===p.id&&!m.completed).map(m=>idxOf(m.date)).filter(i=>i>=0))
        const startsBefore=si<+months[0]
        const endsAfter=p.ongoing||ei>+months[months.length-1]
        const cells=months.map((m,ci)=>{
          const active=(+m>=si&&+m<=ei)||(startsBefore&&+m<=ei)
          const freeze=m.getMonth()>=9
          // Ongoing rows shade in a distinct muted gray-blue so they read differently from dated commitments
          const bg=active?(p.ongoing?'#B7C4D0':(p.color||'#2E5E8C')):(freeze?'#FBEAEA':'#FFFFFF')
          const mark=msMonths.has(ci)?'◆':(endsAfter&&ci===months.length-1&&active?(p.ongoing?'∞':'→'):'')
          return `<td style="padding:0;height:18px;background:${bg};border:1px solid #D9D9D9;text-align:center;font-size:10px;color:${p.ongoing?'#44515E':'#FFFFFF'};font-weight:bold;">${mark}</td>`
        }).join('')
        const nm=(p.ongoing?'∞ ':'')+(p.name.length>26?p.name.slice(0,25)+'…':p.name)
        return `<tr><td style="${TD_}white-space:nowrap;font-weight:bold;">${hs(nm)}</td>${cells}</tr>`
      }).join('')
      const header=`<tr><td style="${TH_}"></td>${months.map(m=>{
        const isCur=+m===+curM
        const freeze=m.getMonth()>=9
        return `<td style="${TH_}text-align:center;color:${freeze?'#C0392B':'#222222'};${isCur?'background:#DDEBF7;':''}">${m.toLocaleDateString('default',{month:'short'})}${m.getMonth()===0||+m===+months[0]?`&nbsp;${String(m.getFullYear()).slice(2)}`:''}</td>`
      }).join('')}</tr>`
      roadmapHtml=`<div style="${H2}">Roadmap</div>
      <table cellspacing="0" style="border-collapse:collapse;width:100%;table-layout:fixed;"><colgroup><col style="width:200px;"/>${months.map(()=>'<col/>').join('')}</colgroup>${header}${rows}</table>
      <div style="font-size:11px;color:#595959;margin:4px 0 0;">◆ upcoming milestone&nbsp;&nbsp;→ continues beyond window&nbsp;&nbsp;<span style="background:#B7C4D0;padding:0 6px;">&nbsp;</span> ∞ ongoing (vendor-dependent)&nbsp;&nbsp;<span style="color:#C0392B;">Oct–Dec: code freeze</span>&nbsp;&nbsp;(committed initiatives only)</div>`
    }

    // Item sections
    const p12=items.filter((i:any)=>(i.priority==='P1'||i.priority==='P2')&&!ITEM_TERMINAL.includes(i.status))
      .sort((a:any,b:any)=>(PRIORITY_ORDER[a.priority]??4)-(PRIORITY_ORDER[b.priority]??4)||((a.committed_priority??999)-(b.committed_priority??999)))
    const top10=items.filter((i:any)=>i.priority!=='P1'&&i.priority!=='P2'&&!ITEM_TERMINAL.includes(i.status)&&!(i.start_date&&i.end_date))
      .sort((a:any,b:any)=>(a.committed_priority??a.sort_order??999)-(b.committed_priority??b.sort_order??999)).slice(0,10)
    const flagged=items.filter(flagStk)
    const itemRow=(i:any,n?:number)=>`<tr>
      ${n!=null?`<td style="${TD_}text-align:center;font-weight:bold;">${n}</td>`:''}
      <td style="${TD_}white-space:nowrap;overflow:hidden;">${hs(jiraKeyOf(i)||'')}</td>
      <td style="${TD_}overflow:hidden;word-wrap:break-word;"><b>${i.name}</b></td>
      <td style="${TD_}overflow:hidden;">${i.parent_project||'<span style="color:#7F7F7F;">—</span>'}</td>
      <td style="${TD_}white-space:nowrap;">${priTxt(i.priority)}</td>
      <td style="${TD_}overflow:hidden;">${hs(i.status)}</td>
      <td style="${TD_}overflow:hidden;">${hs(i.team)}</td>
    </tr>`
    const itemHead=(n?:boolean)=>`${n?'<colgroup><col style="width:26px;"/><col style="width:88px;"/><col style="width:280px;"/><col style="width:160px;"/><col style="width:36px;"/><col style="width:140px;"/><col style="width:140px;"/></colgroup>':'<colgroup><col style="width:88px;"/><col style="width:280px;"/><col style="width:160px;"/><col style="width:36px;"/><col style="width:140px;"/><col style="width:140px;"/></colgroup>'}<tr>${n?`<th style="${TH_}">#</th>`:''}<th style="${TH_}">Jira</th><th style="${TH_}">Item</th><th style="${TH_}">Initiative</th><th style="${TH_}">Pri</th><th style="${TH_}">Status</th><th style="${TH_}">Team</th></tr>`
    const p12Html=p12.length?`<div style="${H2}">Critical Items (P1 / P2)</div>
      <table cellspacing="0" style="border-collapse:collapse;width:100%;table-layout:fixed;">${itemHead()}${p12.map((i:any)=>itemRow(i)).join('')}</table>`:''
    const top10Html=top10.length?`<div style="${H2}">Top 10 Backlog — Not Yet Committed</div>
      <table cellspacing="0" style="border-collapse:collapse;width:100%;table-layout:fixed;">${itemHead(true)}${top10.map((i:any,n:number)=>itemRow(i,n+1)).join('')}</table>`:''
    const flaggedProj=projects.filter((p:any)=>flagStk(p)&&!PROJECT_TERMINAL.includes(p.status))
    const flaggedProjTable=flaggedProj.length?`<div style="font-size:13px;font-weight:bold;color:#595959;margin:4px 0 3px;">Initiatives (${flaggedProj.length})</div>
      <table cellspacing="0" style="border-collapse:collapse;width:100%;table-layout:fixed;margin-bottom:8px;">
      <colgroup><col style="width:240px;"/><col style="width:110px;"/><col style="width:70px;"/><col style="width:424px;"/></colgroup>
      <tr><th style="${TH_}">Initiative</th><th style="${TH_}">Status</th><th style="${TH_}">RAG</th><th style="${TH_}">Discussion Notes</th></tr>
      ${flaggedProj.map((p:any)=>`<tr>
        <td style="${TD_}overflow:hidden;"><b>${p.name}</b></td>
        <td style="${TD_}overflow:hidden;">${hs(p.status)}</td>
        <td style="${TD_}white-space:nowrap;color:${p.rag==='Red'?'#C00000':p.rag==='Amber'?'#E36C09':p.rag==='Green'?'#1F8A3B':'#595959'};font-weight:bold;">${p.rag||'—'}</td>
        <td style="${TD_}line-height:1.5;">${p.flag_notes||'<span style="color:#7F7F7F;font-style:italic;">—</span>'}</td>
      </tr>`).join('')}</table>`:''
    const flaggedHtml=(flagged.length||flaggedProj.length)?`<div style="${H2}">Flagged for Discussion</div>
      ${flaggedProjTable}
      ${flagged.length&&flaggedProj.length?`<div style="font-size:13px;font-weight:bold;color:#595959;margin:4px 0 3px;">Items (${flagged.length})</div>`:''}`+(flagged.length?`
      <table cellspacing="0" style="border-collapse:collapse;width:100%;table-layout:fixed;">
      <colgroup><col style="width:88px;"/><col style="width:220px;"/><col style="width:150px;"/><col style="width:36px;"/><col style="width:350px;"/></colgroup>
      <tr><th style="${TH_}">Jira</th><th style="${TH_}">Item</th><th style="${TH_}">Initiative</th><th style="${TH_}">Pri</th><th style="${TH_}">Discussion Notes</th></tr>
      ${flagged.map((i:any)=>`<tr>
        <td style="${TD_}white-space:nowrap;">${hs(jiraKeyOf(i)||'')}</td>
        <td style="${TD_}font-weight:bold;">${i.name}</td>
        <td style="${TD_}">${i.parent_project||'<span style="color:#7F7F7F;">—</span>'}</td>
        <td style="${TD_}white-space:nowrap;">${priTxt(i.priority)}</td>
        <td style="${TD_}line-height:1.5;">${i.notes||'<span style="color:#7F7F7F;font-style:italic;">No discussion notes yet.</span>'}</td>
      </tr>`).join('')}</table>`:''):''

    const projBlock=(p:any,tag?:string)=>{
      const d=drafts[p.id]||{}
      const fresh=(d.update||'').trim()
      const prev=!fresh&&last[p.id]?.update_text?last[p.id]:null
      const upd=fresh||(prev?.update_text||'')
      const prevTag=prev?`<span style="font-size:11px;color:#7F7F7F;font-style:italic;">(no change since ${hs(new Date(prev.created_at).toLocaleDateString('default',{month:'short',day:'numeric'}))}) </span>`:''
      const blk=(d.blockers||'').trim()
      const pItems=items.filter((i:any)=>i.parent_project===p.name&&i.start_date&&i.end_date&&!ITEM_TERMINAL.includes(i.status))
        .sort((a:any,b:any)=>(a.end_date<b.end_date?-1:a.end_date>b.end_date?1:0))
      const pUncommitted=items.filter((i:any)=>i.parent_project===p.name&&!(i.start_date&&i.end_date)&&!/done|will not/i.test(i.status||''))
        .sort((a:any,b:any)=>((PRIORITY_ORDER[a.priority]??4)-(PRIORITY_ORDER[b.priority]??4))||((a.committed_priority??999)-(b.committed_priority??999)))
      const timeline=p.ongoing?`${p.start_date?hs(fmtD(p.start_date))+' – ':''}Ongoing ∞`:(p.start_date&&p.end_date?`${hs(fmtD(p.start_date))} – ${hs(fmtD(p.end_date))}`:'')
      return `<div style="margin:0 0 18px;">
        <div style="font-size:14px;font-weight:bold;color:#1F1F1F;border-bottom:1px solid #D9D9D9;padding-bottom:3px;margin-bottom:5px;">${p.name}${tag?` <span style="font-size:11px;font-weight:bold;color:#7F7F7F;">[${tag}]</span>`:''} <span style="font-size:12px;font-weight:normal;color:#595959;">— ${ragTxt(p.rag)}${p.status?` | ${p.status}`:''}${timeline?` | ${timeline}`:''}</span></div>
        ${upd?`<div style="font-size:13px;color:#222222;line-height:1.55;">${prevTag}${upd}</div>`:`<div style="font-size:13px;color:#7F7F7F;font-style:italic;">No update provided this period.</div>`}
        ${blk?`<div style="font-size:13px;color:#222222;line-height:1.5;margin-top:4px;"><b style="color:#C0392B;">Risks / Blockers:</b> ${blk}</div>`:''}
        ${(()=>{
          const sTbl=(rows:any[])=>`<table cellspacing="0" style="border-collapse:collapse;width:100%;table-layout:fixed;margin-top:2px;">
            <colgroup><col style="width:88px;"/><col style="width:360px;"/><col style="width:36px;"/><col style="width:150px;"/><col style="width:72px;"/></colgroup>
            <tr><th style="${TH_}">Jira</th><th style="${TH_}">Item</th><th style="${TH_}">Pri</th><th style="${TH_}">Status</th><th style="${TH_}">Target</th></tr>
            ${rows.map((i:any)=>`<tr>
              <td style="${TD_}white-space:nowrap;overflow:hidden;">${hs(jiraKeyOf(i)||'')}</td>
              <td style="${TD_}overflow:hidden;word-wrap:break-word;"><b>${i.name}</b>${i.vendor_delivery_date?`<div style="font-size:11px;color:#8A6D1F;">Vendor deliverable: ${hs(fmtD(i.vendor_delivery_date))}</div>`:''}</td>
              <td style="${TD_}white-space:nowrap;">${priTxt(i.priority)}</td>
              <td style="${TD_}overflow:hidden;">${hs(i.status)}</td>
              <td style="${TD_}white-space:nowrap;font-weight:bold;">${i.start_date&&i.end_date?hs(fmtD(i.end_date)):'<span style="color:#7F7F7F;font-weight:normal;">—</span>'}</td>
            </tr>`).join('')}</table>`
          return `${pItems.length?`<div style="font-size:12px;font-weight:bold;color:#595959;margin:8px 0 3px;">Committed (${pItems.length})</div>${sTbl(pItems)}`:''}
          ${pUncommitted.length?`<div style="font-size:12px;font-weight:bold;color:#595959;margin:8px 0 3px;">Not Committed (${pUncommitted.length})</div>${sTbl(pUncommitted)}`:''}`
        })()}
      </div>`
    }
    // Completed this year — project name + completion date (end of timeline)
    const yr=new Date().getFullYear()
    const closedRecent=projects.filter((p:any)=>(p.status==='Complete'||p.status==='Done')&&p.end_date&&new Date(p.end_date+'T12:00:00').getFullYear()===yr)
      .sort((a:any,b:any)=>a.end_date<b.end_date?1:-1)
    const closedHtml=closedRecent.length?`<div style="${H2}">Completed Initiatives — ${yr} (${closedRecent.length})</div>
      <table cellspacing="0" style="border-collapse:collapse;width:100%;table-layout:fixed;">
      <colgroup><col style="width:560px;"/><col style="width:120px;"/></colgroup>
      <tr><th style="${TH_}">Initiative</th><th style="${TH_}">Completed</th></tr>
      ${closedRecent.map((p:any)=>`<tr>
        <td style="${TD_}overflow:hidden;"><b>${p.name}</b></td>
        <td style="${TD_}white-space:nowrap;font-weight:bold;">${hs(fmtD(p.end_date))}</td>
      </tr>`).join('')}</table>`:''
    const milestonesHtml=upcoming.length?`<div style="${H2}">Milestones (${upcoming.length})</div>
      <table cellspacing="0" style="border-collapse:collapse;width:100%;table-layout:fixed;">
      <colgroup><col style="width:70px;"/><col style="width:220px;"/><col style="width:560px;"/></colgroup>
      <tr><th style="${TH_}">Date</th><th style="${TH_}">Initiative</th><th style="${TH_}">Milestone</th></tr>
      ${upcoming.map(m=>{
        const pr=projects.find(p=>p.id===m.project_id)
        return `<tr><td style="${TD_}white-space:nowrap;">${hs(fmtD(m.date))}</td><td style="${TD_}">${pr?.name||''}</td><td style="${TD_}">${m.name}</td></tr>`
      }).join('')}</table>`:''
    const html=`<div style="font-family:Calibri,'Segoe UI',Arial,sans-serif;max-width:900px;color:#222222;">
      <div style="font-size:22px;font-weight:bold;color:#1F1F1F;">Retail Technology — Program Update</div>
      <div style="font-size:13px;color:#595959;margin-bottom:12px;">${today}</div>
      <div style="font-size:13px;color:#222222;margin-bottom:4px;"><b>${selected.length} active initiative${selected.length!==1?'s':''}:</b> <span style="color:#217346;font-weight:bold;">${g} Green</span>, <span style="color:#B8860B;font-weight:bold;">${a} Amber</span>, <span style="color:#C0392B;font-weight:bold;">${r} Red</span></div>
      ${p12Html}
      ${roadmapHtml}
      ${milestonesHtml}
      ${(()=>{
        const onRoadmap=selected.filter(p=>(p.start_date&&p.end_date)||(p.ongoing&&p.start_date))
        const backlogP=selected.filter(p=>!((p.start_date&&p.end_date)||(p.ongoing&&p.start_date)))
        return `${onRoadmap.length?`<div style="${H2}">Initiative Updates — On Roadmap</div>${onRoadmap.map(p=>projBlock(p)).join('')}`:''}
        ${backlogP.length?`<div style="${H2}">Initiative Updates — Backlog</div>${backlogP.map(p=>projBlock(p,'BACKLOG')).join('')}`:''}`
      })()}
      ${flaggedHtml}
      ${top10Html}
      ${closedHtml}
    </div>`
    setPreviewHtml(html)
    setSaving(false)
  }

  async function copyRich(){
    try{
      const blob=new Blob([previewHtml||''],{type:'text/html'})
      const txt=new Blob([(previewHtml||'').replace(/<[^>]+>/g,' ')],{type:'text/plain'})
      await (navigator.clipboard as any).write([new (window as any).ClipboardItem({'text/html':blob,'text/plain':txt})])
      setCopied(true);setTimeout(()=>setCopied(false),2000)
    }catch{alert('Copy failed — use Download instead')}
  }
  function download(){
    const a=document.createElement('a')
    a.href=URL.createObjectURL(new Blob([previewHtml||''],{type:'text/html'}))
    a.download=`program-update-${new Date().toISOString().slice(0,10)}.html`
    a.click()
  }

  return(
    <div style={{position:'fixed',inset:0,background:'rgba(0,0,0,0.65)',zIndex:300,display:'flex',alignItems:'center',justifyContent:'center'}}>
      <div style={{background:'#162436',border:'1px solid #243447',borderRadius:12,width:920,maxWidth:'96vw',maxHeight:'88vh',display:'flex',flexDirection:'column' as const}}>
        <div style={{display:'flex',alignItems:'center',padding:'14px 20px',borderBottom:'1px solid #243447'}}>
          <span style={{fontSize:15,fontWeight:800}}>{previewHtml?'Update Preview':'Compose Stakeholder Update'}</span>
          <button onClick={onClose} style={{marginLeft:'auto',background:'none',border:'none',color:'#7A8FA6',fontSize:18,cursor:'pointer'}}>✕</button>
        </div>
        {!previewHtml?(
          <>
          <div style={{overflowY:'auto',padding:'14px 20px',flex:1}}>
            {active.map(p=>(
              <div key={p.id} style={{borderTop:'1px solid #243447',borderRight:'1px solid #243447',borderBottom:'1px solid #243447',borderLeft:`4px solid ${p.color||'#3A4A5E'}`,borderRadius:8,padding:'10px 14px',marginBottom:10,opacity:sel.has(p.id)?1:0.45}}>
                <label style={{display:'flex',alignItems:'center',gap:10,cursor:'pointer'}}>
                  <input type="checkbox" checked={sel.has(p.id)} onChange={()=>toggle(p.id)}/>
                  <span style={{fontSize:13,fontWeight:700}}>{p.name}</span>
                  <span style={{fontSize:11,color:p.rag==='Green'?'#27AE60':p.rag==='Amber'?'#E8B95A':p.rag==='Red'?'#E74C3C':'#7A8FA6',fontWeight:700}}>{p.rag}</span>
                  <span style={{fontSize:11,color:'#7A8FA6'}}>{p.status}</span>
                </label>
                {sel.has(p.id)&&(
                  <div style={{marginTop:8}}>
                    {last[p.id]&&<div style={{fontSize:11,color:'#7A8FA6',fontStyle:'italic',marginBottom:6}}>Last update ({new Date(last[p.id].created_at).toLocaleDateString()}): {last[p.id].update_text}</div>}
                    <textarea placeholder="This period's update..." value={drafts[p.id]?.update||''} onChange={e=>setDraft(p.id,'update',e.target.value)} rows={2}
                      style={{width:'100%',boxSizing:'border-box' as const,background:'#0D1B2A',border:'1px solid #243447',borderRadius:6,color:'#F4F6F8',fontSize:12,padding:8,resize:'vertical' as const,fontFamily:'inherit',marginBottom:6}}/>
                    <textarea placeholder="Risks / Blockers (optional)..." value={drafts[p.id]?.blockers||''} onChange={e=>setDraft(p.id,'blockers',e.target.value)} rows={1}
                      style={{width:'100%',boxSizing:'border-box' as const,background:'#0D1B2A',border:'1px solid rgba(231,76,60,0.35)',borderRadius:6,color:'#F4F6F8',fontSize:12,padding:8,resize:'vertical' as const,fontFamily:'inherit'}}/>
                  </div>
                )}
              </div>
            ))}
          </div>
          <div style={{padding:'12px 20px',borderTop:'1px solid #243447',display:'flex',justifyContent:'flex-end',gap:10}}>
            <button onClick={onClose} style={{background:'none',border:'1px solid #243447',borderRadius:6,color:'#7A8FA6',fontSize:12,padding:'8px 16px',cursor:'pointer'}}>Cancel</button>
            <button onClick={generate} disabled={saving||sel.size===0} style={{background:'#C8973A',border:'none',borderRadius:6,color:'#0D1B2A',fontSize:12,fontWeight:700,padding:'8px 18px',cursor:'pointer',opacity:saving||sel.size===0?0.6:1}}>{saving?'Generating...':`Generate (${sel.size})`}</button>
          </div>
          </>
        ):(
          <>
          <div style={{overflowY:'auto',flex:1,background:'#ffffff',margin:'14px 20px',borderRadius:8,padding:20}} dangerouslySetInnerHTML={{__html:previewHtml}}/>
          <div style={{padding:'12px 20px',borderTop:'1px solid #243447',display:'flex',justifyContent:'flex-end',gap:10}}>
            <button onClick={()=>setPreviewHtml(null)} style={{background:'none',border:'1px solid #243447',borderRadius:6,color:'#7A8FA6',fontSize:12,padding:'8px 16px',cursor:'pointer'}}>← Back</button>
            <button onClick={download} style={{background:'none',border:'1px solid #243447',borderRadius:6,color:'#7A8FA6',fontSize:12,padding:'8px 16px',cursor:'pointer'}}>Download .html</button>
            <button onClick={copyRich} style={{background:'#27AE60',border:'none',borderRadius:6,color:'#fff',fontSize:12,fontWeight:700,padding:'8px 18px',cursor:'pointer'}}>{copied?'✓ Copied!':'Copy for Outlook'}</button>
          </div>
          </>
        )}
      </div>
    </div>
  )
}

function Stakeholder({items,projects,milestones,setItems,setProjects}:{items:any[],projects:any[],milestones:any[],setItems:any,setProjects:any}) {
  const [composing,setComposing]=useState(false)
  // Toggle the stakeholder audience on an item or initiative, keeping any dev flag
  async function toggleStk(x:any,table:'items'|'projects'){
    const aud=x.flagged?(x.flag_audience||'both'):null
    const on=aud==='stakeholder'||aud==='both'
    const next=on?(aud==='both'?{flagged:true,flag_audience:'dev'}:{flagged:false,flag_audience:null})
      :(aud==='dev'?{flagged:true,flag_audience:'both'}:{flagged:true,flag_audience:'stakeholder'})
    const set=table==='items'?setItems:setProjects
    set((prev:any[])=>prev.map(r=>r.id===x.id?{...r,...next}:r))
    const{error}=await supabase.from(table).update(next).eq('id',x.id)
    if(error){set((prev:any[])=>prev.map(r=>r.id===x.id?{...r,flagged:x.flagged,flag_audience:x.flag_audience}:r));alert('Failed to save flag: '+error.message)}
  }
  const flagBtn=(x:any,table:'items'|'projects',size=16)=>(
    <button onClick={()=>toggleStk(x,table)} title={flagStk(x)?'Flagged for stakeholders: click to unflag':'Flag for stakeholder discussion'}
      style={{background:'none',border:'none',cursor:'pointer',fontSize:size,opacity:flagStk(x)?1:0.25}}>🚩</button>)
  const fmtShort=(d?:string)=>d?new Date(d+'T12:00:00').toLocaleDateString('default',{month:'short',day:'numeric',year:'numeric'}):''
  const span=(p:any)=>p.ongoing?(p.start_date?`${fmtShort(p.start_date)} → ongoing`:'Ongoing'):(p.start_date&&p.end_date?`${fmtShort(p.start_date)} → ${fmtShort(p.end_date)}`:p.end_date?`Due ${fmtShort(p.end_date)}`:'No dates')
  const activeProjects=projects.filter(p=>!isClosed(p))
  const p1=items.filter(i=>i.priority==='P1'&&!ITEM_TERMINAL.includes(i.status))
  const p2=items.filter(i=>i.priority==='P2'&&!ITEM_TERMINAL.includes(i.status))
  const bl=items.filter(i=>i.priority!=='P1'&&i.priority!=='P2'&&!ITEM_TERMINAL.includes(i.status)&&!(i.start_date&&i.end_date))
    .sort((a,b)=>(a.committed_priority??a.sort_order??999)-(b.committed_priority??b.sort_order??999)).slice(0,10)
  const disc=items.filter(flagStk)
  const redProjects=projects.filter(p=>p.rag==='Red'&&!isClosed(p))
  const amberProjects=projects.filter(p=>p.rag==='Amber'&&!isClosed(p))
  return(
    <div style={{maxWidth:960,margin:'0 auto',padding:'24px 20px',overflowY:'auto',height:'100%',boxSizing:'border-box' as const}}>
      <div style={{marginBottom:24}}>
        <div style={{display:'flex',alignItems:'center'}}>
          <div style={{fontSize:22,fontWeight:700,color:'#F4F6F8',marginBottom:4}}>Retail Technology — Program Status</div>
          <button onClick={()=>setComposing(true)} style={{marginLeft:'auto',background:'#C8973A',border:'none',borderRadius:6,color:'#0D1B2A',fontSize:12,fontWeight:700,padding:'8px 16px',cursor:'pointer'}}>✉ Compose Update</button>
        </div>
        <div style={{fontSize:13,color:'#7A8FA6'}}>Flag items and initiatives for stakeholder discussion</div>
        {composing&&<ComposeUpdate projects={projects} milestones={milestones} items={items} onClose={()=>setComposing(false)}/>}
      </div>

      {/* Stats */}
      <div style={{display:'grid',gridTemplateColumns:'repeat(4,1fr)',gap:12,marginBottom:24}}>
        {([['P1 Active',p1.length,'#C00000'],['P2 Active',p2.length,'#D4820A'],['Active Initiatives',activeProjects.length,'#2E86AB'],['For Discussion',disc.length,'#C8973A']] as [string,number,string][]).map(([label,val,color])=>(
          <div key={label} style={{background:'#162436',border:'1px solid #243447',borderRadius:10,padding:'16px 20px'}}>
            <div style={{fontSize:28,fontWeight:700,color,lineHeight:1}}>{val}</div>
            <div style={{fontSize:12,color:'#7A8FA6',marginTop:4}}>{label}</div>
          </div>
        ))}
      </div>

      {/* Project RAG summary */}
      {(redProjects.length>0||amberProjects.length>0)&&(
        <div style={{marginBottom:20}}>
          <div style={{fontSize:13,fontWeight:700,color:'#7A8FA6',letterSpacing:1,marginBottom:10}}>INITIATIVE HEALTH</div>
          {[...redProjects,...amberProjects].map(project=>{
            const ragColor=RAG_COLORS[project.rag]
            const pclr=pc(project.priority)
            return(
              <div key={project.id} style={{background:`${ragColor}11`,borderTop:`1px solid ${ragColor}33`,borderRight:`1px solid ${ragColor}33`,borderBottom:`1px solid ${ragColor}33`,borderLeft:`4px solid ${ragColor}`,borderRadius:8,padding:'12px 16px',marginBottom:8,display:'flex',alignItems:'center',gap:12}}>
                <span style={{fontSize:16}}>{project.rag==='Red'?'🔴':'🟡'}</span>
                <span style={{background:pclr.bg,color:'#fff',padding:'2px 8px',borderRadius:4,fontSize:11,fontWeight:700}}>{project.priority}</span>
                <div style={{flex:1}}>
                  <div style={{fontSize:13,fontWeight:600,color:'#F4F6F8'}}>{project.name}</div>
                  <div style={{fontSize:11,color:'#7A8FA6'}}>{project.status} · {teamShort(project.team)||'—'} · {span(project)}</div>
                </div>
                <span style={{fontSize:11,color:ragColor,fontWeight:700}}>{project.rag}</span>
                {flagBtn(project,'projects')}
              </div>
            )
          })}
        </div>
      )}

      {/* P1/P2 items */}
      {[...p1,...p2].map(item=>(
        <div key={item.id} style={{background:item.priority==='P1'?'#2D1515':'#2D1E0A',border:`1px solid ${(item.priority==='P1'?'#C00000':'#D4820A')}44`,borderRadius:8,padding:'12px 16px',marginBottom:8,display:'flex',alignItems:'center',gap:12}}>
          <span style={{background:pc(item.priority).bg,color:'#fff',padding:'2px 8px',borderRadius:4,fontSize:11,fontWeight:700}}>{item.priority}</span>
          <div style={{flex:1}}><div style={{fontSize:13,fontWeight:600,color:'#F4F6F8'}}>{rt(item.request_type)} {item.name}</div><div style={{fontSize:11,color:'#7A8FA6',display:'flex',alignItems:'center',gap:6}}><JiraChip kind="item" x={item} size={10}/>{[item.parent_project,item.swimlane,item.status].filter(Boolean).join(' · ')}</div></div>
          {flagBtn(item,'items',18)}
        </div>
      ))}

      <div style={{fontSize:13,fontWeight:700,color:'#7A8FA6',letterSpacing:1,marginBottom:10,marginTop:20}}>TOP PRIORITY BACKLOG</div>
      {bl.map((item,idx)=>(
        <div key={item.id} style={{background:'#162436',border:'1px solid #243447',borderRadius:8,padding:'10px 16px',marginBottom:6,display:'flex',alignItems:'center',gap:12}}>
          <span style={{fontSize:11,color:'#7A8FA6',width:20,textAlign:'center' as const}}>{idx+1}</span>
          <span style={{background:pc(item.priority).bg,color:'#fff',padding:'2px 8px',borderRadius:4,fontSize:11,fontWeight:700}}>{item.priority}</span>
          <div style={{flex:1}}><div style={{fontSize:13,color:'#F4F6F8'}}>{item.name}</div><div style={{fontSize:11,color:'#7A8FA6',display:'flex',alignItems:'center',gap:6}}><JiraChip kind="item" x={item} size={10}/>{[item.parent_project,item.swimlane,teamShort(item.team)].filter(Boolean).join(' · ')}</div></div>
          <span style={{fontSize:11,color:sc(item.status)}}>{item.status}</span>
          {flagBtn(item,'items')}
        </div>
      ))}

      {(disc.length>0||projects.some((p:any)=>flagStk(p)&&!PROJECT_TERMINAL.includes(p.status)))&&(
        <>
          {(()=>{
            const fp=projects.filter((p:any)=>flagStk(p)&&!PROJECT_TERMINAL.includes(p.status))
            if(!fp.length)return null
            return(
              <>
              <div style={{fontSize:13,fontWeight:700,color:'#C8973A',letterSpacing:1,marginBottom:10,marginTop:20}}>◈ FLAGGED INITIATIVES</div>
              {fp.map((p:any)=>(
                <div key={p.id} style={{background:'#162436',border:'1px solid rgba(200,151,58,0.35)',borderRadius:8,padding:'10px 16px',marginBottom:6,display:'flex',alignItems:'flex-start',gap:12}}>
                  <span style={{width:10,height:10,borderRadius:2,background:p.color||'#3A4A5E',marginTop:3,flexShrink:0}}/>
                  <div style={{flex:1}}>
                    <div style={{fontSize:13,color:'#F4F6F8',fontWeight:700}}>{p.name} <span style={{fontSize:11,fontWeight:400,color:'#7A8FA6'}}>· {p.status} · {p.rag||'—'}</span></div>
                    {p.flag_notes&&<div style={{fontSize:11,color:'#C8C8D4',marginTop:3,whiteSpace:'pre-wrap' as const,lineHeight:1.5}}>{p.flag_notes}</div>}
                  </div>
                  {flagBtn(p,'projects',14)}
                </div>
              ))}
              </>
            )
          })()}
          {disc.length>0&&<div style={{fontSize:13,fontWeight:700,color:'#C8973A',letterSpacing:1,marginBottom:10,marginTop:20}}>🚩 FLAGGED FOR DISCUSSION</div>}
          {disc.map(item=>(
            <div key={item.id} style={{background:'rgba(200,151,58,0.1)',border:'1px solid rgba(200,151,58,0.3)',borderRadius:8,padding:'10px 16px',marginBottom:6,display:'flex',alignItems:'flex-start',gap:12}}>
              <div style={{flex:1}}>
                <div style={{fontSize:13,color:'#F4F6F8'}}>{item.name}</div>
                <div style={{fontSize:11,color:'#7A8FA6',display:'flex',alignItems:'center',gap:6}}><JiraChip kind="item" x={item} size={10}/>{[item.priority,item.parent_project].filter(Boolean).join(' · ')}</div>
                {item.notes&&<div style={{fontSize:11,color:'#C8C8D4',marginTop:3,whiteSpace:'pre-wrap' as const,lineHeight:1.5}}>{item.notes}</div>}
              </div>
              {flagBtn(item,'items',14)}
            </div>
          ))}
        </>
      )}
    </div>
  )
}

// ── MAIN APP ──────────────────────────────────────────────────────────────
// ── DESK — daily notes & planning ─────────────────────────────────────────
// Section syntax: a plain line ending with ':' is a section header.
// A header ending with ': ↻' is marked to carry the whole section to the next day.
const isDeskHeader=(l:string)=>{const t=l.trim();return t.length>1&&!t.startsWith('[ ]')&&!t.startsWith('[x]')&&/:\s*↻?$/.test(t)}
const isCarriedHeader=(l:string)=>/:\s*↻$/.test(l.trim())
// Sub-section: header with a numbered/bulleted prefix (1) 2. -) or leading indentation
const isSubHeader=(l:string)=>isDeskHeader(l)&&(/^\s+\S/.test(l)||/^(\d+[).]|[-•])\s*/.test(l.trim()))
// Days since a breadcrumb date like 'Jul 8' (year-wrap tolerant)
function crumbAge(dateStr:string){
  const d=new Date(`${dateStr} ${new Date().getFullYear()}`)
  if(isNaN(+d))return 0
  if(+d>Date.now()+86400000)d.setFullYear(d.getFullYear()-1)
  return Math.floor((Date.now()-+d)/86400000)
}

function Desk({items,setItems,projects,setProjects,milestones,setMilestones,tasks,setTasks,ccrs,setCcrs,ccrItems,setCcrItems,space,openAssistant,epics=[]}:{epics?:any[],items:any[],setItems:any,projects:any[],setProjects:any,milestones:any[],setMilestones:any,tasks:any[],setTasks:any,ccrs:any[],setCcrs:any,ccrItems:any[],setCcrItems:any,space:string,openAssistant?:any}) {
  const [asstText,setAsstText]=useState('')
  const [deskSpace,setDeskSpace]=useState(space) // work | home | both — Desk is the one place worlds can meet
  const homeOK=canHome(useMe())
  const deskSpaces=(homeOK?[['work','🏢'],['home','🏠'],['both','⊕']]:[['work','🏢']]) as [string,string][]
  useEffect(()=>{setDeskSpace(space)},[space])
  const inDeskSpace=(x:any)=>deskSpace==='both'?true:spaceOf(x)===deskSpace
  const homeTag=(x:any)=>deskSpace==='both'&&spaceOf(x)==='home'
  // ── CCRs — change requests: To Create → Opened (gets corporate #) → Closed
  const [ccrOpen,setCcrOpen]=useState(true)
  const [showClosedCcrs,setShowClosedCcrs]=useState(false)
  const [ccrExpand,setCcrExpand]=useState<any>({})
  const [ncTitle,setNcTitle]=useState('');const [ncProj,setNcProj]=useState('');const [ncDate,setNcDate]=useState('')
  const [ccrNumEdit,setCcrNumEdit]=useState<any>({})
  const [copiedCcr,setCopiedCcr]=useState<any>(null)
  async function addCcr(){
    if(!ncTitle.trim())return
    const{data,error}=await supabase.from('ccrs').insert({title:ncTitle.trim(),project_id:ncProj||null,target_date:ncDate||null,status:'To Create'}).select().single()
    if(error){alert('Failed to add CCR: '+error.message);return}
    if(data){setCcrs((prev:any[])=>[...prev,data]);setNcTitle('');setNcProj('');setNcDate('')}
    else{const{data:all}=await supabase.from('ccrs').select('*').order('created_at',{ascending:true});if(all)setCcrs(all)}
  }
  async function setCcrField(c:any,fields:any){
    setCcrs((prev:any[])=>prev.map(x=>x.id===c.id?{...x,...fields}:x))
    const{error}=await supabase.from('ccrs').update(fields).eq('id',c.id)
    if(error)alert('Failed to update CCR: '+error.message)
  }
  async function deleteCcr(c:any){
    if(!confirm(`Delete CCR "${c.title}"?`))return
    setCcrs((prev:any[])=>prev.filter(x=>x.id!==c.id))
    await supabase.from('ccrs').delete().eq('id',c.id)
  }
  async function addItemToCcr(ccrId:any,itemId:any){
    if(!itemId)return
    if(ccrItems.some(l=>l.ccr_id===ccrId&&l.item_id===itemId))return
    setCcrItems((prev:any[])=>[...prev,{ccr_id:ccrId,item_id:itemId}])
    const{error}=await supabase.from('ccr_items').insert({ccr_id:ccrId,item_id:itemId})
    if(error){setCcrItems((prev:any[])=>prev.filter(l=>!(l.ccr_id===ccrId&&l.item_id===itemId)));alert('Failed to link item: '+error.message)}
  }
  async function closeCcrWithItems(c:any){
    const linked=ccrItems.filter(l=>l.ccr_id===c.id).map(l=>items.find(x=>x.id===l.item_id)).filter(Boolean)
    const open=linked.filter((x:any)=>!ITEM_TERMINAL.includes(x.status))
    await setCcrField(c,{status:'Closed'})
    if(open.length){
      const yes=confirm(`CCR "${c.title}" closed. Mark its ${open.length} open item${open.length!==1?'s':''} as Done?\n\nOK — items deployed with this change: mark them Done\nCancel — items did NOT ship: remove them from this CCR (they stay open and can join a future CCR)`)
      if(yes){
        let cur=[...items]
        for(const it of open as any[]){
          await applyItemStatus(cur,setItems,it.id,'Done')
          const active=cur.filter(i=>i.id!==it.id&&!ITEM_TERMINAL.includes(i.status)&&i.priority!=='P1'&&i.priority!=='P2')
            .sort((a,b)=>(a.committed_priority??a.sort_order??999)-(b.committed_priority??b.sort_order??999))
          const rank=new Map(active.map((i,idx)=>[i.id,idx]))
          cur=cur.map(i=>i.id===it.id?{...i,status:'Done',committed_priority:null}:rank.has(i.id)?{...i,committed_priority:rank.get(i.id)!}:i)
        }
      }else{
        // Unshipped items don't belong in a closed change — detach so the record is honest and they're free for the next CCR
        const openIds=new Set((open as any[]).map((x:any)=>x.id))
        setCcrItems((prev:any[])=>prev.filter(l=>!(l.ccr_id===c.id&&openIds.has(l.item_id))))
        const{error}=await supabase.from('ccr_items').delete().eq('ccr_id',c.id).in('item_id',[...openIds])
        if(error)alert('CCR closed, but detaching the open items failed: '+error.message)
      }
    }
  }
  async function removeItemFromCcr(ccrId:any,itemId:any){
    setCcrItems((prev:any[])=>prev.filter(l=>!(l.ccr_id===ccrId&&l.item_id===itemId)))
    await supabase.from('ccr_items').delete().eq('ccr_id',ccrId).eq('item_id',itemId)
  }
  async function unflagDev(item:any){
    // dev-only flag clears; a 'both' flag downgrades to stakeholder-only
    const next=(item.flag_audience==='both')?{flagged:true,flag_audience:'stakeholder'}:{flagged:false,flag_audience:null}
    setItems((prev:any[])=>prev.map(i=>i.id===item.id?{...i,...next}:i))
    await supabase.from('items').update(next).eq('id',item.id)
  }
  async function unflagStk(item:any){
    const next=(item.flag_audience==='both')?{flagged:true,flag_audience:'dev'}:{flagged:false,flag_audience:null}
    setItems((prev:any[])=>prev.map(i=>i.id===item.id?{...i,...next}:i))
    await supabase.from('items').update(next).eq('id',item.id)
  }
  const [devOpen,setDevOpen]=useState(true)
  const [stkOpen,setStkOpen]=useState(true)
  const [railOpen,setRailOpen]=useState<any>({due:true,ms:true,vend:true,proj:true})
  const railToggle=(k:string)=>setRailOpen((o:any)=>({...o,[k]:!o[k]}))
  const RailHead=({k,children}:{k:string,children:any})=>(
    <button onClick={()=>railToggle(k)} style={{background:'none',border:'none',padding:0,cursor:'pointer',width:'100%',display:'flex',alignItems:'center',gap:6,...railTitle as any,marginBottom:railOpen[k]?8:0}}>
      <span style={{fontSize:9}}>{railOpen[k]?'▾':'▸'}</span>{children}
    </button>
  )
  const [noteEditId,setNoteEditId]=useState<any>(null)
  const [noteDraft,setNoteDraft]=useState('')
  const [projView,setProjView]=useState<any>(null)
  const [msName,setMsName]=useState('')
  const [msDate,setMsDate]=useState('')
  const [msEditId,setMsEditId]=useState<any>(null)
  const [msEdit,setMsEdit]=useState<any>({name:'',date:'',type:'Milestone'})
  async function saveMsEdit(){
    if(!msEditId||!msEdit.name.trim()||!msEdit.date)return
    const upd={name:msEdit.name.trim(),date:msEdit.date,type:msEdit.type}
    setMilestones((prev:any[])=>prev.map(m=>m.id===msEditId?{...m,...upd}:m))
    setMsEditId(null)
    const{error}=await supabase.from('milestones').update(upd).eq('id',msEditId)
    if(error)alert('Failed to save milestone: '+error.message)
  }
  const [tasksOpen,setTasksOpen]=useState(true)
  const [showDoneTasks,setShowDoneTasks]=useState(false)
  const [editTaskId,setEditTaskId]=useState<any>(null)
  async function saveTaskDate(t:any,newDate:string){
    const upd={due_date:newDate||null}
    setTasks((prev:any[])=>prev.map(x=>x.id===t.id?{...x,...upd}:x))
    setEditTaskId(null)
    await supabase.from('tasks').update(upd).eq('id',t.id)
  }
  const [ntProj,setNtProj]=useState('')
  const [ntSpace,setNtSpace]=useState('work')
  const [ntTitle,setNtTitle]=useState('')
  const [ntDate,setNtDate]=useState('')
  const [mvTitle,setMvTitle]=useState('')
  const [mvDate,setMvDate]=useState('')
  async function updateProj(fields:any){
    if(!projView)return
    const wasTerminal=PROJECT_TERMINAL.includes(projView.status)
    setProjects((prev:any[])=>prev.map(p=>p.id===projView.id?{...p,...fields}:p))
    setProjView((p:any)=>({...p,...fields}))
    const{error}=await supabase.from('projects').update(fields).eq('id',projView.id)
    if(error){alert('Failed to update initiative: '+error.message);return}
    // Terminal transition: offer to close the project's open items (same flow as the Projects tab)
    if(fields.status&&PROJECT_TERMINAL.includes(fields.status)&&!wasTerminal){
      const open=items.filter(i=>i.parent_project===projView.name&&!ITEM_TERMINAL.includes(i.status))
      if(open.length){
        const home=spaceOf(projView)==='home'
        const itemStatus=(fields.status==='Cancelled'||fields.status==='Killed')?(home?"Won't Do":'Killed'):'Done'
        const yes=confirm(`"${projView.name}" is now ${fields.status}. Also mark its ${open.length} open item${open.length!==1?'s':''} as ${itemStatus}?\n\nOK — close the items (they move to the Done tab)\nCancel — leave them in the backlog`)
        if(yes)await closeItemsForProject(items,setItems,projView.name,itemStatus)
      }
    }
  }
  const [mcId,setMcId]=useState<any>(null)
  const [mcStart,setMcStart]=useState('')
  const [mcEnd,setMcEnd]=useState('')
  const [qiName,setQiName]=useState('')
  const [qiPri,setQiPri]=useState('P3')
  const [qiType,setQiType]=useState('Enhancement')
  async function submitQuickItem(){
    if(!qiName.trim()||!projView)return
    const iid=nextItemId(items)
    const{data,error}=await supabase.from('items').insert({
      item_id:iid,name:qiName.trim(),description:'',priority:qiPri,request_type:qiType,
      swimlane:'POS',team:projView.team||'Consumer Experience',effort:'M',status:firstStatus(spaceOf(projView)),
      region:'',vendor:'Deckers',parent_project:projView.name,flagged:false,sort_order:items.length,space:spaceOf(projView),
    }).select().single()
    if(error){alert('Failed to add item: '+error.message);return}
    if(data){setItems((prev:any[])=>[...prev,data]);setQiName('');setQiPri('P3');setQiType('Enhancement')}
  }
  async function submitModalTask(){
    if(!mvTitle.trim()||!projView)return
    const ok=await addProjectTask(setTasks,projView.id,mvTitle,mvDate||null,spaceOf(projView))
    if(ok){setMvTitle('');setMvDate('')}
  }
  async function submitTask(){
    if(!ntTitle.trim())return
    const proj=ntProj?projects.find(p=>p.id===ntProj):null
    const tSpace=proj?spaceOf(proj):(deskSpace==='home'?'home':deskSpace==='work'?'work':ntSpace)
    const ok=await addProjectTask(setTasks,ntProj||null,ntTitle,ntDate||null,tSpace)
    if(ok){setNtTitle('');setNtDate('')}
  }
  const openTasks=[...tasks].filter(inDeskSpace).filter(t=>!t.done).sort((a,b)=>(a.due_date||'9999')<(b.due_date||'9999')?-1:1)
  const doneTasks=tasks.filter(inDeskSpace).filter(t=>t.done)
  async function toggleMs(m:any){
    const v=!m.completed
    setMilestones((prev:any[])=>prev.map(x=>x.id===m.id?{...x,completed:v}:x))
    await supabase.from('milestones').update({completed:v}).eq('id',m.id)
  }
  async function addMs(){
    if(!msName.trim()||!msDate||!projView) return
    const{data,error}=await supabase.from('milestones').insert({project_id:projView.id,name:msName.trim(),date:msDate,type:'milestone',completed:false,sort_order:milestones.filter(m=>m.project_id===projView.id).length,space:spaceOf(projView)}).select().single()
    if(error){alert('Failed to add milestone: '+error.message);return}
    if(data){setMilestones((prev:any[])=>[...prev,data]);setMsName('');setMsDate('')}
  }
  async function saveNote(item:any){
    setItems((prev:any[])=>prev.map(i=>i.id===item.id?{...i,notes:noteDraft}:i))
    setNoteEditId(null)
    await supabase.from('items').update({notes:noteDraft}).eq('id',item.id)
  }
  const [date,setDate]=useState(localISO(new Date()))
  const [pastDates,setPastDates]=useState<string[]>([])
  useEffect(()=>{
    supabase.from('daily_notes').select('note_date').order('note_date',{ascending:false}).limit(15)
      .then(({data}:any)=>{if(data)setPastDates(data.map((r:any)=>r.note_date))})
  },[date])
  const [noteId,setNoteId]=useState<any>(null)
  const [content,setContent]=useState('')
  const [bothNoteSpace,setBothNoteSpace]=useState('work')
  const noteSpace=deskSpace==='both'?bothNoteSpace:deskSpace
  const [raw,setRaw]=useState(false)
  const [noteView,setNoteView]=useState<'day'|'week'>('day')
  const [savedAt,setSavedAt]=useState<any>(null)
  const saveTimer=useRef<any>(null)
  const inputRefs=useRef<any>({})
  const pendingFocus=useRef<any>(null)

  useEffect(()=>{(async()=>{
    const{data}=await supabase.from('daily_notes').select('*').order('note_date',{ascending:false})
    const rows=data||[]
    const exact=rows.find((r:any)=>r.note_date===date&&spaceOf(r)===noteSpace)
    if(exact){setNoteId(exact.id);setContent(exact.content||'')}
    else{
      setNoteId(null)
      setContent('')
    }
    setSavedAt(null)
  })()},[date,noteSpace])

  useEffect(()=>{
    if(pendingFocus.current!=null){
      const{idx,caret}=pendingFocus.current
      const el=inputRefs.current[idx]
      if(el){el.focus();if(caret!=null)try{el.setSelectionRange(caret,caret)}catch{}}
      pendingFocus.current=null
    }
  },[content])

  function persist(next:string){
    setContent(next)
    clearTimeout(saveTimer.current)
    saveTimer.current=setTimeout(async()=>{
      if(noteId){
        const{error}=await supabase.from('daily_notes').update({content:next,updated_at:new Date().toISOString()}).eq('id',noteId)
        if(!error)setSavedAt(new Date())
      }else{
        const{data,error}=await supabase.from('daily_notes').insert({note_date:date,content:next,space:noteSpace}).select().single()
        if(error){if(!String(error.message).includes('duplicate'))alert('Save failed: '+error.message);return}
        if(data){setNoteId(data.id);setSavedAt(new Date())}
      }
    },700)
  }

  const lines=content.split('\n')
  const isTask=(l:string)=>l.trimStart().startsWith('[ ]')||l.trimStart().startsWith('[x]')
  const isBullet=(l:string)=>l.trimStart().startsWith('- ')&&!isTask(l)
  function setLine(idx:number,val:string){
    // typing "[]" or "[ ]" at the start of a plain line turns it into a task
    const v=val.replace(/^\[\]\s?/,'[ ] ')
    const ls=content.split('\n');ls[idx]=v;persist(ls.join('\n'))
  }
  function toggle(idx:number){
    const ls=content.split('\n');const l=ls[idx]
    ls[idx]=l.trimStart().startsWith('[ ]')?l.replace('[ ]','[x]'):l.replace('[x]','[ ]')
    persist(ls.join('\n'))
  }
  function onKey(e:any,idx:number){
    const ls=content.split('\n')
    if(e.key==='Enter'){
      e.preventDefault()
      const el=e.currentTarget
      const caret=el.selectionStart??el.value.length
      const before=el.value.slice(0,caret),after=el.value.slice(caret)
      const task=isTask(ls[idx])
      const bullet=isBullet(ls[idx])
      const prefix=task?'[ ] ':bullet?'- ':''
      ls[idx]=(task||bullet)?ls[idx].slice(0,ls[idx].length-el.value.length)+before:before
      ls.splice(idx+1,0,prefix+after)
      persist(ls.join('\n'))
      pendingFocus.current={idx:idx+1,caret:prefix.length}
    }
    if(e.key==='Backspace'&&e.currentTarget.value===''){
      e.preventDefault()
      if(isTask(ls[idx])||isBullet(ls[idx])){ls[idx]=''}  // first backspace: unwrap task/bullet to plain empty line
      else if(ls.length>1){ls.splice(idx,1);pendingFocus.current={idx:Math.max(0,idx-1),caret:null}}
      persist(ls.join('\n'))
    }
  }
  function shiftDate(days:number){const d=new Date(date+'T12:00:00');d.setDate(d.getDate()+days);setDate(localISO(d))}

  const now=new Date();now.setHours(0,0,0,0)
  const in14=+now+14*86400000, in7=+now+7*86400000
  const upMs=milestones.filter(inDeskSpace).filter(m=>!m.completed&&+new Date(m.date+'T12:00:00')<=in14).sort((a,b)=>a.date<b.date?-1:1) // overdue (any past date) through the next 14 days, earliest first
    .sort((a,b)=>a.date<b.date?-1:1)
  const flaggedDevL=items.filter(inDeskSpace).filter(flagDev)
  const flaggedStkL=items.filter(inDeskSpace).filter(flagStk)
  const vend=items.filter(inDeskSpace).filter(i=>i.vendor_delivery_date&&+new Date(i.vendor_delivery_date+'T12:00:00')<=in7&&!/done|complete|closed|cancel/i.test(i.status||''))
    .sort((a,b)=>a.vendor_delivery_date<b.vendor_delivery_date?-1:1)
  const in5=+now+5*86400000
  const dueSoon=items.filter(inDeskSpace).filter(i=>i.end_date&&+new Date(i.end_date+'T12:00:00')<=in5&&!ITEM_TERMINAL.includes(i.status))
    .sort((a,b)=>a.end_date<b.end_date?-1:1)
  const activeProjects=[...projects].filter(inDeskSpace).filter(p=>!PROJECT_TERMINAL.includes(p.status)).sort((a,b)=>(a.sort_order??999)-(b.sort_order??999))
  const projItems=(p:any)=>items.filter(i=>i.parent_project===p.name&&!/done|complete|closed|cancel|will not/i.test(i.status||''))
    .sort((a:any,b:any)=>((PRIORITY_ORDER[a.priority]??4)-(PRIORITY_ORDER[b.priority]??4))||((a.committed_priority??999)-(b.committed_priority??999)))
  const fmtDt=(str:string)=>new Date(str+'T12:00:00').toLocaleDateString('default',{month:'short',day:'numeric'})
  const isToday=date===localISO(new Date())
  const dispDate=new Date(date+'T12:00:00').toLocaleDateString('default',{weekday:'long',month:'long',day:'numeric'})
  const mobile=useIsMobile()
  const [deskView,setDeskView]=useState('plan') // mobile: plan | radar | flags
  const railCard={background:'#162436',border:'1px solid #243447',borderRadius:8,padding:'10px 12px',marginBottom:12}
  // Quick edits from the rail: works even when the initiative is closed (a milestone can outlive its project)
  const [railEdit,setRailEdit]=useState<string|null>(null)
  async function updMs(m:any,upd:any){
    setMilestones((p:any[])=>p.map((x:any)=>x.id===m.id?{...x,...upd}:x))
    const{error}=await supabase.from('milestones').update(upd).eq('id',m.id)
    if(error)alert('Failed to update milestone: '+error.message)
  }
  async function delMs(m:any){
    if(!confirm(`Delete milestone “${m.name}”?`))return
    setMilestones((p:any[])=>p.filter((x:any)=>x.id!==m.id));setRailEdit(null)
    const{error}=await supabase.from('milestones').delete().eq('id',m.id)
    if(error)alert('Failed to delete milestone: '+error.message)
  }
  async function updItem(i:any,upd:any){
    setItems((p:any[])=>p.map((x:any)=>x.id===i.id?{...x,...upd}:x))
    const{error}=await supabase.from('items').update(upd).eq('id',i.id)
    if(error)alert('Failed to update: '+error.message)
  }
  const reInp={background:'#0D1B2A',border:'1px solid #243447',borderRadius:4,color:'#F4F6F8',fontSize:11,padding:'3px 6px',colorScheme:'dark' as const}
  const reBtn=(c:string)=>({background:'none',border:'1px solid '+c,borderRadius:4,color:c,fontSize:10,fontWeight:700,padding:'2px 7px',cursor:'pointer'})
  const plusDays=(iso:string,n:number)=>{const d=new Date((iso||localISO(new Date()))+'T12:00:00');d.setDate(d.getDate()+n);return localISO(d)}
  const RailEditor=({date,onDate,extra}:{date:string,onDate:(v:string)=>void,extra:any})=>(
    <div onClick={e=>e.stopPropagation()} style={{display:'flex',flexWrap:'wrap' as const,gap:5,alignItems:'center',margin:'5px 0 2px'}}>
      <input type="date" value={date||''} onChange={e=>e.target.value&&onDate(e.target.value)} style={reInp}/>
      <button onClick={()=>onDate(plusDays(localISO(new Date()),7))} title="One week from today" style={reBtn('#7A8FA6')}>+1w</button>
      <button onClick={()=>onDate(plusDays(localISO(new Date()),14))} title="Two weeks from today" style={reBtn('#7A8FA6')}>+2w</button>
      {extra}
    </div>)
  const rowStyle=(k:string)=>({fontSize:11,marginBottom:6,lineHeight:1.4,cursor:'pointer',borderRadius:5,padding:'2px 4px',margin:'0 -4px 6px',background:railEdit===k?'#1E3048':'transparent'})
  const railTitle={fontSize:10,fontWeight:700,letterSpacing:1,color:'#C8973A',marginBottom:8}
  const lineInput={flex:1,background:'transparent',border:'none',outline:'none',color:'#F4F6F8',fontSize:14,lineHeight:1.6,fontFamily:'inherit',padding:0}

  return(
    <div style={{height:'100%',display:'flex',flexDirection:(mobile?'column':'row') as any,gap:0,overflow:'hidden'}}>
      {mobile&&(
        <div style={{display:'flex',gap:6,padding:'10px 12px',borderBottom:'1px solid #243447',flexShrink:0}}>
          {([['plan','✎ Plan'],['radar','🎯 Radar'],['flags','🚩 Flags']] as [string,string][]).map(([k,label])=>(
            <button key={k} onClick={()=>setDeskView(k)}
              style={{flex:1,background:deskView===k?'#C8973A':'#12202F',color:deskView===k?'#0D1B2A':'#7A8FA6',border:'1px solid '+(deskView===k?'#C8973A':'#243447'),borderRadius:8,padding:'8px 4px',fontSize:12,fontWeight:700,cursor:'pointer'}}>{label}</button>
          ))}
        </div>
      )}
      {/* Left rail — flagged for discussion, split by audience */}
      <div style={{width:mobile?'100%':270,flexShrink:mobile?1:0,...(mobile?{flex:1,minHeight:0}:{}),borderRight:mobile?'none':'1px solid #243447',padding:mobile?'14px 12px':'18px 14px',overflowY:'auto',display:mobile&&deskView!=='flags'?'none':'block',boxSizing:'border-box' as const}}>
        {deskSpace!=='home'&&(()=>{
          const closed=ccrs.filter(c=>c.status==='Closed')
          const toCreate=ccrs.filter(c=>c.status==='To Create')
          const opened=ccrs.filter(c=>c.status==='Opened')
          const approved=ccrs.filter(c=>c.status==='Approved')
          const rejected=ccrs.filter(c=>c.status==='Rejected')
          const linkFor=(cid:any)=>ccrItems.filter(l=>l.ccr_id===cid).map(l=>items.find(x=>x.id===l.item_id)).filter(Boolean)
          const ccrCard=(c:any)=>{
            const pr=projects.find(p=>p.id===c.project_id)
            const linked=linkFor(c.id)
            const exp=ccrExpand[c.id]
            const overdue=c.target_date&&+new Date(c.target_date+'T12:00:00')<Date.now()&&c.status!=='Closed'
            const inAnyCcr=new Set(ccrItems.map(l=>l.item_id))
            const candidates=items.filter(x=>spaceOf(x)==='work'&&!ITEM_TERMINAL.includes(x.status)&&(!pr||x.parent_project===pr.name)&&!inAnyCcr.has(x.id))
            return(
              <div key={c.id} style={{background:'#12202F',border:'1px solid '+(c.status==='To Create'?'#5A4A2A':'#243447'),borderRadius:8,padding:'8px 10px',marginBottom:8}}>
                <div style={{display:'flex',alignItems:'center',gap:6,cursor:'pointer'}} onClick={()=>setCcrExpand((e:any)=>({...e,[c.id]:!e[c.id]}))}>
                  <span style={{fontSize:9,color:'#7A8FA6'}}>{exp?'▾':'▸'}</span>
                  <span style={{fontSize:12,fontWeight:700,color:'#F4F6F8',flex:1,overflow:'hidden',whiteSpace:'nowrap' as const,textOverflow:'ellipsis'}}>{c.title}</span>
                  {c.ccr_number&&<span onClick={e=>{e.stopPropagation();navigator.clipboard.writeText(c.ccr_number).then(()=>{setCopiedCcr(c.id);setTimeout(()=>setCopiedCcr(null),1500)})}}
                    title="Click to copy CCR number"
                    style={{fontSize:9,fontFamily:'monospace',color:copiedCcr===c.id?'#27AE60':'#5DADE2',flexShrink:0,cursor:'copy',border:'1px solid '+(copiedCcr===c.id?'#27AE60':'#24445E'),borderRadius:3,padding:'0 5px'}}>{copiedCcr===c.id?'✓ copied':c.ccr_number}</span>}
                  <span style={{fontSize:9,fontWeight:700,color:c.status==='To Create'?'#E8B95A':c.status==='Opened'?'#5DADE2':c.status==='Approved'?'#27AE60':c.status==='Rejected'?'#E74C3C':'#7A8FA6',flexShrink:0}}>{c.status.toUpperCase()}</span>
                </div>
                <div style={{display:'flex',gap:6,marginTop:3,fontSize:9,color:'#7A8FA6',alignItems:'center',flexWrap:'wrap' as const}}>
                  {pr&&<span style={{borderLeft:`3px solid ${pr.color||'#3A4A5E'}`,paddingLeft:5}}>{pr.name}</span>}
                  {c.target_date&&<span style={{color:overdue?'#E74C3C':'#7A8FA6',fontWeight:overdue?700:400}}>{overdue?'⚠ ':''}{c.target_date}</span>}
                  <span>{linked.length} item{linked.length!==1?'s':''}</span>
                </div>
                {exp&&(
                  <div style={{marginTop:8,borderTop:'1px solid #1A2838',paddingTop:8}}>
                    {linked.map((it:any)=>(
                      <div key={it.id} style={{display:'flex',alignItems:'center',gap:6,fontSize:10,marginBottom:3}}>
                        <span style={{fontFamily:'monospace',color:'#7A8FA6',flexShrink:0}}>{it.item_id}</span>
                        <span style={{color:'#C8C8D4',flex:1,overflow:'hidden',whiteSpace:'nowrap' as const,textOverflow:'ellipsis'}}>{rt(it.request_type)} {it.name}</span>
                        <button onClick={()=>removeItemFromCcr(c.id,it.id)} style={{background:'none',border:'none',color:'#3A4A5E',fontSize:11,cursor:'pointer',padding:0,flexShrink:0}}>✕</button>
                      </div>
                    ))}
                    {candidates.length>0&&c.status!=='Closed'&&(
                      <select value="" onChange={e=>addItemToCcr(c.id,e.target.value)}
                        style={{width:'100%',boxSizing:'border-box' as const,background:'#0D1B2A',border:'1px dashed #243447',borderRadius:5,color:'#7A8FA6',fontSize:10,padding:'4px 6px',marginTop:3,cursor:'pointer'}}>
                        <option value="">+ Add item{pr?` from ${pr.name}`:''}...</option>
                        {candidates.map(x=><option key={x.id} value={x.id}>{x.item_id} — {x.name}</option>)}
                      </select>
                    )}
                    <div style={{display:'flex',gap:5,marginTop:8,alignItems:'center',flexWrap:'wrap' as const}}>
                      {c.status==='To Create'&&(
                        <>
                        <input placeholder="CCR # once opened" value={ccrNumEdit[c.id]??''} onChange={e=>setCcrNumEdit((p:any)=>({...p,[c.id]:e.target.value}))}
                          style={{flex:1,minWidth:90,background:'#0D1B2A',border:'1px solid #243447',borderRadius:5,color:'#F4F6F8',fontSize:10,padding:'4px 6px'}}/>
                        <button onClick={()=>{setCcrField(c,{status:'Opened',ccr_number:(ccrNumEdit[c.id]||'').trim()||null});setCcrNumEdit((p:any)=>({...p,[c.id]:''}))}}
                          style={{background:'#27AE60',border:'none',borderRadius:5,color:'#fff',fontSize:10,fontWeight:700,padding:'4px 10px',cursor:'pointer'}}>Mark Opened</button>
                        </>
                      )}
                      {c.status==='Opened'&&(
                        <>
                        <input value={c.ccr_number||''} placeholder="CCR #" onChange={e=>setCcrField(c,{ccr_number:e.target.value})}
                          style={{width:100,background:'#0D1B2A',border:'1px solid #243447',borderRadius:5,color:'#5DADE2',fontSize:10,fontFamily:'monospace',padding:'4px 6px'}}/>
                        <button onClick={()=>setCcrField(c,{status:'Approved'})} style={{background:'#27AE60',border:'none',borderRadius:5,color:'#fff',fontSize:10,fontWeight:700,padding:'4px 9px',cursor:'pointer'}}>Approve</button>
                        <button onClick={()=>setCcrField(c,{status:'Rejected'})} style={{background:'#E74C3C',border:'none',borderRadius:5,color:'#fff',fontSize:10,fontWeight:700,padding:'4px 9px',cursor:'pointer'}}>Reject</button>
                        </>
                      )}
                      {c.status==='Approved'&&(
                        <>
                        <input value={c.ccr_number||''} placeholder="CCR #" onChange={e=>setCcrField(c,{ccr_number:e.target.value})}
                          style={{width:100,background:'#0D1B2A',border:'1px solid #243447',borderRadius:5,color:'#5DADE2',fontSize:10,fontFamily:'monospace',padding:'4px 6px'}}/>
                        <button onClick={()=>closeCcrWithItems(c)} style={{background:'#16A085',border:'none',borderRadius:5,color:'#fff',fontSize:10,fontWeight:700,padding:'4px 10px',cursor:'pointer'}}>Close</button>
                        </>
                      )}
                      {c.status==='Rejected'&&(
                        <>
                        <input value={c.ccr_number||''} placeholder="CCR #" onChange={e=>setCcrField(c,{ccr_number:e.target.value})}
                          style={{width:100,background:'#0D1B2A',border:'1px solid #243447',borderRadius:5,color:'#5DADE2',fontSize:10,fontFamily:'monospace',padding:'4px 6px'}}/>
                        <button onClick={()=>setCcrField(c,{status:'Opened'})} style={{background:'none',border:'1px solid #243447',borderRadius:5,color:'#7A8FA6',fontSize:10,padding:'4px 8px',cursor:'pointer'}}>Resubmit</button>
                        <button onClick={()=>setCcrField(c,{status:'Closed'})} style={{background:'none',border:'1px solid #243447',borderRadius:5,color:'#7A8FA6',fontSize:10,padding:'4px 8px',cursor:'pointer'}}>Close out</button>
                        </>
                      )}
                      {c.status==='Closed'&&<button onClick={()=>setCcrField(c,{status:'Opened'})} style={{background:'none',border:'1px solid #243447',borderRadius:5,color:'#7A8FA6',fontSize:10,padding:'4px 8px',cursor:'pointer'}}>Reopen</button>}
                      <input type="date" value={c.target_date||''} onChange={e=>setCcrField(c,{target_date:e.target.value||null})} title="Target date"
                        style={{background:'#0D1B2A',border:'1px solid #243447',borderRadius:5,color:'#F4F6F8',fontSize:10,padding:'3px 5px'}}/>
                      <button onClick={()=>deleteCcr(c)} style={{background:'none',border:'none',color:'#3A4A5E',fontSize:11,cursor:'pointer',padding:0,marginLeft:'auto'}}>🗑</button>
                    </div>
                  </div>
                )}
              </div>
            )
          }
          return(
            <div style={{marginBottom:16}}>
              <button onClick={()=>setCcrOpen(o=>!o)} style={{background:'none',border:'none',padding:0,cursor:'pointer',display:'flex',alignItems:'center',gap:6,fontSize:11,fontWeight:700,letterSpacing:1,color:'#5DADE2',marginBottom:ccrOpen?8:0,width:'100%'}}>
                <span style={{fontSize:9}}>{ccrOpen?'▾':'▸'}</span>📋 CCRs ({toCreate.length} to create · {opened.length} open{approved.length?` · ${approved.length} approved`:''}{rejected.length?` · ${rejected.length} rejected`:''})
              </button>
              {ccrOpen&&(
                <>
                {toCreate.length===0&&opened.length===0&&approved.length===0&&rejected.length===0&&<div style={{fontSize:10,color:'#7A8FA6',fontStyle:'italic',marginBottom:6}}>No open change requests</div>}
                {toCreate.map(ccrCard)}
                {opened.map(ccrCard)}
                {approved.map(ccrCard)}
                {rejected.map(ccrCard)}
                {showClosedCcrs&&closed.map(ccrCard)}
                {closed.length>0&&<button onClick={()=>setShowClosedCcrs(o=>!o)} style={{background:'none',border:'none',color:'#7A8FA6',fontSize:10,cursor:'pointer',padding:'2px 0',marginBottom:6}}>{showClosedCcrs?'Hide':'Show'} {closed.length} closed</button>}
                <div style={{borderTop:'1px dashed #243447',paddingTop:8}}>
                  <input placeholder="New CCR... (e.g., Legion Japan deployment)" value={ncTitle} onChange={e=>setNcTitle(e.target.value)} onKeyDown={e=>{if(e.key==='Enter')addCcr()}}
                    style={{width:'100%',boxSizing:'border-box' as const,background:'#0D1B2A',border:'1px solid #243447',borderRadius:6,color:'#F4F6F8',fontSize:11,padding:'5px 8px',marginBottom:5}}/>
                  <div style={{display:'flex',gap:5}}>
                    <select value={ncProj} onChange={e=>setNcProj(e.target.value)} style={{flex:1,minWidth:0,background:'#0D1B2A',border:'1px solid #243447',borderRadius:6,color:'#F4F6F8',fontSize:10,padding:'4px 6px'}}>
                      <option value="">No initiative</option>
                      {projects.filter(p=>spaceOf(p)==='work'&&!PROJECT_TERMINAL.includes(p.status)).map(p=><option key={p.id} value={p.id}>{p.name}</option>)}
                    </select>
                    <input type="date" value={ncDate} onChange={e=>setNcDate(e.target.value)} style={{background:'#0D1B2A',border:'1px solid #243447',borderRadius:6,color:'#F4F6F8',fontSize:10,padding:'4px 5px'}}/>
                    <button onClick={addCcr} disabled={!ncTitle.trim()} style={{background:'#5DADE2',border:'none',borderRadius:6,color:'#0D1B2A',fontSize:10,fontWeight:700,padding:'4px 10px',cursor:'pointer',opacity:!ncTitle.trim()?0.5:1}}>+ CCR</button>
                  </div>
                </div>
                </>
              )}
            </div>
          )
        })()}
        {(()=>{
          const devProj=projects.filter(p=>inDeskSpace(p)&&flagDev(p)&&!PROJECT_TERMINAL.includes(p.status))
          const stkProj=projects.filter(p=>inDeskSpace(p)&&flagStk(p)&&!PROJECT_TERMINAL.includes(p.status))
          const projRow=(p:any)=>(
            <div key={p.id} style={{background:'#12202F',border:'1px solid rgba(200,151,58,0.35)',borderRadius:8,padding:'7px 9px',marginBottom:6}}>
              <div style={{display:'flex',alignItems:'center',gap:6}}>
                <span style={{width:8,height:8,borderRadius:2,background:p.color||'#3A4A5E',flexShrink:0}}/>
                <span onClick={()=>setProjView(p)} style={{fontSize:12,fontWeight:700,color:'#F4F6F8',flex:1,overflow:'hidden',whiteSpace:'nowrap' as const,textOverflow:'ellipsis',cursor:'pointer'}}>{homeTag(p)?'🏠 ':''}{p.name}</span>
                <span style={{fontSize:10}}>{p.rag==='Red'?'🔴':p.rag==='Amber'?'🟡':p.rag==='Green'?'🟢':'⚪'}</span>
                <button onClick={async()=>{setProjects((prev:any[])=>prev.map(x=>x.id===p.id?{...x,flagged:false,flag_audience:null}:x));await supabase.from('projects').update({flagged:false,flag_audience:null}).eq('id',p.id)}}
                  title="Unflag" style={{background:'none',border:'none',color:'#3A4A5E',fontSize:12,cursor:'pointer',padding:0,flexShrink:0}}>✕</button>
              </div>
              {p.flag_notes&&<div style={{fontSize:10,color:'#C8C8D4',marginTop:4,lineHeight:1.4,whiteSpace:'pre-wrap' as const}}>{p.flag_notes}</div>}
            </div>
          )
          return([['🚩 DEV FLAGGED',flaggedDevL,devProj,devOpen,setDevOpen,unflagDev],['◉ STAKEHOLDER FLAGGED',flaggedStkL,stkProj,stkOpen,setStkOpen,unflagStk]] as any[]).map(([title,list,projList,open,setOpen,unflag]:any)=>(
          <div key={title} style={railCard as any}>
            <button onClick={()=>setOpen((o:boolean)=>!o)} style={{background:'none',border:'none',padding:0,cursor:'pointer',width:'100%',display:'flex',alignItems:'center',gap:6,...railTitle as any,marginBottom:open?8:0}}>
              <span style={{fontSize:9}}>{open?'▾':'▸'}</span>{title} ({list.length+projList.length})
            </button>
            {open&&list.length===0&&projList.length===0&&<div style={{fontSize:11,color:'#7A8FA6',fontStyle:'italic'}}>Nothing flagged</div>}
            {open&&projList.length>0&&(
              <>
              <div style={{fontSize:9,fontWeight:700,letterSpacing:1,color:'#7A8FA6',margin:'2px 0 5px'}}>◈ INITIATIVES ({projList.length})</div>
              {projList.map(projRow)}
              {list.length>0&&<div style={{fontSize:9,fontWeight:700,letterSpacing:1,color:'#7A8FA6',margin:'8px 0 5px'}}>≡ ITEMS ({list.length})</div>}
              </>
            )}
            {open&&list.map((i:any)=>{
              const editing=noteEditId===i.id
              return(
                <div key={i.id} onClick={()=>{if(!editing){setNoteEditId(i.id);setNoteDraft(i.notes||'')}}}
                  style={{fontSize:11,marginBottom:10,lineHeight:1.4,position:'relative' as const,paddingRight:16,cursor:editing?'default':'pointer',borderLeft:editing?'2px solid #C8973A':'2px solid transparent',paddingLeft:6}}>
                  <button onClick={e=>{e.stopPropagation();unflag(i)}} title="Remove from this list"
                    style={{position:'absolute',right:0,top:0,background:'none',border:'none',color:'#7A8FA6',fontSize:12,cursor:'pointer',padding:0,lineHeight:1}}>✕</button>
                  <span style={{color:'#F4F6F8',fontWeight:600}}>{rt(i.request_type)} {i.name}</span> <span style={{color:'#7A8FA6',fontSize:10}}>{i.item_id}</span>
                  {!editing&&i.notes&&<div style={{color:'#7A8FA6',fontSize:10,marginTop:1,overflow:'hidden',display:'-webkit-box',WebkitLineClamp:3,WebkitBoxOrient:'vertical' as const}}>{i.notes}</div>}
                  {editing&&(
                    <div style={{marginTop:5}} onClick={e=>e.stopPropagation()}>
                      <textarea value={noteDraft} onChange={e=>setNoteDraft(e.target.value)} rows={4} autoFocus placeholder="Discussion notes..."
                        style={{width:'100%',boxSizing:'border-box' as const,background:'#0D1B2A',border:'1px solid #243447',borderRadius:4,color:'#F4F6F8',fontSize:11,padding:6,resize:'vertical' as const,fontFamily:'inherit',lineHeight:1.4}}/>
                      <div style={{display:'flex',gap:6,marginTop:4,justifyContent:'flex-end'}}>
                        <button onClick={()=>setNoteEditId(null)} style={{background:'none',border:'1px solid #243447',borderRadius:4,color:'#7A8FA6',fontSize:10,padding:'2px 8px',cursor:'pointer'}}>Cancel</button>
                        <button onClick={()=>saveNote(i)} style={{background:'#C8973A',border:'none',borderRadius:4,color:'#0D1B2A',fontSize:10,fontWeight:700,padding:'2px 10px',cursor:'pointer'}}>Save</button>
                      </div>
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        ))})()}
      </div>
      <div style={{flex:1,minHeight:0,display:mobile&&deskView!=='plan'?'none':'flex',flexDirection:'column' as const,padding:mobile?'12px 12px':'18px 24px',overflow:'hidden',minWidth:0}}>
        <div style={{display:'flex',alignItems:'center',gap:10,marginBottom:12}}>
          <button onClick={()=>shiftDate(-1)} style={{background:'#1E3048',border:'1px solid #243447',borderRadius:6,color:'#7A8FA6',padding:'4px 10px',cursor:'pointer'}}>‹</button>
          <div style={{fontSize:17,fontWeight:800}}>{dispDate}{isToday&&<span style={{fontSize:11,color:'#C8973A',marginLeft:8}}>TODAY</span>}</div>
          <button onClick={()=>shiftDate(1)} style={{background:'#1E3048',border:'1px solid #243447',borderRadius:6,color:'#7A8FA6',padding:'4px 10px',cursor:'pointer'}}>›</button>
          {!isToday&&<button onClick={()=>setDate(localISO(new Date()))} style={{background:'none',border:'1px solid #243447',borderRadius:6,color:'#C8973A',padding:'4px 10px',fontSize:11,cursor:'pointer'}}>Today</button>}
          <div style={{display:'flex',gap:3,marginLeft:8}}>
            {deskSpaces.map(([k,icon])=>(
              <button key={k} onClick={()=>setDeskSpace(k)} title={k==='both'?'Combined view':k[0].toUpperCase()+k.slice(1)}
                style={{background:deskSpace===k?'#C8973A':'transparent',color:deskSpace===k?'#0D1B2A':'#7A8FA6',border:'1px solid '+(deskSpace===k?'#C8973A':'#243447'),borderRadius:6,padding:'3px 9px',fontSize:12,fontWeight:700,cursor:'pointer'}}>{icon}</button>
            ))}
          </div>
          <span style={{marginLeft:'auto',fontSize:10,color:'#7A8FA6'}}>{savedAt?`Saved ${savedAt.toLocaleTimeString()}`:''}</span>
{deskSpace==='both'&&(
            <div style={{display:'flex',gap:3,marginRight:8}}>
              {([['work','🏢 Work note'],['home','🏠 Home note']] as [string,string][]).map(([k,label])=>(
                <button key={k} onClick={()=>setBothNoteSpace(k)}
                  style={{background:bothNoteSpace===k?'#1E3048':'transparent',color:bothNoteSpace===k?'#F4F6F8':'#7A8FA6',border:'1px solid '+(bothNoteSpace===k?'#3A4A5E':'#243447'),borderRadius:6,padding:'4px 10px',fontSize:11,fontWeight:700,cursor:'pointer'}}>{label}</button>
              ))}
            </div>
          )}
          <button onClick={()=>setRaw(r=>!r)} style={{background:raw?'#C8973A':'#1E3048',border:'1px solid #243447',borderRadius:6,color:raw?'#0D1B2A':'#7A8FA6',padding:'4px 14px',fontSize:11,fontWeight:700,cursor:'pointer'}}>{raw?'Done':'Raw'}</button>
        </div>
        {openAssistant&&(
          <div style={{display:'flex',gap:7,marginBottom:10}}>
            <input value={asstText} onChange={e=>setAsstText(e.target.value)}
              onKeyDown={e=>{if(e.key==='Enter'&&asstText.trim()){openAssistant(asstText.trim());setAsstText('')}}}
              placeholder="💬 Tell the assistant… add an item, create a CCR, ask what's due (🎤 on your keyboard)"
              style={{flex:1,minWidth:0,background:'#0D1B2A',border:'1px solid #243447',borderRadius:8,color:'#F4F6F8',fontSize:12,padding:'8px 11px'}}/>
            <button onClick={()=>{if(asstText.trim()){openAssistant(asstText.trim());setAsstText('')}}} disabled={!asstText.trim()}
              style={{background:'#C8973A',border:'none',borderRadius:8,color:'#0D1B2A',fontSize:12,fontWeight:800,padding:'0 14px',cursor:'pointer',opacity:asstText.trim()?1:0.5}}>➤</button>
          </div>
        )}
        {/* Tasks: grouped by when they're due; to-dos typed in the notes land here too */}
        <TaskPanel tasks={tasks} setTasks={setTasks} projects={projects} items={items} activeProjects={activeProjects} deskSpace={deskSpace} inDeskSpace={inDeskSpace}/>
        <NotesToolbar content={content} persist={persist} date={date} setDate={setDate} noteSpace={noteSpace} view={noteView} setView={setNoteView} tasks={tasks} setTasks={setTasks}/>
        {raw?(
          <textarea value={content} onChange={e=>persist(e.target.value)} autoFocus
            style={{flex:1,background:'#0F1C2B',border:'1px solid #243447',borderRadius:10,color:'#F4F6F8',fontSize:14,lineHeight:1.7,padding:16,resize:'none' as const,fontFamily:'inherit',outline:'none'}}/>
        ):noteView==='week'?(
          <WeekNotes date={date} setDate={setDate} setView={setNoteView} noteSpace={noteSpace} tasks={tasks} setTasks={setTasks} projects={projects} epics={epics} items={items} setItems={setItems}/>
        ):(
          <div style={{flex:1,overflowY:'auto',background:'#0F1C2B',border:'1px solid #243447',borderRadius:10,padding:'14px 16px'}}>
            <NotesEditor content={content} persist={persist} date={date} noteSpace={noteSpace} tasks={tasks} setTasks={setTasks} projects={projects} epics={epics} items={items} setItems={setItems}
              onOpenProject={(p:any)=>setProjView(p)}/>
          </div>
        )}
        <div style={{fontSize:10,color:'#7A8FA6',marginTop:6}}>Autosaves · [ ] makes a task (also in Tasks; add 'fri' or 'tomorrow' for a date) · @ mentions an initiative, epic or story · - bullet · end a line with : for a section · ⋯ on a line: task, story, bug or flag</div>
      </div>
      <div style={{width:mobile?'100%':300,flexShrink:mobile?1:0,...(mobile?{flex:1,minHeight:0}:{}),borderLeft:mobile?'none':'1px solid #243447',padding:mobile?'14px 12px':'18px 16px',overflowY:'auto',display:mobile&&deskView!=='radar'?'none':'block',boxSizing:'border-box' as const}}>
        <div style={railCard as any}>
          <RailHead k="due">🎯 DUE — NEXT 5 DAYS ({dueSoon.length})</RailHead>
          {railOpen.due&&<>
          {dueSoon.length===0&&<div style={{fontSize:11,color:'#7A8FA6',fontStyle:'italic'}}>Nothing due</div>}
          {dueSoon.map(i=>{const overdue=+new Date(i.end_date+'T12:00:00')<+now,k='d'+i.id;return(
            <div key={i.id} onClick={()=>setRailEdit(railEdit===k?null:k)} title="Click to change the date or close it" style={rowStyle(k)}>
              <span style={{color:overdue?'#E74C3C':'#C8973A',fontWeight:700}}>{fmtDt(i.end_date)}{overdue?' ⚠':''}</span> <span style={{color:'#F4F6F8'}}>{rt(i.request_type)} {i.name}</span>
              <div style={{color:'#7A8FA6',fontSize:10}}>{i.item_id}{i.parent_project?` · ${i.parent_project}`:''} · <span style={{color:sc(i.status)}}>{i.status}</span></div>
              {railEdit===k&&<RailEditor date={i.end_date} onDate={v=>updItem(i,{end_date:v})} extra={<>
                <button onClick={()=>{updItem(i,{status:'Done',flagged:false});setRailEdit(null)}} style={reBtn('#2ECC71')}>✓ Done</button>
                <button onClick={()=>{updItem(i,{end_date:null});setRailEdit(null)}} title="Remove the due date" style={reBtn('#7A8FA6')}>No date</button></>}/>}
            </div>
          )})}
          </>}
        </div>
        <div style={railCard as any}>
          <RailHead k="ms">📅 MILESTONES — OVERDUE & NEXT 14 DAYS ({upMs.length})</RailHead>
          {railOpen.ms&&<>
          {upMs.length===0&&<div style={{fontSize:11,color:'#7A8FA6',fontStyle:'italic'}}>None due</div>}
          {upMs.map(m=>{const pr=projects.find(p=>p.id===m.project_id);const overdue=+new Date(m.date+'T12:00:00')<+now,k='m'+m.id;return(
            <div key={m.id} onClick={()=>setRailEdit(railEdit===k?null:k)} title="Click to move, complete or delete it" style={rowStyle(k)}>
              <span style={{color:overdue?'#E74C3C':'#C8973A',fontWeight:700}}>{fmtDt(m.date)}{overdue?' ⚠':''}</span> <span style={{color:'#F4F6F8'}}>{m.name}</span>
              {pr&&<div style={{color:'#7A8FA6',fontSize:10}}>{pr.name}{isClosed(pr)?` · ${pr.status}`:''}</div>}
              {railEdit===k&&<RailEditor date={m.date} onDate={v=>updMs(m,{date:v})} extra={<>
                <button onClick={()=>{updMs(m,{completed:true});setRailEdit(null)}} style={reBtn('#2ECC71')}>✓ Complete</button>
                <button onClick={()=>delMs(m)} style={reBtn('#E74C3C')}>🗑</button></>}/>}
            </div>
          )})}
          </>}
        </div>
        <div style={railCard as any}>
          <RailHead k="vend">🚚 VENDOR DATES — THIS WEEK ({vend.length})</RailHead>
          {railOpen.vend&&<>
          {vend.length===0&&<div style={{fontSize:11,color:'#7A8FA6',fontStyle:'italic'}}>None due</div>}
          {vend.map(i=>{const overdue=+new Date(i.vendor_delivery_date+'T12:00:00')<+now,k='v'+i.id;return(
            <div key={i.id} onClick={()=>setRailEdit(railEdit===k?null:k)} title="Click to change the vendor date" style={rowStyle(k)}>
              <span style={{color:overdue?'#E74C3C':'#C8973A',fontWeight:700}}>{fmtDt(i.vendor_delivery_date)}{overdue?' ⚠':''}</span> <span style={{color:'#F4F6F8'}}>{rt(i.request_type)} {i.name}</span>
              <div style={{color:'#7A8FA6',fontSize:10}}>{i.item_id}{i.vendor?` · ${i.vendor}`:''}</div>
              {railEdit===k&&<RailEditor date={i.vendor_delivery_date} onDate={v=>updItem(i,{vendor_delivery_date:v})} extra={<>
                <button onClick={()=>{updItem(i,{vendor_delivery_date:null});setRailEdit(null)}} title="Delivered / no longer expected" style={reBtn('#2ECC71')}>✓ Delivered</button></>}/>}
            </div>
          )})}
          </>}
        </div>
        <div style={railCard as any}>
          <RailHead k="proj">◈ PRIORITY INITIATIVES ({activeProjects.length})</RailHead>
          {railOpen.proj&&<>
          {activeProjects.length===0&&<div style={{fontSize:11,color:'#7A8FA6',fontStyle:'italic'}}>No active initiatives</div>}
          {activeProjects.map((p,pi)=>{
            const pis=projItems(p)
            const shown=pis.slice(0,5)
            return(
              <div key={p.id} onClick={()=>setProjView(p)} style={{marginBottom:10,paddingLeft:8,borderLeft:`3px solid ${p.color||'#3A4A5E'}`,cursor:'pointer'}}>
                <div style={{fontSize:11,fontWeight:700,color:'#F4F6F8',display:'flex',alignItems:'center',gap:6}}>
                  <span style={{color:'#C8973A'}}>{pi+1}.</span> {p.name}
                  <span style={{width:7,height:7,borderRadius:'50%',flexShrink:0,background:p.rag==='Green'?'#27AE60':p.rag==='Amber'?'#E8B95A':p.rag==='Red'?'#E74C3C':'#3A4A5E'}}/>
                </div>
                {shown.map(i=>(
                  <div key={i.id} style={{fontSize:10,color:'#B8C4D0',lineHeight:1.5,paddingLeft:14,overflow:'hidden',whiteSpace:'nowrap' as const,textOverflow:'ellipsis'}}>
                    {rt(i.request_type)} {i.name} <span style={{color:'#7A8FA6'}}>· {i.status}</span>
                  </div>
                ))}
                {pis.length>5&&<div style={{fontSize:9,color:'#7A8FA6',paddingLeft:14}}>+{pis.length-5} more</div>}
              </div>
            )
          })}
          </>}
        </div>
      </div>
      {projView&&(()=>{
        const pms=milestones.filter(m=>m.project_id===projView.id).sort((a,b)=>a.date<b.date?-1:1)
        const pis=items.filter(i=>i.parent_project===projView.name)
          .sort((a:any,b:any)=>((PRIORITY_ORDER[a.priority]??4)-(PRIORITY_ORDER[b.priority]??4))||((a.committed_priority??999)-(b.committed_priority??999)))
        const doneP=pis.filter(i=>isClosed(i))
        const committed=pis.filter(i=>!isClosed(i)&&i.start_date&&i.end_date)
        return(
        <div onClick={()=>setProjView(null)} style={{position:'fixed',inset:0,background:'rgba(0,0,0,0.6)',zIndex:250,display:'flex',alignItems:'center',justifyContent:'center'}}>
          <div onClick={e=>e.stopPropagation()} style={{background:'#162436',border:'1px solid #243447',borderRadius:12,width:560,maxWidth:'94vw',maxHeight:'86vh',overflowY:'auto',padding:16,boxSizing:'border-box' as const}}>
            <div style={{display:'flex',alignItems:'center',gap:10,marginBottom:8}}>
              <span style={{width:12,height:12,borderRadius:3,background:projView.color||'#3A4A5E'}}/>
              <span style={{fontSize:16,fontWeight:800}}>{projView.name}</span>
              <div style={{display:'flex',gap:3}}>
                {(['Green','Amber','Red','—'] as string[]).map(r=>{
                  const active=projView.rag===r||(!projView.rag&&r==='—')
                  const clr=r==='Green'?'#27AE60':r==='Amber'?'#E8B95A':r==='Red'?'#E74C3C':'#7A8FA6'
                  return(
                    <button key={r} onClick={()=>updateProj({rag:r==='—'?null:r})} title={r==='—'?'No RAG':r}
                      style={{background:active?clr+'33':'transparent',border:'1px solid '+(active?clr:'#243447'),borderRadius:4,padding:'1px 6px',fontSize:10,cursor:'pointer',lineHeight:1.5}}>
                      {r==='Green'?'🟢':r==='Amber'?'🟡':r==='Red'?'🔴':'⚪'}
                    </button>
                  )
                })}
              </div>
              <button onClick={()=>{
                  const cur=!projView.flagged?null:(projView.flag_audience||'both')
                  const next=cur===null?{flagged:true,flag_audience:'dev'}
                    :cur==='dev'?{flagged:true,flag_audience:'stakeholder'}
                    :cur==='stakeholder'?{flagged:true,flag_audience:'both'}
                    :{flagged:false,flag_audience:null}
                  updateProj(next)
                }} title={projView.flagged?`Flagged: ${projView.flag_audience||'both'} — click to cycle`:'Click to flag for dev'}
                style={{background:'none',border:'none',cursor:'pointer',fontSize:16,opacity:projView.flagged?1:0.25,lineHeight:1}}>🚩{projView.flagged&&<span style={{fontSize:9,fontWeight:800,color:'#C8973A',verticalAlign:'top'}}>{flagLabel(projView)}</span>}</button>
              <button onClick={()=>setProjView(null)} style={{marginLeft:'auto',background:'none',border:'none',color:'#7A8FA6',fontSize:18,cursor:'pointer',lineHeight:1}}>✕</button>
            </div>
            {projView.flagged&&(
              <textarea value={projView.flag_notes||''} onChange={e=>updateProj({flag_notes:e.target.value})} placeholder="Discussion notes…" rows={2}
                style={{width:'100%',boxSizing:'border-box' as const,background:'#0D1B2A',border:'1px solid rgba(200,151,58,0.4)',borderRadius:6,color:'#F4F6F8',fontSize:11,padding:'6px 8px',resize:'vertical' as const,fontFamily:'inherit',marginBottom:10,lineHeight:1.4}}/>
            )}
            <div style={{display:'flex',gap:6,flexWrap:'wrap' as const,marginBottom:10,alignItems:'center'}}>
              <select value={projView.status||''} onChange={e=>updateProj({status:e.target.value})} title="Status"
                style={{background:'#1E3048',border:'1px solid #243447',borderRadius:4,color:'#F4F6F8',fontSize:10,fontWeight:600,padding:'3px 6px',cursor:'pointer'}}>
                {projectStatusesFor(spaceOf(projView)).map(st=><option key={st} value={st}>{st}</option>)}
              </select>
              <select value={projView.priority||''} onChange={e=>updateProj({priority:e.target.value})} title="Priority"
                style={{background:'#1E3048',border:'1px solid #243447',borderRadius:4,color:'#F4F6F8',fontSize:10,fontWeight:600,padding:'3px 6px',cursor:'pointer'}}>
                {PRIORITIES.map(p=><option key={p} value={p}>{p}</option>)}
              </select>
              {spaceOf(projView)==='work'&&(
                <select value={projView.team||''} onChange={e=>updateProj({team:e.target.value})} title="Team"
                  style={{background:'#1E3048',border:'1px solid #243447',borderRadius:4,color:'#F4F6F8',fontSize:10,fontWeight:600,padding:'3px 6px',cursor:'pointer'}}>
                  {TEAMS.map(t=><option key={t} value={t}>{t}</option>)}
                </select>
              )}
              <select value={projView.effort||''} onChange={e=>updateProj({effort:e.target.value})} title="Effort — sets the default per-person budget allocation %"
                style={{background:'#1E3048',border:'1px solid #243447',borderRadius:4,color:'#F4F6F8',fontSize:10,fontWeight:600,padding:'3px 6px',cursor:'pointer'}}>
                <option value="">Effort…</option>
                {EFFORTS.map(e=><option key={e} value={e}>{e} ({EFFORT_ALLOC[e]}%)</option>)}
              </select>
              <input type="date" value={projView.start_date||''} onChange={e=>updateProj({start_date:e.target.value||null})} title="Start date"
                style={{background:'#1E3048',border:'1px solid #243447',borderRadius:4,color:'#F4F6F8',fontSize:10,padding:'2px 5px'}}/>
              <span style={{color:'#7A8FA6',fontSize:10}}>→</span>
              <input type="date" value={projView.end_date||''} disabled={!!projView.ongoing} onChange={e=>updateProj({end_date:e.target.value||null})} title="End date"
                style={{background:'#1E3048',border:'1px solid #243447',borderRadius:4,color:'#F4F6F8',fontSize:10,padding:'2px 5px',opacity:projView.ongoing?0.4:1}}/>
              <label style={{display:'flex',alignItems:'center',gap:4,fontSize:10,color:'#7A8FA6',cursor:'pointer'}} title="Ongoing — no fixed end date">
                <input type="checkbox" checked={!!projView.ongoing} onChange={e=>updateProj({ongoing:e.target.checked,...(e.target.checked?{end_date:null}:{})})}/>∞
              </label>
              <span style={{background:'#1E3048',border:'1px solid #243447',borderRadius:4,padding:'3px 8px',fontSize:10,color:'#7A8FA6'}}>Items: <span style={{color:'#F4F6F8',fontWeight:600}}>{committed.length} committed / {pis.length}</span></span>
              <PlanStateToggle p={projView} onChange={updateProj}/>
              <JiraChip kind="project" x={projView} add size={10} apply={(f:any)=>{setProjects((p:any[])=>p.map((r:any)=>r.id===projView.id?{...r,...f}:r));setProjView((q:any)=>q&&{...q,...f})}}/><JiraChip link="jpd" kind="project" x={projView} add size={10} apply={(f:any)=>{setProjects((p:any[])=>p.map((r:any)=>r.id===projView.id?{...r,...f}:r));setProjView((q:any)=>q&&{...q,...f})}}/>
            </div>
            {projView.description&&<div style={{fontSize:12,color:'#B8C4D0',lineHeight:1.5,marginBottom:12}}>{projView.description}</div>}
            <div style={{marginBottom:12}}>
              <div style={{fontSize:10,fontWeight:700,letterSpacing:1,color:'#C8973A',marginBottom:5}}>MILESTONES</div>
              {pms.map(m=>{
                const clr=m.completed?'#27AE60':(+new Date(m.date+'T12:00:00')<Date.now()?'#E74C3C':'#C8973A')
                const editing=msEditId===m.id
                if(editing)return(
                  <div key={m.id} style={{display:'flex',gap:6,alignItems:'center',marginBottom:4,padding:'4px 6px',border:'1px solid #C8973A',borderRadius:6}}>
                    <input value={msEdit.name} onChange={e=>setMsEdit((p:any)=>({...p,name:e.target.value}))} onKeyDown={e=>{if(e.key==='Enter')saveMsEdit()}} autoFocus
                      style={{flex:1,background:'#0D1B2A',border:'1px solid #243447',borderRadius:4,color:'#F4F6F8',fontSize:11,padding:'3px 6px'}}/>
                    <input type="date" value={msEdit.date} onChange={e=>setMsEdit((p:any)=>({...p,date:e.target.value}))}
                      style={{background:'#0D1B2A',border:'1px solid #243447',borderRadius:4,color:'#F4F6F8',fontSize:11,padding:'3px 6px'}}/>
                    <MilestoneTypeSelect value={msEdit.type} onChange={v=>setMsEdit((p:any)=>({...p,type:v}))}
                      style={{background:'#0D1B2A',border:'1px solid #243447',borderRadius:4,color:'#F4F6F8',fontSize:11,padding:'3px 4px'}}/>
                    <button onClick={()=>setMsEditId(null)} style={{background:'none',border:'1px solid #243447',borderRadius:4,color:'#7A8FA6',fontSize:10,padding:'2px 7px',cursor:'pointer'}}>Cancel</button>
                    <button onClick={saveMsEdit} disabled={!msEdit.name.trim()||!msEdit.date} style={{background:'#C8973A',border:'none',borderRadius:4,color:'#0D1B2A',fontSize:10,fontWeight:700,padding:'2px 9px',cursor:'pointer',opacity:!msEdit.name.trim()||!msEdit.date?0.5:1}}>Save</button>
                  </div>
                )
                return(
                  <div key={m.id} style={{display:'flex',alignItems:'center',gap:7,fontSize:11,marginBottom:3}}>
                    <input type="checkbox" checked={!!m.completed} onChange={()=>toggleMs(m)} style={{cursor:'pointer'}} title={m.completed?'Mark incomplete':'Mark complete'}/>
                    <span onClick={()=>{setMsEditId(m.id);setMsEdit({name:m.name||'',date:m.date||'',type:m.type||'Milestone'})}}
                      style={{display:'flex',gap:7,alignItems:'center',cursor:'pointer',flex:1}} title="Click to edit name, date, and type">
                      <span style={{color:clr,fontWeight:700}}>◆ {m.date}</span>
                      <span style={{color:m.completed?'#7A8FA6':'#F4F6F8',textDecoration:m.completed?'line-through':'none'}}>{m.name}</span>
                      {m.type&&m.type!=='Milestone'&&<span style={{fontSize:9,color:'#7A8FA6',border:'1px solid #243447',borderRadius:3,padding:'0 5px'}}>{m.type}</span>}
                    </span>
                  </div>
                )
              })}
              {pms.length===0&&<div style={{fontSize:11,color:'#7A8FA6',fontStyle:'italic',marginBottom:4}}>No milestones yet</div>}
              <div style={{display:'flex',gap:6,marginTop:6}}>
                <input placeholder="New milestone..." value={msName} onChange={e=>setMsName(e.target.value)} onKeyDown={e=>{if(e.key==='Enter')addMs()}}
                  style={{flex:1,background:'#0D1B2A',border:'1px solid #243447',borderRadius:6,color:'#F4F6F8',fontSize:11,padding:'5px 8px'}}/>
                <input type="date" value={msDate} onChange={e=>setMsDate(e.target.value)}
                  style={{background:'#0D1B2A',border:'1px solid #243447',borderRadius:6,color:'#F4F6F8',fontSize:11,padding:'5px 8px'}}/>
                <button onClick={addMs} disabled={!msName.trim()||!msDate} style={{background:'#C8973A',border:'none',borderRadius:6,color:'#0D1B2A',fontSize:11,fontWeight:700,padding:'5px 12px',cursor:'pointer',opacity:!msName.trim()||!msDate?0.5:1}}>+ Add</button>
              </div>
            </div>
            {(()=>{
              const pTasks=tasks.filter(t=>t.project_id===projView.id&&!t.done).sort((a,b)=>(a.due_date||'9999')<(b.due_date||'9999')?-1:1)
              return(
                <div style={{marginBottom:12}}>
                  <div style={{fontSize:10,fontWeight:700,letterSpacing:1,color:'#C8973A',marginBottom:5}}>☑ MY TASKS</div>
                  {pTasks.length===0&&<div style={{fontSize:11,color:'#7A8FA6',fontStyle:'italic',marginBottom:4}}>No open tasks</div>}
                  {pTasks.map(t=>{
                    const overdue=t.due_date&&+new Date(t.due_date+'T12:00:00')<Date.now()
                    return(
                      <div key={t.id} style={{display:'flex',alignItems:'center',gap:7,fontSize:11,marginBottom:3}}>
                        <input type="checkbox" checked={false} onChange={()=>toggleProjectTask(setTasks,t)} style={{cursor:'pointer'}}/>
                        <span style={{color:'#F4F6F8',flex:1}}>{t.title}</span>
                        {t.due_date&&<span style={{color:overdue?'#E74C3C':'#C8973A',fontWeight:700,fontSize:10}}>{overdue?'⚠ ':''}{t.due_date}</span>}
                        <button onClick={()=>deleteProjectTask(setTasks,t)} style={{background:'none',border:'none',color:'#3A4A5E',fontSize:11,cursor:'pointer',padding:0}}>✕</button>
                      </div>
                    )
                  })}
                  <div style={{display:'flex',gap:6,marginTop:5}}>
                    <input placeholder="New task..." value={mvTitle} onChange={e=>setMvTitle(e.target.value)} onKeyDown={e=>{if(e.key==='Enter')submitModalTask()}}
                      style={{flex:1,background:'#0D1B2A',border:'1px solid #243447',borderRadius:6,color:'#F4F6F8',fontSize:11,padding:'5px 8px'}}/>
                    <input type="date" value={mvDate} onChange={e=>setMvDate(e.target.value)} style={{background:'#0D1B2A',border:'1px solid #243447',borderRadius:6,color:'#F4F6F8',fontSize:11,padding:'5px 8px'}}/>
                    <button onClick={submitModalTask} disabled={!mvTitle.trim()} style={{background:'#C8973A',border:'none',borderRadius:6,color:'#0D1B2A',fontSize:11,fontWeight:700,padding:'5px 12px',cursor:'pointer',opacity:!mvTitle.trim()?0.5:1}}>+ Add</button>
                  </div>
                </div>
              )
            })()}
            {(()=>{
              const uncommittedP=pis.filter(i=>!isClosed(i)&&!(i.start_date&&i.end_date))
              const committedI=(i:any)=>!!(i.start_date&&i.end_date)
              async function commitItem(i:any){
                if(!projView.start_date||!projView.end_date){
                  const today=new Date();const iso=(d:Date)=>`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`
                  setMcStart(projView.start_date&&projView.start_date>iso(today)?projView.start_date:iso(today))
                  setMcEnd(iso(new Date(+today+30*86400000)))
                  setMcId(i.id)
                  return
                }
                const upd={start_date:projView.start_date,end_date:projView.end_date}
                setItems((prev:any[])=>prev.map(x=>x.id===i.id?{...x,...upd}:x))
                await supabase.from('items').update(upd).eq('id',i.id)
              }
              async function confirmModalCommit(){
                if(!mcId||!mcStart||!mcEnd)return
                if(mcEnd<mcStart){alert('End date is before start date.');return}
                const upd={start_date:mcStart,end_date:mcEnd}
                setItems((prev:any[])=>prev.map(x=>x.id===mcId?{...x,...upd}:x))
                setMcId(null)
                await supabase.from('items').update(upd).eq('id',mcId)
              }
              async function uncommitItem(i:any){
                setItems((prev:any[])=>prev.map(x=>x.id===i.id?{...x,start_date:null,end_date:null}:x))
                await supabase.from('items').update({start_date:null,end_date:null}).eq('id',i.id)
              }
              const row=(i:any)=>(
                <div key={i.id} style={{display:'flex',alignItems:'center',gap:8,fontSize:11,marginBottom:3}}>
                  <span style={{color:'#7A8FA6',fontFamily:'monospace',fontSize:10,flexShrink:0}}>{i.item_id}</span>
                  <span style={{color:'#F4F6F8',flex:1}}>{rt(i.request_type)} {i.name}</span>
                  <select value={i.status||''} onChange={e=>applyItemStatus(items,setItems,i.id,e.target.value)}
                    style={{background:'#0D1B2A',border:'1px solid #243447',borderRadius:4,color:sc(i.status),fontSize:10,padding:'1px 4px',cursor:'pointer',fontFamily:'inherit',flexShrink:0}}>
                    {statusesFor(spaceOf(i)).map(st=><option key={st} value={st}>{st}</option>)}
                  </select>
                  {i.end_date&&<span style={{color:'#7A8FA6',fontSize:10,flexShrink:0}}>{i.end_date}</span>}
                  {committedI(i)
                    ?<button onClick={()=>uncommitItem(i)} title="Uncommit — clear dates, return to backlog" style={{background:'none',border:'1px solid rgba(231,76,60,0.4)',borderRadius:4,color:'#E74C3C',fontSize:9,fontWeight:700,padding:'1px 7px',cursor:'pointer',flexShrink:0}}>✕ Uncommit</button>
                    :<button onClick={()=>commitItem(i)} title="Commit — set dates to the initiative timeline" style={{background:'none',border:'1px solid rgba(39,174,96,0.4)',borderRadius:4,color:'#27AE60',fontSize:9,fontWeight:700,padding:'1px 7px',cursor:'pointer',flexShrink:0}}>✓ Commit</button>}
                </div>
              )
              const rowWithCommit=(i:any)=>(
                <div key={i.id}>
                  {row(i)}
                  {mcId===i.id&&(
                    <div style={{display:'flex',gap:5,alignItems:'center',margin:'2px 0 6px',padding:'5px 7px',border:'1px solid #27AE60',borderRadius:6,background:'rgba(39,174,96,0.06)',flexWrap:'wrap' as const}}>
                      <span style={{fontSize:9,color:'#27AE60',fontWeight:700}}>{projView.ongoing?'∞ initiative — set item dates:':'Initiative undated — set item dates:'}</span>
                      <input type="date" value={mcStart} onChange={e=>setMcStart(e.target.value)} style={{background:'#0D1B2A',border:'1px solid #243447',borderRadius:4,color:'#F4F6F8',fontSize:10,padding:'2px 5px'}}/>
                      <span style={{color:'#7A8FA6',fontSize:10}}>→</span>
                      <input type="date" value={mcEnd} onChange={e=>setMcEnd(e.target.value)} style={{background:'#0D1B2A',border:'1px solid #243447',borderRadius:4,color:'#F4F6F8',fontSize:10,padding:'2px 5px'}}/>
                      <button onClick={confirmModalCommit} style={{background:'#27AE60',border:'none',borderRadius:4,color:'#fff',fontSize:9,fontWeight:700,padding:'3px 9px',cursor:'pointer'}}>✓ Commit</button>
                      <button onClick={()=>setMcId(null)} style={{background:'none',border:'1px solid #243447',borderRadius:4,color:'#7A8FA6',fontSize:9,padding:'3px 7px',cursor:'pointer'}}>Cancel</button>
                    </div>
                  )}
                </div>
              )
              return(<>
                {committed.length>0&&(
                  <div style={{marginBottom:12}}>
                    <div style={{fontSize:10,fontWeight:700,letterSpacing:1,color:'#27AE60',marginBottom:5}}>✓ COMMITTED ({committed.length})</div>
                    {[...committed].sort((a:any,b:any)=>a.end_date<b.end_date?-1:1).map(row)}
                  </div>
                )}
                {uncommittedP.length>0&&(
                  <div style={{marginBottom:12}}>
                    <div style={{fontSize:10,fontWeight:700,letterSpacing:1,color:'#C8973A',marginBottom:5}}>◌ NOT COMMITTED ({uncommittedP.length})</div>
                    {uncommittedP.map(rowWithCommit)}
                  </div>
                )}
                {doneP.length>0&&(
                  <div>
                    <div style={{fontSize:10,fontWeight:700,letterSpacing:1,color:'#16A085',marginBottom:5}}>✓ DONE ({doneP.length})</div>
                    {doneP.map(i=>(
                      <div key={i.id} style={{display:'flex',alignItems:'center',gap:8,fontSize:11,marginBottom:3,opacity:0.7}}>
                        <span style={{color:'#7A8FA6',fontFamily:'monospace',fontSize:10,flexShrink:0}}>{i.item_id}</span>
                        <span style={{color:'#9AABBC',flex:1,textDecoration:'line-through',textDecorationColor:'#3A4A5E'}}>{rt(i.request_type)} {i.name}</span>
                        <select value={i.status||''} onChange={e=>applyItemStatus(items,setItems,i.id,e.target.value)}
                          style={{background:'#0D1B2A',border:'1px solid #243447',borderRadius:4,color:'#16A085',fontSize:10,padding:'1px 4px',cursor:'pointer',fontFamily:'inherit',flexShrink:0}}>
                          {statusesFor(spaceOf(i)).map(st=><option key={st} value={st}>{st}</option>)}
                        </select>
                        {i.end_date&&<span style={{color:'#7A8FA6',fontSize:10,flexShrink:0}}>{i.end_date}</span>}
                      </div>
                    ))}
                  </div>
                )}
              </>)
            })()}
            <div style={{borderTop:'1px solid #243447',marginTop:14,paddingTop:10}}>
              <div style={{fontSize:10,fontWeight:700,letterSpacing:1,color:'#7A8FA6',marginBottom:6}}>+ ADD ITEM TO THIS INITIATIVE</div>
              <div style={{display:'flex',gap:6}}>
                <input placeholder="New item name..." value={qiName} onChange={e=>setQiName(e.target.value)} onKeyDown={e=>{if(e.key==='Enter')submitQuickItem()}}
                  style={{flex:1,background:'#0D1B2A',border:'1px solid #243447',borderRadius:6,color:'#F4F6F8',fontSize:11,padding:'5px 8px'}}/>
                <select value={qiPri} onChange={e=>setQiPri(e.target.value)} style={{background:'#0D1B2A',border:'1px solid #243447',borderRadius:6,color:'#F4F6F8',fontSize:11,padding:'5px 6px'}}>
                  {PRIORITIES.map(p=><option key={p} value={p}>{p}</option>)}
                </select>
                <select value={qiType} onChange={e=>setQiType(e.target.value)} style={{background:'#0D1B2A',border:'1px solid #243447',borderRadius:6,color:'#F4F6F8',fontSize:11,padding:'5px 6px'}}>
                  {REQUEST_TYPES.map(t=><option key={t} value={t}>{rt(t)} {t}</option>)}
                </select>
                <button onClick={submitQuickItem} disabled={!qiName.trim()} style={{background:'#C8973A',border:'none',borderRadius:6,color:'#0D1B2A',fontSize:11,fontWeight:700,padding:'5px 12px',cursor:'pointer',opacity:!qiName.trim()?0.5:1}}>+ Add</button>
              </div>
              <div style={{fontSize:9,color:'#5C6E80',marginTop:4}}>Lands uncommitted with defaults (New · M · {'{'}team from initiative{'}'}) — refine in the Backlog anytime</div>
            </div>
          </div>
        </div>
      )
    })()}
  </div>
  )
}


// ── DONE — history of completed projects and items ───────────────────────
function SprintsTab({items,setItems,epics=[],setEpics,projects,projectRoles,people,setPeople,roles,sprints,setSprints,itemAssignments,setItemAssignments,releases=[]}:any){
  const [newSprintStart,setNewSprintStart]=useState<any>({})   // team -> date string, the "start a new sprint" input per column
  const [newSprintName,setNewSprintName]=useState<any>({})     // team -> optional custom name for the new sprint
  const [assignOpen,setAssignOpen]=useState<any>(null)          // item.id currently showing its "+ assign person" mini-form
  const [assignPerson,setAssignPerson]=useState('')
  const [assignDays,setAssignDays]=useState('1')
  const [relOpenState,setRelOpenState]=useState<any>({}) // release status panel: which releases are open

  const allTeams=[...new Set([...TEAMS,...people.map((p:any)=>p.team).filter(Boolean)])]
  // Epics can go in a sprint too (a team may track only epics). Shown alongside stories as rows
  // marked __epic, with the team and initiative taken from the epic's initiative when unset.
  const epicRows=(epics as any[]).map((e:any)=>{const pr=projects.find((p:any)=>p.id===e.project_id);return{...e,__epic:true,team:e.team||pr?.team||null,parent_project:pr?.name||null}})
  const poolItems=[...items,...epicRows]
  const saveRow=async(row:any,fields:any)=>{
    if(row.__epic){
      setEpics((prev:any[])=>prev.map((e:any)=>e.id===row.id?{...e,...fields}:e))
      const{error}=await supabase.from('epics').update(fields).eq('id',row.id)
      if(error)alert('Failed to update the epic: '+error.message)
    }else{
      setItems((prev:any[])=>prev.map((it:any)=>it.id===row.id?{...it,...fields}:it))
      await supabase.from('items').update(fields).eq('id',row.id)
    }
  }
  const keyChip=(it:any)=>jiraKeyOf(it)
    ?<JiraChip kind={it.__epic?'epic':'item'} x={it} compact add size={9} apply={(f:any)=>it.__epic?setEpics((p:any[])=>p.map((r:any)=>r.id===it.id?{...r,...f}:r)):setItems((p:any[])=>p.map((r:any)=>r.id===it.id?{...r,...f}:r))}/>
    :<span title="No Jira link yet" style={{color:'#7A8FA6',fontFamily:'monospace',fontSize:9}}>{it.__epic?'EPIC':it.item_id}</span>
  const epicTag=(it:any)=>it.__epic?<span title="An epic, placed in the sprint as a whole" style={{fontSize:8,fontWeight:800,color:'#B07CE0',border:'1px solid #B07CE0',borderRadius:4,padding:'0 4px',flexShrink:0}}>EPIC</span>:null
  // Epics placed in a sprint whose dates touch it (carried over when placed in an earlier one)
  const sprintEpicsFor=(sp:any)=>epicRows.filter((e:any)=>e.sprint_id&&e.team===sp.team&&e.start_date&&e.end_date&&!ITEM_TERMINAL.includes(e.status)&&e.start_date<=sp.end_date&&e.end_date>=sp.start_date).map((e:any)=>({...e,carriedOver:e.sprint_id!==sp.id}))

  async function createSprint(team:string,start:string){
    if(!start)return
    const end=localISO(new Date(new Date(start+'T12:00:00').getTime()+13*86400000))
    const name=(newSprintName[team]||'').trim()
    const{data,error}=await supabase.from('sprints').insert({team,start_date:start,end_date:end,...(name?{name}:{})}).select().single()
    if(error){alert('Failed to create sprint: '+error.message);return}
    if(data){setSprints((prev:any[])=>[...prev,data]);setNewSprintStart((p:any)=>({...p,[team]:''}));setNewSprintName((p:any)=>({...p,[team]:''}))}
  }
  // Blank clears the custom name, so the sprint goes back to its auto label
  async function renameSprint(sprint:any,name:string|null){
    const prevName=sprint.name??null
    setSprints((prev:any[])=>prev.map((s:any)=>s.id===sprint.id?{...s,name}:s))
    const{error}=await supabase.from('sprints').update({name}).eq('id',sprint.id)
    if(error){
      setSprints((prev:any[])=>prev.map((s:any)=>s.id===sprint.id?{...s,name:prevName}:s))
      alert('Failed to rename sprint: '+error.message)
    }
  }
  async function deleteSprint(sprint:any){
    if(!confirm(`Delete this sprint? Any stories or epics placed in it will return to the backlog (their dates will clear).`))return
    const inSprint=items.filter((it:any)=>it.sprint_id===sprint.id)
    setItems((prev:any[])=>prev.map((it:any)=>it.sprint_id===sprint.id?{...it,sprint_id:null,start_date:null,end_date:null}:it))
    if(inSprint.length)await supabase.from('items').update({sprint_id:null,start_date:null,end_date:null}).eq('sprint_id',sprint.id)
    if((epics as any[]).some((e:any)=>e.sprint_id===sprint.id)){
      setEpics((prev:any[])=>prev.map((e:any)=>e.sprint_id===sprint.id?{...e,sprint_id:null,start_date:null,end_date:null}:e))
      await supabase.from('epics').update({sprint_id:null,start_date:null,end_date:null}).eq('sprint_id',sprint.id)
    }
    setSprints((prev:any[])=>prev.filter((s:any)=>s.id!==sprint.id))
    await supabase.from('sprints').delete().eq('id',sprint.id)
  }
  // Closing a sprint: anything not actually finished doesn't just vanish — it rolls
  // forward into the NEXT sprint for this team (dates recomputed from its real
  // assignments against the new sprint's window), same as if you'd manually re-added
  // it. If there's no next sprint yet, incomplete items go back to the backlog instead
  // (with the user's explicit confirmation), rather than being silently stranded on a
  // closed sprint forever.
  async function closeSprint(sprint:any){
    const teamSprints=sprints.filter((s:any)=>s.team===sprint.team).sort((a:any,b:any)=>a.start_date<b.start_date?-1:1)
    const myIx=teamSprints.findIndex((s:any)=>s.id===sprint.id)
    const nextSprint=teamSprints[myIx+1]
    const incompleteEpics=(epics as any[]).filter((e:any)=>e.sprint_id===sprint.id&&!ITEM_TERMINAL.includes(e.status))
    const incomplete=[...items.filter((it:any)=>it.sprint_id===sprint.id&&!ITEM_TERMINAL.includes(it.status)),...incompleteEpics.map((e:any)=>({...e,__epic:true}))]
    if(incomplete.length&&!nextSprint){
      if(!confirm(`${incomplete.length} incomplete item${incomplete.length!==1?'s are':' is'} still in this sprint, and there's no next sprint to roll them into. Continuing will send them back to the backlog (their dates will clear). Create the next sprint first if you'd rather carry them forward. Close anyway?`))return
    }else if(incomplete.length){
      if(!confirm(`${incomplete.length} incomplete item${incomplete.length!==1?'s':''} will roll forward into ${sprintLabel(nextSprint,myIx+2)}. Close this sprint?`))return
    }
    if(incomplete.length){
      // Epics have no assignments: they just take the next sprint's dates (or clear)
      for(const e of incompleteEpics)await saveRow({...e,__epic:true},nextSprint?{sprint_id:nextSprint.id,start_date:nextSprint.start_date,end_date:nextSprint.end_date}:{sprint_id:null,start_date:null,end_date:null})
      const updates=incomplete.filter((it:any)=>!it.__epic).map((it:any)=>{
        if(nextSprint){
          const forItem=itemAssignments.filter((a:any)=>a.item_id===it.id)
          const newEnd=computeItemEndFromAssignments(nextSprint.start_date,nextSprint.end_date,forItem)
          return{id:it.id,sprint_id:nextSprint.id,start_date:nextSprint.start_date,end_date:newEnd}
        }
        return{id:it.id,sprint_id:null,start_date:null,end_date:null}
      })
      setItems((prev:any[])=>prev.map((it:any)=>{
        const u=updates.find((x:any)=>x.id===it.id)
        return u?{...it,...u}:it
      }))
      for(const u of updates){const{id,...fields}=u;await supabase.from('items').update(fields).eq('id',id)}
    }
    setSprints((prev:any[])=>prev.map((s:any)=>s.id===sprint.id?{...s,closed:true}:s))
    await supabase.from('sprints').update({closed:true}).eq('id',sprint.id)
  }
  // Placing an item in a sprint sets its REAL dates to the sprint's — this is what lets
  // Roadmap, violation-detection, and every other date-based feature just work unmodified.
  async function placeItem(item:any,sprintId:any){
    const sprint=sprints.find((s:any)=>s.id===sprintId)
    const fields=sprintId?{sprint_id:sprintId,start_date:sprint.start_date,end_date:sprint.end_date}:{sprint_id:null,start_date:null,end_date:null}
    await saveRow(item,fields)
  }
  // Assigning a person now writes directly to item_assignments — the SAME table the
  // Budget section's per-item assignment editor uses. One real record, feeding both
  // budget actuals and sprint capacity — never two numbers that can drift apart.
  // After any assignment change, an item's real end date shrinks to reflect the actual
  // work assigned — not the full sprint span. Keeps Roadmap honest about real timelines.
  async function resyncItemDates(itemId:any,nextAssignments:any[]){
    const item=items.find((it:any)=>it.id===itemId)
    if(!item?.sprint_id)return
    const sprint=sprints.find((s:any)=>s.id===item.sprint_id)
    if(!sprint)return
    const forItem=nextAssignments.filter((a:any)=>a.item_id===itemId)
    const newEnd=computeItemEndFromAssignments(sprint.start_date,sprint.end_date,forItem)
    // Re-anchor start_date to the sprint's real start too — a Roadmap drag (or any other
    // direct date edit) can move start_date on its own without going through sprint
    // placement, silently breaking the math from here on. Pinning both closes that drift.
    if(newEnd===item.end_date&&item.start_date===sprint.start_date)return
    setItems((prev:any[])=>prev.map((it:any)=>it.id===itemId?{...it,start_date:sprint.start_date,end_date:newEnd}:it))
    await supabase.from('items').update({start_date:sprint.start_date,end_date:newEnd}).eq('id',itemId)
  }
  // One-time cleanup: every item already placed in a sprint gets its end date freshly
  // recomputed from its CURRENT assignments using the current (correct, sequential)
  // logic — for items assigned before a date-calculation fix landed, whose stored dates
  // never got a chance to recalculate on their own since nothing re-triggered them.
  const[recalcBusy,setRecalcBusy]=useState(false)
  async function recalculateAllItemDates(){
    setRecalcBusy(true)
    const placed=items.filter((it:any)=>it.sprint_id)
    // Re-anchors BOTH start_date and end_date to the sprint's real dates — a prior
    // version of this only touched end_date, which couldn't fully fix an item whose
    // start_date had drifted away from its sprint (e.g. via a Roadmap drag), since the
    // math was still being computed relative to the wrong starting point.
    const updates:{id:any,start_date:string,end_date:string}[]=[]
    for(const it of placed){
      const sprint=sprints.find((s:any)=>s.id===it.sprint_id)
      if(!sprint)continue
      const forItem=itemAssignments.filter((a:any)=>a.item_id===it.id)
      const newEnd=computeItemEndFromAssignments(sprint.start_date,sprint.end_date,forItem)
      if(newEnd!==it.end_date||it.start_date!==sprint.start_date)updates.push({id:it.id,start_date:sprint.start_date,end_date:newEnd})
    }
    if(updates.length){
      setItems((prev:any[])=>prev.map((it:any)=>{
        const u=updates.find(x=>x.id===it.id)
        return u?{...it,start_date:u.start_date,end_date:u.end_date}:it
      }))
      for(const u of updates)await supabase.from('items').update({start_date:u.start_date,end_date:u.end_date}).eq('id',u.id)
    }
    setRecalcBusy(false)
    alert(updates.length?`Recalculated ${updates.length} item${updates.length!==1?'s':''}.`:'Everything was already up to date.')
  }
  async function addAssignment(itemId:any,personId:any,days:number){
    if(!personId)return
    const{data,error}=await supabase.from('item_assignments').insert({item_id:itemId,person_id:personId,hours:days*8}).select().single()
    if(error){alert('Failed to assign: '+error.message);return}
    if(data){
      const next=[...itemAssignments,data]
      setItemAssignments(next)
      await resyncItemDates(itemId,next)
    }
  }
  async function removeAssignment(id:any,itemId:any){
    const next=itemAssignments.filter((a:any)=>a.id!==id)
    setItemAssignments(next)
    await supabase.from('item_assignments').delete().eq('id',id)
    await resyncItemDates(itemId,next)
  }

  const [selectedTeam,setSelectedTeam]=useState<any>(null) // null → default to first team
  const [roomDrill,setRoomDrill]=useState<any>(null) // sprint.id currently showing its Room breakdown
  const [alertDrill,setAlertDrill]=useState<any>(null) // `${sprintId}-${personId}` currently expanded in Alerts
  const [showCapRoster,setShowCapRoster]=useState(false)
  const allTeamsSorted=allTeams
  const team=selectedTeam&&allTeamsSorted.includes(selectedTeam)?selectedTeam:allTeamsSorted[0]

  // Sprints follow the plan: pick a release; its sprints are those inside the release's
  // window (after the previous release, up to this one), and the pool is the work planned
  // for it (or for its quarter, or the whole backlog)
  const pad2=(n:number)=>String(n).padStart(2,'0')
  const nowKey=(()=>{const d=new Date();return `${d.getFullYear()}-${pad2(d.getMonth()+1)}`})()
  const relList=(releases as any[]).filter((r:any)=>!r.no_release).map((r:any)=>r.month).sort()
  const relEndOf=(k:string)=>{const r=(releases as any[]).find((x:any)=>x.month===k);if(r?.release_date)return r.release_date;const[y,m]=k.split('-').map(Number);return `${k}-${pad2(new Date(y,m,0).getDate())}`}
  const [relK,setRelKS]=useState<string>(()=>{try{const v=localStorage.getItem('pg_sprint_rel');if(v)return v}catch{};const td=localISO(new Date());return relList.find((k:string)=>(scopeLockOf(releases,k)||relEndOf(k))>=td)||relList.find((k:string)=>relEndOf(k)>=td)||'__all'})
  const setRelK=(v:string)=>{setRelKS(v);try{localStorage.setItem('pg_sprint_rel',v)}catch{}}
  const [poolScope,setPoolScopeS]=useState<string>(()=>{try{return localStorage.getItem('pg_sprint_pool2')||'locks'}catch{return 'locks'}})
  const setPoolScope=(v:string)=>{setPoolScopeS(v);try{localStorage.setItem('pg_sprint_pool2',v)}catch{}}
  const byRel=relK!=='__all'
  const relIx=relList.indexOf(relK)
  const relWinEnd=byRel?relEndOf(relK):null
  // After the previous release; with none before it, from the start of the code-freeze months
  // right before it (work done in a freeze ships in the next release)
  const prevMonthOf=(k:string)=>{const[y,m]=k.split('-').map(Number);return m===1?`${y-1}-12`:`${y}-${pad2(m-1)}`}
  const blockedMonth=(k:string)=>!!(releases as any[]).find((r:any)=>r.month===k)?.no_release
  const relWinStart=byRel?(relIx>0?(()=>{const d=new Date(relEndOf(relList[relIx-1])+'T12:00:00');d.setDate(d.getDate()+1);return localISO(d)})():(()=>{let m=relK;while(blockedMonth(prevMonthOf(m)))m=prevMonthOf(m);return `${m}-01`})()):null
  const relQuarter=(k:string)=>{const[y,m]=k.split('-').map(Number);const fy=m>=4?y+1:y,q=m>=4?Math.floor((m-4)/3)+1:4;return `FY${String(fy).slice(-2)}-Q${q}`}
  const inPlan=(it:any)=>!byRel||poolScope==='all'?true:poolScope==='release'?it.release_month===relK:(it.release_month===relK||it.plan_quarter===relQuarter(relK)||(it.release_month&&relQuarter(it.release_month)===relQuarter(relK)))
  const allTeamSprints=sprints.filter((s:any)=>s.team===team).sort((a:any,b:any)=>a.start_date<b.start_date?-1:1)
  const teamSprints=byRel?allTeamSprints.filter((s:any)=>s.start_date<=relWinEnd!&&s.end_date>=relWinStart!):allTeamSprints
  const sprintNo=(s:any)=>allTeamSprints.indexOf(s)+1
  const lastEnd=allTeamSprints.length?allTeamSprints[allTeamSprints.length-1].end_date:null
  const readyBacklog=poolItems.filter((it:any)=>it.team===team&&!it.sprint_id&&!ITEM_TERMINAL.includes(it.status)&&inPlan(it))
    .sort((a:any,b:any)=>(a.committed_priority??a.sort_order??999)-(b.committed_priority??b.sort_order??999))
  const groupByProject=(list:any[])=>{
    const map=new Map<string,any[]>()
    for(const it of list){
      const key=it.parent_project||'(No Initiative)'
      if(!map.has(key))map.set(key,[])
      map.get(key)!.push(it)
    }
    const projSortOrder=(name:string)=>projects.find((p:any)=>p.name===name)?.sort_order??9999
    return[...map.entries()].sort((a,b)=>{
      if(a[0]==='(No Project)')return 1
      if(b[0]==='(No Project)')return -1
      return projSortOrder(a[0])-projSortOrder(b[0])
    })
  }
  const readyGroups=groupByProject(readyBacklog)
  // "Due by scope lock": what the Planning boards put in a release has to be Ready to Release by
  // its scope lock. Lists the selected release's lock, then the one after it, plus anything from an
  // earlier release that's past its lock and still not ready. An item counts as covered only when
  // it sits in a sprint that ends on or before the lock.
  const todayStr=localISO(new Date())
  const lockOf=(k:string)=>scopeLockOf(releases,k)||null
  const sprintById=(id:any)=>sprints.find((s:any)=>s.id===id)
  // A story with no release of its own belongs to its epic's release, or else its initiative's,
  // so nothing planned through its parent slips past the scope-lock check.
  const relSrc=(it:any):{k:string|null,from:string|null}=>{
    if(it.release_month)return{k:it.release_month,from:null}
    if(!it.__epic&&it.epic_id){const e=(epics as any[]).find((x:any)=>x.id===it.epic_id);if(e?.release_month)return{k:e.release_month,from:'epic'}}
    const pr=it.__epic?projects.find((p:any)=>p.id===it.project_id):projects.find((p:any)=>p.name===it.parent_project)
    if(pr?.release_month)return{k:pr.release_month,from:'initiative'}
    return{k:null,from:null}
  }
  const relOf=(it:any)=>relSrc(it).k
  const needsWork=(it:any,lock:string)=>{
    if(it.team!==team||isReleaseReady(it)||ITEM_TERMINAL.includes(it.status))return false
    const sp=it.sprint_id?sprintById(it.sprint_id):null
    return !sp||sp.end_date>lock
  }
  // One row of the pool. lock: the scope lock it's due by (lock view), which flags sprints that end too late.
  const poolRow=(it:any,lock?:string)=>{
    const cur=it.sprint_id?sprintById(it.sprint_id):null
    // Lock view: any open sprint of the team that's still running, so next release's work can be placed too
    const opts=(lock?allTeamSprints.filter((s:any)=>s.end_date>=todayStr):teamSprints).filter((s:any)=>!s.closed&&s.id!==cur?.id)
    const committed=!!(it.start_date&&it.end_date)
    // Ready to Release is done apart from going out: it just ships with its release, no sprint needed
    const ready=!!lock&&RELEASE_READY.includes(it.status)
                  return(
                  <div key={it.id} style={{display:'flex',alignItems:'center',gap:6,fontSize:11,padding:'5px 0 5px 13px',borderBottom:'1px solid #1A2838'}}>
                    <span style={{minWidth:72,flexShrink:0,display:'inline-flex'}}>{keyChip(it)}</span>
                    {epicTag(it)}
                    {lock&&relSrc(it).from&&<span title={`No release of its own: counted in its ${relSrc(it).from}'s release. Set its release on the Planning board to be explicit.`} style={{fontSize:8,color:'#7A8FA6',border:'1px dashed #3A4A5E',borderRadius:4,padding:'0 4px',flexShrink:0,whiteSpace:'nowrap' as const}}>release via {relSrc(it).from}</span>}
                    <span style={{color:'#F4F6F8',flex:1,overflow:'hidden',whiteSpace:'nowrap' as const,textOverflow:'ellipsis'}}>{rt(it.request_type)} {it.name}</span>
                    {ready?null:committed?(
                      <span title={`Already committed on Roadmap: ${it.start_date} – ${it.end_date}`} style={{color:'#5DADE2',fontSize:9,fontWeight:700,whiteSpace:'nowrap' as const,border:'1px solid #5DADE2',borderRadius:4,padding:'0 5px'}}>📅 Committed</span>
                    ):(
                      <span title="Not yet committed to any dates" style={{color:'#3A4A5E',fontSize:9,fontStyle:'italic',whiteSpace:'nowrap' as const}}>uncommitted</span>
                    )}
                    <span style={{color:sc(it.status),fontSize:9,fontWeight:700,whiteSpace:'nowrap' as const}}>{it.status}</span>
                    <span style={{color:'#7A8FA6',fontSize:9,border:'1px solid #243447',borderRadius:4,padding:'0 5px',flexShrink:0}}>{it.effort||'M'}</span>
                    {ready?<span title="Ready to Release: it ships with this release, nothing to plan into a sprint" style={{color:'#27AE60',fontSize:9,fontWeight:700,whiteSpace:'nowrap' as const,border:'1px solid #27AE60',borderRadius:4,padding:'0 5px'}}>✓ Ships with the release</span>:<>
                    {cur&&<span title={`In ${sprintLabel(cur,sprintNo(cur))}, which ends ${cur.end_date}${lock?', after the scope lock':''}`} style={{color:'#E8B95A',fontSize:9,fontWeight:700,whiteSpace:'nowrap' as const,border:'1px solid #E8B95A',borderRadius:4,padding:'0 5px'}}>⚠ {sprintLabel(cur,sprintNo(cur))} ends {cur.end_date}</span>}
                    <select value="" onChange={e=>placeItem(it,e.target.value)} style={{fontSize:10,background:'#0D1B2A',border:'1px solid #243447',borderRadius:5,color:'#7A8FA6',padding:'3px 5px'}}>
                      <option value="">{cur?'Move to sprint…':'+ Add to sprint…'}</option>
                      {opts.map((s:any)=><option key={s.id} value={s.id}>{sprintLabel(s,sprintNo(s))} ({s.start_date}){lock&&s.end_date>lock?' · ends after lock':''}</option>)}
                    </select></>}
                  </div>
    )
  }
  const RELEASE_READY=['Ready to Release','Hypercare']
  const lockSections=(byRel&&poolScope==='locks')?(()=>{
    const out:any[]=[]
    const missed=poolItems.filter((it:any)=>{
      const r=relOf(it)
      if(!r||r>=relK)return false
      const l=lockOf(r)||relEndOf(r)
      return l<todayStr&&needsWork(it,l)
    })
    if(missed.length)out.push({key:'missed',missed:true,title:'PAST ITS SCOPE LOCK — STILL NOT READY',sub:'Planned for an earlier release, the lock has passed and it isn\'t Ready to Release. Finish it or move it to a later release.',list:missed})
    for(const k of [relK,relList[relIx+1]].filter(Boolean)){
      const lock=lockOf(k)
      const due=lock||relEndOf(k)
      const[y,m]=k.split('-').map(Number)
      const relName=`${['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][m-1]} ${y} release`
      out.push({key:k,lock:due,noLock:!lock,title:`🔒 DUE BY ${lock?'SCOPE LOCK '+due:'RELEASE '+due+' (no scope lock set)'} — ${relName.toUpperCase()}`,
        sub:`Planned for the ${relName} and not yet in a sprint that ends by ${due}: place these in a sprint. Ready to Release and done work is in the release status on the right.`,
        list:poolItems.filter((it:any)=>relOf(it)===k&&needsWork(it,due)),
        ready:poolItems.filter((it:any)=>relOf(it)===k&&it.team===team&&RELEASE_READY.includes(it.status)),
        // Everything this team has in the release (done work included), for the coverage check
        total:poolItems.filter((it:any)=>relOf(it)===k&&it.team===team).length})
    }
    return out
  })():null
  // Release status (side panel): for each release, everything of this team's scheduled for it and
  // where it stands. Shown for the selected release and the one after (or the next ones when not
  // by release), plus any earlier release that isn't finished; a release drops off once all done.
  const [relOpen,setRelOpen]=[relOpenState,setRelOpenState]
  const releaseStatus=(()=>{
    const upto=byRel?(relList[relIx+1]||relK):null
    const out:any[]=[]
    for(const k of relList){
      if(upto&&k>upto)break
      const rows=poolItems.filter((it:any)=>it.team===team&&relOf(it)===k&&!['Killed','Will Not Implement',"Won't Do",'Cancelled','Canceled'].includes(it.status))
      if(!rows.length)continue
      const lock=lockOf(k),date=relEndOf(k),due=lock||date
      const stateOf=(it:any)=>ITEM_TERMINAL.includes(it.status)?'done':RELEASE_READY.includes(it.status)?'ready':(it.sprint_id&&(sprintById(it.sprint_id)?.end_date||'9999')<=due)?'inSprint':'toPlan'
      const by:any={done:[],ready:[],inSprint:[],toPlan:[]}
      for(const it of rows)by[stateOf(it)].push(it)
      if(by.done.length===rows.length)continue
      const rank:any={toPlan:0,inSprint:1,ready:2,done:3}
      const[y,m]=k.split('-').map(Number)
      out.push({k,name:`${['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][m-1]} ${y} release`,date,lock,total:rows.length,...by,
        // Ready to Release counts as complete: the % is how close the release is to its scope lock
        pct:Math.round((by.done.length+by.ready.length)/rows.length*100),stateOf,
        sprintName:(it:any)=>{const sp=sprintById(it.sprint_id);return sp?sprintLabel(sp,sprintNo(sp)):'a sprint'},
        rows:[...rows].sort((a:any,b:any)=>rank[stateOf(a)]-rank[stateOf(b)]||String(a.name).localeCompare(String(b.name)))})
      if(!byRel&&out.length>=3)break
    }
    return out
  })()
  const allStats=teamSprints.map((sp:any)=>({sprint:sp,ix:sprintNo(sp)-1,stats:sprintStats(sp,items,itemAssignments,projects,projectRoles,people,roles)}))

  return(
    <div style={{height:'100%',overflowY:'auto',padding:'20px 28px'}}>
      <div style={{display:'flex',alignItems:'center',gap:10,marginBottom:6}}>
        <span style={{fontSize:20,fontWeight:800,color:'#F4F6F8'}}>⚡ Sprints</span>
      </div>
      <div style={{fontSize:11,color:'#7A8FA6',marginBottom:14,lineHeight:1.5}}>
        Placing an item in a sprint sets its real dates — Roadmap and timeline checks pick it up automatically. An item whose real assigned work runs longer than one sprint shows up in every sprint it touches, marked <i>carried over</i>. Demand comes from actual assigned days, split correctly across whichever sprints those days fall in.
      </div>

      <div style={{display:'flex',gap:6,marginBottom:20,borderBottom:'1px solid #243447',paddingBottom:2}}>
        {allTeamsSorted.map((t:string)=>(
          <button key={t} onClick={()=>setSelectedTeam(t)}
            style={{background:t===team?'#1E3048':'transparent',color:t===team?'#F4F6F8':'#7A8FA6',border:'none',borderBottom:'2px solid '+(t===team?'#C8973A':'transparent'),borderRadius:'6px 6px 0 0',padding:'8px 16px',fontSize:13,fontWeight:700,cursor:'pointer'}}>
            {t}
          </button>
        ))}
      </div>

      <div style={{display:'flex',alignItems:'center',gap:10,flexWrap:'wrap' as const,marginBottom:12}}>
        <span style={{fontSize:11,fontWeight:700,color:'#5DADE2',letterSpacing:0.8}}>📦 RELEASE</span>
        <select value={relK} onChange={e=>setRelK(e.target.value)} style={{background:'#1E3048',color:'#F4F6F8',border:'1px solid #243447',borderRadius:6,fontSize:12,padding:'5px 8px',cursor:'pointer'}}>
          <option value="__all">All sprints (not by release)</option>
          {relList.map((k:string)=>{const[y,m]=k.split('-').map(Number);return <option key={k} value={k}>{['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][m-1]} {y} release · {relEndOf(k)}</option>})}
        </select>
        {byRel&&<span style={{fontSize:11,color:'#7A8FA6'}}>Sprints from {relWinStart} to {relWinEnd} · {teamSprints.length} sprint{teamSprints.length!==1?'s':''}</span>}
        {byRel&&<div style={{display:'flex',border:'1px solid #243447',borderRadius:6,overflow:'hidden',marginLeft:'auto'}} title="What the pool below lists">
          {[['locks','Due by scope lock'],['release','Planned for this release'],['quarter',`Planned this quarter (${relQuarter(relK).replace('-',' ')})`],['all','Whole backlog']].map(([k,l])=>(
            <button key={k} onClick={()=>setPoolScope(k)} style={{background:poolScope===k?'#C8973A':'#1E3048',color:poolScope===k?'#0D1B2A':'#C8C8D4',border:'none',fontSize:11,fontWeight:700,padding:'5px 10px',cursor:'pointer'}}>{l}</button>
          ))}
        </div>}
      </div>
      {byRel&&!teamSprints.length&&<div style={{fontSize:11,color:'#E8B95A',marginBottom:12}}>No {team} sprints fall in this release yet. Start one below.</div>}
      <div style={{fontSize:11,color:readyBacklog.length<3?'#E8B95A':'#7A8FA6',marginBottom:16}}>
        {lockSections?<>{lockSections.reduce((n:number,s:any)=>n+s.list.length,0)} item{lockSections.reduce((n:number,s:any)=>n+s.list.length,0)!==1?'s':''} due by the next two scope locks {lockSections.some((s:any)=>s.missed)?'(or already past one) ':''}aren't Ready to Release or in a sprint that ends in time</>:<>{readyBacklog.length} item{readyBacklog.length!==1?'s':''} {byRel&&poolScope!=='all'?(poolScope==='release'?'planned for this release':'planned this quarter'):'in the backlog'} not yet in a sprint{readyBacklog.length<3&&(!byRel||poolScope==='all')?' — runway is getting thin':''}</>}
        <button onClick={recalculateAllItemDates} disabled={recalcBusy} title="One-time cleanup: recompute every sprint-placed item's dates from its current assignments — useful if dates look wrong after an engine update"
          style={{marginLeft:12,background:'none',border:'1px solid #243447',borderRadius:5,color:'#7A8FA6',fontSize:10,padding:'3px 9px',cursor:'pointer',opacity:recalcBusy?0.5:1}}>
          {recalcBusy?'Recalculating…':'🔄 Recalculate item dates'}
        </button>
      </div>

      {(()=>{
        const teamPeople=people.filter((p:any)=>p.active&&p.team===team)
        async function toggleCap(personId:any,val:boolean){
          setPeople((prev:any[])=>prev.map((p:any)=>p.id===personId?{...p,counts_toward_capacity:val}:p))
          await supabase.from('people').update({counts_toward_capacity:val}).eq('id',personId)
        }
        return(
          <div style={{marginBottom:16}}>
            <button onClick={()=>setShowCapRoster((s:boolean)=>!s)} style={{background:'none',border:'1px solid #243447',borderRadius:6,color:'#7A8FA6',fontSize:11,padding:'5px 10px',cursor:'pointer'}}>⚙ Who counts toward Supply ({teamPeople.filter((p:any)=>p.counts_toward_capacity!==false).length}/{teamPeople.length})</button>
            {showCapRoster&&(
              <div style={{background:'#12202F',border:'1px solid #243447',borderRadius:8,padding:'10px 14px',marginTop:8,maxWidth:420}}>
                <div style={{fontSize:10,color:'#7A8FA6',marginBottom:8,lineHeight:1.4}}>Uncheck anyone whose "free" time isn't real delivery capacity — a PO or PM with room on paper doesn't necessarily mean the team can absorb more work. This only affects the Supply number; Demand and overcommitment alerts still cover everyone.</div>
                {teamPeople.map((p:any)=>(
                  <label key={p.id} style={{display:'flex',alignItems:'center',gap:8,fontSize:11,color:'#F4F6F8',padding:'3px 0',cursor:'pointer'}}>
                    <input type="checkbox" checked={p.counts_toward_capacity!==false} onChange={e=>toggleCap(p.id,e.target.checked)}/>
                    {p.name} <span style={{color:'#7A8FA6',fontSize:10}}>· {roles.find((r:any)=>r.id===p.role_id)?.name||'—'}</span>
                  </label>
                ))}
              </div>
            )}
          </div>
        )
      })()}

      <div style={{display:'flex',gap:24,alignItems:'flex-start'}}>
        {/* LEFT — pure planning: sprint cards + backlog, no alert noise mixed in */}
        <div style={{flex:'1 1 auto',minWidth:0}}>
          {allStats.map(({sprint,ix,stats}:any)=>{
            const overRoom=stats.room<-0.05
            const itemGroups=groupByProject([...stats.sprintItems,...sprintEpicsFor(sprint)])
            return(
              <div key={sprint.id} style={{background:'#12202F',border:'1px solid '+(overRoom?'rgba(231,76,60,0.5)':'#243447'),borderRadius:10,padding:'12px 16px',marginBottom:14,opacity:sprint.closed?0.7:1}}>
                <div style={{display:'flex',alignItems:'center',gap:8,marginBottom:6}}>
                  <InlineText value={sprint.name||''} onSave={v=>renameSprint(sprint,v)} placeholder={`Sprint ${ix+1}`} width={200} title="Click to rename this sprint (leave blank for the default name)">
                    <span style={{fontSize:13,fontWeight:700,color:'#F4F6F8'}}>{sprintLabel(sprint,ix+1)}</span>
                  </InlineText>
                  <span style={{fontSize:11,color:'#7A8FA6'}}>{sprint.start_date} – {sprint.end_date} ({stats.sprintDays}d)</span>
                  {sprint.closed&&<span style={{fontSize:9,fontWeight:700,color:'#7A8FA6',border:'1px solid #3A4A5E',borderRadius:8,padding:'1px 7px'}}>CLOSED</span>}
                  <div style={{marginLeft:'auto',display:'flex',gap:8,alignItems:'center'}}>
                    {!sprint.closed&&<button onClick={()=>closeSprint(sprint)} title="Close this sprint — incomplete items roll forward to the next sprint" style={{background:'none',border:'1px solid #243447',borderRadius:5,color:'#7A8FA6',fontSize:10,padding:'2px 8px',cursor:'pointer'}}>Close Sprint</button>}
                    <button onClick={()=>deleteSprint(sprint)} style={{background:'none',border:'none',color:'#3A4A5E',fontSize:12,cursor:'pointer'}}>🗑</button>
                  </div>
                </div>
                <div style={{display:'flex',gap:16,fontSize:11,marginBottom:6,alignItems:'center'}}>
                  <span style={{color:'#7A8FA6'}}>Demand <b style={{color:'#F4F6F8'}}>{stats.demand.toFixed(1)}d</b></span>
                  <span style={{color:'#7A8FA6'}}>Supply <b style={{color:'#F4F6F8'}}>{stats.supply.toFixed(1)}d</b></span>
                  <span onClick={()=>setRoomDrill(roomDrill===sprint.id?null:sprint.id)} title="Click to see who makes up this Room number"
                    style={{color:overRoom?'#E74C3C':'#27AE60',fontWeight:700,cursor:'pointer',textDecoration:'underline dotted'}}>
                    {stats.room>=0?'+':''}{stats.room.toFixed(1)}d room
                  </span>
                  {stats.perPerson.some((p:any)=>p.over)&&
                    <span title="See Alerts panel" style={{marginLeft:'auto',fontSize:9,color:'#E74C3C',fontWeight:700,border:'1px solid #E74C3C',borderRadius:8,padding:'1px 7px'}}>⚠ see alerts</span>}
                  {stats.projectRisks.length>0&&!lockSections&&
                    <span title="See the Planned-for-this-timeframe panel below" style={{marginLeft:stats.perPerson.some((p:any)=>p.over)?6:'auto',fontSize:9,color:'#C8973A',fontWeight:700,border:'1px solid #C8973A',borderRadius:8,padding:'1px 7px'}}>📅 {stats.atRiskItems.length} to add</span>}
                </div>
                {roomDrill===sprint.id&&(
                  <div style={{background:'#0D1B2A',border:'1px solid #243447',borderRadius:6,padding:'8px 10px',marginBottom:10}}>
                    <div style={{fontSize:9,fontWeight:700,color:'#7A8FA6',marginBottom:4}}>WHO MAKES UP THIS ROOM</div>
                    {stats.supplyBreakdown.length===0&&<div style={{fontSize:10,color:'#7A8FA6',fontStyle:'italic'}}>No one is on this team's capacity roster — see ⚙ below.</div>}
                    {stats.supplyBreakdown.map((b:any,ix4:number)=>(
                      <div key={ix4} style={{display:'flex',justifyContent:'space-between',fontSize:10,marginBottom:2}}>
                        <span style={{color:'#F4F6F8'}}>{b.person.name} <span style={{color:'#7A8FA6'}}>· {roles.find((r:any)=>r.id===b.person.role_id)?.name||'—'}</span>{b.assignedDays>0&&<span style={{color:'#7A8FA6'}}> · {b.assignedDays.toFixed(1)}d assigned</span>}</span>
                        <span style={{color:b.freeDays<-0.05?'#E74C3C':b.freeDays<=0.05?'#3A4A5E':'#27AE60'}}>{b.freeDays<0?'':''}{b.freeDays.toFixed(1)}d free</span>
                      </div>
                    ))}
                  </div>
                )}
                {itemGroups.length===0&&<div style={{fontSize:11,color:'#7A8FA6',fontStyle:'italic',marginBottom:6}}>No stories or epics placed yet.</div>}
                {itemGroups.map(([projName,groupItems]:any)=>(
                  <div key={projName} style={{marginTop:6}}>
                    <div style={{fontSize:9,fontWeight:700,color:'#5DADE2',letterSpacing:0.5,marginBottom:3}}>{projName} ({groupItems.length})</div>
                    {groupItems.map((it:any)=>{
                      if(it.__epic)return(
                        <div key={'e'+it.id} style={{borderTop:'1px solid #1A2838',paddingTop:6,marginTop:6}}>
                          <div style={{display:'flex',alignItems:'center',gap:6,fontSize:11}}>
                            {keyChip(it)}{epicTag(it)}
                            <span style={{color:'#F4F6F8',flex:1,overflow:'hidden',whiteSpace:'nowrap' as const,textOverflow:'ellipsis'}}>{it.name}</span>
                            {byRel&&it.release_month!==relK&&<span title={it.release_month?`Planned for the ${it.release_month} release, not this one`:'Not planned for any release'} style={{fontSize:8,color:'#E8B95A',border:'1px solid #E8B95A',borderRadius:4,padding:'0 5px',whiteSpace:'nowrap' as const}}>{it.release_month?`⚠ ${it.release_month} release`:'⚠ not in the plan'}</span>}
                            {it.carriedOver&&<span title="Placed in an earlier sprint and still running" style={{fontSize:8,color:'#C8973A',border:'1px solid #C8973A',borderRadius:4,padding:'0 5px'}}>↳ carried over</span>}
                            <span style={{color:sc(it.status),fontSize:9,fontWeight:700}}>{it.status||'Backlog'}</span>
                            <span style={{color:'#7A8FA6',fontSize:9,border:'1px solid #243447',borderRadius:4,padding:'0 5px'}}>{it.effort||'M'}</span>
                            <button onClick={()=>placeItem(it,null)} title="Remove from sprint — sends it back to the backlog" style={{background:'none',border:'none',color:'#3A4A5E',fontSize:11,cursor:'pointer'}}>✕</button>
                          </div>
                          <div style={{fontSize:9,color:'#7A8FA6',marginTop:2}}>Epic: sized {it.effort||'M'}, no assigned days, so not counted in Demand</div>
                          {(()=>{const loose=items.filter((x:any)=>x.epic_id===it.id&&!x.sprint_id&&!isReleaseReady(x)&&!ITEM_TERMINAL.includes(x.status))
                            return loose.length>0&&<div style={{fontSize:9,color:'#E8B95A',marginTop:2}} title={loose.map((x:any)=>`${jiraKeyOf(x)||x.item_id} ${x.name}`).join('\n')}>⚠ {loose.length} open stor{loose.length!==1?'ies':'y'} under this epic {loose.length!==1?'aren\'t':'isn\'t'} in a sprint: {loose.map((x:any)=>jiraKeyOf(x)||x.item_id).join(', ')}</div>})()}
                        </div>
                      )
                      const myAsg=itemAssignments.filter((a:any)=>a.item_id===it.id)
                      const available=people.filter((p:any)=>p.active&&!myAsg.some((a:any)=>a.person_id===p.id))
                      const hasNoOne=myAsg.length===0
                      return(
                        <div key={it.id} style={{borderTop:'1px solid #1A2838',paddingTop:6,marginTop:6}}>
                          <div style={{display:'flex',alignItems:'center',gap:6,fontSize:11}}>
                            {keyChip(it)}
                            <span style={{color:'#F4F6F8',flex:1,overflow:'hidden',whiteSpace:'nowrap' as const,textOverflow:'ellipsis'}}>{rt(it.request_type)} {it.name}</span>
                            {byRel&&it.release_month!==relK&&<span title={it.release_month?`Planned for the ${it.release_month} release, not this one`:'Not planned for any release'} style={{fontSize:8,color:'#E8B95A',border:'1px solid #E8B95A',borderRadius:4,padding:'0 5px',whiteSpace:'nowrap' as const}}>{it.release_month?`⚠ ${it.release_month} release`:'⚠ not in the plan'}</span>}
                            {it.carriedOver&&<span title={`Originally placed in an earlier sprint — real work extends into this one`} style={{fontSize:8,color:'#C8973A',border:'1px solid #C8973A',borderRadius:4,padding:'0 5px'}}>↳ carried over</span>}
                            <span style={{color:sc(it.status),fontSize:9,fontWeight:700}}>{it.status}</span>
                            <span style={{color:'#7A8FA6',fontSize:9,border:'1px solid #243447',borderRadius:4,padding:'0 5px'}}>{it.effort||'M'}</span>
                            <button onClick={()=>placeItem(it,null)} title="Remove from sprint — sends it back to the backlog, whether it's carried over or not" style={{background:'none',border:'none',color:'#3A4A5E',fontSize:11,cursor:'pointer'}}>✕</button>
                          </div>
                          {hasNoOne&&<div style={{fontSize:9,color:'#E8B95A',marginTop:2}}>⚠ No one assigned — not counted toward demand</div>}
                          <div style={{display:'flex',gap:5,flexWrap:'wrap' as const,marginTop:4,alignItems:'center'}}>
                            {myAsg.map((a:any)=>{
                              const person=people.find((p:any)=>p.id===a.person_id)
                              const flagged=stats.notBudgeted.some((n:any)=>n.id===a.id)
                              return(
                                <span key={a.id} title={flagged?'Not originally budgeted for this initiative':undefined}
                                  style={{fontSize:9,background:flagged?'rgba(232,185,90,0.15)':'#1E3048',border:'1px solid '+(flagged?'#E8B95A':'#243447'),borderRadius:10,padding:'2px 7px',color:flagged?'#E8B95A':'#F4F6F8',display:'flex',alignItems:'center',gap:4}}>
                                  {person?.name||'—'} · {((a.hours||0)/8).toFixed(1)}d{flagged?' ⚠':''}
                                  <span onClick={()=>removeAssignment(a.id,it.id)} style={{cursor:'pointer',color:'#7A8FA6'}}>✕</span>
                                </span>
                              )
                            })}
                            {assignOpen===it.id?(
                              <div style={{display:'flex',gap:4,alignItems:'center'}}>
                                <select value={assignPerson} onChange={e=>setAssignPerson(e.target.value)} style={{fontSize:9,background:'#0D1B2A',border:'1px solid #243447',borderRadius:5,color:'#F4F6F8',padding:'2px 4px'}}>
                                  <option value="">Person…</option>
                                  {available.map((p:any)=><option key={p.id} value={p.id}>{p.name}</option>)}
                                </select>
                                <input type="number" step="0.5" value={assignDays} onChange={e=>setAssignDays(e.target.value)} title="Days" style={{width:40,fontSize:9,background:'#0D1B2A',border:'1px solid #243447',borderRadius:5,color:'#F4F6F8',padding:'2px 4px'}}/>
                                <button onClick={()=>{if(assignPerson){addAssignment(it.id,assignPerson,parseFloat(assignDays)||1);setAssignOpen(null);setAssignPerson('');setAssignDays('1')}}}
                                  style={{fontSize:9,background:'#27AE60',border:'none',borderRadius:5,color:'#fff',fontWeight:700,padding:'2px 8px',cursor:'pointer'}}>+</button>
                                <button onClick={()=>setAssignOpen(null)} style={{fontSize:9,background:'none',border:'none',color:'#7A8FA6',cursor:'pointer'}}>✕</button>
                              </div>
                            ):(
                              <button onClick={()=>{setAssignOpen(it.id);setAssignPerson('');setAssignDays('1')}} style={{fontSize:9,background:'none',border:'1px dashed #243447',borderRadius:10,color:'#7A8FA6',padding:'2px 8px',cursor:'pointer'}}>+ Assign</button>
                            )}
                          </div>
                        </div>
                      )
                    })}
                  </div>
                ))}

                {stats.atRiskItems.length>0&&!sprint.closed&&!lockSections&&(()=>{
                  const riskGroups=groupByProject(stats.atRiskItems)
                  return(
                    <div style={{marginTop:14,paddingTop:10,borderTop:'1px dashed #3A4A5E'}}>
                      <div style={{fontSize:10,fontWeight:700,color:'#C8973A',letterSpacing:0.5,marginBottom:6}}>📅 PLANNED FOR THIS TIMEFRAME — NOT YET IN THE SPRINT</div>
                      <div style={{fontSize:9,color:'#7A8FA6',marginBottom:8,lineHeight:1.4}}>These items already have real dates (from Roadmap) that fall inside this sprint's window, but haven't been added yet.</div>
                      {riskGroups.map(([projName,groupItems]:any)=>(
                        <div key={projName} style={{marginBottom:8}}>
                          <div style={{fontSize:9,fontWeight:700,color:'#5DADE2',letterSpacing:0.5,marginBottom:3}}>{projName} ({groupItems.length})</div>
                          {groupItems.map((it:any)=>(
                            <div key={it.id} style={{display:'flex',alignItems:'center',gap:6,fontSize:10,padding:'4px 0',borderTop:'1px solid #1A2838'}}>
                              <span style={{minWidth:72,flexShrink:0,display:'inline-flex'}}>{keyChip(it)}</span>
                              <span style={{color:'#F4F6F8',flex:1,overflow:'hidden',whiteSpace:'nowrap' as const,textOverflow:'ellipsis'}}>{rt(it.request_type)} {it.name}</span>
                              <span style={{color:'#7A8FA6',fontSize:9,whiteSpace:'nowrap' as const}}>{it.start_date} – {it.end_date}</span>
                              <span style={{color:sc(it.status),fontSize:9,fontWeight:700}}>{it.status}</span>
                              <button onClick={()=>placeItem(it,sprint.id)} style={{fontSize:9,background:'#27AE60',border:'none',borderRadius:5,color:'#fff',fontWeight:700,padding:'3px 9px',cursor:'pointer',flexShrink:0}}>+ Add to {sprintLabel(sprint,ix+1)}</button>
                            </div>
                          ))}
                        </div>
                      ))}
                    </div>
                  )
                })()}
              </div>
            )
          })}

          <div style={{display:'flex',gap:6,marginBottom:20}}>
            <input type="date" value={newSprintStart[team]||''} onChange={e=>setNewSprintStart((p:any)=>({...p,[team]:e.target.value}))}
              title={lastEnd?`Last sprint ended ${lastEnd}`:undefined}
              style={{background:'#12202F',border:'1px dashed #243447',borderRadius:6,color:'#F4F6F8',fontSize:11,padding:'6px 8px'}}/>
            <input value={newSprintName[team]||''} onChange={e=>setNewSprintName((p:any)=>({...p,[team]:e.target.value}))}
              onKeyDown={e=>{if(e.key==='Enter'&&newSprintStart[team])createSprint(team,newSprintStart[team])}}
              placeholder="Sprint name (optional)" title="Optional sprint name; leave blank for the default"
              style={{background:'#12202F',border:'1px dashed #243447',borderRadius:6,color:'#F4F6F8',fontSize:11,padding:'6px 8px',width:200}}/>
            <button onClick={()=>createSprint(team,newSprintStart[team])} disabled={!newSprintStart[team]}
              style={{background:'#27AE60',border:'none',borderRadius:6,color:'#fff',fontSize:11,fontWeight:700,padding:'6px 14px',cursor:'pointer',opacity:newSprintStart[team]?1:0.5}}>+ New Sprint</button>
          </div>

          {lockSections&&lockSections.map((sec:any)=>(
            <div key={sec.key} style={{marginBottom:18}}>
              <div style={{fontSize:11,fontWeight:700,color:sec.missed?'#E74C3C':LOCK_CLR,letterSpacing:1,marginBottom:2}}>{sec.title} ({sec.list.length} to place)</div>
              <div style={{fontSize:9,color:'#7A8FA6',marginBottom:4,lineHeight:1.4}}>{sec.sub}</div>
              {!sec.missed&&<div style={{fontSize:11,fontWeight:700,marginBottom:8,color:sec.list.length?'#E8B95A':'#27AE60'}}>{sec.list.length
                ?`⚠ ${sec.list.length} of ${sec.total} planned for this release not covered yet: each needs a sprint that ends by ${sec.lock}, or to reach Ready to Release`
                :`✓ All ${sec.total} planned for this release are covered (done, Ready to Release, or in a sprint that ends by ${sec.lock})`}</div>}
              {sec.list.length===0&&<div style={{fontSize:11,color:'#7A8FA6',fontStyle:'italic',marginBottom:6}}>Nothing at risk for this lock: everything planned is in a sprint that ends in time.</div>}
              {groupByProject(sec.list).map(([projName,groupItems]:any)=>{
                const proj=projects.find((p:any)=>p.name===projName)
                return(
                  <div key={projName} style={{marginBottom:10}}>
                    <div style={{display:'flex',alignItems:'center',gap:6,fontSize:10,fontWeight:700,color:'#F4F6F8',marginBottom:4}}>
                      <span style={{width:7,height:7,borderRadius:2,background:proj?.color||'#3A4A5E',flexShrink:0,opacity:proj?1:0.4}}/>
                      <span style={{overflow:'hidden',whiteSpace:'nowrap' as const,textOverflow:'ellipsis'}}>{projName}</span>
                      <span style={{color:'#7A8FA6',fontWeight:400}}>({groupItems.length})</span>
                    </div>
                    {groupItems.map((it:any)=>poolRow(it,sec.missed?undefined:sec.lock))}
                  </div>
                )
              })}
            </div>
          ))}
          {!lockSections&&<>
          <div style={{fontSize:11,fontWeight:700,color:'#5DADE2',letterSpacing:1,marginBottom:8}}>{byRel&&poolScope==='release'?'PLANNED FOR THIS RELEASE':byRel&&poolScope==='quarter'?'PLANNED THIS QUARTER':'READY BACKLOG'} — BY INITIATIVE</div>
          {readyBacklog.length===0&&<div style={{fontSize:11,color:'#7A8FA6',fontStyle:'italic'}}>{byRel&&poolScope!=='all'?'Everything planned here is in a sprint. Plan more on the Planning tab, or show the whole backlog.':'Nothing left in the backlog right now.'}</div>}
          {readyGroups.map(([projName,groupItems]:any)=>{
            const proj=projects.find((p:any)=>p.name===projName)
            return(
              <div key={projName} style={{marginBottom:12}}>
                <div style={{display:'flex',alignItems:'center',gap:6,fontSize:10,fontWeight:700,color:'#F4F6F8',marginBottom:4}}>
                  {proj?<span style={{width:7,height:7,borderRadius:2,background:proj.color||'#3A4A5E',flexShrink:0}}/>:<span style={{width:7,height:7,borderRadius:2,background:'#3A4A5E',flexShrink:0,opacity:0.4}}/>}
                  <span style={{overflow:'hidden',whiteSpace:'nowrap' as const,textOverflow:'ellipsis'}}>{projName}</span>
                  <span style={{color:'#7A8FA6',fontWeight:400}}>({groupItems.length})</span>
                </div>
                {groupItems.map((it:any)=>poolRow(it))}
              </div>
            )
          })}
          </>}
        </div>

        {/* RIGHT — Alerts, kept out of the planning flow but always visible */}
        <div style={{width:340,flexShrink:0,position:'sticky' as const,top:0,maxHeight:'calc(100vh - 120px)',overflowY:'auto' as const,paddingRight:4}}>
          {releaseStatus.length>0&&<div style={{marginBottom:18}}>
            <div style={{fontSize:11,fontWeight:700,color:'#5DADE2',letterSpacing:1,marginBottom:4}}>📦 RELEASE STATUS · {team}</div>
            <div style={{fontSize:9.5,color:'#7A8FA6',marginBottom:8,lineHeight:1.4}}>Everything scheduled for each release and where it stands. A release drops off once all of it is done.</div>
            {releaseStatus.map((r:any)=>{
              const open=relOpen[r.k]??(r.k===relK||(!byRel&&r===releaseStatus[0]))
              const seg=(n:number,c:string)=>n>0&&<div style={{width:`${n/r.total*100}%`,background:c}}/>
              return(
                <div key={r.k} style={{background:'#12202F',border:'1px solid '+(r.k===relK?'#3A5A7A':'#243447'),borderRadius:8,padding:'8px 10px',marginBottom:8}}>
                  <div onClick={()=>setRelOpen((o:any)=>({...o,[r.k]:!open}))} style={{cursor:'pointer'}}>
                    <div style={{display:'flex',alignItems:'center',gap:6,fontSize:11,fontWeight:700,color:'#F4F6F8'}}>
                      <span style={{color:'#7A8FA6',fontSize:9}}>{open?'▾':'▸'}</span>{r.name}
                      <span style={{marginLeft:'auto',fontSize:10,color:r.pct===100?'#27AE60':'#C8D4E0'}}>{r.pct}%</span>
                    </div>
                    <div style={{fontSize:9,color:'#7A8FA6',margin:'2px 0 5px 13px'}}>Releases {r.date}{r.lock?` · 🔒 scope lock ${r.lock}`:''}</div>
                    <div style={{display:'flex',height:6,borderRadius:3,overflow:'hidden',background:'#1A2838'}}>
                      {seg(r.done.length,'#16A085')}{seg(r.ready.length,'#27AE60')}{seg(r.inSprint.length,'#5DADE2')}{seg(r.toPlan.length,'#E8B95A')}
                    </div>
                    <div style={{display:'flex',flexWrap:'wrap' as const,gap:'2px 10px',fontSize:9,marginTop:4}}>
                      <span style={{color:'#16A085'}}>{r.done.length} done</span><span style={{color:'#27AE60'}}>{r.ready.length} ready</span>
                      <span style={{color:'#5DADE2'}}>{r.inSprint.length} in a sprint</span><span style={{color:r.toPlan.length?'#E8B95A':'#7A8FA6'}}>{r.toPlan.length} to place</span>
                    </div>
                  </div>
                  {open&&groupByProject(r.rows.map((x:any)=>({...x,__orig:x,
                      // A story sits with its epic, under the epic's initiative
                      parent_project:!x.__epic&&x.epic_id?(epicRows.find((e:any)=>e.id===x.epic_id)?.parent_project||x.parent_project):x.parent_project}))).map(([projName,grp]:any)=>{
                    const rows=grp.map((x:any)=>x.__orig)
                    // One line: key, name, status (indent: a story under its epic)
                    const line=(it:any,indent=false)=>{const st=r.stateOf(it),done=st==='done'
                      return(
                        <div key={(it.__epic?'e':'i')+it.id} title={`${it.name}\n${it.status||'Backlog'}${st==='inSprint'?' · in '+r.sprintName(it):st==='toPlan'?' · not in a sprint that ends by '+(r.lock||r.date):''}`}
                          style={{display:'flex',alignItems:'center',gap:5,fontSize:10,padding:'1px 0',paddingLeft:indent?12:0,opacity:done?0.55:1}}>
                          <span style={{flexShrink:0}}>{keyChip(it)}</span>
                          <span style={{color:'#C8D4E0',flex:1,minWidth:0,overflow:'hidden',whiteSpace:'nowrap' as const,textOverflow:'ellipsis',textDecoration:done?'line-through':'none'}}>{it.name}</span>
                          <span style={{color:st==='toPlan'?'#E8B95A':sc(it.status),fontSize:8.5,fontWeight:700,flexShrink:0}}>{st==='toPlan'&&!it.sprint_id?'⚠ ':''}{it.status||'Backlog'}</span>
                        </div>)}
                    // Epics (in this release, or the epic of a story that is), each with its stories underneath
                    const epicIds:string[]=[]
                    for(const it of rows){const id=it.__epic?it.id:it.epic_id;if(id&&!epicIds.includes(id))epicIds.push(id)}
                    const loose=rows.filter((it:any)=>!it.__epic&&!it.epic_id)
                    const CANCEL=['Killed','Will Not Implement',"Won't Do",'Cancelled','Canceled']
                    return(
                      <div key={projName} style={{marginTop:7}}>
                        <div style={{fontSize:9,fontWeight:700,color:'#C8D4E0',marginBottom:3,overflow:'hidden',whiteSpace:'nowrap' as const,textOverflow:'ellipsis'}}>{projName} <span style={{color:'#7A8FA6',fontWeight:400}}>({rows.length})</span></div>
                        {epicIds.map(eid=>{
                          const ep=rows.find((x:any)=>x.__epic&&x.id===eid)||epicRows.find((x:any)=>x.id===eid)
                          if(!ep)return null
                          const kids=rows.filter((x:any)=>!x.__epic&&x.epic_id===eid)
                          // Completion: all of the epic's stories and bugs (any release), cancelled ones left out
                          const all=items.filter((x:any)=>x.epic_id===eid&&!CANCEL.includes(x.status))
                          const doneN=all.filter((x:any)=>ITEM_TERMINAL.includes(x.status)).length,readyN=all.filter((x:any)=>RELEASE_READY.includes(x.status)).length
                          // Ready to Release counts as complete in the % and the count
                          const pct=all.length?Math.round((doneN+readyN)/all.length*100):(countsAsDone(ep.status)?100:0)
                          const inRel=rows.includes(ep)
                          return(
                            <div key={'ep'+eid} style={{marginBottom:5,background:'rgba(176,124,224,0.05)',border:'1px solid rgba(176,124,224,0.22)',borderRadius:5,padding:'3px 5px'}}>
                              <div title={`${ep.name}\n${ep.status||'Backlog'} · ${doneN+readyN} of ${all.length} stories complete (${doneN} done${readyN?`, ${readyN} ready to release`:''})${inRel?'':'\nThe epic itself is in another release; its stories below are in this one'}`}
                                style={{display:'flex',alignItems:'center',gap:5,fontSize:10}}>
                                <span style={{flexShrink:0}}>{keyChip(ep)}</span>{epicTag(ep)}
                                <span style={{color:'#F4F6F8',fontWeight:700,flex:1,minWidth:0,overflow:'hidden',whiteSpace:'nowrap' as const,textOverflow:'ellipsis'}}>{ep.name}</span>
                                {inRel&&<span style={{color:sc(ep.status),fontSize:8.5,fontWeight:700,flexShrink:0}}>{ep.status||'Backlog'}</span>}
                              </div>
                              <div style={{display:'flex',alignItems:'center',gap:6,margin:'3px 0 2px'}}>
                                <div style={{flex:1,display:'flex',height:4,borderRadius:2,overflow:'hidden',background:'#1A2838'}}>
                                  {all.length>0&&<div style={{width:`${doneN/all.length*100}%`,background:'#16A085'}}/>}
                                  {all.length>0&&<div style={{width:`${readyN/all.length*100}%`,background:'#27AE60'}}/>}
                                </div>
                                <span style={{fontSize:8.5,color:pct===100?'#27AE60':'#C8D4E0',fontWeight:700,flexShrink:0}}>{pct}%</span>
                                <span style={{fontSize:8.5,color:'#7A8FA6',flexShrink:0}}>{doneN+readyN}/{all.length} done</span>
                              </div>
                              {kids.map((k:any)=>line(k,true))}
                            </div>)
                        })}
                        {loose.length>0&&epicIds.length>0&&<div style={{fontSize:8.5,color:'#7A8FA6',margin:'4px 0 1px'}}>Not in an epic</div>}
                        {loose.map((it:any)=>line(it))}
                      </div>)
                  })}
                </div>)
            })}
          </div>}
          <div style={{fontSize:11,fontWeight:700,color:'#E74C3C',letterSpacing:1,marginBottom:10}}>⚠ ALERTS</div>
          <div style={{fontSize:10,color:'#7A8FA6',marginBottom:10,lineHeight:1.4}}>Who's overcommitted, across sprint work and everything else. Items that just need scheduling now live in each sprint's own "Planned for this timeframe" panel instead.</div>
          {allStats.every(({stats}:any)=>!stats.perPerson.some((p:any)=>p.over))&&(
            <div style={{fontSize:11,color:'#7A8FA6',fontStyle:'italic'}}>Nothing at risk right now.</div>
          )}
          {allStats.map(({sprint,ix,stats}:any)=>{
            if(!stats.perPerson.some((p:any)=>p.over))return null
            return(
              <div key={sprint.id} style={{background:'#12202F',border:'1px solid rgba(231,76,60,0.4)',borderRadius:8,padding:'10px 12px',marginBottom:12}}>
                <div style={{fontSize:10,fontWeight:700,color:'#F4F6F8',marginBottom:6}}>{sprintLabel(sprint,ix+1)} <span style={{color:'#7A8FA6',fontWeight:400}}>({sprint.start_date})</span></div>
                {stats.perPerson.filter((p:any)=>p.over).map((p:any,ix2:number)=>{
                  const key=`${sprint.id}-${p.person.id}`
                  const open=alertDrill===key
                  return(
                    <div key={ix2} style={{marginBottom:4}}>
                      <div onClick={()=>setAlertDrill(open?null:key)} title="Click to see what's contributing"
                        style={{fontSize:10,color:'#E74C3C',cursor:'pointer',textDecoration:'underline dotted'}}>
                        ⚠ <b>{p.person.name}</b> assigned {p.assignedDays.toFixed(1)}d of real sprint work — {Math.round(p.pct*100)}% of this sprint's {p.sprintDays}d
                      </div>
                      {open&&(
                        <div style={{background:'#0D1B2A',border:'1px solid #243447',borderRadius:6,padding:'7px 9px',marginTop:3}}>
                          <div style={{fontSize:8,fontWeight:700,color:'#7A8FA6',marginBottom:2}}>SPRINT WORK</div>
                          {p.sprintBreakdown.map((b:any,ix5:number)=>(
                            <div key={ix5} style={{display:'flex',justifyContent:'space-between',fontSize:9,color:'#F4F6F8',marginBottom:2}}>
                              <span style={{overflow:'hidden',whiteSpace:'nowrap' as const,textOverflow:'ellipsis',maxWidth:220}}>{b.itemCode} {b.itemName} <span style={{color:'#7A8FA6'}}>({b.projectName})</span></span>
                              <span style={{color:'#7A8FA6',flexShrink:0,marginLeft:6}}>{b.days.toFixed(1)}d</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}
// ── Budget: portfolio model shared by the Dashboard, the Projects breakdown and the Excel export ──
// One record per initiative: its roster lines costed by month, rolled into fiscal years
// and quarters (Deckers FY, Apr–Mar), plus the hours actually logged on its items.
const fyKeyOf=(monthKey:string)=>fyOf(`${monthKey}-15`)
const fyRange=(fy:number)=>`Apr ${fy-1} – Mar ${fy}`
const fmtK=(n:number)=>{
  const a=Math.abs(n),sign=n<0?'-':''
  if(a>=1e6)return`${sign}$${(a/1e6).toFixed(a>=1e7?1:2)}M`
  if(a>=1e3)return`${sign}$${Math.round(a/1e3)}k`
  return`${sign}$${Math.round(a)}`
}
const fmtShortDate=(iso:string|null|undefined)=>iso?new Date(iso+'T12:00:00').toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric'}):'—'
const BUDGET_STATUS_COLOR:any={approved:'#27AE60',requested:'#5DADE2',draft:'#7A8FA6',rejected:'#E74C3C'}
const budgetStatusOf=(p:any)=>p?.budget_status||'draft'
// Dashboard/Projects filters: a delivery team and a worker type. Named people match on their own
// team and type; an open role has no person yet, so it counts toward its project's team and is
// left out once a Contractor or FTE filter is on (nobody knows yet which it will be).
const personTypeOf=(p:any)=>p?.type==='fte'?'fte':'contractor'
function budgetPersonPasses(p:any,f:any){
  if(!f)return true
  if(f.team!=='All'&&(p?.team||'')!==f.team)return false
  if(f.type!=='all'&&personTypeOf(p)!==f.type)return false
  return true
}
function budgetLinePasses(l:any,project:any,f:any){
  if(!f)return true
  if(l.person)return budgetPersonPasses(l.person,f)
  if(f.type!=='all')return false
  return f.team==='All'||project.team===f.team
}
const budgetFilterOn=(f:any)=>!!f&&(f.team!=='All'||f.type!=='all')
function budgetPortfolio(projects:any[],projectRoles:any[],roles:any[],people:any[],items:any[],itemAssignments:any[],filter?:any){
  return projects.map((project:any)=>{
    const unset=!project.ongoing&&(!project.start_date||!project.end_date)
    const allLines=projectBudgetLines(project,projectRoles,roles,people,items)
    const lines=allLines.filter((l:any)=>budgetLinePasses(l,project,filter)).map((l:any)=>{
      const byFy=new Map<number,{cost:number,hours:number,q:number[]}>()
      for(const m of l.months){
        const{fy,quarter}=fyKeyOf(m.key)
        const cur=byFy.get(fy)||{cost:0,hours:0,q:[0,0,0,0]}
        cur.cost+=m.cost;cur.hours+=m.hours;cur.q[quarter-1]+=m.cost
        byFy.set(fy,cur)
      }
      const split=splitCapexOpex(l.cost,l.role,project.budget_type)
      return{...l,byFy,capex:split.capex,opex:split.opex}
    })
    const byFy=new Map<number,{cost:number,capex:number,opex:number,q:number[]}>()
    for(const l of lines){
      for(const[fy,v] of l.byFy.entries()){
        const cur=byFy.get(fy)||{cost:0,capex:0,opex:0,q:[0,0,0,0]}
        const sp=splitCapexOpex(v.cost,l.role,project.budget_type)
        cur.cost+=v.cost;cur.capex+=sp.capex;cur.opex+=sp.opex
        v.q.forEach((c:number,i:number)=>cur.q[i]+=c)
        byFy.set(fy,cur)
      }
    }
    const acAll=projectActual(project,items,itemAssignments,people,roles)
    const acRows=acAll.rows.filter((a:any)=>budgetPersonPasses(people.find((p:any)=>p.id===a.person_id),filter))
    const ac={rows:acRows,total:acRows.reduce((s:number,a:any)=>s+a.cost,0)}
    const actualByFy=new Map<number,number>()
    for(const row of ac.rows)for(const m of monthlyHoursCost(row.hours,row.rate,row.item_start,row.item_end)){
      const{fy}=fyKeyOf(m.key);actualByFy.set(fy,(actualByFy.get(fy)||0)+m.cost)
    }
    const total=lines.reduce((s:number,l:any)=>s+l.cost,0)
    const capex=lines.reduce((s:number,l:any)=>s+l.capex,0)
    const done=PROJECT_TERMINAL.includes(project.status)
    const today=localISO(new Date())
    const end=project.ongoing?null:project.end_date
    const elapsedPct=(!project.start_date||!end)?null:Math.min(100,Math.max(0,Math.round(((+new Date(today+'T12:00:00'))-(+new Date(project.start_date+'T12:00:00')))/Math.max(1,(+new Date(end+'T12:00:00'))-(+new Date(project.start_date+'T12:00:00')))*100)))
    // In scope under the filters: it has matching people, or (team filter only) it belongs to that team.
    const inScope=!budgetFilterOn(filter)||lines.length>0||ac.total>0||(filter.type==='all'&&project.team===filter.team)
    return{project,lines,allLineCount:allLines.length,inScope,unset,total,capex,opex:total-capex,byFy,actual:ac.total,actualRows:ac.rows,actualByFy,done,
      status:budgetStatusOf(project),elapsedPct,spentPct:total>0?Math.round(ac.total/total*100):null,
      named:lines.filter((l:any)=>l.named),tbh:lines.filter((l:any)=>!l.named)}
  })
}
const fyCostOf=(r:any,fy:number)=>r.byFy.get(fy)?.cost||0

// ── Dashboard: the FY at a glance and what needs attention ──
function BudgetDashboardView({portfolio,fy,setFy,fyOptions,people,roles,projects,projectRoles,items,openProject,filter,setFilter,teamOptions}:any){
  const curFy=fyOf(localISO(new Date())).fy
  const curQ=fyOf(localISO(new Date())).quarter
  const inFy=portfolio.filter((r:any)=>fyCostOf(r,fy)>0)
  const approved=inFy.filter((r:any)=>r.status==='approved')
  const pending=inFy.filter((r:any)=>r.status!=='approved'&&r.status!=='rejected')
  const sumFy=(rows:any[])=>rows.reduce((s:number,r:any)=>s+fyCostOf(r,fy),0)
  const approvedTotal=sumFy(approved),pendingTotal=sumFy(pending),planTotal=approvedTotal+pendingTotal
  const capexTotal=[...approved,...pending].reduce((s:number,r:any)=>s+(r.byFy.get(fy)?.capex||0),0)
  // What the active roster costs over the FY whether or not it's on a project — the ceiling the plan draws from.
  const fyMonths=[1,2,3,4].flatMap(q=>fiscalQuarterMonthKeys(fy,q))
  const activePeople=people.filter((p:any)=>p.active!==false&&budgetPersonPasses(p,filter))
  const rosterQ=[1,2,3,4].map(q=>fiscalQuarterMonthKeys(fy,q).reduce((s:number,k:string)=>s+activePeople.reduce((t:number,p:any)=>t+personMonthCost(p,k,roles),0),0))
  const rosterTotal=rosterQ.reduce((a,b)=>a+b,0)
  const namedPlanQ=[0,1,2,3].map(qi=>[...approved,...pending].reduce((s:number,r:any)=>s+r.named.reduce((t:number,l:any)=>t+(l.byFy.get(fy)?.q[qi]||0),0),0))
  const namedPlan=namedPlanQ.reduce((a,b)=>a+b,0)
  const tbhPlan=[...approved,...pending].reduce((s:number,r:any)=>s+r.tbh.reduce((t:number,l:any)=>t+(l.byFy.get(fy)?.cost||0),0),0)
  const actualFy=portfolio.reduce((s:number,r:any)=>s+(r.actualByFy.get(fy)||0),0)
  const liveInFy=inFy.filter((r:any)=>r.project.start_date&&r.project.start_date<=localISO(new Date()))
  const withActuals=liveInFy.filter((r:any)=>(r.actualByFy.get(fy)||0)>0)
  const qApproved=[0,1,2,3].map(i=>approved.reduce((s:number,r:any)=>s+(r.byFy.get(fy)?.q[i]||0),0))
  const qPending=[0,1,2,3].map(i=>pending.reduce((s:number,r:any)=>s+(r.byFy.get(fy)?.q[i]||0),0))
  const qMax=Math.max(1,...[0,1,2,3].map(i=>Math.max(qApproved[i]+qPending[i],rosterQ[i])))

  // ── Insights — each one names the projects or people behind it ──
  const insights:{sev:'critical'|'warning'|'info'|'good',text:any,key:string}[]=[]
  const today=localISO(new Date())
  const soon=localISO(new Date(Date.now()+45*86400000))
  const unapprovedLive=portfolio.filter((r:any)=>!r.done&&r.status!=='approved'&&r.total>0&&r.project.start_date&&r.project.start_date<=soon)
    .sort((a:any,b:any)=>b.total-a.total)
  if(unapprovedLive.length){
    const started=unapprovedLive.filter((r:any)=>r.project.start_date<=today)
    insights.push({sev:'critical',key:'unapproved',text:<><b>{fmtK(unapprovedLive.reduce((s:number,r:any)=>s+r.total,0))}</b> of work is running or starts within 45 days without an approved budget ({started.length} already started): {unapprovedLive.slice(0,5).map((r:any,i:number)=><span key={r.project.id}>{i?', ':''}<ProjLink r={r} openProject={openProject}/> <span style={{color:'#7A8FA6'}}>{fmtK(r.total)}</span></span>)}{unapprovedLive.length>5?` and ${unapprovedLive.length-5} more`:''}.</>})
  }
  // People planned past 100% in any month of the FY
  const{perPerson,byProject}=capacityByMonth(projects,projectRoles,people,roles,items)
  const overs:any[]=[]
  for(const p of activePeople){
    const pm=perPerson.get(p.id);if(!pm)continue
    let worst:any=null
    for(const k of fyMonths){const v=pm.get(k);if(v&&v.pct>100.5&&(!worst||v.pct>worst.pct))worst={key:k,pct:v.pct}}
    if(worst){
      const months=fyMonths.filter(k=>(pm.get(k)?.pct||0)>100.5).length
      overs.push({person:p,worst,months,projects:(byProject.get(p.id)?.get(worst.key)||[]).map((x:any)=>`${x.project} ${Math.round(x.pct)}%`)})
    }
  }
  overs.sort((a,b)=>b.worst.pct-a.worst.pct)
  if(overs.length)insights.push({sev:'warning',key:'over',text:<><b>{overs.length} {overs.length===1?'person is':'people are'} planned over 100%</b> in FY{fy}: {overs.slice(0,3).map((o:any,i:number)=><span key={o.person.id}>{i?'; ':''}<b style={{color:'#F4F6F8'}}>{o.person.name}</b> peaks at {Math.round(o.worst.pct)}% in {monthLabel(o.worst.key)} ({o.months} month{o.months!==1?'s':''} over; {o.projects.join(', ')})</span>)}{overs.length>3?` and ${overs.length-3} more`:''}. Those months are costed twice.</>})
  if(rosterTotal>0){
    const pct=Math.round(namedPlan/rosterTotal*100)
    if(pct<85)insights.push({sev:'info',key:'bench',text:<>Named people are planned on projects for <b>{pct}%</b> of what the roster costs in FY{fy} ({fmtK(namedPlan)} of {fmtK(rosterTotal)}). About <b>{fmtK(rosterTotal-namedPlan)}</b> of roster time has no project behind it yet.</>})
    else if(pct>105)insights.push({sev:'warning',key:'bench',text:<>Named people are planned for <b>{pct}%</b> of what the roster costs in FY{fy} ({fmtK(namedPlan)} vs {fmtK(rosterTotal)}): more work than the team can carry.</>})
  }
  if(tbhPlan>0){
    const tbhProjects=inFy.filter((r:any)=>r.tbh.some((l:any)=>(l.byFy.get(fy)?.cost||0)>0))
    insights.push({sev:'info',key:'tbh',text:<><b>{fmtK(tbhPlan)}</b> of FY{fy} is for roles with nobody named yet, on {tbhProjects.length} project{tbhProjects.length!==1?'s':''}: {tbhProjects.slice(0,5).map((r:any,i:number)=><span key={r.project.id}>{i?', ':''}<ProjLink r={r} openProject={openProject}/></span>)}{tbhProjects.length>5?` and ${tbhProjects.length-5} more`:''}.</>})
  }
  const noDates=portfolio.filter((r:any)=>r.inScope&&!r.done&&r.unset)
  if(noDates.length)insights.push({sev:'warning',key:'nodates',text:<><b>{noDates.length} open project{noDates.length!==1?'s have':' has'} no dates</b>, so {noDates.length!==1?'they cost':'it costs'} $0 here{noDates.some((r:any)=>r.lines.length)?(noDates.length===1?' even though it has people on it':' even though some have people on them'):''}: {noDates.slice(0,6).map((r:any,i:number)=><span key={r.project.id}>{i?', ':''}<ProjLink r={r} openProject={openProject}/>{r.lines.length?<span style={{color:'#7A8FA6'}}> ({r.lines.length} on roster)</span>:null}</span>)}{noDates.length>6?` and ${noDates.length-6} more`:''}.</>})
  const noRoster=portfolio.filter((r:any)=>r.inScope&&!r.done&&!r.unset&&r.allLineCount===0&&((r.project.end_date||'9999')>=fyRangeStart(fy))&&((r.project.start_date||'')<=fyRangeEnd(fy)))
  if(noRoster.length)insights.push({sev:'warning',key:'noroster',text:<><b>{noRoster.length} dated project{noRoster.length!==1?'s have':' has'} nobody on the roster</b>, so {noRoster.length!==1?'they show':'it shows'} no cost: {noRoster.map((r:any,i:number)=><span key={r.project.id}>{i?', ':''}<ProjLink r={r} openProject={openProject}/></span>)}.</>})
  const burning=portfolio.filter((r:any)=>!r.done&&r.elapsedPct!=null&&r.spentPct!=null&&r.spentPct-r.elapsedPct>15)
  if(burning.length)insights.push({sev:'critical',key:'burn',text:<><b>Spending ahead of schedule:</b> {burning.map((r:any,i:number)=><span key={r.project.id}>{i?', ':''}<ProjLink r={r} openProject={openProject}/> ({r.spentPct}% spent, {r.elapsedPct}% of time gone)</span>)}.</>})
  if(liveInFy.length&&withActuals.length<liveInFy.length)insights.push({sev:'info',key:'actuals',text:<>Actuals only count hours assigned on items. <b>{withActuals.length} of {liveInFy.length}</b> projects running in FY{fy} have any, so the actual figure understates real spend.</>})
  if(planTotal>0){
    const top=[...inFy].sort((a:any,b:any)=>fyCostOf(b,fy)-fyCostOf(a,fy)).slice(0,3)
    const share=Math.round(top.reduce((s:number,r:any)=>s+fyCostOf(r,fy),0)/planTotal*100)
    insights.push({sev:'good',key:'top',text:<>The three biggest projects are <b>{share}%</b> of the FY{fy} plan: {top.map((r:any,i:number)=><span key={r.project.id}>{i?', ':''}<ProjLink r={r} openProject={openProject}/> <span style={{color:'#7A8FA6'}}>{fmtK(fyCostOf(r,fy))}</span></span>)}.</>})
  }
  const sevStyle:any={critical:{c:'#E74C3C',i:'⛔',l:'Act now'},warning:{c:'#E8B95A',i:'⚠',l:'Check'},info:{c:'#5DADE2',i:'ℹ',l:'Note'},good:{c:'#27AE60',i:'✓',l:'Context'}}
  const sevOrder:any={critical:0,warning:1,info:2,good:3}
  insights.sort((a,b)=>sevOrder[a.sev]-sevOrder[b.sev])

  const ranked=[...inFy].sort((a:any,b:any)=>fyCostOf(b,fy)-fyCostOf(a,fy))
  const rankMax=Math.max(1,...ranked.map((r:any)=>fyCostOf(r,fy)))
  const tile={background:'#12202F',border:'1px solid #243447',borderRadius:10,padding:'14px 18px',flex:1,minWidth:170}
  const tLabel={fontSize:10,fontWeight:700,letterSpacing:0.6,color:'#7A8FA6',textTransform:'uppercase' as const}
  const tBig={fontSize:24,fontWeight:800,color:'#F4F6F8',margin:'4px 0 2px'}
  const tSub={fontSize:11,color:'#7A8FA6'}
  return(
    <div>
      <div style={{display:'flex',alignItems:'center',gap:10,marginBottom:14,flexWrap:'wrap' as const}}>
        <FyPicker fy={fy} setFy={setFy} fyOptions={fyOptions}/>
        <BudgetFilters filter={filter} setFilter={setFilter} teamOptions={teamOptions}/>
        <span style={{fontSize:12,color:'#7A8FA6'}}>{fyRange(fy)}{fy===curFy?` · today is in Q${curQ}`:''}</span>
        <span style={{fontSize:11,color:'#5C6E80',marginLeft:'auto'}}>Includes finished projects' spend in the year. Forecast = roster × allocation × project dates.</span>
      </div>
      <div style={{display:'flex',gap:12,marginBottom:16,flexWrap:'wrap' as const}}>
        <div style={tile}>
          <div style={tLabel}>FY{fy} plan</div>
          <div style={tBig}>{fmtUSD(planTotal)}</div>
          <div style={{display:'flex',height:6,borderRadius:3,overflow:'hidden',background:'#0D1B2A',margin:'6px 0 5px',gap:2}}>
            <div title={`Approved ${fmtUSD(approvedTotal)}`} style={{width:`${planTotal?approvedTotal/planTotal*100:0}%`,background:'#27AE60'}}/>
            <div title={`Not yet approved ${fmtUSD(pendingTotal)}`} style={{flex:1,background:'#5DADE2',opacity:pendingTotal?1:0}}/>
          </div>
          <div style={tSub}><span style={{color:'#27AE60'}}>■</span> Approved {fmtK(approvedTotal)} · <span style={{color:'#5DADE2'}}>■</span> Not approved {fmtK(pendingTotal)}</div>
        </div>
        <div style={tile}>
          <div style={tLabel}>Approved</div>
          <div style={{...tBig,color:'#27AE60'}}>{fmtUSD(approvedTotal)}</div>
          <div style={tSub}>{approved.length} project{approved.length!==1?'s':''} · {planTotal?Math.round(approvedTotal/planTotal*100):0}% of the plan</div>
        </div>
        <div style={tile}>
          <div style={tLabel}>Waiting on approval</div>
          <div style={{...tBig,color:'#5DADE2'}}>{fmtUSD(pendingTotal)}</div>
          <div style={tSub}>{pending.length} draft or requested project{pending.length!==1?'s':''}</div>
        </div>
        <div style={tile}>
          <div style={tLabel}>CapEx / OpEx</div>
          <div style={tBig}>{planTotal?Math.round(capexTotal/planTotal*100):0}% <span style={{fontSize:13,color:'#7A8FA6',fontWeight:600}}>CapEx</span></div>
          <div style={tSub}>{fmtK(capexTotal)} CapEx · {fmtK(planTotal-capexTotal)} OpEx</div>
        </div>
        <div style={tile}>
          <div style={tLabel}>Roster cost</div>
          <div style={tBig}>{fmtUSD(rosterTotal)}</div>
          <div style={tSub}>{activePeople.length} active people · {rosterTotal?Math.round(namedPlan/rosterTotal*100):0}% planned on projects</div>
        </div>
        <div style={tile}>
          <div style={tLabel}>Actuals logged</div>
          <div style={tBig}>{fmtUSD(actualFy)}</div>
          <div style={tSub}>hours on items · {withActuals.length} of {liveInFy.length} running projects</div>
        </div>
      </div>

      <div style={{display:'grid',gridTemplateColumns:'minmax(360px,1fr) minmax(420px,1.3fr)',gap:16,marginBottom:16}}>
        <div style={{background:'#12202F',border:'1px solid #243447',borderRadius:10,padding:'14px 18px'}}>
          <div style={{display:'flex',alignItems:'baseline',gap:10,marginBottom:4}}>
            <span style={{fontSize:13,fontWeight:800,color:'#F4F6F8'}}>FY{fy} by quarter</span>
            <span style={{fontSize:10,color:'#7A8FA6',marginLeft:'auto',display:'flex',gap:10}}>
              <span><span style={{color:'#27AE60'}}>■</span> Approved</span><span><span style={{color:'#5DADE2'}}>■</span> Not approved</span><span><span style={{color:'#C8973A'}}>━</span> Roster cost</span>
            </span>
          </div>
          <div style={{display:'flex',alignItems:'flex-end',gap:18,height:190,padding:'22px 6px 0',borderBottom:'1px solid #243447'}}>
            {[0,1,2,3].map(i=>{
              const a=qApproved[i],p=qPending[i],tot=a+p
              const isNow=fy===curFy&&i+1===curQ
              return(
                <div key={i} title={`Q${i+1}: ${fmtUSD(tot)} planned (approved ${fmtUSD(a)}, not approved ${fmtUSD(p)}); roster costs ${fmtUSD(rosterQ[i])}`}
                  style={{flex:1,height:'100%',position:'relative' as const,display:'flex',flexDirection:'column' as const,justifyContent:'flex-end',alignItems:'center',cursor:'default'}}>
                  <div style={{fontSize:11,fontWeight:700,color:'#F4F6F8',marginBottom:4}}>{tot?fmtK(tot):'—'}</div>
                  <div style={{width:'62%',display:'flex',flexDirection:'column' as const,gap:2}}>
                    {p>0&&<div style={{height:`${p/qMax*150}px`,background:'#5DADE2',borderRadius:a>0?'4px 4px 0 0':4}}/>}
                    {a>0&&<div style={{height:`${a/qMax*150}px`,background:'#27AE60',borderRadius:p>0?0:'4px 4px 0 0'}}/>}
                  </div>
                  {rosterQ[i]>0&&<div style={{position:'absolute' as const,left:'12%',right:'12%',bottom:`${rosterQ[i]/qMax*150}px`,borderTop:'2px dashed #C8973A'}}/>}
                  {isNow&&<div style={{position:'absolute' as const,top:-18,fontSize:9,fontWeight:700,color:'#C8973A'}}>NOW</div>}
                </div>
              )
            })}
          </div>
          <div style={{display:'flex',gap:18,padding:'6px 6px 0'}}>
            {[0,1,2,3].map(i=>{
              const ms=fiscalQuarterMonthKeys(fy,i+1)
              return<div key={i} style={{flex:1,textAlign:'center' as const,fontSize:11,color:'#B8C4D0',fontWeight:700}}>Q{i+1}<div style={{fontSize:9,color:'#5C6E80',fontWeight:500}}>{monthLabel(ms[0]).split(' ')[0]}–{monthLabel(ms[2])}</div></div>
            })}
          </div>
          <table style={{width:'100%',borderCollapse:'collapse' as const,marginTop:14,fontSize:11}}>
            <thead><tr>{['','Q1','Q2','Q3','Q4',`FY${fy}`].map((h,i)=><th key={i} style={{textAlign:i?'right' as const:'left' as const,padding:'4px 6px',color:'#7A8FA6',fontSize:10,fontWeight:700,borderBottom:'1px solid #243447'}}>{h}</th>)}</tr></thead>
            <tbody>
              {([['Approved',qApproved,'#27AE60'],['Not approved',qPending,'#5DADE2'],['Total plan',qApproved.map((a,i)=>a+qPending[i]),'#F4F6F8'],['Roster cost',rosterQ,'#C8973A'],['Plan vs roster',qApproved.map((a,i)=>a+qPending[i]-rosterQ[i]),'']] as [string,number[],string][]).map(([label,vals,c])=>(
                <tr key={label}>
                  <td style={{padding:'4px 6px',color:'#B8C4D0',borderBottom:'1px solid #1A2838',whiteSpace:'nowrap' as const}}>{c&&<span style={{color:c}}>■ </span>}{label}</td>
                  {[...vals,vals.reduce((a,b)=>a+b,0)].map((v,i)=><td key={i} style={{padding:'4px 6px',textAlign:'right' as const,borderBottom:'1px solid #1A2838',fontWeight:i===4||label==='Total plan'?700:400,color:label==='Plan vs roster'?(v>0?'#E8B95A':'#7A8FA6'):'#F4F6F8'}}>{label==='Plan vs roster'&&v>0?'+':''}{fmtK(v)}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
          <div style={{fontSize:10,color:'#5C6E80',marginTop:6}}>Plan includes open roles, so it can run above the roster's cost when those roles get filled by new people.</div>
        </div>

        <div style={{background:'#12202F',border:'1px solid #243447',borderRadius:10,padding:'14px 18px'}}>
          <div style={{fontSize:13,fontWeight:800,color:'#F4F6F8',marginBottom:10}}>What needs attention</div>
          {insights.length===0&&<div style={{fontSize:12,color:'#7A8FA6',fontStyle:'italic'}}>Nothing stands out for FY{fy}.</div>}
          {insights.map(ins=>(
            <div key={ins.key} style={{display:'flex',gap:10,padding:'8px 0',borderTop:'1px solid #1A2838',fontSize:12,color:'#B8C4D0',lineHeight:1.5}}>
              <span title={sevStyle[ins.sev].l} style={{flexShrink:0,width:62,fontSize:9,fontWeight:800,color:sevStyle[ins.sev].c,letterSpacing:0.4,paddingTop:2}}>{sevStyle[ins.sev].i} {sevStyle[ins.sev].l.toUpperCase()}</span>
              <span>{ins.text}</span>
            </div>
          ))}
        </div>
      </div>

      <div style={{background:'#12202F',border:'1px solid #243447',borderRadius:10,padding:'14px 18px'}}>
        <div style={{display:'flex',alignItems:'baseline',gap:10,marginBottom:10}}>
          <span style={{fontSize:13,fontWeight:800,color:'#F4F6F8'}}>Where FY{fy} goes</span>
          <span style={{fontSize:11,color:'#7A8FA6'}}>{ranked.length} project{ranked.length!==1?'s':''} with cost in the year · click one for its breakdown</span>
        </div>
        {ranked.length===0&&<div style={{fontSize:12,color:'#7A8FA6',fontStyle:'italic'}}>No project has cost in FY{fy}.</div>}
        {ranked.map((r:any)=>{
          const v=fyCostOf(r,fy)
          return(
            <div key={r.project.id} onClick={()=>openProject(r.project.id)} title={`${r.project.name}: ${fmtUSD(v)} in FY${fy} · ${r.status}`}
              style={{display:'grid',gridTemplateColumns:'260px 1fr 90px 46px',alignItems:'center',gap:10,padding:'4px 0',cursor:'pointer'}}>
              <span style={{fontSize:12,color:'#F4F6F8',overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap' as const,display:'flex',alignItems:'center',gap:6}}>
                <span style={{width:8,height:8,borderRadius:2,background:r.project.color||'#3A4A5E',flexShrink:0}}/>{r.project.name}
                {r.done&&<span style={{fontSize:9,color:'#16A085',fontWeight:700}}>DONE</span>}
              </span>
              <div style={{height:12,background:'#0D1B2A',borderRadius:3}}>
                <div style={{width:`${v/rankMax*100}%`,height:'100%',background:BUDGET_STATUS_COLOR[r.status]||'#7A8FA6',borderRadius:'0 4px 4px 0',minWidth:2}}/>
              </div>
              <span style={{fontSize:12,fontWeight:700,color:'#F4F6F8',textAlign:'right' as const}}>{fmtUSD(v)}</span>
              <span style={{fontSize:10,color:'#7A8FA6',textAlign:'right' as const}}>{planTotal?Math.round(v/planTotal*100):0}%</span>
            </div>
          )
        })}
        {ranked.length>0&&<div style={{fontSize:10,color:'#7A8FA6',marginTop:8,display:'flex',gap:12}}>
          {['approved','requested','draft'].map(s=><span key={s}><span style={{color:BUDGET_STATUS_COLOR[s]}}>■</span> {s[0].toUpperCase()+s.slice(1)}</span>)}
        </div>}
      </div>
    </div>
  )
}
const fyRangeStart=(fy:number)=>`${fy-1}-04-01`
const fyRangeEnd=(fy:number)=>`${fy}-03-31`
function ProjLink({r,openProject}:any){
  return<span onClick={(e)=>{e.stopPropagation();openProject(r.project.id)}} style={{color:'#F4F6F8',fontWeight:600,cursor:'pointer',borderBottom:'1px dotted #5C6E80'}}>{r.project.name}</span>
}
function BudgetFilters({filter,setFilter,teamOptions}:any){
  const on=budgetFilterOn(filter)
  return(
    <div style={{display:'flex',alignItems:'center',gap:6}}>
      <select value={filter.team} onChange={e=>setFilter((f:any)=>({...f,team:e.target.value}))} title="Team the person is on (open roles count toward their project's team)"
        style={{background:filter.team!=='All'?'#1E3048':'#12202F',border:'1px solid '+(filter.team!=='All'?'#5DADE2':'#243447'),borderRadius:6,color:'#F4F6F8',fontSize:12,padding:'5px 8px'}}>
        <option value="All">All teams</option>{teamOptions.map((t:string)=><option key={t} value={t}>{t}</option>)}
      </select>
      <div style={{display:'flex',border:'1px solid #243447',borderRadius:6,overflow:'hidden'}}>
        {[['all','Everyone'],['contractor','Contractors'],['fte','FTEs']].map(([k,label])=>(
          <button key={k} onClick={()=>setFilter((f:any)=>({...f,type:k}))} title={k==='all'?'Contractors, FTEs and open roles':k==='contractor'?'Contractors only (open roles left out)':'FTEs only (open roles left out)'}
            style={{background:filter.type===k?'#5DADE2':'#12202F',color:filter.type===k?'#0D1B2A':'#B8C4D0',border:'none',padding:'5px 10px',fontSize:12,fontWeight:700,cursor:'pointer'}}>{label}</button>
        ))}
      </div>
      {on&&<button onClick={()=>setFilter({team:'All',type:'all'})} style={{background:'none',border:'none',color:'#7A8FA6',fontSize:11,cursor:'pointer',textDecoration:'underline'}}>Clear</button>}
    </div>
  )
}
function FyPicker({fy,setFy,fyOptions}:any){
  return(
    <div style={{display:'flex',gap:3}}>
      {fyOptions.map((f:number)=>(
        <button key={f} onClick={()=>setFy(f)} style={{background:fy===f?'#5DADE2':'#12202F',color:fy===f?'#0D1B2A':'#B8C4D0',border:'1px solid '+(fy===f?'#5DADE2':'#243447'),borderRadius:6,padding:'5px 12px',fontSize:12,fontWeight:800,cursor:'pointer'}}>FY{f}</button>
      ))}
    </div>
  )
}

// ── Projects: every initiative with its dates, people, cost and fiscal-year split ──
function BudgetProjectsView({portfolio,fy,setFy,fyOptions,expanded,setExpanded,onOpenProject,focus,filter,setFilter,teamOptions,people,roles,projectRoles,setProjects,setProjectRoles}:any){
  const [show,setShow]=useState('open') // open | all | done
  // Arriving from the dashboard: make sure the project is listed, then scroll to it.
  useEffect(()=>{
    if(!focus)return
    const r=portfolio.find((x:any)=>x.project.id===focus.id)
    if(r?.done)setShow((s:string)=>s==='open'?'all':s)
    setTimeout(()=>document.getElementById(`budget-proj-${focus.id}`)?.scrollIntoView({block:'center',behavior:'smooth'}),60)
  },[focus])
  const [bFilter,setBFilter]=useState('all') // all | approved | pending
  const [q,setQ]=useState('')
  const [sort,setSort]=useState('start') // start | fy | total | name
  const rows=portfolio.filter((r:any)=>{
    if(show==='open'&&r.done)return false
    if(show==='done'&&!r.done)return false
    if(bFilter==='approved'&&r.status!=='approved')return false
    if(bFilter==='pending'&&r.status==='approved')return false
    if(!r.inScope)return false
    if(q){const s=q.toLowerCase();if(!r.project.name.toLowerCase().includes(s)&&!r.lines.some((l:any)=>l.label.toLowerCase().includes(s)))return false}
    return true
  }).sort((a:any,b:any)=>{
    if(sort==='fy')return fyCostOf(b,fy)-fyCostOf(a,fy)
    if(sort==='total')return b.total-a.total
    if(sort==='name')return a.project.name.localeCompare(b.project.name)
    return(a.project.start_date||'9999').localeCompare(b.project.start_date||'9999')
  })
  const fys=fyOptions
  const tot=(f:(r:any)=>number)=>rows.reduce((s:number,r:any)=>s+f(r),0)
  const TH={padding:'7px 8px',borderBottom:'1px solid #243447',fontSize:10,fontWeight:700,letterSpacing:0.4,color:'#7A8FA6',textAlign:'left' as const,whiteSpace:'nowrap' as const,position:'sticky' as const,top:0,background:'#0D1B2A',zIndex:1}
  const TD={padding:'8px 8px',borderBottom:'1px solid #1A2838',fontSize:12,color:'#B8C4D0',verticalAlign:'top' as const}
  const num={textAlign:'right' as const,whiteSpace:'nowrap' as const}
  const fyCell=(f:number)=>f===fy?{background:'rgba(93,173,226,0.08)'}:{}
  const sel={background:'#12202F',border:'1px solid #243447',borderRadius:6,color:'#F4F6F8',fontSize:12,padding:'5px 8px'}
  const toggle=(id:string)=>setExpanded((e:any)=>({...e,[id]:!e[id]}))
  const allOpen=rows.length>0&&rows.every((r:any)=>expanded[r.project.id])
  return(
    <div>
      <div style={{display:'flex',alignItems:'center',gap:8,marginBottom:12,flexWrap:'wrap' as const}}>
        <FyPicker fy={fy} setFy={setFy} fyOptions={fyOptions}/>
        <BudgetFilters filter={filter} setFilter={setFilter} teamOptions={teamOptions}/>
        <select value={show} onChange={e=>setShow(e.target.value)} style={sel}><option value="open">Open projects</option><option value="all">Open + done</option><option value="done">Done only</option></select>
        <select value={bFilter} onChange={e=>setBFilter(e.target.value)} style={sel}><option value="all">Any budget status</option><option value="approved">Approved</option><option value="pending">Not approved</option></select>
        <input value={q} onChange={e=>setQ(e.target.value)} placeholder="Search project or person" style={{...sel,width:190}}/>
        <select value={sort} onChange={e=>setSort(e.target.value)} style={sel}><option value="start">Sort: start date</option><option value="fy">Sort: FY{fy} cost</option><option value="total">Sort: total cost</option><option value="name">Sort: name</option></select>
        <button onClick={()=>setExpanded(allOpen?{}:Object.fromEntries(rows.map((r:any)=>[r.project.id,true])))} style={{...sel,cursor:'pointer',color:'#7A8FA6'}}>{allOpen?'Collapse all':'Expand all'}</button>
        <span style={{marginLeft:'auto',fontSize:11,color:'#7A8FA6'}}>{rows.length} project{rows.length!==1?'s':''} · FY{fy} {fmtUSD(tot(r=>fyCostOf(r,fy)))}</span>
      </div>
      <div style={{overflowX:'auto',border:'1px solid #243447',borderRadius:10}}>
        <table style={{width:'100%',borderCollapse:'collapse' as const,minWidth:1100}}>
          <thead><tr>
            <th style={{...TH,width:250}}>Project</th>
            <th style={TH}>Status</th>
            <th style={TH}>Budget</th>
            <th style={TH}>Dates</th>
            <th style={{...TH,minWidth:200}}>Who's assigned</th>
            {fys.map((f:number)=><th key={f} style={{...TH,...num,...fyCell(f),color:f===fy?'#5DADE2':'#7A8FA6'}}>FY{f}</th>)}
            <th style={{...TH,...num}}>Total</th>
            <th style={{...TH,...num}} title="Hours assigned on the project's items × rate">Actual</th>
          </tr></thead>
          <tbody>
            {rows.length===0&&<tr><td colSpan={7+fys.length} style={{...TD,fontStyle:'italic',color:'#7A8FA6'}}>No projects match.</td></tr>}
            {rows.map((r:any)=>{
              const p=r.project,open=!!expanded[p.id]
              return[
                <tr key={p.id} id={`budget-proj-${p.id}`} onClick={()=>toggle(p.id)} style={{cursor:'pointer',background:open?'#12202F':undefined}}>
                  <td style={TD}>
                    <div style={{display:'flex',alignItems:'center',gap:6}}>
                      <span style={{fontSize:9,color:'#7A8FA6',width:8}}>{open?'▾':'▸'}</span>
                      <span style={{width:8,height:8,borderRadius:2,background:p.color||'#3A4A5E',flexShrink:0}}/>
                      <span style={{color:'#F4F6F8',fontWeight:700}}>{p.name}</span>
                    </div>
                    <div style={{fontSize:10,color:'#7A8FA6',marginLeft:22}}>{p.team||'No team'}{p.group_name?` · ${p.group_name}`:''}</div>
                  </td>
                  <td style={TD}><span style={{fontSize:10,fontWeight:700,color:sc(p.status)}}>{p.status||'—'}</span></td>
                  <td style={TD}>
                    <span style={{fontSize:9,fontWeight:800,color:BUDGET_STATUS_COLOR[r.status],border:'1px solid '+BUDGET_STATUS_COLOR[r.status],borderRadius:8,padding:'1px 7px'}}>{r.status.toUpperCase()}</span>
                    <div style={{fontSize:10,color:'#7A8FA6',marginTop:3}}>{(p.budget_type||'build')==='support'?'Support · all OpEx':`Build · ${r.total?Math.round(r.capex/r.total*100):0}% CapEx`}</div>
                  </td>
                  <td style={{...TD,whiteSpace:'nowrap' as const}}>
                    {r.unset?<span style={{color:'#E8B95A',fontStyle:'italic'}}>No dates</span>:<>
                      <div style={{color:'#F4F6F8'}}>{fmtShortDate(p.start_date)} → {p.ongoing?'ongoing':fmtShortDate(p.end_date)}</div>
                      <div style={{fontSize:10,color:'#7A8FA6'}}>{p.ongoing?'costed from dated items':`${Math.round(workingDays(p.start_date,p.end_date)/5)} wks`}{r.elapsedPct!=null&&!r.done&&r.elapsedPct>0&&r.elapsedPct<100?` · ${r.elapsedPct}% elapsed`:''}</div>
                    </>}
                  </td>
                  <td style={TD}>
                    {r.lines.length===0?<span style={{color:'#E8B95A',fontStyle:'italic',fontSize:11}}>Nobody on the roster</span>:
                      <div style={{display:'flex',flexWrap:'wrap' as const,gap:4}}>
                        {r.named.map((l:any)=><span key={l.row.id} title={`${l.label} · ${l.roleName} · ${l.allocation_pct}% · $${l.rate}/hr`} style={{fontSize:10,color:'#F4F6F8',background:'#1E3048',borderRadius:10,padding:'1px 7px',whiteSpace:'nowrap' as const}}>{l.label} <span style={{color:'#7A8FA6'}}>{l.allocation_pct}%</span></span>)}
                        {r.tbh.map((l:any)=><span key={l.row.id} title={`Nobody named yet · ${l.headcount}× ${l.roleName} at ${l.allocation_pct}%`} style={{fontSize:10,color:'#E8B95A',border:'1px dashed #5C4A1F',borderRadius:10,padding:'0 7px',whiteSpace:'nowrap' as const}}>{l.headcount>1?`${l.headcount}× `:''}{l.roleName} (open)</span>)}
                      </div>}
                  </td>
                  {fys.map((f:number)=>{const v=fyCostOf(r,f);return<td key={f} style={{...TD,...num,...fyCell(f),color:v?(f===fy?'#F4F6F8':'#B8C4D0'):'#3A4A5E',fontWeight:f===fy?700:400}}>{v?fmtUSD(v):'—'}</td>})}
                  <td style={{...TD,...num,color:'#F4F6F8',fontWeight:700}}>{r.total?fmtUSD(r.total):'—'}</td>
                  <td style={{...TD,...num,color:r.actual?(r.actual>r.total?'#E74C3C':'#27AE60'):'#3A4A5E'}}>{r.actual?fmtUSD(r.actual):'—'}{r.spentPct!=null&&r.actual>0&&<div style={{fontSize:10,color:'#7A8FA6'}}>{r.spentPct}% of plan</div>}</td>
                </tr>,
                open&&<tr key={p.id+'-x'}><td colSpan={7+fys.length} style={{padding:'0 12px 14px 34px',background:'#12202F',borderBottom:'1px solid #243447'}}>
                  <ProjectBudgetDetail r={r} fy={fy} fys={fys} onOpenProject={onOpenProject} people={people} roles={roles} projectRoles={projectRoles} setProjects={setProjects} setProjectRoles={setProjectRoles}/>
                </td></tr>,
              ]
            })}
          </tbody>
          {rows.length>0&&<tfoot><tr>
            <td colSpan={5} style={{...TD,color:'#F4F6F8',fontWeight:800,borderTop:'2px solid #243447'}}>Total · {rows.length} project{rows.length!==1?'s':''}</td>
            {fys.map((f:number)=><td key={f} style={{...TD,...num,...fyCell(f),color:'#F4F6F8',fontWeight:800,borderTop:'2px solid #243447'}}>{fmtUSD(tot(r=>fyCostOf(r,f)))}</td>)}
            <td style={{...TD,...num,color:'#F4F6F8',fontWeight:800,borderTop:'2px solid #243447'}}>{fmtUSD(tot(r=>r.total))}</td>
            <td style={{...TD,...num,color:'#F4F6F8',fontWeight:800,borderTop:'2px solid #243447'}}>{fmtUSD(tot(r=>r.actual))}</td>
          </tr></tfoot>}
        </table>
      </div>
      <div style={{fontSize:10,color:'#5C6E80',marginTop:8}}>Fiscal year runs April to March. Each person's cost = working days in the project's dates × 8h × allocation × their rate; open roles use the rate card × headcount. Projects marked ongoing are costed from their dated items.</div>
    </div>
  )
}
// A number box that saves when you leave it (or press Enter), not on every keystroke.
function BudgetNumCell({value,onSave,width=48,title,suffix}:any){
  const [v,setV]=useState(String(value??''))
  useEffect(()=>{setV(String(value??''))},[value])
  const commit=()=>{const n=parseFloat(v);if(!isNaN(n)&&n!==value)onSave(n);else setV(String(value??''))}
  return<span style={{whiteSpace:'nowrap' as const}}><input type="number" value={v} title={title} onChange={e=>setV(e.target.value)} onBlur={commit} onKeyDown={e=>{if(e.key==='Enter')(e.target as HTMLInputElement).blur();if(e.key==='Escape'){setV(String(value??''));(e.target as HTMLInputElement).blur()}}}
    style={{width,background:'#0D1B2A',border:'1px solid #243447',borderRadius:4,color:'#F4F6F8',padding:'3px 5px',fontSize:11,textAlign:'right' as const}}/>{suffix&&<span style={{color:'#7A8FA6',marginLeft:2}}>{suffix}</span>}</span>
}
// Edits a project's budget right where it's listed: dates, budget type, approval, effort and the roster.
// Same writes as the project's own Budget panel, so both stay in step.
function useProjectBudgetEdits(p:any,setProjects:any,projectRoles:any[],setProjectRoles:any){
  async function updProject(fields:any){
    setProjects((prev:any[])=>prev.map((x:any)=>x.id===p.id?{...x,...fields}:x))
    const{error}=await supabase.from('projects').update(fields).eq('id',p.id)
    if(error)alert('Could not save: '+error.message)
  }
  async function changeEffort(newEffort:string){
    const oldDefault=EFFORT_ALLOC[p.effort]??0,newDefault=EFFORT_ALLOC[newEffort]??0
    const toUpdate=projectRoles.filter((r:any)=>r.project_id===p.id&&r.allocation_pct===oldDefault&&r.allocation_pct!==newDefault)
    await updProject({effort:newEffort||null})
    if(toUpdate.length){
      setProjectRoles((prev:any[])=>prev.map((r:any)=>toUpdate.some((x:any)=>x.id===r.id)?{...r,allocation_pct:newDefault}:r))
      await supabase.from('project_roles').update({allocation_pct:newDefault}).in('id',toUpdate.map((r:any)=>r.id))
    }
  }
  async function updRow(id:any,fields:any){
    setProjectRoles((prev:any[])=>prev.map((r:any)=>r.id===id?{...r,...fields}:r))
    const{error}=await supabase.from('project_roles').update(fields).eq('id',id)
    if(error)alert('Could not save: '+error.message)
  }
  async function removeRow(id:any){
    setProjectRoles((prev:any[])=>prev.filter((r:any)=>r.id!==id))
    const{error}=await supabase.from('project_roles').delete().eq('id',id)
    if(error)alert('Could not remove: '+error.message)
  }
  async function addRow(fields:any){
    const{data,error}=await supabase.from('project_roles').insert({project_id:p.id,...fields}).select().single()
    if(error){alert('Could not add: '+error.message);return}
    if(data)setProjectRoles((prev:any[])=>[...prev,data])
  }
  return{updProject,changeEffort,updRow,removeRow,addRow}
}
function ProjectBudgetDetail({r,fy,fys:allFys,onOpenProject,people=[],roles=[],projectRoles=[],setProjects,setProjectRoles}:any){
  const p=r.project
  const canEdit=!!(setProjects&&setProjectRoles)
  const ed=useProjectBudgetEdits(p,setProjects,projectRoles,setProjectRoles)
  const effortDefault=EFFORT_ALLOC[p.effort]??100
  const [addWho,setAddWho]=useState('') // 'p:<personId>' | 'r:<roleId>'
  const [addAlloc,setAddAlloc]=useState(String(effortDefault))
  const [addHead,setAddHead]=useState('1')
  useEffect(()=>{setAddAlloc(String(EFFORT_ALLOC[p.effort]??100))},[p.effort])
  const hiddenByFilter=projectRoles.filter((x:any)=>x.project_id===p.id).length-r.lines.length
  async function addLine(){
    if(!addWho)return
    const alloc=parseFloat(addAlloc)||effortDefault
    if(addWho.startsWith('p:')){
      const person=people.find((x:any)=>x.id===addWho.slice(2))
      await ed.addRow({role_id:person?.role_id||null,person_id:person?.id,headcount:1,allocation_pct:alloc})
    }else await ed.addRow({role_id:addWho.slice(2),person_id:null,headcount:parseFloat(addHead)||1,allocation_pct:alloc})
    setAddWho('');setAddHead('1');setAddAlloc(String(effortDefault))
  }
  const ctl={background:'#0D1B2A',border:'1px solid #243447',borderRadius:5,color:'#F4F6F8',fontSize:11,padding:'4px 6px'}
  const bStatus=r.status,bType=p.budget_type||'build'
  const actBtn=(label:string,fields:any,bg:string,fg='#fff')=><button onClick={()=>ed.updProject(fields)} style={{background:bg,border:bg==='none'?'1px solid #243447':'none',borderRadius:5,color:fg,fontSize:11,fontWeight:700,padding:'4px 10px',cursor:'pointer'}}>{label}</button>
  const teamsForAdd=[...new Set(people.filter((x:any)=>x.active!==false).map((x:any)=>x.team||'No team'))].sort() as string[]
  const fys=allFys.filter((f:number)=>f===fy||(r.byFy.get(f)?.cost||0)>0)
  const fyv=r.byFy.get(fy)
  const TH={padding:'6px 8px',fontSize:10,fontWeight:700,color:'#7A8FA6',textAlign:'left' as const,borderBottom:'1px solid #243447',whiteSpace:'nowrap' as const}
  const TD={padding:'5px 8px',fontSize:11,color:'#B8C4D0',borderBottom:'1px solid #1A2838'}
  const num={textAlign:'right' as const,whiteSpace:'nowrap' as const}
  const actualByPerson=new Map<string,{hours:number,cost:number}>()
  for(const a of r.actualRows){const cur=actualByPerson.get(a.person)||{hours:0,cost:0};cur.hours+=a.hours;cur.cost+=a.cost;actualByPerson.set(a.person,cur)}
  return(
    <div style={{paddingTop:10}}>
      <div style={{display:'flex',gap:18,flexWrap:'wrap' as const,fontSize:11,color:'#7A8FA6',marginBottom:10,alignItems:'center'}}>
        {p.description&&<span style={{color:'#B8C4D0',maxWidth:520}}>{p.description.length>180?p.description.slice(0,180)+'…':p.description}</span>}
        <span>FY{fy}: <b style={{color:'#F4F6F8'}}>{fmtUSD(fyv?.cost||0)}</b>{fyv?` (CapEx ${fmtK(fyv.capex)} · OpEx ${fmtK(fyv.opex)})`:''}</span>
        {fyv&&<span>{fyv.q.map((c:number,i:number)=><span key={i} style={{marginRight:8}}>Q{i+1} <b style={{color:c?'#F4F6F8':'#3A4A5E'}}>{c?fmtK(c):'—'}</b></span>)}</span>}
        {onOpenProject&&<button onClick={()=>onOpenProject(p)} title="Leaves the Budget tab for the project's full page" style={{marginLeft:'auto',background:'none',border:'1px solid #243447',borderRadius:5,color:'#7A8FA6',fontSize:11,padding:'3px 10px',cursor:'pointer'}}>Full project page ↗</button>}
      </div>
      {canEdit&&(
        <div style={{display:'flex',gap:14,flexWrap:'wrap' as const,alignItems:'center',fontSize:11,color:'#7A8FA6',background:'#0D1B2A',border:'1px solid #243447',borderRadius:8,padding:'8px 12px',marginBottom:10}}>
          {p.ongoing?<span>Ongoing · costed from its dated items</span>:<>
            <label style={{display:'flex',alignItems:'center',gap:5}}>Start<input type="date" value={p.start_date||''} onChange={e=>{if(e.target.value&&e.target.value!==p.start_date)ed.updProject({start_date:e.target.value})}} style={ctl}/></label>
            <label style={{display:'flex',alignItems:'center',gap:5}}>End<input type="date" value={p.end_date||''} onChange={e=>{if(e.target.value&&e.target.value!==p.end_date)ed.updProject({end_date:e.target.value})}} style={ctl}/></label>
          </>}
          <div style={{display:'flex',gap:3}} title="Support projects are all OpEx; Build projects split by role">
            {[['build','Build'],['support','Support']].map(([k,label])=>(
              <button key={k} onClick={()=>bType!==k&&ed.updProject({budget_type:k})} style={{background:bType===k?'#1E3048':'transparent',color:bType===k?'#F4F6F8':'#7A8FA6',border:'1px solid '+(bType===k?'#3A4A5E':'#243447'),borderRadius:5,padding:'3px 9px',fontSize:11,fontWeight:700,cursor:'pointer'}}>{label}</button>
            ))}
          </div>
          <label style={{display:'flex',alignItems:'center',gap:5}} title="Sets the default allocation for new rows; rows still at the old default move with it">Effort
            <select value={p.effort||''} onChange={e=>ed.changeEffort(e.target.value)} style={ctl}>
              <option value="">Not set</option>{EFFORTS.map(x=><option key={x} value={x}>{x} ({EFFORT_ALLOC[x]}%)</option>)}
            </select>
          </label>
          <span style={{display:'flex',gap:6,alignItems:'center',marginLeft:'auto'}}>
            <span style={{fontSize:10,fontWeight:800,color:BUDGET_STATUS_COLOR[bStatus],border:'1px solid '+BUDGET_STATUS_COLOR[bStatus],borderRadius:8,padding:'1px 8px'}}>{bStatus.toUpperCase()}</span>
            {bStatus==='draft'&&actBtn('Submit for approval',{budget_status:'requested'},'#5DADE2','#0D1B2A')}
            {bStatus==='requested'&&<>{actBtn('Approve',{budget_status:'approved'},'#27AE60')}{actBtn('Reject',{budget_status:'rejected'},'#E74C3C')}</>}
            {bStatus==='rejected'&&actBtn('Revise',{budget_status:'draft'},'none','#7A8FA6')}
            {bStatus==='approved'&&actBtn('Withdraw',{budget_status:'draft'},'none','#7A8FA6')}
          </span>
        </div>
      )}
      {r.lines.length===0?<div style={{fontSize:11,color:'#E8B95A',fontStyle:'italic',marginBottom:6}}>No one is on this project's roster{hiddenByFilter>0?' that matches the filters':''}.{canEdit?' Add a person or an open role below to cost it.':''}</div>:
      <table style={{borderCollapse:'collapse' as const,width:'100%'}}>
        <thead><tr>
          <th style={TH}>Person</th><th style={TH}>Role</th><th style={{...TH,...num}}>Rate</th><th style={{...TH,...num}}>Allocation</th><th style={{...TH,...num}}>Hours</th>
          {fys.map((f:number)=><th key={f} style={{...TH,...num,color:f===fy?'#5DADE2':'#7A8FA6'}}>FY{f}</th>)}
          {[1,2,3,4].map(qn=><th key={qn} style={{...TH,...num}}>FY{fy} Q{qn}</th>)}
          <th style={{...TH,...num}}>Total</th><th style={{...TH,...num}}>Actual</th>{canEdit&&<th style={TH}/>}
        </tr></thead>
        <tbody>
          {r.lines.map((l:any)=>{
            const act=l.person?actualByPerson.get(l.person.name):null
            const lf=l.byFy.get(fy)
            return(
              <tr key={l.row.id}>
                <td style={{...TD,color:l.named?'#F4F6F8':'#E8B95A',fontWeight:l.named?600:400,fontStyle:l.named?'normal':'italic'}}>
                  {l.named?l.label:(canEdit?<span style={{display:'inline-flex',alignItems:'center',gap:6}}>Open role
                    <select value="" title="Name the person filling this role" onChange={e=>{const per=people.find((x:any)=>x.id===e.target.value);if(per)ed.updRow(l.row.id,{person_id:per.id,role_id:per.role_id||l.row.role_id,headcount:1})}} style={{...ctl,fontSize:10,padding:'2px 4px',color:'#7A8FA6',fontStyle:'normal'}}>
                      <option value="">Fill with…</option>
                      {teamsForAdd.map(tm=><optgroup key={tm} label={tm}>{people.filter((x:any)=>x.active!==false&&(x.team||'No team')===tm).map((x:any)=><option key={x.id} value={x.id}>{x.name}{x.role_id===l.row.role_id?' ✓':''}</option>)}</optgroup>)}
                    </select></span>:`Open role${l.headcount>1?` ×${l.headcount}`:''}`)}
                  {l.person?.vendor?<span style={{color:'#7A8FA6',fontWeight:400}}> · {l.person.vendor}</span>:null}</td>
                <td style={TD}>{l.roleName}{l.person?.type?<span style={{color:'#7A8FA6'}}> · {l.person.type==='fte'?'FTE':'Contractor'}</span>:null}
                  {canEdit&&!l.named&&<span style={{marginLeft:6,color:'#7A8FA6'}} title="Headcount">× <BudgetNumCell value={l.headcount||1} width={38} onSave={(n:number)=>ed.updRow(l.row.id,{headcount:Math.max(1,n)})}/></span>}</td>
                <td style={{...TD,...num}}>${l.rate}/hr</td>
                <td style={{...TD,...num}}>{canEdit?<BudgetNumCell value={l.allocation_pct} suffix="%" title="Allocation % of a full-time week" onSave={(n:number)=>ed.updRow(l.row.id,{allocation_pct:Math.max(0,n)})}/>:`${l.allocation_pct}%`}</td>
                <td style={{...TD,...num}}>{Math.round(l.hours).toLocaleString('en-US')}</td>
                {fys.map((f:number)=>{const v=l.byFy.get(f)?.cost||0;return<td key={f} style={{...TD,...num,color:v?(f===fy?'#F4F6F8':'#B8C4D0'):'#3A4A5E'}}>{v?fmtUSD(v):'—'}</td>})}
                {[0,1,2,3].map(i=>{const v=lf?.q[i]||0;return<td key={i} style={{...TD,...num,color:v?'#B8C4D0':'#3A4A5E'}}>{v?fmtK(v):'—'}</td>})}
                <td style={{...TD,...num,color:'#F4F6F8',fontWeight:700}}>{fmtUSD(l.cost)}</td>
                <td style={{...TD,...num,color:act?'#27AE60':'#3A4A5E'}}>{act?`${fmtUSD(act.cost)} (${Math.round(act.hours)}h)`:'—'}</td>
                {canEdit&&<td style={TD}><button onClick={()=>{if(confirm(`Remove ${l.named?l.label:'this open role'} from ${p.name}?`))ed.removeRow(l.row.id)}} title="Remove from this project" style={{background:'none',border:'none',color:'#5C6E80',fontSize:12,cursor:'pointer'}}>✕</button></td>}
              </tr>
            )
          })}
        </tbody>
      </table>}
      {canEdit&&(
        <div style={{display:'flex',gap:6,alignItems:'center',marginTop:8,flexWrap:'wrap' as const}}>
          <select value={addWho} onChange={e=>setAddWho(e.target.value)} style={{...ctl,border:'1px dashed #3A4A5E',minWidth:220,color:addWho?'#F4F6F8':'#7A8FA6'}}>
            <option value="">+ Add a person or an open role…</option>
            {teamsForAdd.map(tm=><optgroup key={tm} label={`People · ${tm}`}>{people.filter((x:any)=>x.active!==false&&(x.team||'No team')===tm).map((x:any)=><option key={x.id} value={'p:'+x.id}>{x.name} ({roles.find((rr:any)=>rr.id===x.role_id)?.name||'no role'})</option>)}</optgroup>)}
            <optgroup label="Open role (nobody named yet)">{roles.map((rr:any)=><option key={rr.id} value={'r:'+rr.id}>{rr.name}</option>)}</optgroup>
          </select>
          {addWho.startsWith('r:')&&<label style={{fontSize:11,color:'#7A8FA6'}}>Headcount <input type="number" value={addHead} onChange={e=>setAddHead(e.target.value)} style={{...ctl,width:44}}/></label>}
          <label style={{fontSize:11,color:'#7A8FA6'}}>Allocation <input type="number" value={addAlloc} onChange={e=>setAddAlloc(e.target.value)} onKeyDown={e=>{if(e.key==='Enter')addLine()}} style={{...ctl,width:52}}/> %</label>
          <button onClick={addLine} disabled={!addWho} style={{background:'#27AE60',border:'none',borderRadius:5,color:'#fff',fontSize:11,fontWeight:700,padding:'5px 12px',cursor:addWho?'pointer':'default',opacity:addWho?1:0.5}}>Add</button>
          {hiddenByFilter>0&&<span style={{fontSize:10,color:'#7A8FA6',marginLeft:'auto'}}>{hiddenByFilter} more on this roster hidden by the Team/Contractor filter</span>}
        </div>
      )}
      {r.actualRows.some((a:any)=>!r.lines.some((l:any)=>l.person?.name===a.person))&&<div style={{fontSize:10,color:'#E8B95A',marginTop:6}}>Hours were logged by people not on this roster: {[...new Set(r.actualRows.filter((a:any)=>!r.lines.some((l:any)=>l.person?.name===a.person)).map((a:any)=>a.person))].join(', ')}.</div>}
    </div>
  )
}

function BudgetTab({roles,setRoles,people,setPeople,projects,setProjects,items,projectRoles,setProjectRoles,itemAssignments,qBudgets,setQBudgets,onOpenProject}:any){
  const [view,setView]=useState('dashboard') // dashboard | projects | capacity | rf | vendor | roster | rates
  const [budgetFy,setBudgetFy]=useState<number>(()=>fyOf(localISO(new Date())).fy)
  const [projExpanded,setProjExpanded]=useState<any>({})
  const [projFocus,setProjFocus]=useState<any>(null)
  const [budgetFilter,setBudgetFilterState]=useState<any>(()=>{try{return JSON.parse(localStorage.getItem('pg_budget_filter')||'')||{team:'All',type:'all'}}catch{return{team:'All',type:'all'}}})
  const setBudgetFilter=(fn:any)=>setBudgetFilterState((prev:any)=>{const next=typeof fn==='function'?fn(prev):fn;try{localStorage.setItem('pg_budget_filter',JSON.stringify(next))}catch{};return next})
  const [capSel,setCapSel]=useState<any>(null) // {personId,key} — capacity cell drill-down
  const [capActualSel,setCapActualSel]=useState<any>(null) // {personId,key} — Actual row drill-down
  const [rfFy,setRfFy]=useState<any>(null)
  const [rfNewDept,setRfNewDept]=useState('')
  const [rfNewQ,setRfNewQ]=useState('1')
  const [rfNewLabel,setRfNewLabel]=useState('Original')
  const [rfNewCapex,setRfNewCapex]=useState('')
  const [rfNewOpex,setRfNewOpex]=useState('')
  const [rfSel,setRfSel]=useState<any>(null) // {dept,q} — RF quarter card drill-down
  const [vendorFy,setVendorFy]=useState<any>(null)
  const [tcSel,setTcSel]=useState<any>(null) // {personId,key} — Team Cost cell drill-down
  const [capWindow,setCapWindow]=useState('6')
  const [tcWindow,setTcWindow]=useState('6')
  const [tbWindow,setTbWindow]=useState('fy')
  const [tbSel,setTbSel]=useState<any>(null) // {team,dept} — Team Budget drill-down
  const [rfPeopleFilter,setRfPeopleFilter]=useState('all') // 'all' | 'contractor' | 'fte' — RF Budget roster filter
  const [newRoleName,setNewRoleName]=useState('')
  const [newRoleRate,setNewRoleRate]=useState('')
  const [newPersonName,setNewPersonName]=useState('')
  const [newPersonRole,setNewPersonRole]=useState('')
  const [newPersonRate,setNewPersonRate]=useState('')
  const [newPersonTeam,setNewPersonTeam]=useState('')
  const [newPersonVendor,setNewPersonVendor]=useState('')
  const [newPersonDept,setNewPersonDept]=useState('')
  const [exporting,setExporting]=useState(false)

  async function updRole(id:any,fields:any){
    setRoles((prev:any[])=>prev.map(r=>r.id===id?{...r,...fields}:r))
    await supabase.from('roles').update(fields).eq('id',id)
  }
  async function addRole(){
    if(!newRoleName.trim())return
    const{data,error}=await supabase.from('roles').insert({name:newRoleName.trim(),hourly_rate:parseFloat(newRoleRate)||0,sort_order:roles.length}).select().single()
    if(error){alert('Failed to add role: '+error.message);return}
    if(data){setRoles((prev:any[])=>[...prev,data]);setNewRoleName('');setNewRoleRate('')}
  }
  async function deleteRole(id:any){
    if(!confirm('Delete this role? People assigned to it will show as unassigned until given a new role.'))return
    setRoles((prev:any[])=>prev.filter(r=>r.id!==id))
    await supabase.from('roles').delete().eq('id',id)
  }
  async function updPerson(id:any,fields:any){
    setPeople((prev:any[])=>prev.map(p=>p.id===id?{...p,...fields}:p))
    await supabase.from('people').update(fields).eq('id',id)
  }
  async function addPerson(){
    if(!newPersonName.trim())return
    const{data,error}=await supabase.from('people').insert({name:newPersonName.trim(),role_id:newPersonRole||null,rate_override:newPersonRate?parseFloat(newPersonRate):null,team:newPersonTeam||null,vendor:newPersonVendor.trim()||null,department:newPersonDept.trim()||null,active:true,sort_order:people.length}).select().single()
    if(error){alert('Failed to add person: '+error.message);return}
    if(data){setPeople((prev:any[])=>[...prev,data]);setNewPersonName('');setNewPersonRole('');setNewPersonRate('');setNewPersonTeam('');setNewPersonVendor('');setNewPersonDept('')}
  }
  async function deletePerson(id:any){
    if(!confirm('Remove this person from the roster? Their existing item assignments stay on record but will show as "(removed)".'))return
    setPeople((prev:any[])=>prev.filter(p=>p.id!==id))
    await supabase.from('people').delete().eq('id',id)
  }

  const portfolio=budgetPortfolio(projects,projectRoles,roles,people,items,itemAssignments)
  const viewPortfolio=budgetFilterOn(budgetFilter)?budgetPortfolio(projects,projectRoles,roles,people,items,itemAssignments,budgetFilter):portfolio
  const budgetTeamOptions=[...new Set([...people.map((p:any)=>p.team),...projects.map((p:any)=>p.team)].filter(Boolean))].sort() as string[]
  const curFyNum=fyOf(localISO(new Date())).fy
  const fyOptions=[...new Set([curFyNum,...portfolio.flatMap((r:any)=>[...r.byFy.keys()].filter(f=>r.byFy.get(f).cost>0))])].sort((a:any,b:any)=>a-b) as number[]
  const openBudgetProject=(id:string)=>{setView('projects');setProjExpanded((e:any)=>({...e,[id]:true}));setProjFocus({id,n:Date.now()})}
  const activeProjects=projects.filter((p:any)=>!PROJECT_TERMINAL.includes(p.status))
  const rollup=activeProjects.map((p:any)=>{
    const fc=projectForecast(p,projectRoles,roles,items,people)
    const ac=projectActual(p,items,itemAssignments,people,roles)
    const elapsedPct=fc.unset?null:Math.min(100,Math.max(0,Math.round((Date.now()-(+new Date(p.start_date+'T12:00:00')))/((+new Date(p.end_date+'T12:00:00'))-(+new Date(p.start_date+'T12:00:00')))*100)))
    const spentPct=fc.total>0?Math.round(ac.total/fc.total*100):null
    return{project:p,fc,ac,elapsedPct,spentPct}
  })
  const portfolioForecast=rollup.reduce((a,r)=>a+r.fc.total,0)
  const portfolioActual=rollup.reduce((a,r)=>a+r.ac.total,0)

  async function exportExcel(){
    setExporting(true)
    try{
      const ExcelJS=(await import('exceljs')).default||(await import('exceljs'))
      const wb=new ExcelJS.Workbook()
      wb.creator='Perfect Game'
      wb.created=new Date()
      const NAVY='FF1F3B57',WHITE='FFFFFFFF',LIGHT='FFEAF0F6',RED='FFE74C3C',GREEN='FF27AE60'
      const USD='"$"#,##0'
      const PCT='0"%"'
      // Styles every sheet in the workbook the same way — this is the whole "professional,
      // not a bad extract" ask: real bold headers, real currency formats, frozen header row.
      function styleSheet(ws:any,opts:{headerRow?:number,moneyCols?:number[],pctCols?:number[],boldCols?:number[],totalRow?:number}={}){
        const hRow=opts.headerRow||1
        ws.getRow(hRow).eachCell((cell:any)=>{
          cell.font={bold:true,color:{argb:WHITE}}
          cell.fill={type:'pattern',pattern:'solid',fgColor:{argb:NAVY}}
          cell.alignment={vertical:'middle'}
          cell.border={bottom:{style:'thin',color:{argb:'FF3A4A5E'}}}
        })
        ws.views=[{state:'frozen',ySplit:hRow}]
        ws.autoFilter={from:{row:hRow,column:1},to:{row:hRow,column:ws.columnCount}}
        for(const c of(opts.moneyCols||[]))ws.getColumn(c).numFmt=USD
        for(const c of(opts.pctCols||[]))ws.getColumn(c).numFmt=PCT
        if(opts.totalRow){
          const r=ws.getRow(opts.totalRow)
          r.eachCell((cell:any)=>{cell.font={bold:true};cell.border={top:{style:'medium',color:{argb:'FF3A4A5E'}}}})
        }
      }
      const boldRow=(ws:any,rowNum:number,color?:string)=>{
        ws.getRow(rowNum).eachCell((cell:any)=>{cell.font={bold:true,color:color?{argb:color}:undefined}})
      }

      // ── 0. Project Breakdown (Projects tab) — every open or done project, its dates, people and FY split ──
      const bdRows=[...portfolio].sort((a:any,b:any)=>(a.project.start_date||'9999').localeCompare(b.project.start_date||'9999'))
      const wsB=wb.addWorksheet('Project Breakdown')
      wsB.columns=[{header:'Project',key:'p',width:34},{header:'Team',key:'t',width:22},{header:'Status',key:'st',width:12},{header:'Budget Status',key:'bs',width:13},{header:'Budget Type',key:'bt',width:11},
        {header:'Start',key:'s',width:12},{header:'End',key:'e',width:12},{header:'Assigned',key:'as',width:44},{header:'Open Roles',key:'or',width:24},
        ...fyOptions.map((f:number)=>({header:`FY${f}`,key:`fy${f}`,width:13})),
        {header:'Total Forecast',key:'tot',width:15},{header:'CapEx',key:'cx',width:13},{header:'OpEx',key:'ox',width:13},{header:'Actual to Date',key:'ac',width:15}]
      for(const r of bdRows){
        const row:any={p:r.project.name,t:r.project.team||'',st:r.project.status||'',bs:r.status,bt:r.project.budget_type||'build',
          s:r.project.start_date||'',e:r.project.ongoing?'Ongoing':(r.project.end_date||''),
          as:r.named.map((l:any)=>`${l.label} (${l.allocation_pct}%)`).join(', '),or:r.tbh.map((l:any)=>`${l.headcount>1?l.headcount+'× ':''}${l.roleName}`).join(', '),
          tot:Math.round(r.total),cx:Math.round(r.capex),ox:Math.round(r.opex),ac:Math.round(r.actual)}
        fyOptions.forEach((f:number)=>{row[`fy${f}`]=Math.round(fyCostOf(r,f))})
        wsB.addRow(row)
      }
      const bTot:any={p:'TOTAL',tot:Math.round(bdRows.reduce((s:number,r:any)=>s+r.total,0)),cx:Math.round(bdRows.reduce((s:number,r:any)=>s+r.capex,0)),ox:Math.round(bdRows.reduce((s:number,r:any)=>s+r.opex,0)),ac:Math.round(bdRows.reduce((s:number,r:any)=>s+r.actual,0))}
      fyOptions.forEach((f:number)=>{bTot[`fy${f}`]=Math.round(bdRows.reduce((s:number,r:any)=>s+fyCostOf(r,f),0))})
      const tB=wsB.addRow(bTot)
      styleSheet(wsB,{moneyCols:[...fyOptions.map((_:number,i:number)=>10+i),10+fyOptions.length,11+fyOptions.length,12+fyOptions.length,13+fyOptions.length],totalRow:tB.number})

      // ── 0b. Project Roster by FY — one line per person or open role on each project ──
      const wsR=wb.addWorksheet('Project Roster by FY')
      wsR.columns=[{header:'Project',key:'p',width:34},{header:'Person',key:'n',width:22},{header:'Role',key:'r',width:18},{header:'Rate',key:'ra',width:10},{header:'Allocation',key:'al',width:11},{header:'Hours',key:'h',width:10},
        ...fyOptions.flatMap((f:number)=>[1,2,3,4].map(qn=>({header:`FY${f} Q${qn}`,key:`f${f}q${qn}`,width:12}))),
        ...fyOptions.map((f:number)=>({header:`FY${f}`,key:`fy${f}`,width:13})),{header:'Total',key:'tot',width:14}]
      for(const r of bdRows)for(const l of r.lines){
        const row:any={p:r.project.name,n:l.named?l.label:`Open role${l.headcount>1?' ×'+l.headcount:''}`,r:l.roleName,ra:l.rate,al:l.allocation_pct,h:Math.round(l.hours),tot:Math.round(l.cost)}
        fyOptions.forEach((f:number)=>{const v=l.byFy.get(f);row[`fy${f}`]=Math.round(v?.cost||0);[1,2,3,4].forEach(qn=>{row[`f${f}q${qn}`]=Math.round(v?.q[qn-1]||0)})})
        wsR.addRow(row)
      }
      const rMoney=[4,...Array.from({length:fyOptions.length*5+1},(_,i)=>7+i)]
      styleSheet(wsR,{moneyCols:rMoney,pctCols:[5]})

      // ── 1. Portfolio Summary (Dashboard tab) ──
      const ws1=wb.addWorksheet('Portfolio Summary')
      ws1.columns=[{header:'Initiative',key:'p',width:32},{header:'Forecast',key:'f',width:14},{header:'Actual to Date',key:'a',width:16},{header:'Delta',key:'d',width:12},{header:'% Timeline Elapsed',key:'e',width:18},{header:'% Budget Spent',key:'s',width:15}]
      rollup.forEach((r:any)=>ws1.addRow({p:r.project.name,f:Math.round(r.fc.total),a:Math.round(r.ac.total),d:Math.round(r.ac.total-r.fc.total),e:r.elapsedPct==null?null:r.elapsedPct,s:r.spentPct==null?null:r.spentPct}))
      const t1=ws1.addRow({p:'TOTAL',f:Math.round(portfolioForecast),a:Math.round(portfolioActual),d:Math.round(portfolioActual-portfolioForecast)})
      styleSheet(ws1,{moneyCols:[2,3,4],pctCols:[5,6],totalRow:t1.number})

      // ── 2. Per-Project Detail (Dashboard drill-down) ──
      const ws2=wb.addWorksheet('Per-Project Detail')
      ws2.columns=[{header:'Initiative',key:'p',width:28},{header:'Layer',key:'l',width:10},{header:'Role',key:'r',width:18},{header:'Hours / Alloc',key:'h',width:16},{header:'Rate',key:'ra',width:10},{header:'Cost',key:'c',width:12}]
      rollup.forEach((r:any)=>{
        boldRow(ws2,ws2.addRow({p:r.project.name,l:'FORECAST'}).number,'FF5DADE2')
        r.fc.byRole.forEach((b:any)=>ws2.addRow({r:b.role,h:`${b.headcount}x @ ${b.allocation_pct}%`,ra:b.rate,c:Math.round(b.cost)}))
        boldRow(ws2,ws2.addRow({p:r.project.name,l:'ACTUAL'}).number,'FF27AE60')
        r.ac.byRole.forEach((b:any)=>ws2.addRow({r:b.role,c:Math.round(b.cost)}))
        ws2.addRow({})
      })
      ws2.getColumn(5).numFmt=USD;ws2.getColumn(6).numFmt=USD
      ws2.getRow(1).eachCell((cell:any)=>{cell.font={bold:true,color:{argb:WHITE}};cell.fill={type:'pattern',pattern:'solid',fgColor:{argb:NAVY}}})
      ws2.views=[{state:'frozen',ySplit:1}]

      // ── 3. Budget by Period (FY/Quarter/Month) ──
      const monthMap=new Map<string,{forecast:number,actual:number}>()
      const bump=(key:string,field:'forecast'|'actual',amt:number)=>{
        const cur=monthMap.get(key)||{forecast:0,actual:0}
        cur[field]+=amt
        monthMap.set(key,cur)
      }
      for(const row of projectRoles){
        const proj=activeProjects.find((p:any)=>p.id===row.project_id)
        if(!proj||(!proj.ongoing&&!proj.start_date))continue
        const rowPerson=row.person_id?people.find((p:any)=>p.id===row.person_id):null
        const role=roles.find((r:any)=>r.id===row.role_id)
        const rate=row.person_id?rateOf(rowPerson,roles):(role?.hourly_rate||0)
        const mult=row.person_id?1:(row.headcount||1)
        for(const m of rowMonthlyCost(row,rate,proj,items,rowPerson))bump(m.key,'forecast',m.cost*mult)
      }
      for(const r of rollup){
        for(const row of r.ac.rows){
          const it=items.find((x:any)=>x.id===row.item_id)
          if(!it)continue
          for(const m of monthlyHoursCost(row.hours,row.rate,it.start_date,it.end_date))bump(m.key,'actual',m.cost)
        }
      }
      const ws3=wb.addWorksheet('Budget by Period')
      ws3.columns=[{header:'Month',key:'m',width:12},{header:'Fiscal Year',key:'fy',width:10},{header:'Quarter',key:'q',width:9},{header:'Forecast',key:'f',width:14},{header:'Actual',key:'a',width:14},{header:'Delta',key:'d',width:12}]
      ;[...monthMap.keys()].sort().forEach(k=>{
        const v=monthMap.get(k)!;const fy=fyOf(`${k}-15`)
        ws3.addRow({m:monthLabel(k),fy:`FY${fy.fy}`,q:`Q${fy.quarter}`,f:Math.round(v.forecast),a:Math.round(v.actual),d:Math.round(v.actual-v.forecast)})
      })
      styleSheet(ws3,{moneyCols:[4,5,6]})

      // ── 4. Capacity (Capacity tab) — uses the window currently selected in-app ──
      const capKeys=buildMonthKeys(capWindow)
      const{perPerson:capPerPerson}=capacityByMonth(projects,projectRoles,people,roles,items)
      const ws4=wb.addWorksheet('Capacity')
      ws4.columns=[{header:'Person',key:'n',width:20},{header:'Role',key:'r',width:16},{header:'Team',key:'t',width:20},...capKeys.map((k:string)=>({header:monthLabel(k),key:k,width:12}))]
      const capTeamOrder=[...TEAMS,'']
      for(const t of capTeamOrder){
        const grp=people.filter((p:any)=>p.active&&(p.team||'')===t)
        if(!grp.length)continue
        boldRow(ws4,ws4.addRow({n:(t||'No Team').toUpperCase()}).number,'FF5DADE2')
        for(const p of grp){
          const pm=capPerPerson.get(p.id)
          const row:any={n:p.name,r:roles.find((x:any)=>x.id===p.role_id)?.name||'—',t:p.team||''}
          capKeys.forEach((k:string)=>{row[k]=pm?.get(k)?Math.round(pm.get(k)!.pct):null})
          ws4.addRow(row)
        }
      }
      ws4.getRow(1).eachCell((cell:any)=>{cell.font={bold:true,color:{argb:WHITE}};cell.fill={type:'pattern',pattern:'solid',fgColor:{argb:NAVY}}})
      ws4.views=[{state:'frozen',xSplit:3,ySplit:1}]
      capKeys.forEach((_:string,ix:number)=>ws4.getColumn(4+ix).numFmt=PCT)

      // ── 5. Team Cost (Team Cost tab) — uses the window currently selected in-app ──
      const tcKeys=buildMonthKeys(tcWindow)
      const ws5=wb.addWorksheet('Team Cost')
      const tcCols:any[]=[{header:'Person',key:'n',width:20},{header:'Role',key:'r',width:16},{header:'Team',key:'t',width:20}]
      tcKeys.forEach((k:string)=>{tcCols.push({header:`${monthLabel(k)} Allocated`,key:k+'_a',width:16});tcCols.push({header:`${monthLabel(k)} Full Cost`,key:k+'_f',width:15})})
      ws5.columns=tcCols
      for(const t of capTeamOrder){
        const grp=people.filter((p:any)=>p.active&&(p.team||'')===t)
        if(!grp.length)continue
        boldRow(ws5,ws5.addRow({n:(t||'No Team').toUpperCase()}).number,'FF5DADE2')
        for(const p of grp){
          const pm=capPerPerson.get(p.id)
          const row:any={n:p.name,r:roles.find((x:any)=>x.id===p.role_id)?.name||'—',t:p.team||''}
          tcKeys.forEach((k:string)=>{row[k+'_a']=Math.round(pm?.get(k)?.cost||0);row[k+'_f']=Math.round(personMonthCost(p,k,roles))})
          ws5.addRow(row)
        }
      }
      ws5.getRow(1).eachCell((cell:any)=>{cell.font={bold:true,color:{argb:WHITE}};cell.fill={type:'pattern',pattern:'solid',fgColor:{argb:NAVY}}})
      ws5.views=[{state:'frozen',xSplit:3,ySplit:1}]
      for(let c=4;c<=tcCols.length;c++)ws5.getColumn(c).numFmt=USD

      // ── 6. RF Budget + FY Summary (RF Budget tab) — current FY, all departments ──
      const curFy=fyOf(localISO(new Date())).fy
      const{totals:qRollup}=quarterlyRollup(projects,projectRoles,itemAssignments,items,people,roles)
      const depts=[...new Set(people.map((p:any)=>p.department).filter(Boolean))]
      const ws6=wb.addWorksheet(`RF Budget FY${curFy}`)
      ws6.columns=[{header:'Department',key:'d',width:20},{header:'Quarter',key:'q',width:9},{header:'Label',key:'l',width:9},{header:'CapEx Approved',key:'ca',width:15},{header:'CapEx Actual',key:'ct',width:14},{header:'OpEx Approved',key:'oa',width:15},{header:'OpEx Actual',key:'ot',width:14}]
      let fyAllocC=0,fyAllocO=0,fyActC=0,fyActO=0,fyCeilC=0,fyCeilO=0
      for(const dept of depts){
        for(let q=1;q<=4;q++){
          const revs=qBudgets.filter((b:any)=>b.department===dept&&b.fiscal_year===curFy&&b.quarter===q).sort((a:any,b:any)=>a.created_at<b.created_at?1:-1)
          const bud=revs[0]
          const r=qRollup.get(`${curFy}-${q}-${dept}`)||{allocCapex:0,allocOpex:0,actCapex:0,actOpex:0}
          fyAllocC+=r.allocCapex;fyAllocO+=r.allocOpex;fyActC+=r.actCapex;fyActO+=r.actOpex
          if(bud){fyCeilC+=bud.capex_approved;fyCeilO+=bud.opex_approved}
          if(!bud&&r.allocCapex===0&&r.allocOpex===0&&r.actCapex===0&&r.actOpex===0)continue
          ws6.addRow({d:dept,q:`Q${q}`,l:bud?.label||'—',ca:bud?Math.round(bud.capex_approved):null,ct:Math.round(r.actCapex),oa:bud?Math.round(bud.opex_approved):null,ot:Math.round(r.actOpex)})
        }
      }
      const t6=ws6.addRow({d:'FY TOTAL',ca:Math.round(fyCeilC)||null,ct:Math.round(fyActC),oa:Math.round(fyCeilO)||null,ot:Math.round(fyActO)})
      styleSheet(ws6,{moneyCols:[4,5,6,7],totalRow:t6.number})

      // ── 7. By Vendor + FY Total (Vendor tab) — current FY ──
      const vr=vendorRollup(projects,itemAssignments,items,people,roles)
      const vCell=(vendor:string,q:number)=>vr.get(vendor)?.get(`${curFy}-${q}`)||{capex:0,opex:0}
      const ws7=wb.addWorksheet(`By Vendor FY${curFy}`)
      ws7.columns=[{header:'Vendor',key:'v',width:18},
        {header:'Q1 CapEx',key:'q1c',width:11},{header:'Q1 OpEx',key:'q1o',width:11},
        {header:'Q2 CapEx',key:'q2c',width:11},{header:'Q2 OpEx',key:'q2o',width:11},
        {header:'Q3 CapEx',key:'q3c',width:11},{header:'Q3 OpEx',key:'q3o',width:11},
        {header:'Q4 CapEx',key:'q4c',width:11},{header:'Q4 OpEx',key:'q4o',width:11},
        {header:'FY CapEx',key:'fc',width:13},{header:'FY OpEx',key:'fo',width:13},{header:'FY Total',key:'ft',width:13}]
      const vSorted=[...vr.keys()].map(vendor=>{
        let capex=0,opex=0
        for(let q=1;q<=4;q++){const c=vCell(vendor,q);capex+=c.capex;opex+=c.opex}
        return{vendor,capex,opex}
      }).sort((a,b)=>(b.capex+b.opex)-(a.capex+a.opex))
      vSorted.forEach(v=>{
        const row:any={v:v.vendor}
        ;[1,2,3,4].forEach(q=>{const c=vCell(v.vendor,q);row[`q${q}c`]=Math.round(c.capex);row[`q${q}o`]=Math.round(c.opex)})
        row.fc=Math.round(v.capex);row.fo=Math.round(v.opex);row.ft=Math.round(v.capex+v.opex)
        ws7.addRow(row)
      })
      const t7row:any={v:'TOTAL'}
      ;[1,2,3,4].forEach(q=>{t7row[`q${q}c`]=Math.round(vSorted.reduce((s,v)=>s+vCell(v.vendor,q).capex,0));t7row[`q${q}o`]=Math.round(vSorted.reduce((s,v)=>s+vCell(v.vendor,q).opex,0))})
      t7row.fc=Math.round(vSorted.reduce((s,v)=>s+v.capex,0));t7row.fo=Math.round(vSorted.reduce((s,v)=>s+v.opex,0));t7row.ft=t7row.fc+t7row.fo
      const t7=ws7.addRow(t7row)
      styleSheet(ws7,{moneyCols:[2,3,4,5,6,7,8,9,10,11,12],totalRow:t7.number})

      // ── 8. Rate Card (Rate Card tab) — Contractor/FTE lives on the person now, not the role ──
      const ws8=wb.addWorksheet('Rate Card')
      ws8.columns=[{header:'Role',key:'n',width:22},{header:'Hourly Rate',key:'r',width:14},{header:'CapEx Eligible',key:'e',width:14},{header:'CapEx / OpEx Split',key:'s',width:16}]
      roles.forEach((r:any)=>ws8.addRow({n:r.name,r:r.hourly_rate,e:(r.capex_eligible??true)?'Yes':'No',s:(r.capex_eligible??true)?`${r.capex_pct??80}% / ${100-(r.capex_pct??80)}%`:'0% / 100%'}))
      ws8.getColumn(2).numFmt=USD
      styleSheet(ws8,{moneyCols:[2]})

      // ── 9. Roster (Roster tab) — role-level rate shown, no editorializing ──
      const ws9=wb.addWorksheet('Roster')
      ws9.columns=[{header:'Name',key:'n',width:20},{header:'Role',key:'r',width:18},{header:'Type',key:'ty',width:12},{header:'Team',key:'t',width:20},{header:'Department',key:'d',width:18},{header:'Vendor',key:'v',width:16},{header:'Rate',key:'ra',width:12},{header:'Active',key:'a',width:9}]
      people.forEach((p:any)=>ws9.addRow({n:p.name,r:roles.find((x:any)=>x.id===p.role_id)?.name||'—',ty:p.type||'contractor',t:p.team||'',d:p.department||'',v:p.vendor||'',ra:rateOf(p,roles),a:p.active?'Yes':'No'}))
      styleSheet(ws9,{moneyCols:[7]})

      const buf=await wb.xlsx.writeBuffer()
      const blob=new Blob([buf],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'})
      const url=URL.createObjectURL(blob)
      const a=document.createElement('a')
      a.href=url;a.download=`Budget Report — ${localISO(new Date())}.xlsx`
      document.body.appendChild(a);a.click();document.body.removeChild(a)
      URL.revokeObjectURL(url)
    }catch(e:any){alert('Export failed: '+(e?.message||e))}
    setExporting(false)
  }

  return(
    <div style={{height:'100%',overflowY:'auto',padding:'20px 28px'}}>
      <div style={{display:'flex',alignItems:'center',gap:8,marginBottom:18}}>
        <span style={{fontSize:20,fontWeight:800,color:'#F4F6F8'}}>$ Budget</span>
        <div style={{display:'flex',gap:4,marginLeft:16}}>
          {[['dashboard','Dashboard'],['projects','Projects'],['capacity','Capacity'],['teamcost','Team Cost'],['teambudget','Team Budget'],['rf','RF Budget'],['vendor','Vendor'],['roster','Roster'],['rates','Rate Card']].map(([k,label])=>(
            <button key={k} onClick={()=>setView(k)} style={{background:view===k?'#C8973A':'#1E3048',color:view===k?'#0D1B2A':'#7A8FA6',border:'1px solid '+(view===k?'#C8973A':'#243447'),borderRadius:6,padding:'6px 14px',fontSize:12,fontWeight:700,cursor:'pointer'}}>{label}</button>
          ))}
        </div>
        {(view==='dashboard'||view==='projects')&&<button onClick={exportExcel} disabled={exporting} style={{marginLeft:'auto',background:'#27AE60',border:'none',borderRadius:6,color:'#fff',fontSize:12,fontWeight:700,padding:'7px 16px',cursor:'pointer',opacity:exporting?0.6:1}}>{exporting?'Exporting…':'⬇ Excel — for leadership'}</button>}
      </div>

      {view==='rates'&&(
        <div style={{maxWidth:640}}>
          <div style={{fontSize:11,color:'#7A8FA6',marginBottom:12,lineHeight:1.5}}>The rate card. Every initiative roster row and roster person pulls its default rate from here.</div>
          {roles.map((r:any)=>(
            <div key={r.id} style={{display:'flex',alignItems:'center',gap:8,background:'#12202F',border:'1px solid #243447',borderRadius:8,padding:'8px 12px',marginBottom:6}}>
              <input value={r.name} onChange={e=>updRole(r.id,{name:e.target.value})} style={{flex:1,background:'transparent',border:'none',color:'#F4F6F8',fontSize:13,fontWeight:600}}/>
              <div style={{display:'flex',alignItems:'center',gap:3}}>
                <span style={{color:'#7A8FA6',fontSize:12}}>$</span>
                <input type="number" value={r.hourly_rate} onChange={e=>updRole(r.id,{hourly_rate:parseFloat(e.target.value)||0})} style={{width:70,background:'#0D1B2A',border:'1px solid #243447',borderRadius:5,color:'#F4F6F8',fontSize:12,padding:'4px 6px'}}/>
                <span style={{color:'#7A8FA6',fontSize:11}}>/hr</span>
              </div>
              <label style={{display:'flex',alignItems:'center',gap:4,fontSize:10,color:'#7A8FA6',cursor:'pointer'}} title="Can this role's time be capitalized on a Build initiative?">
                <input type="checkbox" checked={r.capex_eligible??true} onChange={e=>updRole(r.id,{capex_eligible:e.target.checked})}/>CapEx
              </label>
              {(r.capex_eligible??true)&&(
                <div style={{display:'flex',alignItems:'center',gap:3}}>
                  <input type="number" value={r.capex_pct??80} onChange={e=>updRole(r.id,{capex_pct:parseFloat(e.target.value)||0})} style={{width:40,background:'#0D1B2A',border:'1px solid #243447',borderRadius:5,color:'#F4F6F8',fontSize:11,padding:'4px 4px'}}/>
                  <span style={{color:'#7A8FA6',fontSize:10}}>/{100-(r.capex_pct??80)}</span>
                </div>
              )}
              <button onClick={()=>deleteRole(r.id)} style={{background:'none',border:'none',color:'#3A4A5E',fontSize:13,cursor:'pointer'}}>🗑</button>
            </div>
          ))}
          <div style={{display:'flex',gap:6,marginTop:10}}>
            <input value={newRoleName} onChange={e=>setNewRoleName(e.target.value)} placeholder="New role name" style={{flex:1,background:'#12202F',border:'1px dashed #243447',borderRadius:6,color:'#F4F6F8',fontSize:12,padding:'7px 10px'}}/>
            <input type="number" value={newRoleRate} onChange={e=>setNewRoleRate(e.target.value)} placeholder="$/hr" style={{width:90,background:'#12202F',border:'1px dashed #243447',borderRadius:6,color:'#F4F6F8',fontSize:12,padding:'7px 10px'}}/>
            <button onClick={addRole} style={{background:'#5DADE2',border:'none',borderRadius:6,color:'#0D1B2A',fontSize:12,fontWeight:700,padding:'0 16px',cursor:'pointer'}}>+ Add</button>
          </div>
        </div>
      )}

      {view==='roster'&&(
        <div style={{maxWidth:1080,overflowX:'auto'}}>
          <div style={{fontSize:11,color:'#7A8FA6',marginBottom:12,lineHeight:1.5}}>Named people you assign to items (Layer 2 — actuals). Leave rate blank to inherit the role's rate card price.</div>
          {(()=>{
            const teamOptions=[...new Set([...TEAMS,...people.map((p:any)=>p.team).filter(Boolean)])]
            const TeamSelect=({value,onChange}:any)=>(
              <select value={teamOptions.includes(value)?value:''} onChange={e=>{
                  if(e.target.value==='__new__'){const v=prompt('New team name:');if(v&&v.trim())onChange(v.trim())}
                  else onChange(e.target.value||null)
                }} style={{width:150,flexShrink:0,background:'#0D1B2A',border:'1px solid #243447',borderRadius:5,color:'#7A8FA6',fontSize:11,padding:'4px 6px'}}>
                <option value="">No team</option>
                {teamOptions.map(t=><option key={t} value={t}>{t}</option>)}
                <option value="__new__">+ Add new…</option>
              </select>
            )
            const deptOptions=[...new Set(['OMNI Engineering','OMNI Consumer',...people.map((p:any)=>p.department).filter(Boolean)])]
            const vendorOptions=[...new Set(['Toptal','EPAM',...people.map((p:any)=>p.vendor).filter(Boolean)])]
            const DeptSelect=({value,onChange}:any)=>(
              <select value={deptOptions.includes(value)?value:''} onChange={e=>{
                  if(e.target.value==='__new__'){const v=prompt('New department name:');if(v&&v.trim())onChange(v.trim())}
                  else onChange(e.target.value||null)
                }} style={{width:140,flexShrink:0,background:'#0D1B2A',border:'1px solid #243447',borderRadius:5,color:'#7A8FA6',fontSize:11,padding:'4px 6px'}}>
                <option value="">No department</option>
                {deptOptions.map(d=><option key={d} value={d}>{d}</option>)}
                <option value="__new__">+ Add new…</option>
              </select>
            )
            const VendorSelect=({value,onChange}:any)=>(
              <select value={vendorOptions.includes(value)?value:''} onChange={e=>{
                  if(e.target.value==='__new__'){const v=prompt('New vendor name:');if(v&&v.trim())onChange(v.trim())}
                  else onChange(e.target.value||null)
                }} style={{width:110,flexShrink:0,background:'#0D1B2A',border:'1px solid #243447',borderRadius:5,color:'#7A8FA6',fontSize:11,padding:'4px 6px'}}>
                <option value="">No vendor</option>
                {vendorOptions.map(v=><option key={v} value={v}>{v}</option>)}
                <option value="__new__">+ Add new…</option>
              </select>
            )
            return(
            <>
          {people.map((p:any)=>(
            <div key={p.id} style={{display:'flex',alignItems:'center',gap:8,background:p.active?'#12202F':'#0D1B2A',opacity:p.active?1:0.5,border:'1px solid #243447',borderRadius:8,padding:'8px 12px',marginBottom:6}}>
              <input value={p.name} onChange={e=>updPerson(p.id,{name:e.target.value})} style={{flex:1,background:'transparent',border:'none',color:'#F4F6F8',fontSize:13,fontWeight:600}}/>
              <select value={p.role_id||''} onChange={e=>updPerson(p.id,{role_id:e.target.value||null})} style={{width:140,flexShrink:0,background:'#0D1B2A',border:'1px solid #243447',borderRadius:5,color:'#7A8FA6',fontSize:11,padding:'4px 6px'}}>
                <option value="">No role</option>
                {roles.map((r:any)=><option key={r.id} value={r.id}>{r.name}</option>)}
              </select>
              <select value={p.type||'contractor'} onChange={e=>updPerson(p.id,{type:e.target.value})} title="Contractor or FTE — lives on the person, not the role, since the same role can be filled either way"
                style={{width:100,flexShrink:0,background:'#0D1B2A',border:'1px solid #243447',borderRadius:5,color:'#7A8FA6',fontSize:11,padding:'4px 6px'}}>
                <option value="contractor">Contractor</option><option value="fte">FTE</option>
              </select>
              <TeamSelect value={p.team||''} onChange={(v:any)=>updPerson(p.id,{team:v})}/>
              <DeptSelect value={p.department||''} onChange={(v:any)=>updPerson(p.id,{department:v})}/>
              <VendorSelect value={p.vendor||''} onChange={(v:any)=>updPerson(p.id,{vendor:v})}/>
              <div style={{display:'flex',alignItems:'center',gap:3,flexShrink:0}} title="Blank = inherit role's rate">
                <span style={{color:'#7A8FA6',fontSize:12}}>$</span>
                <input type="number" value={p.rate_override??''} onChange={e=>updPerson(p.id,{rate_override:e.target.value?parseFloat(e.target.value):null})} placeholder={String(roles.find((r:any)=>r.id===p.role_id)?.hourly_rate||'—')} style={{width:60,background:'#0D1B2A',border:'1px solid #243447',borderRadius:5,color:'#F4F6F8',fontSize:12,padding:'4px 6px'}}/>
                <span style={{color:'#7A8FA6',fontSize:11}}>/hr</span>
              </div>
              <label style={{display:'flex',alignItems:'center',gap:4,fontSize:10,color:'#7A8FA6',cursor:'pointer',width:56,flexShrink:0}}>
                <input type="checkbox" checked={p.active} onChange={e=>updPerson(p.id,{active:e.target.checked})}/>Active
              </label>
              <input type="date" value={p.termination_date||''} onChange={e=>updPerson(p.id,{termination_date:e.target.value||null})} title="Termination date — cost stops accruing after this date, everywhere in the app"
                style={{width:132,flexShrink:0,background:p.termination_date?'rgba(231,76,60,0.12)':'#0D1B2A',border:'1px solid '+(p.termination_date?'#E74C3C':'#243447'),borderRadius:5,color:'#F4F6F8',fontSize:11,padding:'4px 6px'}}/>
              <button onClick={()=>deletePerson(p.id)} style={{background:'none',border:'none',color:'#3A4A5E',fontSize:13,cursor:'pointer',flexShrink:0}}>🗑</button>
            </div>
          ))}
          <div style={{display:'flex',gap:6,marginTop:10}}>
            <input value={newPersonName} onChange={e=>setNewPersonName(e.target.value)} placeholder="New person's name" style={{flex:1,background:'#12202F',border:'1px dashed #243447',borderRadius:6,color:'#F4F6F8',fontSize:12,padding:'7px 10px'}}/>
            <select value={newPersonRole} onChange={e=>setNewPersonRole(e.target.value)} style={{background:'#12202F',border:'1px dashed #243447',borderRadius:6,color:'#F4F6F8',fontSize:12,padding:'7px 10px'}}>
              <option value="">No role</option>
              {roles.map((r:any)=><option key={r.id} value={r.id}>{r.name}</option>)}
            </select>
            <TeamSelect value={newPersonTeam} onChange={(v:any)=>setNewPersonTeam(v||'')}/>
            <DeptSelect value={newPersonDept} onChange={(v:any)=>setNewPersonDept(v||'')}/>
            <VendorSelect value={newPersonVendor} onChange={(v:any)=>setNewPersonVendor(v||'')}/>
            <input type="number" value={newPersonRate} onChange={e=>setNewPersonRate(e.target.value)} placeholder="$/hr (optional)" style={{width:110,background:'#12202F',border:'1px dashed #243447',borderRadius:6,color:'#F4F6F8',fontSize:12,padding:'7px 10px'}}/>
            <button onClick={addPerson} style={{background:'#5DADE2',border:'none',borderRadius:6,color:'#0D1B2A',fontSize:12,fontWeight:700,padding:'0 16px',cursor:'pointer'}}>+ Add</button>
          </div>
          </>
          )
          })()}
        </div>
      )}

      {view==='rf'&&(()=>{
        const thisFY=fyOf(localISO(new Date())).fy
        const[fy,setFy]=[rfFy||thisFY,setRfFy]
        const quarters=[1,2,3,4]
        // Everyone / Contractor / FTE — filters the roster feeding BOTH Team Cost and Project Cost/Actual,
        // so switching it gives a consistent "what if we only look at contractors" view throughout.
        const rfPeople=people.filter((p:any)=>{
          if(rfPeopleFilter==='all')return true
          return(p.type||'contractor')===rfPeopleFilter
        })
        const{totals:rollup,byProject:rollupByProj}=quarterlyRollup(projects,projectRoles,itemAssignments,items,rfPeople,roles)
        const deptOrder=[...new Set([...rfPeople.map((p:any)=>p.department).filter(Boolean),...(rfNewDept?[rfNewDept]:[])])]
        // Team Cost — the department's fixed roster cost for one fiscal quarter, regardless of project assignment.
        const teamCostForDeptQuarter=(dept:string,q:number)=>{
          const keys=fiscalQuarterMonthKeys(fy,q)
          return rfPeople.filter((p:any)=>p.active&&p.department===dept).reduce((sum:number,p:any)=>{
            return sum+keys.reduce((s:number,k:string)=>s+personMonthCost(p,k,roles),0)
          },0)
        }
        const latestBudget=(dept:string,q:number)=>{
          const revs=qBudgets.filter((b:any)=>b.department===dept&&b.fiscal_year===fy&&b.quarter===q).sort((a:any,b:any)=>a.created_at<b.created_at?1:-1)
          return revs[0]||null
        }
        const history=(dept:string,q:number)=>qBudgets.filter((b:any)=>b.department===dept&&b.fiscal_year===fy&&b.quarter===q).sort((a:any,b:any)=>a.created_at<b.created_at?-1:1)
        async function addRevision(){
          if(!rfNewDept.trim()||!rfNewCapex&&!rfNewOpex)return
          const{data,error}=await supabase.from('quarterly_budgets').insert({fiscal_year:fy,quarter:parseInt(rfNewQ),department:rfNewDept.trim(),label:rfNewLabel,capex_approved:parseFloat(rfNewCapex)||0,opex_approved:parseFloat(rfNewOpex)||0}).select().single()
          if(error){alert('Failed to save budget: '+error.message);return}
          if(data){setQBudgets((prev:any[])=>[...prev,data]);setRfNewCapex('');setRfNewOpex('')}
        }
        async function updQBudget(id:any,fields:any){
          setQBudgets((prev:any[])=>prev.map((b:any)=>b.id===id?{...b,...fields}:b))
          await supabase.from('quarterly_budgets').update(fields).eq('id',id)
        }
        async function deleteQBudget(id:any){
          if(!confirm('Delete this revision? If it was the latest one, the previous revision becomes the active ceiling.'))return
          setQBudgets((prev:any[])=>prev.filter((b:any)=>b.id!==id))
          await supabase.from('quarterly_budgets').delete().eq('id',id)
        }
        const barColor=(pct:number)=>pct>100?'#E74C3C':pct>85?'#E8B95A':'#27AE60'
        const sel=rfSel
        const selRow=sel?rollup.get(`${fy}-${sel.q}-${sel.dept}`):null
        const selProjects=sel?[...(rollupByProj.get(`${fy}-${sel.q}-${sel.dept}`)?.values()||[])].sort((a:any,b:any)=>(b.allocCapex+b.allocOpex)-(a.allocCapex+a.allocOpex)):[]
        const selHist=sel?history(sel.dept,sel.q):[]
        const selTeamCost=sel?teamCostForDeptQuarter(sel.dept,sel.q):0
        // Per-person breakdown for the drill-down — who's driving the number, and are they over/under.
        const selQKeys=sel?fiscalQuarterMonthKeys(fy,sel.q):[]
        const selPeopleStats=sel?rfPeople.filter((p:any)=>p.active&&p.department===sel.dept).map((p:any)=>{
          const totalCost=selQKeys.reduce((s:number,k:string)=>s+personMonthCost(p,k,roles),0)
          const rate=rateOf(p,roles)
          let allocated=0
          for(const row of projectRoles.filter((r:any)=>r.person_id===p.id)){
            const proj=projects.find((pr:any)=>pr.id===row.project_id)
            if(!proj||(!proj.ongoing&&!proj.start_date))continue
            allocated+=rowMonthlyCost(row,rate,proj,items,p)
              .filter((m:any)=>selQKeys.includes(m.key))
              .reduce((s:number,m:any)=>s+m.cost,0)
          }
          const unalloc=totalCost-allocated
          const pct=totalCost>0?Math.round(allocated/totalCost*100):0
          return{name:p.name,role:roles.find((r:any)=>r.id===p.role_id)?.name||'—',totalCost,allocated,unalloc,pct,terminated:p.termination_date}
        }).sort((a:any,b:any)=>b.pct-a.pct):[]
        const peopleFillColor=(pct:number)=>pct>105?'#5DADE2':pct>=85?'#27AE60':pct>=50?'#E8B95A':'#E74C3C'
        const peopleStatusLabel=(pct:number)=>pct>105?'Over':pct>=85?'On Track':pct>=50?'Partial':'Under (bench)'
        return(
          <div>
            <div style={{display:'flex',alignItems:'center',gap:10,marginBottom:6,flexWrap:'wrap' as const}}>
              <span style={{fontSize:11,color:'#7A8FA6'}}>Fiscal Year</span>
              <select value={fy} onChange={e=>setRfFy(parseInt(e.target.value))} style={{background:'#12202F',border:'1px solid #243447',borderRadius:6,color:'#F4F6F8',fontSize:12,padding:'5px 8px'}}>
                {[thisFY-1,thisFY,thisFY+1].map(y=><option key={y} value={y}>FY{y}</option>)}
              </select>
              <span style={{fontSize:11,color:'#7A8FA6',marginLeft:10}}>Roster</span>
              <select value={rfPeopleFilter} onChange={e=>setRfPeopleFilter(e.target.value)} style={{background:'#12202F',border:'1px solid #243447',borderRadius:6,color:'#F4F6F8',fontSize:12,padding:'5px 8px'}}>
                <option value="all">Everyone</option>
                <option value="contractor">Contractors only</option>
                <option value="fte">FTE only</option>
              </select>
            </div>
            <div style={{fontSize:10,color:'#7A8FA6',fontStyle:'italic',marginBottom:14}}>Q1 Apr–Jun · Q2 Jul–Sep · Q3 Oct–Dec · Q4 Jan–Mar. Checkpoints: RF1 (Jul), RF2 (Oct), RF3 (Jan).</div>

            {/* Portfolio-wide FY summary — every department's four quarters, summed */}
            {(()=>{
              let sTeam=0,sAlloc={capex:0,opex:0},sAct={capex:0,opex:0},sCeil={capex:0,opex:0},anyCeil=false
              for(const dept of deptOrder){
                for(let q=1;q<=4;q++){
                  sTeam+=teamCostForDeptQuarter(dept,q)
                  const r=rollup.get(`${fy}-${q}-${dept}`)
                  if(r){sAlloc.capex+=r.allocCapex;sAlloc.opex+=r.allocOpex;sAct.capex+=r.actCapex;sAct.opex+=r.actOpex}
                  const b=latestBudget(dept,q)
                  if(b){sCeil.capex+=b.capex_approved;sCeil.opex+=b.opex_approved;anyCeil=true}
                }
              }
              const sProjectTotal=sAlloc.capex+sAlloc.opex
              const sUnalloc=Math.max(0,sTeam-sProjectTotal)
              return(
                <div style={{background:'#12202F',border:'1px solid #3A4A5E',borderRadius:10,padding:'14px 18px',marginBottom:20}}>
                  <div style={{fontSize:11,fontWeight:700,letterSpacing:1,color:'#F4F6F8',marginBottom:10}}>FY{fy} FULL-YEAR SUMMARY — ALL DEPARTMENTS{rfPeopleFilter!=='all'&&<span style={{color:'#7A8FA6',fontWeight:400}}> · {rfPeopleFilter==='contractor'?'Contractors only':'FTE only'}</span>}</div>
                  <div style={{display:'flex',gap:28,flexWrap:'wrap' as const}}>
                    <div>
                      <div style={{fontSize:9,color:'#7A8FA6',marginBottom:3}}>1 · TEAM COST</div>
                      <div style={{fontSize:16,fontWeight:800,color:'#F4F6F8'}}>{fmtUSD(sTeam)}</div>
                      <div style={{fontSize:9,color:'#7A8FA6'}}>fixed roster cost, all approved initiatives</div>
                    </div>
                    <div style={{borderLeft:'1px solid #243447',paddingLeft:28}}>
                      <div style={{fontSize:9,color:'#7A8FA6',marginBottom:3}}>2 · INITIATIVE COST</div>
                      <div style={{fontSize:11,color:'#7A8FA6'}}>CapEx Approved <b style={{color:'#F4F6F8'}}>{fmtUSD(sAlloc.capex)}</b> · Actual <b style={{color:sAct.capex>sAlloc.capex&&sAlloc.capex>0?'#E74C3C':'#27AE60'}}>{fmtUSD(sAct.capex)}</b></div>
                      <div style={{fontSize:11,color:'#7A8FA6'}}>OpEx Approved <b style={{color:'#F4F6F8'}}>{fmtUSD(sAlloc.opex)}</b> · Actual <b style={{color:sAct.opex>sAlloc.opex&&sAlloc.opex>0?'#E74C3C':'#27AE60'}}>{fmtUSD(sAct.opex)}</b></div>
                      {anyCeil&&<div style={{fontSize:11,color:'#7A8FA6'}}>Finance Ceiling <b style={{color:'#F4F6F8'}}>{fmtUSD(sCeil.capex+sCeil.opex)}</b></div>}
                    </div>
                    <div style={{borderLeft:'1px solid #243447',paddingLeft:28}}>
                      <div style={{fontSize:9,color:'#7A8FA6',marginBottom:3}}>3 · TOTALS</div>
                      <div style={{fontSize:11,color:'#7A8FA6'}}>Unallocated (OpEx) <b style={{color:sUnalloc>0?'#7A8FA6':'#E74C3C'}}>{fmtUSD(sTeam-sProjectTotal)}</b></div>
                      <div style={{fontSize:11,color:'#7A8FA6'}}>Initiative Total <b style={{color:'#F4F6F8'}}>{fmtUSD(sProjectTotal)}</b></div>
                      <div style={{fontSize:11,color:'#27AE60',fontWeight:700}}>= Team Cost {fmtUSD(sTeam)}</div>
                    </div>
                  </div>
                </div>
              )
            })()}

            {deptOrder.length===0&&<div style={{fontSize:12,color:'#7A8FA6',fontStyle:'italic',marginBottom:16}}>No departments set yet — add a department to people in the Roster tab.</div>}
            {deptOrder.map(dept=>{
              // This department's FY total across all four quarters — its own annual card
              let dTeam=0,dAlloc={capex:0,opex:0},dAct={capex:0,opex:0},dCeil={capex:0,opex:0},dAnyCeil=false
              for(let q=1;q<=4;q++){
                dTeam+=teamCostForDeptQuarter(dept,q)
                const r=rollup.get(`${fy}-${q}-${dept}`)
                if(r){dAlloc.capex+=r.allocCapex;dAlloc.opex+=r.allocOpex;dAct.capex+=r.actCapex;dAct.opex+=r.actOpex}
                const b=latestBudget(dept,q)
                if(b){dCeil.capex+=b.capex_approved;dCeil.opex+=b.opex_approved;dAnyCeil=true}
              }
              const dProjectTotal=dAlloc.capex+dAlloc.opex
              return(
              <div key={dept} style={{marginBottom:22}}>
                <div style={{fontSize:12,fontWeight:700,color:'#5DADE2',letterSpacing:1,marginBottom:8}}>{dept.toUpperCase()}</div>
                <div style={{display:'flex',gap:10,flexWrap:'wrap' as const}}>
                  <div style={{background:'#0F1E2E',border:'1px solid #3A4A5E',borderRadius:10,padding:'10px 14px',width:240}}>
                    <div style={{fontSize:11,fontWeight:700,color:'#F4F6F8',marginBottom:8}}>FY{fy} Total</div>
                    <div style={{fontSize:9,color:'#7A8FA6'}}>1 · Team Cost</div>
                    <div style={{fontSize:13,fontWeight:800,color:'#F4F6F8',marginBottom:8}}>{fmtUSD(dTeam)}</div>
                    <div style={{fontSize:9,color:'#7A8FA6'}}>2 · Initiative Cost</div>
                    <div style={{fontSize:10,color:'#7A8FA6'}}>CapEx <b style={{color:'#F4F6F8'}}>{fmtUSD(dAlloc.capex)}</b> (act <span style={{color:dAct.capex>dAlloc.capex&&dAlloc.capex>0?'#E74C3C':'#27AE60'}}>{fmtUSD(dAct.capex)}</span>)</div>
                    <div style={{fontSize:10,color:'#7A8FA6',marginBottom:8}}>OpEx <b style={{color:'#F4F6F8'}}>{fmtUSD(dAlloc.opex)}</b> (act <span style={{color:dAct.opex>dAlloc.opex&&dAlloc.opex>0?'#E74C3C':'#27AE60'}}>{fmtUSD(dAct.opex)}</span>)</div>
                    <div style={{fontSize:9,color:'#7A8FA6'}}>3 · Totals</div>
                    <div style={{fontSize:10,color:'#7A8FA6'}}>Unallocated <b style={{color:dTeam-dProjectTotal<0?'#E74C3C':'#7A8FA6'}}>{fmtUSD(dTeam-dProjectTotal)}</b></div>
                    <div style={{fontSize:10,color:'#27AE60',fontWeight:700}}>= {fmtUSD(dTeam)}</div>
                    {dAnyCeil&&<div style={{fontSize:9,color:'#7A8FA6',marginTop:6,fontStyle:'italic'}}>Finance ceiling: {fmtUSD(dCeil.capex+dCeil.opex)}</div>}
                  </div>
                  {quarters.map(q=>{
                    const bud=latestBudget(dept,q)
                    const r=rollup.get(`${fy}-${q}-${dept}`)||{allocCapex:0,allocOpex:0,actCapex:0,actOpex:0}
                    const teamCostQ=teamCostForDeptQuarter(dept,q)
                    const projectTotalQ=r.allocCapex+r.allocOpex
                    const unallocQ=teamCostQ-projectTotalQ
                    // Primary comparison: Actual vs. the Approved (Proposed) Budget — the sum of
                    // project-level approvals, which is bottom-up and always available.
                    // The finance ceiling (if entered) overlays as a reference marker, not the gate.
                    const capexPct=r.allocCapex?Math.round(r.actCapex/r.allocCapex*100):0
                    const opexPct=r.allocOpex?Math.round(r.actOpex/r.allocOpex*100):0
                    const capexCeilPct=bud?.capex_approved&&r.allocCapex?Math.min(150,Math.round(bud.capex_approved/r.allocCapex*100)):null
                    const opexCeilPct=bud?.opex_approved&&r.allocOpex?Math.min(150,Math.round(bud.opex_approved/r.allocOpex*100)):null
                    const hist=history(dept,q)
                    const isSel=sel&&sel.dept===dept&&sel.q===q
                    return(
                      <div key={q} onClick={()=>setRfSel(isSel?null:{dept,q})} title="Click to see contributing initiatives and edit the finance ceiling"
                        style={{background:'#12202F',border:'1px solid '+(isSel?'#C8973A':'#243447'),borderRadius:10,padding:'10px 14px',width:240,cursor:'pointer'}}>
                        <div style={{display:'flex',alignItems:'center',gap:6,marginBottom:8}}>
                          <span style={{fontSize:12,fontWeight:700,color:'#F4F6F8'}}>Q{q}</span>
                          {bud&&<span style={{fontSize:8,color:'#7A8FA6',border:'1px solid #243447',borderRadius:6,padding:'0 5px'}}>{bud.label}</span>}
                        </div>

                        <div style={{fontSize:9,color:'#7A8FA6',marginBottom:2}}>1 · TEAM COST</div>
                        <div style={{fontSize:13,fontWeight:800,color:'#F4F6F8',marginBottom:8}}>{fmtUSD(teamCostQ)}</div>

                        <div style={{fontSize:9,color:'#7A8FA6',marginBottom:2}}>2 · INITIATIVE COST</div>
                        <div style={{fontSize:9,color:'#7A8FA6',marginBottom:1}}>CapEx</div>
                        <div style={{display:'flex',justifyContent:'space-between',fontSize:10,marginBottom:2}}>
                          <span style={{color:'#7A8FA6'}}>Approved</span><span style={{color:'#F4F6F8',fontWeight:700}}>{fmtUSD(r.allocCapex)}</span>
                        </div>
                        <div style={{display:'flex',justifyContent:'space-between',fontSize:10,marginBottom:2}}>
                          <span style={{color:'#7A8FA6'}}>Actual</span><span style={{color:r.actCapex>r.allocCapex&&r.allocCapex>0?'#E74C3C':'#27AE60'}}>{fmtUSD(r.actCapex)}</span>
                        </div>
                        {r.allocCapex>0&&(
                          <div style={{background:'#0D1B2A',borderRadius:4,height:5,overflow:'hidden',marginBottom:4,position:'relative' as const}}>
                            <div style={{width:Math.min(100,capexPct)+'%',height:'100%',background:barColor(capexPct)}}/>
                            {capexCeilPct!=null&&<div title={`Finance ceiling: ${fmtUSD(bud.capex_approved)}`} style={{position:'absolute',top:0,bottom:0,left:Math.min(100,capexCeilPct)+'%',width:2,background:'#F4F6F8'}}/>}
                          </div>
                        )}
                        <div style={{fontSize:9,color:'#7A8FA6',marginBottom:1,marginTop:4}}>OpEx</div>
                        <div style={{display:'flex',justifyContent:'space-between',fontSize:10,marginBottom:2}}>
                          <span style={{color:'#7A8FA6'}}>Approved</span><span style={{color:'#F4F6F8',fontWeight:700}}>{fmtUSD(r.allocOpex)}</span>
                        </div>
                        <div style={{display:'flex',justifyContent:'space-between',fontSize:10,marginBottom:2}}>
                          <span style={{color:'#7A8FA6'}}>Actual</span><span style={{color:r.actOpex>r.allocOpex&&r.allocOpex>0?'#E74C3C':'#27AE60'}}>{fmtUSD(r.actOpex)}</span>
                        </div>
                        {r.allocOpex>0&&(
                          <div style={{background:'#0D1B2A',borderRadius:4,height:5,overflow:'hidden',marginBottom:8,position:'relative' as const}}>
                            <div style={{width:Math.min(100,opexPct)+'%',height:'100%',background:barColor(opexPct)}}/>
                            {opexCeilPct!=null&&<div title={`Finance ceiling: ${fmtUSD(bud.opex_approved)}`} style={{position:'absolute',top:0,bottom:0,left:Math.min(100,opexCeilPct)+'%',width:2,background:'#F4F6F8'}}/>}
                          </div>
                        )}
                        {bud?(
                          <div style={{fontSize:9,color:'#7A8FA6',marginBottom:8}}>Finance ceiling: {fmtUSD(bud.capex_approved+bud.opex_approved)}</div>
                        ):(
                          <div style={{fontSize:9,color:'#7A8FA6',fontStyle:'italic',marginBottom:8}}>No finance ceiling entered</div>
                        )}

                        <div style={{fontSize:9,color:'#7A8FA6',marginBottom:2,borderTop:'1px solid #243447',paddingTop:6}}>3 · TOTALS</div>
                        <div style={{display:'flex',justifyContent:'space-between',fontSize:10,marginBottom:2}}>
                          <span style={{color:'#7A8FA6'}}>Unallocated (OpEx)</span><span style={{color:unallocQ<0?'#E74C3C':'#7A8FA6'}}>{fmtUSD(unallocQ)}</span>
                        </div>
                        <div style={{display:'flex',justifyContent:'space-between',fontSize:10,fontWeight:700}}>
                          <span style={{color:'#27AE60'}}>= Team Cost</span><span style={{color:'#27AE60'}}>{fmtUSD(teamCostQ)}</span>
                        </div>

                        {r.allocCapex===0&&r.allocOpex===0&&(r.actCapex+r.actOpex)>0&&<div style={{fontSize:9,color:'#E8B95A',marginTop:6,fontStyle:'italic'}}>Spend logged but no approved initiative budget found — check initiative approval status.</div>}
                        {((r.allocCapex>0&&r.actCapex>r.allocCapex)||(r.allocOpex>0&&r.actOpex>r.allocOpex))&&<div style={{fontSize:9,color:'#E74C3C',marginTop:6,fontWeight:700}}>⚠ Actual spend exceeds the approved budget</div>}
                        {hist.length>1&&<div style={{fontSize:8,color:'#7A8FA6',marginTop:6}}>{hist.length} finance revisions</div>}
                      </div>
                    )
                  })}
                </div>
              </div>
              )
            })}
            {sel&&(
              <div style={{background:'#12202F',border:'1px solid #C8973A',borderRadius:10,padding:'14px 18px',marginTop:4,marginBottom:20,maxWidth:640}}>
                <div style={{display:'flex',alignItems:'center',gap:8,marginBottom:10}}>
                  <span style={{fontSize:13,fontWeight:700,color:'#F4F6F8'}}>{sel.dept} — Q{sel.q} FY{fy}</span>
                  <button onClick={()=>setRfSel(null)} style={{marginLeft:'auto',background:'none',border:'none',color:'#7A8FA6',fontSize:14,cursor:'pointer'}}>✕</button>
                </div>
                <div style={{fontSize:11,color:'#7A8FA6',marginBottom:12}}>Team Cost this quarter: <b style={{color:'#F4F6F8'}}>{fmtUSD(selTeamCost)}</b></div>

                <div style={{fontSize:10,fontWeight:700,letterSpacing:1,color:'#5DADE2',marginBottom:6}}>TEAM MEMBERS — WHO'S OVER, ON TRACK, OR UNDER</div>
                {selPeopleStats.length===0&&<div style={{fontSize:11,color:'#7A8FA6',fontStyle:'italic',marginBottom:14}}>No active people in this department.</div>}
                {selPeopleStats.length>0&&(
                  <table style={{width:'100%',borderCollapse:'collapse',fontSize:11,marginBottom:16}}>
                    <thead><tr>
                      <th style={{textAlign:'left',padding:'4px 6px',color:'#7A8FA6',borderBottom:'1px solid #243447'}}>Person</th>
                      <th style={{textAlign:'left',padding:'4px 6px',color:'#7A8FA6',borderBottom:'1px solid #243447'}}>Role</th>
                      <th style={{textAlign:'right',padding:'4px 6px',color:'#7A8FA6',borderBottom:'1px solid #243447'}}>Total Cost</th>
                      <th style={{textAlign:'right',padding:'4px 6px',color:'#7A8FA6',borderBottom:'1px solid #243447'}}>Planned</th>
                      <th style={{textAlign:'right',padding:'4px 6px',color:'#7A8FA6',borderBottom:'1px solid #243447'}}>Unallocated</th>
                      <th style={{textAlign:'right',padding:'4px 6px',color:'#7A8FA6',borderBottom:'1px solid #243447'}}>Status</th>
                    </tr></thead>
                    <tbody>
                    {selPeopleStats.map((p:any,ix:number)=>(
                      <tr key={ix}>
                        <td style={{padding:'4px 6px',color:'#F4F6F8',borderBottom:'1px solid #1A2838'}}>{p.name}{p.terminated&&<span style={{color:'#E74C3C',fontSize:9}}> · left {p.terminated}</span>}</td>
                        <td style={{padding:'4px 6px',color:'#7A8FA6',borderBottom:'1px solid #1A2838'}}>{p.role}</td>
                        <td style={{textAlign:'right',padding:'4px 6px',color:'#F4F6F8',borderBottom:'1px solid #1A2838'}}>{fmtUSD(p.totalCost)}</td>
                        <td style={{textAlign:'right',padding:'4px 6px',color:'#7A8FA6',borderBottom:'1px solid #1A2838'}}>{fmtUSD(p.allocated)}</td>
                        <td style={{textAlign:'right',padding:'4px 6px',color:p.unalloc<0?'#E74C3C':'#7A8FA6',borderBottom:'1px solid #1A2838'}}>{fmtUSD(p.unalloc)}</td>
                        <td style={{textAlign:'right',padding:'4px 6px',borderBottom:'1px solid #1A2838'}}><span style={{fontSize:9,fontWeight:700,color:peopleFillColor(p.pct)}}>{peopleStatusLabel(p.pct)} ({p.pct}%)</span></td>
                      </tr>
                    ))}
                    </tbody>
                  </table>
                )}

                <div style={{fontSize:10,fontWeight:700,letterSpacing:1,color:'#5DADE2',marginBottom:6}}>CONTRIBUTING INITIATIVES</div>
                {selProjects.length===0&&<div style={{fontSize:11,color:'#7A8FA6',fontStyle:'italic',marginBottom:14}}>No approved initiatives touch this department/quarter yet — the full Team Cost is unallocated.</div>}
                {selProjects.length>0&&(
                  <table style={{width:'100%',borderCollapse:'collapse',fontSize:11,marginBottom:16}}>
                    <thead><tr>
                      <th style={{textAlign:'left',padding:'4px 6px',color:'#7A8FA6',borderBottom:'1px solid #243447'}}>Initiative</th>
                      <th style={{textAlign:'right',padding:'4px 6px',color:'#7A8FA6',borderBottom:'1px solid #243447'}}>CapEx Alloc</th>
                      <th style={{textAlign:'right',padding:'4px 6px',color:'#7A8FA6',borderBottom:'1px solid #243447'}}>CapEx Actual</th>
                      <th style={{textAlign:'right',padding:'4px 6px',color:'#7A8FA6',borderBottom:'1px solid #243447'}}>OpEx Alloc</th>
                      <th style={{textAlign:'right',padding:'4px 6px',color:'#7A8FA6',borderBottom:'1px solid #243447'}}>OpEx Actual</th>
                    </tr></thead>
                    <tbody>
                    {selProjects.map((p:any,ix:number)=>(
                      <tr key={ix}>
                        <td style={{padding:'4px 6px',color:'#F4F6F8',borderBottom:'1px solid #1A2838'}}><span style={{display:'inline-block',width:7,height:7,borderRadius:2,background:p.color||'#3A4A5E',marginRight:6}}/>{p.name}</td>
                        <td style={{textAlign:'right',padding:'4px 6px',color:'#7A8FA6',borderBottom:'1px solid #1A2838'}}>{fmtUSD(p.allocCapex)}</td>
                        <td style={{textAlign:'right',padding:'4px 6px',color:'#7A8FA6',borderBottom:'1px solid #1A2838'}}>{fmtUSD(p.actCapex)}</td>
                        <td style={{textAlign:'right',padding:'4px 6px',color:'#7A8FA6',borderBottom:'1px solid #1A2838'}}>{fmtUSD(p.allocOpex)}</td>
                        <td style={{textAlign:'right',padding:'4px 6px',color:'#7A8FA6',borderBottom:'1px solid #1A2838'}}>{fmtUSD(p.actOpex)}</td>
                      </tr>
                    ))}
                    </tbody>
                  </table>
                )}

                <div style={{fontSize:10,fontWeight:700,letterSpacing:1,color:'#5DADE2',marginBottom:6}}>FINANCE CEILING REVISIONS</div>
                {selHist.length===0&&<div style={{fontSize:11,color:'#7A8FA6',fontStyle:'italic',marginBottom:10}}>No ceiling entered for this quarter yet — use the form below.</div>}
                {selHist.map((b:any,ix:number)=>{
                  const isLatest=ix===selHist.length-1
                  return(
                    <div key={b.id} style={{display:'flex',alignItems:'center',gap:8,fontSize:11,marginBottom:6,padding:'4px 8px',background:isLatest?'#1E3048':'transparent',borderRadius:6}}>
                      <span style={{color:isLatest?'#27AE60':'#7A8FA6',fontWeight:700,width:56}}>{b.label}{isLatest?' ✓':''}</span>
                      <span style={{color:'#7A8FA6',fontSize:9}}>CapEx</span>
                      <input type="number" value={b.capex_approved} onChange={e=>updQBudget(b.id,{capex_approved:parseFloat(e.target.value)||0})} style={{width:80,background:'#0D1B2A',border:'1px solid #243447',borderRadius:4,color:'#F4F6F8',fontSize:11,padding:'3px 6px'}}/>
                      <span style={{color:'#7A8FA6',fontSize:9}}>OpEx</span>
                      <input type="number" value={b.opex_approved} onChange={e=>updQBudget(b.id,{opex_approved:parseFloat(e.target.value)||0})} style={{width:80,background:'#0D1B2A',border:'1px solid #243447',borderRadius:4,color:'#F4F6F8',fontSize:11,padding:'3px 6px'}}/>
                      <span style={{color:'#3A4A5E',fontSize:9,marginLeft:'auto'}}>{new Date(b.created_at).toLocaleDateString()}</span>
                      <button onClick={()=>deleteQBudget(b.id)} style={{background:'none',border:'none',color:'#3A4A5E',fontSize:12,cursor:'pointer'}}>🗑</button>
                    </div>
                  )
                })}
                <div style={{fontSize:10,color:'#7A8FA6',fontStyle:'italic',marginTop:6,lineHeight:1.5}}>
                  The <b>most recent</b> revision (✓, highlighted) is the active ceiling shown on the card. Edit any row's numbers directly to correct a typo — or, at a real reforecast checkpoint (Jul/Oct/Jan), add a brand-new row below labeled RF1/RF2/RF3 so the history stays intact. Delete a row to remove it entirely; the next-most-recent one takes over.
                </div>
              </div>
            )}
            <div style={{background:'#12202F',border:'1px dashed #243447',borderRadius:10,padding:'12px 16px',maxWidth:520,marginTop:6}}>
              <div style={{fontSize:11,fontWeight:700,color:'#F4F6F8',marginBottom:8}}>+ Enter a budget / reforecast</div>
              <div style={{fontSize:10,color:'#7A8FA6',marginBottom:10,lineHeight:1.5}}>
                Set the department's approved dollar amount for a quarter. First entry of the year → label it <b>Original</b>. If you're revising after burning through the current number → pick <b>RF1</b>, <b>RF2</b>, or <b>RF3</b> for whichever checkpoint this is (Jul/Oct/Jan) — the newest entry always becomes the active ceiling, and older ones stay visible as history (click a quarter card above to see and edit them).
              </div>
              <div style={{display:'flex',gap:6,marginBottom:6,flexWrap:'wrap' as const}}>
                <select value={rfNewDept} onChange={e=>setRfNewDept(e.target.value)} style={{flex:1,minWidth:120,background:'#0D1B2A',border:'1px solid #243447',borderRadius:5,color:'#F4F6F8',fontSize:11,padding:'5px 8px'}}>
                  <option value="">Department…</option>
                  {[...new Set(['OMNI Engineering','OMNI Consumer',...people.map((p:any)=>p.department).filter(Boolean)])].map((d:any)=><option key={d} value={d}>{d}</option>)}
                </select>
                <select value={rfNewQ} onChange={e=>setRfNewQ(e.target.value)} style={{background:'#0D1B2A',border:'1px solid #243447',borderRadius:5,color:'#F4F6F8',fontSize:11,padding:'5px 8px'}}>
                  {[1,2,3,4].map(q=><option key={q} value={q}>Q{q}</option>)}
                </select>
                <select value={rfNewLabel} onChange={e=>setRfNewLabel(e.target.value)} style={{background:'#0D1B2A',border:'1px solid #243447',borderRadius:5,color:'#F4F6F8',fontSize:11,padding:'5px 8px'}}>
                  {['Original','RF1','RF2','RF3'].map(l=><option key={l} value={l}>{l}</option>)}
                </select>
              </div>
              <div style={{display:'flex',gap:6}}>
                <input type="number" value={rfNewCapex} onChange={e=>setRfNewCapex(e.target.value)} placeholder="CapEx $ approved" style={{flex:1,background:'#0D1B2A',border:'1px solid #243447',borderRadius:5,color:'#F4F6F8',fontSize:11,padding:'5px 8px'}}/>
                <input type="number" value={rfNewOpex} onChange={e=>setRfNewOpex(e.target.value)} placeholder="OpEx $ approved" style={{flex:1,background:'#0D1B2A',border:'1px solid #243447',borderRadius:5,color:'#F4F6F8',fontSize:11,padding:'5px 8px'}}/>
                <button onClick={addRevision} style={{background:'#27AE60',border:'none',borderRadius:5,color:'#fff',fontSize:11,fontWeight:700,padding:'5px 14px',cursor:'pointer'}}>Save</button>
              </div>
            </div>
          </div>
        )
      })()}

      {view==='vendor'&&(()=>{
        const thisFY=fyOf(localISO(new Date())).fy
        const vfy=vendorFy||thisFY
        const vr=vendorRollup(projects,itemAssignments,items,people,roles)
        const cellOf=(vendor:string,q:number)=>vr.get(vendor)?.get(`${vfy}-${q}`)||{capex:0,opex:0}
        const yearTotal=(vendor:string)=>{
          let capex=0,opex=0
          for(let q=1;q<=4;q++){const c=cellOf(vendor,q);capex+=c.capex;opex+=c.opex}
          return{capex,opex,total:capex+opex}
        }
        const vendors=[...vr.keys()].map(v=>({vendor:v,...yearTotal(v)})).sort((a,b)=>b.total-a.total)
        const grand={capex:vendors.reduce((s,v)=>s+v.capex,0),opex:vendors.reduce((s,v)=>s+v.opex,0)}
        return(
          <div>
            <div style={{display:'flex',alignItems:'center',gap:10,marginBottom:12}}>
              <span style={{fontSize:11,color:'#7A8FA6'}}>Fiscal Year</span>
              <select value={vfy} onChange={e=>setVendorFy(parseInt(e.target.value))} style={{background:'#12202F',border:'1px solid #243447',borderRadius:6,color:'#F4F6F8',fontSize:12,padding:'5px 8px'}}>
                {[thisFY-1,thisFY,thisFY+1].map(y=><option key={y} value={y}>FY{y}</option>)}
              </select>
            </div>
            <div style={{fontSize:11,color:'#7A8FA6',marginBottom:6,lineHeight:1.5}}>Real spend (actual hours × rate) on approved initiatives, by vendor — CapEx/OpEx split per the role/project-type rule.</div>
            <div style={{display:'flex',gap:14,fontSize:10,color:'#7A8FA6',marginBottom:10}}>
              <span><span style={{display:'inline-block',width:8,height:8,borderRadius:2,background:'#5DADE2',marginRight:5}}/>CapEx</span>
              <span><span style={{display:'inline-block',width:8,height:8,borderRadius:2,background:'#7A8FA6',marginRight:5}}/>OpEx</span>
            </div>
            <div style={{overflowX:'auto'}}>
            <table style={{borderCollapse:'collapse',fontSize:12,minWidth:760}}>
              <thead><tr>
                <th style={{textAlign:'left',padding:'6px 10px',color:'#7A8FA6',borderBottom:'1px solid #243447'}}>Vendor</th>
                {[1,2,3,4].map(q=><th key={q} style={{textAlign:'right',padding:'6px 10px',color:'#7A8FA6',borderBottom:'1px solid #243447'}}>Q{q}<div style={{fontSize:8,fontWeight:400,color:'#5A6B7D'}}>CapEx / OpEx</div></th>)}
                <th style={{textAlign:'right',padding:'6px 10px',color:'#7A8FA6',borderBottom:'1px solid #243447'}}>FY{vfy} Total</th>
              </tr></thead>
              <tbody>
              {vendors.map(v=>(
                <tr key={v.vendor}>
                  <td style={{padding:'6px 10px',color:'#F4F6F8',borderBottom:'1px solid #1A2838'}}>{v.vendor}</td>
                  {[1,2,3,4].map(q=>{
                    const c=cellOf(v.vendor,q)
                    return(
                      <td key={q} style={{textAlign:'right',padding:'6px 10px',borderBottom:'1px solid #1A2838'}}>
                        {(c.capex+c.opex)>0?<><div style={{color:'#5DADE2',fontSize:11}}>{fmtUSD(c.capex)} <span style={{color:'#5A6B7D',fontSize:9}}>C</span></div><div style={{color:'#7A8FA6',fontSize:10}}>{fmtUSD(c.opex)} <span style={{color:'#5A6B7D',fontSize:9}}>O</span></div></>:<span style={{color:'#3A4A5E'}}>—</span>}
                      </td>
                    )
                  })}
                  <td style={{textAlign:'right',padding:'6px 10px',color:'#F4F6F8',fontWeight:700,borderBottom:'1px solid #1A2838'}}>{fmtUSD(v.total)}<div style={{fontSize:9,color:'#7A8FA6',fontWeight:400}}>C {fmtUSD(v.capex)} / O {fmtUSD(v.opex)}</div></td>
                </tr>
              ))}
              {vendors.length===0&&<tr><td colSpan={6} style={{padding:10,color:'#7A8FA6',fontStyle:'italic'}}>No vendor-attributed actual spend in FY{vfy}.</td></tr>}
              </tbody>
              {vendors.length>0&&<tfoot><tr>
                <td style={{padding:'8px 10px',color:'#F4F6F8',fontWeight:800,borderTop:'2px solid #243447'}}>FY{vfy} Total</td>
                {[1,2,3,4].map(q=>{
                  const qCapex=vendors.reduce((s,v)=>s+cellOf(v.vendor,q).capex,0)
                  const qOpex=vendors.reduce((s,v)=>s+cellOf(v.vendor,q).opex,0)
                  return(
                    <td key={q} style={{textAlign:'right',padding:'8px 10px',borderTop:'2px solid #243447'}}>
                      <div style={{color:'#5DADE2',fontSize:11,fontWeight:700}}>{fmtUSD(qCapex)} <span style={{color:'#5A6B7D',fontSize:9,fontWeight:400}}>C</span></div>
                      <div style={{color:'#7A8FA6',fontSize:10}}>{fmtUSD(qOpex)} <span style={{color:'#5A6B7D',fontSize:9}}>O</span></div>
                    </td>
                  )
                })}
                <td style={{textAlign:'right',padding:'8px 10px',color:'#F4F6F8',fontWeight:800,borderTop:'2px solid #243447'}}>{fmtUSD(grand.capex+grand.opex)}<div style={{fontSize:9,color:'#7A8FA6',fontWeight:400}}>C {fmtUSD(grand.capex)} / O {fmtUSD(grand.opex)}</div></td>
              </tr></tfoot>}
            </table>
            </div>
          </div>
        )
      })()}

      {view==='capacity'&&(()=>{
        const{perPerson,byProject}=capacityByMonth(projects,projectRoles,people,roles,items)
        const monthKeys=buildMonthKeys(capWindow)
        const{perPerson:actualPerPerson,byItem:actualByItem}=actualCapacityByMonth(items,itemAssignments,monthKeys)
        const teamOrder=[...new Set([...TEAMS,...people.map((p:any)=>p.team).filter(Boolean)]),'']
        const peopleByTeam=teamOrder.map(t=>({team:t||'No team',people:people.filter((p:any)=>p.active&&(p.team||'')===t)})).filter(g=>g.people.length)
        const pctColor=(pct:number)=>pct>105?'#E74C3C':pct>=85?'#27AE60':pct>=50?'#E8B95A':'#5DADE2'
        const sel=capSel
        const selPerson=sel?people.find((p:any)=>p.id===sel.personId):null
        const selBreakdown=sel?(byProject.get(sel.personId)?.get(sel.key)||[]):[]
        const aSel=capActualSel
        const aSelPerson=aSel?people.find((p:any)=>p.id===aSel.personId):null
        const aSelBreakdown=aSel?(actualByItem.get(aSel.personId)?.get(aSel.key)||[]):[]
        return(
          <div>
            <div style={{display:'flex',alignItems:'center',gap:8,marginBottom:12,flexWrap:'wrap' as const}}>
              <span style={{fontSize:11,color:'#7A8FA6'}}>Window</span>
              <select value={capWindow} onChange={e=>setCapWindow(e.target.value)} style={{background:'#12202F',border:'1px solid #243447',borderRadius:6,color:'#F4F6F8',fontSize:12,padding:'5px 8px'}}>
                <option value="1">1 month</option><option value="3">3 months</option><option value="6">6 months</option><option value="9">9 months</option><option value="fy">Fiscal year</option><option value="year">Year from now</option>
              </select>
            </div>
            {sel&&(
              <div style={{background:'#12202F',border:'1px solid #C8973A',borderRadius:10,padding:'12px 16px',maxWidth:480,marginBottom:16}}>
                <div style={{display:'flex',alignItems:'center',gap:8,marginBottom:8}}>
                  <span style={{fontSize:12,fontWeight:700,color:'#F4F6F8'}}>{selPerson?.name} — {monthLabel(sel.key)}</span>
                  <button onClick={()=>setCapSel(null)} style={{marginLeft:'auto',background:'none',border:'none',color:'#7A8FA6',fontSize:14,cursor:'pointer'}}>✕</button>
                </div>
                {selBreakdown.length===0&&<div style={{fontSize:11,color:'#7A8FA6',fontStyle:'italic'}}>No contributions found.</div>}
                {[...selBreakdown].sort((a:any,b:any)=>b.pct-a.pct).map((b:any,ix:number)=>(
                  <div key={ix} style={{display:'flex',alignItems:'center',gap:8,fontSize:11,padding:'4px 0',borderBottom:ix<selBreakdown.length-1?'1px solid #1A2838':'none'}}>
                    <span style={{width:8,height:8,borderRadius:2,background:b.color||'#3A4A5E',flexShrink:0}}/>
                    <span style={{color:'#F4F6F8',flex:1}}>{b.project}</span>
                    <span style={{color:pctColor(Math.round(b.pct)),fontWeight:700}}>{Math.round(b.pct)}%</span>
                    <span style={{color:'#7A8FA6',width:64,textAlign:'right' as const}}>{fmtUSD(b.cost)}</span>
                  </div>
                ))}
                {selBreakdown.length>0&&(
                  <div style={{display:'flex',fontSize:11,fontWeight:700,paddingTop:6,marginTop:2,borderTop:'1px solid #243447'}}>
                    <span style={{color:'#F4F6F8',flex:1}}>Total</span>
                    <span style={{color:pctColor(Math.round(selBreakdown.reduce((s:number,b:any)=>s+b.pct,0)))}}>{Math.round(selBreakdown.reduce((s:number,b:any)=>s+b.pct,0))}%</span>
                    <span style={{color:'#7A8FA6',width:64,textAlign:'right' as const,marginLeft:8}}>{fmtUSD(selBreakdown.reduce((s:number,b:any)=>s+b.cost,0))}</span>
                  </div>
                )}
              </div>
            )}
            {aSel&&(
              <div style={{background:'#12202F',border:'1px solid #5DADE2',borderRadius:10,padding:'12px 16px',maxWidth:480,marginBottom:16}}>
                <div style={{display:'flex',alignItems:'center',gap:8,marginBottom:8}}>
                  <span style={{fontSize:12,fontWeight:700,color:'#F4F6F8'}}>{aSelPerson?.name} — {monthLabel(aSel.key)} <span style={{color:'#7A8FA6',fontWeight:400}}>(Actual)</span></span>
                  <button onClick={()=>setCapActualSel(null)} style={{marginLeft:'auto',background:'none',border:'none',color:'#7A8FA6',fontSize:14,cursor:'pointer'}}>✕</button>
                </div>
                {aSelBreakdown.length===0&&<div style={{fontSize:11,color:'#7A8FA6',fontStyle:'italic'}}>No real work found.</div>}
                {[...aSelBreakdown].sort((a:any,b:any)=>b.pct-a.pct).map((b:any,ix:number)=>(
                  <div key={ix} style={{display:'flex',alignItems:'center',gap:8,fontSize:11,padding:'4px 0',borderBottom:ix<aSelBreakdown.length-1?'1px solid #1A2838':'none'}}>
                    <span style={{color:'#7A8FA6',fontFamily:'monospace',fontSize:9,width:56,flexShrink:0}}>{b.itemCode}</span>
                    <span style={{color:'#F4F6F8',flex:1,overflow:'hidden',whiteSpace:'nowrap' as const,textOverflow:'ellipsis'}}>{b.itemName} <span style={{color:'#7A8FA6'}}>({b.projectName})</span></span>
                    <span style={{color:pctColor(Math.round(b.pct)),fontWeight:700,width:40,textAlign:'right' as const}}>{Math.round(b.pct)}%</span>
                    <span style={{color:'#7A8FA6',width:50,textAlign:'right' as const}}>{b.days.toFixed(1)}d</span>
                  </div>
                ))}
                {aSelBreakdown.length>0&&(
                  <div style={{display:'flex',fontSize:11,fontWeight:700,paddingTop:6,marginTop:2,borderTop:'1px solid #243447'}}>
                    <span style={{color:'#F4F6F8',flex:1}}>Total</span>
                    <span style={{color:pctColor(Math.round(aSelBreakdown.reduce((s:number,b:any)=>s+b.pct,0))),width:40,textAlign:'right' as const}}>{Math.round(aSelBreakdown.reduce((s:number,b:any)=>s+b.pct,0))}%</span>
                    <span style={{color:'#7A8FA6',width:50,textAlign:'right' as const}}>{aSelBreakdown.reduce((s:number,b:any)=>s+b.days,0).toFixed(1)}d</span>
                  </div>
                )}
              </div>
            )}
          <div style={{overflowX:'auto'}}>
            <div style={{fontSize:11,color:'#7A8FA6',marginBottom:12,lineHeight:1.5}}>Allocation % per person per month, summed across every initiative they're named on (only rows linked to a roster person count here — generic/unassigned rows aren't real capacity yet). Click any % to see which initiatives it's coming from. The lighter <b>Actual</b> row underneath is real work — sourced from Sprint Planning's assignments (and Budget's own assignment editor, same records), sized against real calendar days.</div>
            <table style={{borderCollapse:'collapse',fontSize:11,minWidth:640}}>
              <thead><tr>
                <th style={{textAlign:'left',padding:'6px 10px',color:'#7A8FA6',borderBottom:'1px solid #243447',position:'sticky' as const,left:0,background:'#0D1B2A'}}>Person</th>
                {monthKeys.map(k=><th key={k} style={{textAlign:'center',padding:'6px 10px',color:'#7A8FA6',borderBottom:'1px solid #243447',minWidth:80}}>{monthLabel(k)}</th>)}
              </tr></thead>
              <tbody>
              {peopleByTeam.map(group=>(
                <Fragment key={group.team}>
                  <tr><td colSpan={monthKeys.length+1} style={{padding:'10px 10px 4px',fontSize:10,fontWeight:700,letterSpacing:1,color:'#5DADE2'}}>{group.team.toUpperCase()}</td></tr>
                  {group.people.map((p:any)=>{
                    const pm=perPerson.get(p.id)
                    const apm=actualPerPerson.get(p.id)
                    return(
                      <Fragment key={p.id}>
                      <tr>
                        <td style={{padding:'4px 10px',color:'#F4F6F8',position:'sticky' as const,left:0,background:'#0D1B2A',whiteSpace:'nowrap' as const}}>{p.name} <span style={{color:'#7A8FA6',fontSize:9}}>· {roles.find((r:any)=>r.id===p.role_id)?.name||'—'}</span></td>
                        {monthKeys.map(k=>{
                          const cell=pm?.get(k)
                          const pct=cell?Math.round(cell.pct):0
                          const isSel=sel&&sel.personId===p.id&&sel.key===k
                          return(
                            <td key={k} style={{textAlign:'center',padding:'4px 10px'}}>
                              {pct>0?(
                                <div onClick={()=>setCapSel(isSel?null:{personId:p.id,key:k})} title="Click for initiative breakdown"
                                  style={{cursor:'pointer',borderRadius:4,padding:'1px 4px',background:isSel?'#1E3048':'transparent',border:isSel?'1px solid #C8973A':'1px solid transparent'}}>
                                  <span style={{fontWeight:700,color:pctColor(pct)}}>{pct}%</span>
                                </div>
                              ):<span style={{color:'#3A4A5E'}}>—</span>}
                            </td>
                          )
                        })}
                      </tr>
                      <tr>
                        <td style={{padding:'0 10px 6px',color:'#7A8FA6',fontSize:9,fontStyle:'italic',position:'sticky' as const,left:0,background:'#0D1B2A'}}>Actual</td>
                        {monthKeys.map(k=>{
                          const acell=apm?.get(k)
                          const apct=acell?Math.round(acell.pct):0
                          const isASel=capActualSel&&capActualSel.personId===p.id&&capActualSel.key===k
                          return(
                            <td key={k+'-actual'} style={{textAlign:'center',padding:'0 10px 6px'}}>
                              {apct>0?(
                                <div onClick={()=>setCapActualSel(isASel?null:{personId:p.id,key:k})} title="Click to see which items are behind this"
                                  style={{cursor:'pointer',display:'inline-block',borderRadius:4,padding:'1px 4px',background:isASel?'#1E3048':'transparent',border:isASel?'1px solid #C8973A':'1px solid transparent'}}>
                                  <span style={{fontSize:10,color:pctColor(apct),opacity:0.8}}>{apct}%</span>
                                </div>
                              ):<span style={{color:'#243447',fontSize:10}}>—</span>}
                            </td>
                          )
                        })}
                      </tr>
                      </Fragment>
                    )
                  })}
                  <tr style={{borderTop:'1px solid #243447'}}>
                    <td style={{padding:'4px 10px',color:'#7A8FA6',fontSize:10,fontStyle:'italic',position:'sticky' as const,left:0,background:'#0D1B2A'}}>Team total</td>
                    {monthKeys.map(k=>{
                      const cost=group.people.reduce((sum:number,p:any)=>sum+(perPerson.get(p.id)?.get(k)?.cost||0),0)
                      const pcts=group.people.map((p:any)=>perPerson.get(p.id)?.get(k)?.pct||0)
                      const avgPct=pcts.length?Math.round(pcts.reduce((a:number,b:number)=>a+b,0)/pcts.length):0
                      return<td key={k} style={{textAlign:'center',padding:'4px 10px',fontSize:10}}>
                        {cost>0?<><span style={{color:'#F4F6F8',fontWeight:700}}>{fmtUSD(cost)}</span><div style={{color:'#7A8FA6',fontSize:9}}>avg {avgPct}%</div></>:<span style={{color:'#3A4A5E'}}>—</span>}
                      </td>
                    })}
                  </tr>
                </Fragment>
              ))}
              {peopleByTeam.length===0&&<tr><td style={{padding:10,color:'#7A8FA6',fontStyle:'italic'}}>No roster people have a team set yet — add teams in the Roster tab.</td></tr>}
              </tbody>
            </table>
          </div>
          </div>
        )
      })()}

      {view==='teamcost'&&(()=>{
        const{perPerson,byProject}=capacityByMonth(projects,projectRoles,people,roles,items)
        const monthKeys=buildMonthKeys(tcWindow)
        const teamOrder=[...new Set([...TEAMS,...people.map((p:any)=>p.team).filter(Boolean)]),'']
        const peopleByTeam=teamOrder.map(t=>({team:t||'No team',people:people.filter((p:any)=>p.active&&(p.team||'')===t)})).filter(g=>g.people.length)
        const fillColor=(pct:number)=>pct>105?'#5DADE2':pct>=85?'#27AE60':pct>=50?'#E8B95A':'#E74C3C'
        const sel=tcSel
        const selPerson=sel?people.find((p:any)=>p.id===sel.personId):null
        const selFull=sel?personMonthCost(selPerson,sel.key,roles):0
        const selProjects=sel?[...(byProject.get(sel.personId)?.get(sel.key)||[])].sort((a:any,b:any)=>b.cost-a.cost):[]
        const selAllocated=selProjects.reduce((s:number,p:any)=>s+p.cost,0)
        return(
          <div>
            <div style={{display:'flex',alignItems:'center',gap:8,marginBottom:12,flexWrap:'wrap' as const}}>
              <span style={{fontSize:11,color:'#7A8FA6'}}>Window</span>
              <select value={tcWindow} onChange={e=>setTcWindow(e.target.value)} style={{background:'#12202F',border:'1px solid #243447',borderRadius:6,color:'#F4F6F8',fontSize:12,padding:'5px 8px'}}>
                <option value="1">1 month</option><option value="3">3 months</option><option value="6">6 months</option><option value="9">9 months</option><option value="fy">Fiscal year</option><option value="year">Year from now</option>
              </select>
            </div>
            {sel&&(
              <div style={{background:'#12202F',border:'1px solid #C8973A',borderRadius:10,padding:'12px 16px',maxWidth:480,marginBottom:16}}>
                <div style={{display:'flex',alignItems:'center',gap:8,marginBottom:8}}>
                  <span style={{fontSize:12,fontWeight:700,color:'#F4F6F8'}}>{selPerson?.name} — {monthLabel(sel.key)}</span>
                  <button onClick={()=>setTcSel(null)} style={{marginLeft:'auto',background:'none',border:'none',color:'#7A8FA6',fontSize:14,cursor:'pointer'}}>✕</button>
                </div>
                <div style={{display:'flex',justifyContent:'space-between',fontSize:11,marginBottom:8,paddingBottom:8,borderBottom:'1px solid #243447'}}>
                  <span style={{color:'#7A8FA6'}}>Full cost this month</span><span style={{color:'#F4F6F8',fontWeight:700}}>{fmtUSD(selFull)}</span>
                </div>
                {selProjects.length===0&&<div style={{fontSize:11,color:'#E74C3C',fontStyle:'italic'}}>Not allocated to any initiative this month — full cost is unfilled bench time.</div>}
                {selProjects.map((p:any,ix:number)=>(
                  <div key={ix} style={{display:'flex',alignItems:'center',gap:8,fontSize:11,padding:'4px 0',borderBottom:ix<selProjects.length-1?'1px solid #1A2838':'none'}}>
                    <span style={{width:8,height:8,borderRadius:2,background:p.color||'#3A4A5E',flexShrink:0}}/>
                    <span style={{color:'#F4F6F8',flex:1}}>{p.project}</span>
                    <span style={{color:'#7A8FA6'}}>{fmtUSD(p.cost)}</span>
                  </div>
                ))}
                {selProjects.length>0&&(
                  <div style={{display:'flex',fontSize:11,fontWeight:700,paddingTop:6,marginTop:2,borderTop:'1px solid #243447'}}>
                    <span style={{color:'#F4F6F8',flex:1}}>Allocated total</span>
                    <span style={{color:'#F4F6F8'}}>{fmtUSD(selAllocated)}</span>
                  </div>
                )}
                <div style={{display:'flex',fontSize:11,fontWeight:700,marginTop:4}}>
                  <span style={{color:selFull-selAllocated>0?'#E74C3C':'#27AE60',flex:1}}>{selFull-selAllocated>0?'Unfilled (bench)':'Fully booked'}</span>
                  <span style={{color:selFull-selAllocated>0?'#E74C3C':'#27AE60'}}>{fmtUSD(Math.max(0,selFull-selAllocated))}</span>
                </div>
              </div>
            )}
          <div style={{overflowX:'auto'}}>
            <div style={{fontSize:11,color:'#7A8FA6',marginBottom:12,lineHeight:1.5}}>
              What we'd pay each person at full utilization vs. what's actually allocated to initiatives — the gap is bench cost: paying for capacity that isn't booked to anything. Click a cell for the initiative breakdown.
            </div>
            <table style={{borderCollapse:'collapse',fontSize:11,minWidth:640}}>
              <thead><tr>
                <th style={{textAlign:'left',padding:'6px 10px',color:'#7A8FA6',borderBottom:'1px solid #243447',position:'sticky' as const,left:0,background:'#0D1B2A'}}>Person</th>
                {monthKeys.map(k=><th key={k} style={{textAlign:'center',padding:'6px 10px',color:'#7A8FA6',borderBottom:'1px solid #243447',minWidth:100}}>{monthLabel(k)}</th>)}
              </tr></thead>
              <tbody>
              {peopleByTeam.map(group=>{
                let teamFull=0,teamAlloc=0
                return(
                <Fragment key={group.team}>
                  <tr><td colSpan={monthKeys.length+1} style={{padding:'10px 10px 4px',fontSize:10,fontWeight:700,letterSpacing:1,color:'#5DADE2'}}>{group.team.toUpperCase()}</td></tr>
                  {group.people.map((p:any)=>{
                    const pm=perPerson.get(p.id)
                    return(
                      <tr key={p.id}>
                        <td style={{padding:'4px 10px',color:'#F4F6F8',position:'sticky' as const,left:0,background:'#0D1B2A',whiteSpace:'nowrap' as const}}>{p.name} <span style={{color:'#7A8FA6',fontSize:9}}>· {roles.find((r:any)=>r.id===p.role_id)?.name||'—'}</span>{p.termination_date&&<span style={{color:'#E74C3C',fontSize:9}}> · left {p.termination_date}</span>}</td>
                        {monthKeys.map(k=>{
                          const full=personMonthCost(p,k,roles)
                          const alloc=pm?.get(k)?.cost||0
                          teamFull+=full;teamAlloc+=alloc
                          const pct=full>0?Math.round(alloc/full*100):0
                          const isSel=sel&&sel.personId===p.id&&sel.key===k
                          return(
                            <td key={k} style={{textAlign:'center',padding:'4px 10px'}}>
                              {full>0?(
                                <div onClick={()=>setTcSel(isSel?null:{personId:p.id,key:k})} title="Click for initiative breakdown"
                                  style={{cursor:'pointer',borderRadius:4,padding:'2px 4px',background:isSel?'#1E3048':'transparent',border:isSel?'1px solid #C8973A':'1px solid transparent'}}>
                                  <div style={{fontWeight:700,color:fillColor(pct)}}>{fmtUSD(alloc)}</div>
                                  <div style={{fontSize:9,color:'#7A8FA6'}}>of {fmtUSD(full)}</div>
                                </div>
                              ):<span style={{color:'#3A4A5E'}}>—</span>}
                            </td>
                          )
                        })}
                      </tr>
                    )
                  })}
                  <tr style={{borderTop:'1px solid #243447'}}>
                    <td style={{padding:'4px 10px',color:'#7A8FA6',fontSize:10,fontStyle:'italic',position:'sticky' as const,left:0,background:'#0D1B2A'}}>Team fill rate</td>
                    <td colSpan={monthKeys.length} style={{padding:'4px 10px',fontSize:10,color:'#7A8FA6'}}>
                      {teamFull>0?<>Filling <b style={{color:fillColor(Math.round(teamAlloc/teamFull*100))}}>{Math.round(teamAlloc/teamFull*100)}%</b> of {fmtUSD(teamFull)} paid over this window — {fmtUSD(teamFull-teamAlloc)} unbooked</>:'—'}
                    </td>
                  </tr>
                </Fragment>
              )})}
              {peopleByTeam.length===0&&<tr><td style={{padding:10,color:'#7A8FA6',fontStyle:'italic'}}>No active roster people yet.</td></tr>}
              </tbody>
            </table>
          </div>
          </div>
        )
      })()}

      {view==='teambudget'&&(()=>{
        const monthKeys=buildMonthKeys(tbWindow)
        const rollup=teamBudgetRollup(projects,projectRoles,people,roles,monthKeys,items)
        const stClr=(st:string)=>st==='approved'?'#27AE60':st==='requested'?'#5DADE2':'#E8B95A'
        const stLabel=(st:string)=>st==='approved'?'Approved':st==='requested'?'Requested':'Draft'
        const sel=tbSel
        const Bar=({segments,total,label}:{segments:{color:string,amount:number,title:string}[],total:number,label:string})=>{
          const claimed=segments.reduce((s,x)=>s+x.amount,0)
          const over=claimed>total
          const pct=total>0?Math.round(claimed/total*100):0
          return(
            <div style={{marginBottom:10}}>
              <div style={{display:'flex',justifyContent:'space-between',fontSize:9,color:'#7A8FA6',marginBottom:3}}>
                <span>{label}</span>
                <span style={{color:over?'#E74C3C':'#F4F6F8',fontWeight:700}}>{fmtUSD(claimed)} of {fmtUSD(total)} ({pct}%)</span>
              </div>
              <div style={{display:'flex',height:16,borderRadius:4,overflow:'hidden',background:'#0D1B2A',border:'1px solid #243447'}}>
                {segments.map((s,ix)=>s.amount>0&&(
                  <div key={ix} title={`${s.title}: ${fmtUSD(s.amount)}`} style={{width:`${Math.min(100,s.amount/total*100)}%`,background:s.color,flexShrink:0}}/>
                ))}
              </div>
              {over&&<div style={{fontSize:9,color:'#E74C3C',fontWeight:700,marginTop:2}}>⚠ Exceeds team total by {fmtUSD(claimed-total)}</div>}
            </div>
          )
        }
        const allTeamsList=[...new Set([...TEAMS,...people.map((p:any)=>p.team).filter(Boolean)])]
        const selDept=sel?rollup[sel.team]?.depts[sel.dept]:null
        const selClaims=selDept?[...selDept.claims].sort((a:any,b:any)=>b.cost-a.cost):[]
        return(
          <div>
            <div style={{display:'flex',alignItems:'center',gap:10,marginBottom:6}}>
              <span style={{fontSize:11,color:'#7A8FA6'}}>Window</span>
              <select value={tbWindow} onChange={e=>setTbWindow(e.target.value)} style={{background:'#12202F',border:'1px solid #243447',borderRadius:6,color:'#F4F6F8',fontSize:12,padding:'5px 8px'}}>
                <option value="1">1 month</option><option value="3">3 months</option><option value="6">6 months</option><option value="9">9 months</option><option value="fy">Fiscal year</option><option value="year">Year from now</option>
              </select>
            </div>
            <div style={{fontSize:11,color:'#7A8FA6',marginBottom:16,lineHeight:1.5}}>
              Each team's cost is fixed — you're paying for it whether or not it's assigned to an initiative. <b style={{color:'#27AE60'}}>Approved</b> shows what's actually claimed today; <b style={{color:'#5DADE2'}}>Requested</b> and <b style={{color:'#E8B95A'}}>Draft</b> show what the pipeline would claim if approved. Click any department card to see exactly who/what makes up its number.
            </div>
            {sel&&(
              <div style={{background:'#12202F',border:'1px solid #C8973A',borderRadius:10,padding:'14px 18px',marginBottom:20,maxWidth:640}}>
                <div style={{display:'flex',alignItems:'center',gap:8,marginBottom:10}}>
                  <span style={{fontSize:13,fontWeight:700,color:'#F4F6F8'}}>{sel.team} — {sel.dept}</span>
                  <button onClick={()=>setTbSel(null)} style={{marginLeft:'auto',background:'none',border:'none',color:'#7A8FA6',fontSize:14,cursor:'pointer'}}>✕</button>
                </div>
                {selClaims.length===0&&<div style={{fontSize:11,color:'#7A8FA6',fontStyle:'italic'}}>No initiative claims here — this department's cost is entirely unallocated right now.</div>}
                {selClaims.length>0&&(
                  <table style={{width:'100%',borderCollapse:'collapse',fontSize:11}}>
                    <thead><tr>
                      <th style={{textAlign:'left',padding:'4px 6px',color:'#7A8FA6',borderBottom:'1px solid #243447'}}>Initiative</th>
                      <th style={{textAlign:'left',padding:'4px 6px',color:'#7A8FA6',borderBottom:'1px solid #243447'}}>Person</th>
                      <th style={{textAlign:'left',padding:'4px 6px',color:'#7A8FA6',borderBottom:'1px solid #243447'}}>Role</th>
                      <th style={{textAlign:'right',padding:'4px 6px',color:'#7A8FA6',borderBottom:'1px solid #243447'}}>Alloc</th>
                      <th style={{textAlign:'right',padding:'4px 6px',color:'#7A8FA6',borderBottom:'1px solid #243447'}}>CapEx</th>
                      <th style={{textAlign:'right',padding:'4px 6px',color:'#7A8FA6',borderBottom:'1px solid #243447'}}>OpEx</th>
                      <th style={{textAlign:'right',padding:'4px 6px',color:'#7A8FA6',borderBottom:'1px solid #243447'}}>Status</th>
                    </tr></thead>
                    <tbody>
                    {selClaims.map((c:any,ix:number)=>(
                      <tr key={ix}>
                        <td style={{padding:'4px 6px',color:'#F4F6F8',borderBottom:'1px solid #1A2838'}}><span style={{display:'inline-block',width:7,height:7,borderRadius:2,background:c.color,marginRight:6}}/>{c.projectName}</td>
                        <td style={{padding:'4px 6px',color:'#F4F6F8',borderBottom:'1px solid #1A2838'}}>{c.personName}</td>
                        <td style={{padding:'4px 6px',color:'#7A8FA6',borderBottom:'1px solid #1A2838'}}>{c.roleName}</td>
                        <td style={{textAlign:'right',padding:'4px 6px',color:'#7A8FA6',borderBottom:'1px solid #1A2838'}}>{c.pct}%</td>
                        <td style={{textAlign:'right',padding:'4px 6px',color:'#7A8FA6',borderBottom:'1px solid #1A2838'}}>{fmtUSD(c.capex)}</td>
                        <td style={{textAlign:'right',padding:'4px 6px',color:'#7A8FA6',borderBottom:'1px solid #1A2838'}}>{fmtUSD(c.opex)}</td>
                        <td style={{textAlign:'right',padding:'4px 6px',borderBottom:'1px solid #1A2838'}}><span style={{fontSize:9,fontWeight:700,color:stClr(c.status)}}>{stLabel(c.status)}</span></td>
                      </tr>
                    ))}
                    </tbody>
                  </table>
                )}
              </div>
            )}
            {allTeamsList.map(team=>{
              const t=rollup[team]
              if(!t||t.total<=0)return null
              const deptKeys=Object.keys(t.depts)
              const teamApproved=deptKeys.reduce((s,dk)=>{const d=t.depts[dk];return s+d.approvedSum.capex+d.approvedSum.opex},0)
              const teamPlanned=deptKeys.reduce((s,dk)=>{const d=t.depts[dk];return s+d.plannedSum.capex+d.plannedSum.opex},0)
              return(
                <div key={team} style={{marginBottom:26}}>
                  <div style={{display:'flex',alignItems:'baseline',gap:14,marginBottom:10,flexWrap:'wrap' as const}}>
                    <span style={{fontSize:14,fontWeight:800,color:'#F4F6F8'}}>{team}</span>
                    <span style={{fontSize:12,color:'#7A8FA6'}}>Team Total: <b style={{color:'#F4F6F8'}}>{fmtUSD(t.total)}</b></span>
                    <span style={{fontSize:12,color:'#7A8FA6'}}>Approved: <b style={{color:teamApproved>t.total?'#E74C3C':'#27AE60'}}>{fmtUSD(teamApproved)}</b> ({t.total>0?Math.round(teamApproved/t.total*100):0}%)</span>
                    <span style={{fontSize:12,color:'#7A8FA6'}}>Planned: <b style={{color:teamPlanned>t.total?'#E74C3C':'#5DADE2'}}>{fmtUSD(teamPlanned)}</b> ({t.total>0?Math.round(teamPlanned/t.total*100):0}%)</span>
                  </div>
                  <div style={{display:'flex',gap:14,flexWrap:'wrap' as const}}>
                    {deptKeys.map(dept=>{
                      const d=t.depts[dept]
                      const isSel=sel&&sel.team===team&&sel.dept===dept
                      const approvedSegs=[
                        ...d.approvedProjects.map((p:any)=>({color:p.color,amount:p.capex+p.opex,title:p.name})),
                        {color:'#3A4A5E',amount:d.unallocApproved,title:'Unallocated (OpEx)'},
                      ]
                      const plannedSegs=[
                        ...d.approvedProjects.map((p:any)=>({color:p.color,amount:p.capex+p.opex,title:p.name})),
                        ...d.plannedExtra.map((p:any)=>({color:stClr(p.status),amount:p.capex+p.opex,title:`${p.name} (${stLabel(p.status)})`})),
                        {color:'#3A4A5E',amount:Math.max(0,d.unallocPlanned),title:'Unallocated (OpEx)'},
                      ]
                      return(
                        <div key={dept} onClick={()=>setTbSel(isSel?null:{team,dept})} title="Click to see who/what makes up this number"
                          style={{background:'#12202F',border:'1px solid '+(isSel?'#C8973A':'#243447'),borderRadius:10,padding:'12px 16px',width:340,cursor:'pointer'}}>
                          <div style={{fontSize:12,fontWeight:700,color:'#5DADE2',marginBottom:8}}>{dept} <span style={{color:'#7A8FA6',fontWeight:400}}>· {fmtUSD(d.deptTotal)}</span></div>
                          <Bar segments={approvedSegs} total={d.deptTotal} label="Approved"/>
                          <Bar segments={plannedSegs} total={d.deptTotal} label="Planned (Approved + Requested + Draft)"/>
                          <div style={{fontSize:10,color:'#7A8FA6',marginTop:8,lineHeight:1.6}}>
                            {[...d.approvedProjects,...d.plannedExtra].map((p:any,ix:number)=>(
                              <div key={ix} style={{display:'flex',alignItems:'center',gap:6}}>
                                <span style={{width:7,height:7,borderRadius:2,background:p.status==='approved'?p.color:stClr(p.status),flexShrink:0}}/>
                                <span style={{flex:1,color:'#F4F6F8'}}>{p.name}</span>
                                <span>{stLabel(p.status)}</span>
                                <span style={{width:60,textAlign:'right' as const}}>{fmtUSD(p.capex+p.opex)}</span>
                              </div>
                            ))}
                            <div style={{display:'flex',alignItems:'center',gap:6,marginTop:2,fontStyle:'italic'}}>
                              <span style={{width:7,height:7,borderRadius:2,background:'#3A4A5E',flexShrink:0}}/>
                              <span style={{flex:1}}>Unallocated (flagged OpEx)</span>
                              <span style={{width:60,textAlign:'right' as const,color:d.unallocPlanned<0?'#E74C3C':'#7A8FA6'}}>{fmtUSD(d.unallocPlanned)}</span>
                            </div>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                </div>
              )
            })}
            {allTeamsList.every(t=>!rollup[t]||rollup[t].total<=0)&&<div style={{fontSize:12,color:'#7A8FA6',fontStyle:'italic'}}>No active roster people with a team and department set yet.</div>}
          </div>
        )
      })()}

      {view==='dashboard'&&<BudgetDashboardView portfolio={viewPortfolio} filter={budgetFilter} setFilter={setBudgetFilter} teamOptions={budgetTeamOptions} fy={budgetFy} setFy={setBudgetFy} fyOptions={fyOptions} people={people} roles={roles} projects={projects} projectRoles={projectRoles} items={items} openProject={openBudgetProject}/>}
      {view==='projects'&&<BudgetProjectsView people={people} roles={roles} projectRoles={projectRoles} setProjects={setProjects} setProjectRoles={setProjectRoles} portfolio={viewPortfolio} filter={budgetFilter} setFilter={setBudgetFilter} teamOptions={budgetTeamOptions} fy={budgetFy} setFy={setBudgetFy} fyOptions={fyOptions} expanded={projExpanded} setExpanded={setProjExpanded} onOpenProject={onOpenProject} focus={projFocus}/>}
    </div>
  )
}

function DoneTab({items,setItems,projects,setProjects,epics=[],setEpics,ccrs,ccrItems,space}:{items:any[],setItems:any,projects:any[],setProjects:any,epics?:any[],setEpics?:any,ccrs:any[],ccrItems:any[],space:string}) {
  const [ccrSecOpen,setCcrSecOpen]=useState(true)
  const [epicOpen,setEpicOpen]=useState(true)
  const [dnCcrExp,setDnCcrExp]=useState<any>({})
  const ccrOf=(itemId:any)=>{const l=ccrItems.find((x:any)=>x.item_id===itemId);return l?ccrs.find((c:any)=>c.id===l.ccr_id):null}
  const [projOpen,setProjOpen]=useState(true)
  const [itemOpen,setItemOpen]=useState(true)
  const [pSrch,setPSrch]=useState('');const [pTeam,setPTeam]=useState('All');const [pStatus,setPStatus]=useState('All')
  const [iSrch,setISrch]=useState('');const [iTeam,setITeam]=useState('All');const [iPri,setIPri]=useState('All')
  const [iSwim,setISwim]=useState('All');const [iProj,setIProj]=useState('All');const [iStatus,setIStatus]=useState('All')

  const doneProjects=projects.filter(isProjectDone).filter(p=>{
    if(pTeam!=='All'&&p.team!==pTeam) return false
    if(pStatus!=='All'&&p.status!==pStatus) return false
    if(pSrch&&!p.name?.toLowerCase().includes(pSrch.toLowerCase())) return false
    return true
  }).sort((a,b)=>(a.end_date||'')<(b.end_date||'')?1:-1)

  const allDoneItems=items.filter(isItemDone)
  const doneItems=allDoneItems.filter(i=>{
    if(iTeam!=='All'&&i.team!==iTeam) return false
    if(iPri!=='All'&&i.priority!==iPri) return false
    if(iSwim!=='All'&&i.swimlane!==iSwim) return false
    if(iProj!=='All'&&i.parent_project!==iProj) return false
    if(iStatus!=='All'&&i.status!==iStatus) return false
    if(iSrch&&!i.name?.toLowerCase().includes(iSrch.toLowerCase())&&!i.item_id?.toLowerCase().includes(iSrch.toLowerCase())) return false
    return true
  }).sort((a,b)=>(a.end_date||'')<(b.end_date||'')?1:-1)

  const swimOpts=[...new Set(allDoneItems.map(i=>i.swimlane).filter(Boolean))].sort()
  const projOpts=[...new Set(allDoneItems.map(i=>i.parent_project).filter(Boolean))].sort()
  const selS={background:'#1E3048',color:'#F4F6F8',border:'1px solid #243447',borderRadius:6,padding:'5px 8px',fontSize:11}
  const TDD={padding:'6px 10px',borderBottom:'1px solid #1A2838',fontSize:12,color:'#B8C4D0'}
  const THD={padding:'6px 10px',borderBottom:'1px solid #243447',fontSize:10,fontWeight:700,letterSpacing:0.5,color:'#7A8FA6',textAlign:'left' as const}
  const secBtn=(open:boolean)=>({background:'none',border:'none',padding:0,cursor:'pointer',display:'flex',alignItems:'center',gap:8,fontSize:14,fontWeight:800,color:'#16A085',letterSpacing:1,marginBottom:open?12:0})

  return(
    <div style={{height:'100%',overflowY:'auto',padding:'20px 28px'}}>
      <div style={{fontSize:12,color:'#7A8FA6',marginBottom:18}}>History of completed work — records land here automatically when marked {ITEM_TERMINAL.join(' / ')} (items) or {PROJECT_TERMINAL.join(' / ')} (initiatives)</div>

      {/* Closed change requests */}
      {space==='work'&&(()=>{
        const closedCcrs=ccrs.filter((c:any)=>c.status==='Closed')
        if(!closedCcrs.length)return null
        return(
          <div style={{background:'#12202F',border:'1px solid #243447',borderRadius:10,padding:'14px 18px',marginBottom:20}}>
            <button onClick={()=>setCcrSecOpen(o=>!o)} style={secBtn(ccrSecOpen) as any}><span style={{fontSize:11}}>{ccrSecOpen?'▾':'▸'}</span>📋 CLOSED CHANGE REQUESTS ({closedCcrs.length})</button>
            {ccrSecOpen&&closedCcrs.map((c:any)=>{
              const pr=projects.find((p:any)=>p.id===c.project_id)
              const linked=ccrItems.filter((l:any)=>l.ccr_id===c.id).map((l:any)=>items.find(x=>x.id===l.item_id)).filter(Boolean)
              const exp=dnCcrExp[c.id]
              return(
                <div key={c.id} style={{borderTop:'1px solid #1A2838',padding:'8px 0'}}>
                  <div onClick={()=>setDnCcrExp((e:any)=>({...e,[c.id]:!e[c.id]}))} style={{display:'flex',alignItems:'center',gap:8,cursor:'pointer'}}>
                    <span style={{fontSize:9,color:'#7A8FA6'}}>{exp?'▾':'▸'}</span>
                    <span style={{fontSize:12,fontWeight:700,color:'#F4F6F8'}}>{c.title}</span>
                    {c.ccr_number&&<span style={{fontSize:10,fontFamily:'monospace',color:'#5DADE2',border:'1px solid #24445E',borderRadius:3,padding:'0 5px'}}>{c.ccr_number}</span>}
                    {pr&&<span style={{fontSize:10,color:'#7A8FA6',borderLeft:`3px solid ${pr.color||'#3A4A5E'}`,paddingLeft:5}}>{pr.name}</span>}
                    {c.target_date&&<span style={{fontSize:10,color:'#7A8FA6'}}>{c.target_date}</span>}
                    <span style={{fontSize:10,color:'#7A8FA6',marginLeft:'auto'}}>{linked.length} item{linked.length!==1?'s':''}</span>
                  </div>
                  {exp&&(
                    <div style={{margin:'6px 0 0 22px'}}>
                      {linked.length===0&&<div style={{fontSize:10,color:'#7A8FA6',fontStyle:'italic'}}>No items were attached</div>}
                      {linked.map((it:any)=>(
                        <div key={it.id} style={{display:'flex',alignItems:'center',gap:8,fontSize:11,padding:'2px 0'}}>
                          <span style={{fontFamily:'monospace',fontSize:10,color:'#7A8FA6'}}>{it.item_id}</span>
                          <span style={{color:'#C8C8D4'}}>{rt(it.request_type)} {it.name}</span>
                          <span style={{fontSize:9,fontWeight:700,color:sc(it.status)}}>{it.status}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        )
      })()}
      {/* Projects */}
      <div style={{background:'#12202F',border:'1px solid #243447',borderRadius:10,padding:'14px 18px',marginBottom:20}}>
        <button onClick={()=>setProjOpen(o=>!o)} style={secBtn(projOpen) as any}><span style={{fontSize:11}}>{projOpen?'▾':'▸'}</span>◈ INITIATIVES ({doneProjects.length})</button>
        {projOpen&&(
          <>
          <div style={{display:'flex',gap:8,marginBottom:12,flexWrap:'wrap' as const}}>
            <input placeholder="Search initiatives..." value={pSrch} onChange={e=>setPSrch(e.target.value)} style={{...selS,width:200}}/>
            <select value={pTeam} onChange={e=>setPTeam(e.target.value)} style={selS}><option value="All">All Teams</option>{TEAMS.map(t=><option key={t}>{t}</option>)}</select>
            <select value={pStatus} onChange={e=>setPStatus(e.target.value)} style={selS}><option value="All">All Statuses</option>{PROJECT_TERMINAL.map(t=><option key={t}>{t}</option>)}</select>
          </div>
          {doneProjects.length===0&&<div style={{fontSize:12,color:'#7A8FA6',fontStyle:'italic'}}>No completed initiatives{pSrch||pTeam!=='All'||pStatus!=='All'?' matching filters':''}</div>}
          {doneProjects.length>0&&(
            <table style={{borderCollapse:'collapse',width:'100%'}}>
              <thead><tr><th style={THD}>Initiative</th><th style={THD}>Status</th><th style={THD}>Priority</th><th style={THD}>Team</th><th style={THD}>Timeline</th><th style={THD}>Items</th></tr></thead>
              <tbody>{doneProjects.map(p=>{
                const pi=items.filter(i=>i.parent_project===p.name)
                return(
                  <tr key={p.id}>
                    <td style={{...TDD,fontWeight:600,color:'#F4F6F8'}}><span style={{display:'inline-block',width:8,height:8,borderRadius:2,background:p.color||'#3A4A5E',marginRight:8}}/>{p.name}</td>
                    <td style={TDD}>
                      <select value={p.status} onChange={async e=>{
                        const v=e.target.value
                        setProjects((prev:any[])=>prev.map(x=>x.id===p.id?{...x,status:v}:x))
                        const{error}=await supabase.from('projects').update({status:v}).eq('id',p.id)
                        if(error)alert('Failed to update: '+error.message)
                      }} style={{background:'#1E3048',border:'1px solid #243447',borderRadius:4,color:p.status==='Complete'||p.status==='Done'?'#16A085':'#7A8FA6',fontSize:11,fontWeight:700,padding:'2px 6px',cursor:'pointer',fontFamily:'inherit'}}>
                        {[...new Set([p.status,...projectStatusesFor(spaceOf(p))])].map(st=><option key={st} value={st}>{st}</option>)}
                      </select>
                    </td>
                    <td style={TDD}>{p.priority}</td>
                    <td style={TDD}>{p.team}</td>
                    <td style={TDD}>{p.start_date&&p.end_date?`${p.start_date} → ${p.end_date}`:'—'}</td>
                    <td style={TDD}>{pi.filter(isItemDone).length} done / {pi.length}</td>
                  </tr>
                )
              })}</tbody>
            </table>
          )}
          </>
        )}
      </div>

      {/* Epics: closed ones, killed included (killed work shows nowhere else) */}
      {(()=>{
        const doneEpics=(epics as any[]).filter(e=>isClosed(e)).sort((a,b)=>(a.end_date||'')<(b.end_date||'')?1:-1)
        if(!doneEpics.length)return null
        return(
          <div style={{background:'#12202F',border:'1px solid #243447',borderRadius:10,padding:'14px 18px',marginBottom:20}}>
            <button onClick={()=>setEpicOpen(o=>!o)} style={secBtn(epicOpen) as any}><span style={{fontSize:11}}>{epicOpen?'▾':'▸'}</span>◆ EPICS ({doneEpics.length})</button>
            {epicOpen&&(
              <table style={{borderCollapse:'collapse',width:'100%'}}>
                <thead><tr><th style={THD}>Epic</th><th style={THD}>Status</th><th style={THD}>Priority</th><th style={THD}>Team</th><th style={THD}>Initiative</th><th style={THD}>Stories</th></tr></thead>
                <tbody>{doneEpics.map(e=>{
                  const pr=projects.find((p:any)=>p.id===e.project_id),st=items.filter(i=>i.epic_id===e.id)
                  return(
                    <tr key={e.id}>
                      <td style={{...TDD,fontWeight:600,color:'#F4F6F8'}}><span style={{color:'#E07B2A',marginRight:6}}>◆</span>{e.name}</td>
                      <td style={TDD}>
                        <select value={e.status} onChange={async ev=>{
                          const v=ev.target.value
                          setEpics?.((prev:any[])=>prev.map(x=>x.id===e.id?{...x,status:v}:x))
                          const{error}=await supabase.from('epics').update({status:v}).eq('id',e.id)
                          if(error)alert('Failed to update: '+error.message)
                        }} style={{background:'#1E3048',border:'1px solid #243447',borderRadius:4,color:e.status==='Done'?'#16A085':'#7A8FA6',fontSize:11,fontWeight:700,padding:'2px 6px',cursor:'pointer',fontFamily:'inherit'}}>
                          {[...new Set([e.status,...EPIC_STATUSES])].map(o=><option key={o} value={o}>{o}</option>)}
                        </select>
                      </td>
                      <td style={TDD}>{e.priority||'—'}</td>
                      <td style={TDD}>{e.team||pr?.team||'—'}</td>
                      <td style={TDD}>{pr?.name||'—'}</td>
                      <td style={TDD}>{st.filter(isItemDone).length} closed / {st.length}</td>
                    </tr>
                  )
                })}</tbody>
              </table>
            )}
          </div>
        )
      })()}

      {/* Items */}
      <div style={{background:'#12202F',border:'1px solid #243447',borderRadius:10,padding:'14px 18px'}}>
        <button onClick={()=>setItemOpen(o=>!o)} style={secBtn(itemOpen) as any}><span style={{fontSize:11}}>{itemOpen?'▾':'▸'}</span>≡ ITEMS ({doneItems.length})</button>
        {itemOpen&&(
          <>
          <div style={{display:'flex',gap:8,marginBottom:12,flexWrap:'wrap' as const}}>
            <input placeholder="Search items..." value={iSrch} onChange={e=>setISrch(e.target.value)} style={{...selS,width:200}}/>
            <select value={iTeam} onChange={e=>setITeam(e.target.value)} style={selS}><option value="All">All Teams</option>{TEAMS.map(t=><option key={t}>{t}</option>)}</select>
            <select value={iPri} onChange={e=>setIPri(e.target.value)} style={selS}><option value="All">All Priorities</option>{PRIORITIES.map(t=><option key={t}>{t}</option>)}</select>
            <select value={iSwim} onChange={e=>setISwim(e.target.value)} style={selS}><option value="All">All Swimlanes</option>{swimOpts.map(t=><option key={t}>{t}</option>)}</select>
            <select value={iProj} onChange={e=>setIProj(e.target.value)} style={selS}><option value="All">All Initiatives</option>{projOpts.map(t=><option key={t}>{t}</option>)}</select>
            <select value={iStatus} onChange={e=>setIStatus(e.target.value)} style={selS}><option value="All">All Statuses</option>{ITEM_TERMINAL.map(t=><option key={t}>{t}</option>)}</select>
          </div>
          {doneItems.length===0&&<div style={{fontSize:12,color:'#7A8FA6',fontStyle:'italic'}}>No done items{iSrch||iTeam!=='All'||iPri!=='All'||iSwim!=='All'||iProj!=='All'||iStatus!=='All'?' matching filters':''}</div>}
          {doneItems.length>0&&(
            <table style={{borderCollapse:'collapse',width:'100%'}}>
              <thead><tr><th style={THD}>ID</th><th style={THD}>Item</th><th style={THD}>Status</th><th style={THD}>Priority</th><th style={THD}>Swimlane</th><th style={THD}>Team</th><th style={THD}>Initiative</th><th style={THD}>CCR</th><th style={THD}>End Date</th></tr></thead>
              <tbody>{doneItems.map(i=>(
                <tr key={i.id}>
                  <td style={{...TDD,fontFamily:'monospace',fontSize:10,color:'#7A8FA6'}}>{i.item_id}</td>
                  <td style={{...TDD,color:'#F4F6F8'}}>{rt(i.request_type)} {i.name}</td>
                  <td style={TDD}>
                    <select value={i.status} onChange={e=>applyItemStatus(items,setItems,i.id,e.target.value)}
                      style={{background:'#1E3048',border:'1px solid #243447',borderRadius:4,color:i.status==='Done'?'#16A085':'#7A8FA6',fontSize:11,fontWeight:700,padding:'2px 6px',cursor:'pointer',fontFamily:'inherit'}}>
                      {[...new Set([i.status,...statusesFor(spaceOf(i))])].map(st=><option key={st} value={st}>{st}</option>)}
                    </select>
                  </td>
                  <td style={TDD}>{i.priority}</td>
                  <td style={TDD}>{i.swimlane}</td>
                  <td style={TDD}>{i.team}</td>
                  <td style={TDD}>{i.parent_project||'—'}</td>
                  <td style={TDD}>{(()=>{const c=ccrOf(i.id);return c?<span title={c.title} style={{fontFamily:'monospace',fontSize:10,color:'#5DADE2'}}>{c.ccr_number||c.title}</span>:'—'})()}</td>
                  <td style={TDD}>{i.end_date||'—'}</td>
                </tr>
              ))}</tbody>
            </table>
          )}
          </>
        )}
      </div>
    </div>
  )
}


// ─────────────────────────────────────────────────────────────────
// Assistant — conversational copilot. Client runs the tool loop against
// live app state; /api/assistant proxies Claude and holds the key.
function Assistant({open,setOpen,seed,setSeed,items:itemsProp,setItems,projects:projectsProp,setProjects,milestones,tasks:tasksProp,setTasks,ccrs,setCcrs,ccrItems,setCcrItems,space,
  strategyItems:strategyItemsProp=[],setStrategyItems,epics:epicsProp=[],setEpics,strategies:strategiesProp=[],setStrategies,tracks:tracksProp=[],setTracks,goals:goalsProp=[],setGoals,deps:depsProp=[],setDeps}:any){
  // Tools run several writes in one turn, and React hasn't re-rendered between them —
  // so they read and write this live copy instead of the props captured at send time
  // (reading stale props gave every item added in one request the same RTL id).
  const live=useRef<any>({})
  live.current={items:itemsProp,projects:projectsProp,tasks:tasksProp,epics:epicsProp,strategies:strategiesProp,tracks:tracksProp,goals:goalsProp,deps:depsProp,strategyItems:strategyItemsProp}
  const items=itemsProp,projects=projectsProp
  const [msgs,setMsgs]=useState<any[]>([])       // UI transcript: {role:'user'|'assistant'|'act',text}
  const [apiMsgs,setApiMsgs]=useState<any[]>([]) // raw Anthropic message history
  const [input,setInput]=useState('')
  const [busy,setBusy]=useState(false)
  const [voiceOut,setVoiceOut]=useState(()=>{try{return localStorage.getItem('pg_voice')==='1'}catch{return false}})
  const [listening,setListening]=useState(false)
  const recRef=useRef<any>(null)
  const silenceTimer=useRef<any>(null)
  const scrollRef=useRef<any>(null)
  const mobile=useIsMobile()

  const audioRef=useRef<any>(null)
  const voiceErrShown=useRef(false)
  const handsFree=useRef(false) // last user turn came from the mic → keep the conversation going
  function stopAudio(){try{audioRef.current?.pause();audioRef.current&&(audioRef.current.currentTime=0)}catch{};try{window.speechSynthesis?.cancel()}catch{}}
  async function speak(text:string){
    if(!voiceOut)return
    stopAudio()
    const clean=text.replace(/[*_#`•◈≡→]/g,' ').trim()
    if(!clean)return
    try{
      const r=await fetch('/api/voice',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({text:clean})})
      if(!r.ok&&!voiceErrShown.current){
        voiceErrShown.current=true
        let why='HTTP '+r.status+(r.status===404?' — is the file at app/api/voice/route.ts?':'')
        try{const j=await r.clone().json();if(j?.error)why=j.error+(/quota|billing/i.test(j.error)?' — enable billing at platform.openai.com':'')}catch{}
        setMsgs(m=>[...m,{role:'act',text:'🔇 Using fallback voice — /api/voice failed: '+why}])
      }
      if(r.ok){
        const blob=await r.blob()
        const url=URL.createObjectURL(blob)
        if(!audioRef.current)audioRef.current=new Audio()
        const a=audioRef.current
        a.src=url
        a.onended=()=>{URL.revokeObjectURL(url);if(handsFree.current&&voiceOut)setTimeout(()=>toggleMic(true),250)}
        await a.play()
        return
      }
    }catch{}
    // Fallback: browser voice, so it still talks if the key is missing
    try{
      const u=new SpeechSynthesisUtterance(clean.replace(/RTL-/g,'R T L '))
      u.rate=1.05
      u.onend=()=>{if(handsFree.current&&voiceOut)setTimeout(()=>toggleMic(true),250)}
      window.speechSynthesis.speak(u)
    }catch{}
  }
  function toggleVoice(){
    const v=!voiceOut
    setVoiceOut(v)
    try{localStorage.setItem('pg_voice',v?'1':'0')}catch{}
    if(v){
      // Unlock iOS audio inside this tap, then confirm with the real voice
      try{if(!audioRef.current)audioRef.current=new Audio();audioRef.current.play().catch(()=>{})}catch{}
      speak("Voice is on. I'm listening whenever you tap the mic.")
    }else{handsFree.current=false;stopAudio()}
  }
  function toggleMic(auto?:boolean){
    if(listening){try{recRef.current?.stop()}catch{};setListening(false);if(!auto)handsFree.current=false;return}
    const SR=(window as any).SpeechRecognition||(window as any).webkitSpeechRecognition
    if(!SR){if(!auto)alert('Speech input isn\u2019t available in this browser \u2014 use the \ud83c\udfa4 on your keyboard instead.');return}
    stopAudio() // barge-in: talking interrupts the reply
    try{
      const rec=new SR()
      recRef.current=rec
      // continuous + our own silence timer — the browser's built-in end-of-speech
      // detection cuts off after a very short pause; this gives real thinking room.
      rec.lang='en-US';rec.interimResults=true;rec.continuous=true
      let final=''
      const SILENCE_MS=2200
      const clearSilenceTimer=()=>{if(silenceTimer.current){clearTimeout(silenceTimer.current);silenceTimer.current=null}}
      const armSilenceTimer=()=>{
        clearSilenceTimer()
        silenceTimer.current=setTimeout(()=>{try{rec.stop()}catch{}},SILENCE_MS)
      }
      rec.onresult=(e:any)=>{
        armSilenceTimer() // any new speech (interim or final) resets the countdown
        let interim=''
        for(let i=e.resultIndex;i<e.results.length;i++){
          const t=e.results[i][0].transcript
          if(e.results[i].isFinal)final+=t+' ';else interim+=t
        }
        setInput((final+interim).trim())
      }
      rec.onend=()=>{
        clearSilenceTimer()
        setListening(false)
        if(final.trim()){handsFree.current=true;setInput('');send(final.trim())}
        else if(auto)handsFree.current=false // silence ends the hands-free chain quietly
      }
      rec.onerror=(e:any)=>{clearSilenceTimer();setListening(false);if(auto)handsFree.current=false;if(e?.error==='no-speech'&&!auto)alert("Didn't catch anything — tap the mic and try again.")}
      setListening(true)
      armSilenceTimer() // room to start talking before the first result arrives
      rec.start()
    }catch{setListening(false)}
  }
  useEffect(()=>{return()=>{try{stopAudio();recRef.current?.stop()}catch{}}},[])

  useEffect(()=>{if(scrollRef.current)scrollRef.current.scrollTop=scrollRef.current.scrollHeight},[msgs,busy])
  // Seed from the Desk quick bar
  useEffect(()=>{if(open&&seed){const t=seed;setSeed('');send(t)}},[open,seed])
  // Morning brief: first open of the day leads with it
  useEffect(()=>{
    if(!open)return
    try{
      const today=localISO(new Date())
      if(localStorage.getItem('pg_brief_date')!==today&&msgs.length===0){
        localStorage.setItem('pg_brief_date',today)
        send('Good morning — give me my brief.')
      }
    }catch{}
  },[open])

  const findProject=(ref:string)=>{
    if(!ref)return null
    const r=ref.toLowerCase().trim()
    const pool=live.current.projects.filter((p:any)=>spaceOf(p)===space)
    return pool.find((p:any)=>p.name.toLowerCase()===r)||pool.find((p:any)=>p.name.toLowerCase().includes(r))||null
  }
  const findItem=(ref:string)=>{
    const r=(ref||'').toLowerCase().trim()
    if(!r)return null
    const pool=live.current.items.filter((i:any)=>spaceOf(i)===space)
    return pool.find((i:any)=>(i.item_id||'').toLowerCase()===r)
      ||pool.filter((i:any)=>!ITEM_TERMINAL.includes(i.status)).find((i:any)=>(i.name||'').toLowerCase().includes(r))
      ||pool.find((i:any)=>(i.name||'').toLowerCase().includes(r))||null
  }

  // ── Tool executors: same writes the UI makes, reported back as JSON
  async function execTool(name:string,inp:any):Promise<any>{
    const{items,projects,tasks}=live.current
    // Keep the live copy current after each write so the next tool in this turn sees it
    const pushLive=(key:string,row:any)=>{live.current={...live.current,[key]:[...live.current[key],row]}}
    const patchLive=(key:string,id:any,fields:any)=>{live.current={...live.current,[key]:live.current[key].map((x:any)=>x.id===id?{...x,...fields}:x)}}
    try{
      if(name==='get_overview'){
        const now=Date.now(),in7=now+7*86400000
        const act=items.filter((i:any)=>spaceOf(i)===space&&!ITEM_TERMINAL.includes(i.status))
        const due=act.filter((i:any)=>i.end_date&&+new Date(i.end_date+'T12:00:00')<=in7)
          .map((i:any)=>({id:i.item_id,name:i.name,end:i.end_date,status:i.status,project:i.parent_project,overdue:+new Date(i.end_date+'T12:00:00')<now}))
        const ms=milestones.filter((m:any)=>spaceOf(m)===space&&!m.completed&&+new Date(m.date+'T12:00:00')>=now-86400000&&+new Date(m.date+'T12:00:00')<=now+14*86400000)
          .map((m:any)=>({date:m.date,name:m.name,project:projects.find((p:any)=>p.id===m.project_id)?.name}))
        const openCcrs=ccrs.filter((c:any)=>c.status!=='Closed').map((c:any)=>({title:c.title,status:c.status,number:c.ccr_number,target:c.target_date,project:projects.find((p:any)=>p.id===c.project_id)?.name}))
        const flagsI=act.filter((i:any)=>i.flagged).map((i:any)=>({id:i.item_id,name:i.name,audience:i.flag_audience||'both',notes:i.notes}))
        const flagsP=projects.filter((p:any)=>spaceOf(p)===space&&p.flagged&&!PROJECT_TERMINAL.includes(p.status)).map((p:any)=>({name:p.name,audience:p.flag_audience||'both',notes:p.flag_notes,rag:p.rag}))
        const openTasks=tasks.filter((t:any)=>spaceOf(t)===space&&!t.done).map((t:any)=>({title:t.title,due:t.due_date,project:projects.find((p:any)=>p.id===t.project_id)?.name||'General',overdue:t.due_date&&+new Date(t.due_date+'T12:00:00')<now}))
        return{today:localISO(new Date()),space,counts:{active_items:act.length,projects:projects.filter((p:any)=>spaceOf(p)===space&&!PROJECT_TERMINAL.includes(p.status)).length},due_within_7_days:due,milestones_next_14_days:ms,ccrs_open:openCcrs,flagged_items:flagsI,flagged_projects:flagsP,open_tasks:openTasks}
      }
      if(name==='find_items'){
        const q=(inp.query||'').toLowerCase()
        const hits=items.filter((i:any)=>spaceOf(i)===space&&((i.item_id||'').toLowerCase().includes(q)||(i.name||'').toLowerCase().includes(q)||(i.parent_project||'').toLowerCase().includes(q)||(i.vendor||'').toLowerCase().includes(q)))
          .slice(0,12).map((i:any)=>({id:i.item_id,name:i.name,status:i.status,priority:i.priority,project:i.parent_project,flagged:!!i.flagged}))
        return{matches:hits}
      }
      if(name==='add_item'){
        let team=inp.team||null,parent=null
        if(inp.project){
          const pr=findProject(inp.project)
          if(!pr)return{error:`No initiative matched "${inp.project}"`,projects:projects.filter((p:any)=>spaceOf(p)===space&&!PROJECT_TERMINAL.includes(p.status)).map((p:any)=>p.name)}
          parent=pr.name;team=team||pr.team||null
        }
        if(team){const t=TEAMS.find(x=>x.toLowerCase().includes(String(team).toLowerCase()));if(t)team=t}
        const payload:any={item_id:nextItemId(items),name:inp.name,description:inp.description||null,
          request_type:inp.request_type||'Enhancement',priority:inp.priority||'P3',
          status:firstStatus(space),effort:inp.effort||'M',swimlane:'POS',region:'',vendor:'',
          flagged:!!inp.flag_audience,flag_audience:inp.flag_audience||null,notes:inp.flag_notes||null,
          parent_project:parent,team,sort_order:items.length,space}
        const{data,error}=await supabase.from('items').insert(payload).select().single()
        if(error)return{error:error.message}
        if(data){setItems((prev:any[])=>[...prev,data]);pushLive('items',data)}
        return{created:{id:payload.item_id,name:payload.name,project:parent||'none',team:team||'none',priority:payload.priority,type:payload.request_type,flagged:inp.flag_audience||'no'}}
      }
      if(name==='create_ccr'){
        let projectId=null,pname=null
        if(inp.project){
          const pr=findProject(inp.project)
          if(!pr)return{error:`No initiative matched "${inp.project}"`,projects:projects.filter((p:any)=>spaceOf(p)===space&&!PROJECT_TERMINAL.includes(p.status)).map((p:any)=>p.name)}
          projectId=pr.id;pname=pr.name
        }
        const{data,error}=await supabase.from('ccrs').insert({title:inp.title,project_id:projectId,target_date:inp.target_date||null,status:'To Create'}).select().single()
        if(error)return{error:error.message}
        if(data)setCcrs((prev:any[])=>[...prev,data])
        return{created:{ccr:inp.title,project:pname||'none',target_date:inp.target_date||'none',status:'To Create'}}
      }
      if(name==='add_task'){
        let projectId=null,pname='General',tSpace=space
        if(inp.project){
          const pr=findProject(inp.project)
          if(!pr)return{error:`No initiative matched "${inp.project}"`,projects:projects.filter((p:any)=>spaceOf(p)===space&&!PROJECT_TERMINAL.includes(p.status)).map((p:any)=>p.name)}
          projectId=pr.id;pname=pr.name;tSpace=spaceOf(pr)
        }
        const ok=await addProjectTask(setTasks,projectId,inp.title,inp.due_date||null,tSpace)
        if(!ok)return{error:'Task insert failed'}
        return{created:{task:inp.title,project:pname,due:inp.due_date||'none'}}
      }
      if(name==='flag_item'){
        const it=findItem(inp.item)
        if(!it)return{error:`No item matched "${inp.item}"`,hint:'Try find_items first'}
        const upd:any=inp.audience==='none'?{flagged:false,flag_audience:null}:{flagged:true,flag_audience:inp.audience}
        if(inp.notes!==undefined&&inp.audience!=='none')upd.notes=inp.notes
        setItems((prev:any[])=>prev.map(x=>x.id===it.id?{...x,...upd}:x))
        const{error}=await supabase.from('items').update(upd).eq('id',it.id)
        if(error)return{error:error.message}
        return{updated:{id:it.item_id,name:it.name,flag:inp.audience,notes:upd.notes??it.notes??null}}
      }
      if(name==='update_item_status'){
        const it=findItem(inp.item)
        if(!it)return{error:`No item matched "${inp.item}"`,hint:'Try find_items first'}
        const st=statusesFor(spaceOf(it)).find(x=>x.toLowerCase()===String(inp.status||'').toLowerCase())
        if(!st)return{error:`"${inp.status}" is not a valid status`,valid:statusesFor(spaceOf(it))}
        await applyItemStatus(items,setItems,it.id,st)
        return{updated:{id:it.item_id,name:it.name,status:st}}
      }
      if(name==='delete_item'){
        const it=findItem(inp.item)
        if(!it)return{error:`No item matched "${inp.item}"`,hint:'Try find_items first'}
        const label=`${it.item_id} — ${it.name}`
        setItems((prev:any[])=>prev.filter(x=>x.id!==it.id))
        const{error}=await supabase.from('items').delete().eq('id',it.id)
        if(error){setItems((prev:any[])=>[...prev,it]);return{error:error.message}}
        return{deleted:{item:label}}
      }
      if(name==='delete_task'){
        const q=(inp.task||'').toLowerCase()
        const pool=tasks.filter((t:any)=>spaceOf(t)===space)
        const t=pool.find((x:any)=>(x.title||'').toLowerCase()===q)||pool.find((x:any)=>(x.title||'').toLowerCase().includes(q))
        if(!t)return{error:`No task matched "${inp.task}"`}
        const label=t.title
        setTasks((prev:any[])=>prev.filter((x:any)=>x.id!==t.id))
        const{error}=await supabase.from('tasks').delete().eq('id',t.id)
        if(error){setTasks((prev:any[])=>[...prev,t]);return{error:error.message}}
        return{deleted:{task:label}}
      }
      // ── Strategy & epics ──────────────────────────────────────────────
      const L=live.current
      const findStrategy=(ref?:string)=>{
        const r=(ref||'').toLowerCase().trim()
        return(r&&L.strategies.find((s:any)=>s.name.toLowerCase()===r))||(r&&L.strategies.find((s:any)=>s.name.toLowerCase().includes(r)))||L.strategies[0]||null
      }
      const findTrack=(ref:string,strat:any)=>{
        const r=(ref||'').toLowerCase().trim()
        const pool=L.tracks.filter((t:any)=>!strat||t.strategy_id===strat.id)
        return pool.find((t:any)=>t.name.toLowerCase()===r)||pool.find((t:any)=>t.name.toLowerCase().includes(r))||null
      }
      const pname=(id:any)=>L.projects.find((p:any)=>p.id===id)?.name
      // Strategies are sandboxes: a project's track, dates and planning state in a strategy
      // live in strategy_items; anything the strategy hasn't touched shows the main values
      const inStrategy=(p:any,st:any)=>{
        const r=st&&L.strategyItems.find((x:any)=>x.strategy_id===st.id&&x.item_type==='project'&&x.item_id===p.id)
        return r?{...p,track_id:r.track_id,start_date:r.start_date,end_date:r.end_date,planning_state:r.planning_state||p.planning_state}:{...p,track_id:null}
      }
      async function saveToStrategy(st:any,p:any,f:any){
        const cur=L.strategyItems.find((x:any)=>x.strategy_id===st.id&&x.item_type==='project'&&x.item_id===p.id)
        const row={strategy_id:st.id,item_type:'project',item_id:p.id,track_id:cur?cur.track_id:null,start_date:cur?cur.start_date:(p.start_date||null),
          end_date:cur?cur.end_date:(p.ongoing?null:(p.end_date||null)),planning_state:cur?.planning_state||(p.planning_state==='proposed'?'proposed':'planned'),...f,updated_at:new Date().toISOString()}
        const{data,error}=await supabase.from('strategy_items').upsert(row,{onConflict:'strategy_id,item_type,item_id'}).select().single()
        if(error)return error.message
        setStrategyItems((prev:any[])=>[...prev.filter((x:any)=>x.id!==data.id&&!(x.strategy_id===st.id&&x.item_type==='project'&&x.item_id===p.id)),data])
        live.current={...live.current,strategyItems:[...live.current.strategyItems.filter((x:any)=>x.id!==data.id&&!(x.strategy_id===st.id&&x.item_type==='project'&&x.item_id===p.id)),data]}
        return null
      }
      if(name==='get_strategy'){
        const st=findStrategy(inp.strategy)
        if(!st)return{error:'No strategy exists yet. Offer to create one with create_strategy.'}
        const trs=L.tracks.filter((t:any)=>t.strategy_id===st.id).sort((a:any,b:any)=>a.sort_order-b.sort_order)
        const trIds=new Set(trs.map((t:any)=>t.id))
        const work=L.projects.filter((p:any)=>spaceOf(p)==='work').map((p:any)=>inStrategy(p,st))
        const sDeps=L.deps.filter((d:any)=>d.strategy_id===st.id)
        const fmtP=(p:any)=>({name:p.name,team:p.team,status:p.status,state:p.planning_state==='proposed'?'proposed':'planned',work_type:workTypeOfProject(p),start:p.start_date,end:p.ongoing&&!p.end_date?'ongoing':p.end_date,
          depends_on:sDeps.filter((d:any)=>d.blocked_type==='project'&&d.blocked_id===p.id&&d.blocker_type==='project').map((d:any)=>pname(d.blocker_id)).filter(Boolean)})
        return{
          strategy:{name:st.name,fiscal_years:`FY${st.start_fy}–FY${st.end_fy} (FY runs Apr–Mar; FY${st.start_fy} starts ${st.start_fy-1}-04-01)`,sustain_pct:st.bau_pct,new_project_pct:100-Number(st.bau_pct),code_freeze_months:st.freeze_months},
          tracks:trs.map((t:any)=>({name:t.name,description:t.description,
            goals:L.goals.filter((g:any)=>g.track_id===t.id).sort((a:any,b:any)=>a.fy-b.fy).map((g:any)=>({fy:g.fy,goal:g.goal})),
            projects:work.filter((p:any)=>p.track_id===t.id).map(fmtP)})),
          not_on_a_track:work.filter((p:any)=>!trIds.has(p.track_id)&&!PROJECT_TERMINAL.includes(p.status)).map(fmtP),
          other_strategies:L.strategies.filter((s:any)=>s.id!==st.id).map((s:any)=>s.name),
          note:'This strategy is a sandbox: changes here do not affect other strategies or the main roadmap until the user promotes it.',
        }
      }
      if(name==='create_strategy'){
        const row={name:inp.name,start_fy:Number(inp.start_fy),end_fy:Number(inp.end_fy),bau_pct:inp.bau_pct??30,freeze_months:inp.code_freeze_months||[10,11,12],sort_order:L.strategies.length}
        const{data,error}=await supabase.from('strategies').insert(row).select().single()
        if(error)return{error:error.message}
        setStrategies((prev:any[])=>[...prev,data]);pushLive('strategies',data)
        return{created:{strategy:data.name,fiscal_years:`FY${data.start_fy}–FY${data.end_fy}`}}
      }
      if(name==='add_track'){
        const st=findStrategy(inp.strategy)
        if(!st)return{error:'No strategy exists yet.'}
        if(findTrack(inp.name,st)?.name.toLowerCase()===String(inp.name).toLowerCase())return{error:`Track "${inp.name}" already exists`}
        const n=L.tracks.filter((t:any)=>t.strategy_id===st.id).length
        const{data,error}=await supabase.from('tracks').insert({strategy_id:st.id,name:inp.name,description:inp.description||null,color:['#5B7A99','#E07B2A','#27AE60','#8E44AD'][n%4],sort_order:n}).select().single()
        if(error)return{error:error.message}
        setTracks((prev:any[])=>[...prev,data]);pushLive('tracks',data)
        return{created:{track:data.name,strategy:st.name}}
      }
      if(name==='set_track_goal'){
        const st=findStrategy(inp.strategy)
        const tr=findTrack(inp.track,st)
        if(!tr)return{error:`No track matched "${inp.track}"`,tracks:L.tracks.filter((t:any)=>!st||t.strategy_id===st.id).map((t:any)=>t.name)}
        const{data,error}=await supabase.from('track_goals').upsert({track_id:tr.id,fy:Number(inp.fy),goal:inp.goal},{onConflict:'track_id,fy'}).select().single()
        if(error)return{error:error.message}
        setGoals((prev:any[])=>[...prev.filter((g:any)=>!(g.track_id===tr.id&&g.fy===data.fy)),data])
        live.current={...live.current,goals:[...live.current.goals.filter((g:any)=>!(g.track_id===tr.id&&g.fy===data.fy)),data]}
        return{updated:{track:tr.name,fy:data.fy,goal:data.goal}}
      }
      if(name==='plan_project'){
        const st=findStrategy(inp.strategy)
        let pr=findProject(inp.project)
        if(pr&&pr.name.toLowerCase()!==String(inp.project).toLowerCase()&&inp.create_if_missing)pr=null
        const fields:any={}
        if(inp.track!==undefined){
          if(inp.track===''||inp.track===null)fields.track_id=null
          else{const tr=findTrack(inp.track,st);if(!tr)return{error:`No track matched "${inp.track}"`,tracks:L.tracks.filter((t:any)=>!st||t.strategy_id===st.id).map((t:any)=>t.name)};fields.track_id=tr.id}
        }
        if(inp.start_date!==undefined)fields.start_date=inp.start_date||null
        if(inp.end_date!==undefined)fields.end_date=inp.end_date||null
        if(inp.planning_state)fields.planning_state=inp.planning_state==='bau'?'planned':inp.planning_state
        const own:any={}
        if(isWorkType(inp.work_type))own.work_type=inp.work_type
        if(fields.start_date&&fields.end_date&&fields.end_date<fields.start_date)return{error:'end_date is before start_date'}
        if(Object.keys(fields).length&&!st)return{error:'No strategy exists yet. Create one first.'}
        if(!pr){
          if(!inp.create_if_missing)return{error:`No initiative matched "${inp.project}". Set create_if_missing to add it as a new proposed initiative.`,projects:L.projects.filter((p:any)=>spaceOf(p)==='work'&&!PROJECT_TERMINAL.includes(p.status)).map((p:any)=>p.name)}
          const team=inp.team?TEAMS.find(x=>x.toLowerCase().includes(String(inp.team).toLowerCase()))||null:null
          const{data,error}=await supabase.from('projects').insert({name:String(inp.project).trim(),team,status:space==='home'?'Planning':'Backlog',priority:'P3',rag:'Green',color:'#E07B2A',description:inp.description||'',
            sort_order:L.projects.length,space:'work',planning_state:'proposed',...own}).select().single()
          if(error)return{error:error.message}
          setProjects((prev:any[])=>[...prev,data]);pushLive('projects',data)
          if(st){const e=await saveToStrategy(st,{...data,start_date:null,end_date:null},{planning_state:'proposed',...fields});if(e)return{error:e}}
          return{created:{project:data.name,strategy:st?.name||'none',team:data.team||'none',track:inp.track||'none',state:fields.planning_state||'proposed',work_type:data.work_type,start:fields.start_date||null,end:fields.end_date||null}}
        }
        if(!Object.keys(fields).length&&!Object.keys(own).length)return{error:'Nothing to change'}
        if(Object.keys(own).length){
          setProjects((prev:any[])=>prev.map((p:any)=>p.id===pr.id?{...p,...own}:p));patchLive('projects',pr.id,own)
          const{error}=await supabase.from('projects').update(own).eq('id',pr.id)
          if(error)return{error:error.message}
        }
        if(Object.keys(fields).length){const e=await saveToStrategy(st,pr,fields);if(e)return{error:e}}
        const now={...inStrategy({...pr,...own},st)}
        return{updated:{project:pr.name,track:L.tracks.find((t:any)=>t.id===now.track_id)?.name||'none',state:now.planning_state==='proposed'?'proposed':'planned',work_type:workTypeOfProject(now),start:now.start_date,end:now.ongoing&&!now.end_date?'ongoing':now.end_date,strategy:st?.name}}
      }
      if(name==='add_dependency'||name==='remove_dependency'){
        const a=findProject(inp.project),b=findProject(inp.depends_on)
        if(!a||!b)return{error:`No initiative matched "${!a?inp.project:inp.depends_on}"`}
        if(a.id===b.id)return{error:'An initiative cannot depend on itself'}
        const st=findStrategy(inp.strategy)
        if(!st)return{error:'No strategy exists yet.'}
        const existing=L.deps.find((d:any)=>d.strategy_id===st.id&&d.blocked_type==='project'&&d.blocked_id===a.id&&d.blocker_type==='project'&&d.blocker_id===b.id)
        if(name==='remove_dependency'){
          if(!existing)return{error:`${a.name} does not depend on ${b.name}`}
          setDeps((prev:any[])=>prev.filter((d:any)=>d.id!==existing.id))
          live.current={...live.current,deps:live.current.deps.filter((d:any)=>d.id!==existing.id)}
          const{error}=await supabase.from('work_dependencies').delete().eq('id',existing.id)
          if(error)return{error:error.message}
          return{removed:{project:a.name,depended_on:b.name}}
        }
        if(existing)return{unchanged:`${a.name} already depends on ${b.name}`}
        const{data,error}=await supabase.from('work_dependencies').insert({blocker_type:'project',blocker_id:b.id,blocked_type:'project',blocked_id:a.id,strategy_id:st.id}).select().single()
        if(error)return{error:error.message}
        setDeps((prev:any[])=>[...prev,data]);pushLive('deps',data)
        return{created:{project:a.name,depends_on:b.name}}
      }
      if(name==='list_project_items'){
        const pr=findProject(inp.project)
        if(!pr)return{error:`No initiative matched "${inp.project}"`}
        const pe=L.epics.filter((e:any)=>e.project_id===pr.id)
        return{project:pr.name,epics:pe.map((e:any)=>e.name),
          items:L.items.filter((i:any)=>i.parent_project===pr.name).map((i:any)=>({id:i.item_id,name:i.name,type:i.request_type,status:i.status,description:(i.description||'').slice(0,160),epic:pe.find((e:any)=>e.id===i.epic_id)?.name||null}))}
      }
      if(name==='create_epic'){
        const pr=findProject(inp.project)
        if(!pr)return{error:`No initiative matched "${inp.project}"`}
        if(L.epics.some((e:any)=>e.project_id===pr.id&&e.name.toLowerCase()===String(inp.name).toLowerCase()))return{unchanged:`Epic "${inp.name}" already exists in ${pr.name}`}
        const{data,error}=await supabase.from('epics').insert({project_id:pr.id,name:inp.name,description:inp.description||null,space:spaceOf(pr),
          sort_order:L.epics.filter((e:any)=>e.project_id===pr.id).length}).select().single()
        if(error)return{error:error.message}
        setEpics((prev:any[])=>[...prev,data]);pushLive('epics',data)
        return{created:{epic:data.name,project:pr.name}}
      }
      if(name==='assign_items_to_epic'){
        const pr=findProject(inp.project)
        if(!pr)return{error:`No initiative matched "${inp.project}"`}
        const r=String(inp.epic||'').toLowerCase()
        const pe=L.epics.filter((e:any)=>e.project_id===pr.id)
        const ep=pe.find((e:any)=>e.name.toLowerCase()===r)||pe.find((e:any)=>e.name.toLowerCase().includes(r))
        if(!ep)return{error:`No epic matched "${inp.epic}" in ${pr.name}`,epics:pe.map((e:any)=>e.name)}
        const ids=(inp.items||[]).map((x:string)=>String(x).toLowerCase())
        const hits=L.items.filter((i:any)=>i.parent_project===pr.name&&ids.includes((i.item_id||'').toLowerCase()))
        const missing=(inp.items||[]).filter((x:string)=>!hits.some((i:any)=>(i.item_id||'').toLowerCase()===String(x).toLowerCase()))
        if(!hits.length)return{error:'None of those item ids belong to this initiative',missing}
        const{error}=await supabase.from('items').update({epic_id:ep.id}).in('id',hits.map((i:any)=>i.id))
        if(error)return{error:error.message}
        const hitIds=new Set(hits.map((i:any)=>i.id))
        setItems((prev:any[])=>prev.map((i:any)=>hitIds.has(i.id)?{...i,epic_id:ep.id}:i))
        live.current={...live.current,items:live.current.items.map((i:any)=>hitIds.has(i.id)?{...i,epic_id:ep.id}:i)}
        return{updated:{epic:ep.name,items:hits.map((i:any)=>i.item_id),not_found:missing}}
      }
      return{error:`Unknown tool ${name}`}
    }catch(e:any){return{error:String(e?.message||e)}}
  }

  async function send(text:string){
    if(!text.trim()||busy)return
    setBusy(true)
    setMsgs(m=>[...m,{role:'user',text}])
    setInput('')
    let history=[...apiMsgs,{role:'user',content:text}]
    const context={
      today:localISO(new Date()),space,voice:voiceOut,
      projects:projects.filter((p:any)=>spaceOf(p)===space&&!PROJECT_TERMINAL.includes(p.status)).map((p:any)=>p.name),
      teams:TEAMS,statuses:statusesFor(space),
      strategies:live.current.strategies.map((s:any)=>`${s.name} (FY${s.start_fy}–FY${s.end_fy}; tracks: ${live.current.tracks.filter((t:any)=>t.strategy_id===s.id).map((t:any)=>t.name).join(', ')||'none'})`),
    }
    try{
      for(let hop=0;hop<12;hop++){
        const r=await fetch('/api/assistant',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({messages:history,context})})
        const data=await r.json()
        if(!r.ok){setMsgs(m=>[...m,{role:'assistant',text:'⚠ '+(data?.error||'Assistant request failed')+(r.status===500?' — check ANTHROPIC_API_KEY in Vercel.':'')}]);break}
        history=[...history,{role:'assistant',content:data.content}]
        const toolUses=(data.content||[]).filter((b:any)=>b.type==='tool_use')
        const texts=(data.content||[]).filter((b:any)=>b.type==='text').map((b:any)=>b.text).join('\n').trim()
        if(texts){setMsgs(m=>[...m,{role:'assistant',text:texts}]);speak(texts)}
        if(toolUses.length===0)break
        const results:any[]=[]
        for(const tu of toolUses){
          setMsgs(m=>[...m,{role:'act',text:`⚙ ${tu.name.replace(/_/g,' ')}…`}])
          const out=await execTool(tu.name,tu.input||{})
          results.push({type:'tool_result',tool_use_id:tu.id,content:JSON.stringify(out)})
        }
        history=[...history,{role:'user',content:results}]
      }
      setApiMsgs(history)
    }catch(e:any){
      setMsgs(m=>[...m,{role:'assistant',text:'⚠ '+String(e?.message||e)}])
    }
    setBusy(false)
  }

  if(!open)return(
    <button onClick={()=>setOpen(true)} title="Assistant"
      style={{position:'fixed',right:18,bottom:18,zIndex:400,width:48,height:48,borderRadius:24,background:'#C8973A',border:'none',color:'#0D1B2A',fontSize:22,cursor:'pointer',boxShadow:'0 4px 16px rgba(0,0,0,0.5)'}}>💬</button>
  )
  return(
    <div style={{position:'fixed',right:mobile?0:18,bottom:mobile?0:18,top:mobile?0:'auto',left:mobile?0:'auto',zIndex:400,width:mobile?'100%':400,height:mobile?'100%':560,background:'#0F1C2B',border:'1px solid #243447',borderRadius:mobile?0:12,display:'flex',flexDirection:'column' as const,boxShadow:'0 8px 32px rgba(0,0,0,0.6)',boxSizing:'border-box' as const}}>
      <style>{`@keyframes pgPulse{0%,100%{opacity:1}50%{opacity:0.55}}`}</style>
      <div style={{display:'flex',alignItems:'center',gap:8,padding:'10px 14px',borderBottom:'1px solid #243447',flexShrink:0}}>
        <span style={{fontSize:13,fontWeight:800,color:'#F4F6F8'}}>💬 Assistant</span>
        <span style={{fontSize:9,color:'#7A8FA6',border:'1px solid #243447',borderRadius:8,padding:'1px 7px'}}>{space==='home'?'🏠 Home':'🏢 Work'}</span>
        <button onClick={toggleVoice} title={voiceOut?'Voice replies on — click to mute':'Speak replies aloud'} style={{marginLeft:'auto',background:'none',border:'1px solid '+(voiceOut?'#C8973A':'#243447'),borderRadius:5,color:voiceOut?'#C8973A':'#7A8FA6',fontSize:12,padding:'2px 8px',cursor:'pointer'}}>{voiceOut?'🔊':'🔇'}</button>
        <button onClick={()=>{setMsgs([]);setApiMsgs([])}} title="New conversation" style={{background:'none',border:'1px solid #243447',borderRadius:5,color:'#7A8FA6',fontSize:10,padding:'2px 8px',cursor:'pointer'}}>New</button>
        <button onClick={()=>setOpen(false)} style={{background:'none',border:'none',color:'#7A8FA6',fontSize:17,cursor:'pointer',lineHeight:1}}>✕</button>
      </div>
      <div ref={scrollRef} style={{flex:1,minHeight:0,overflowY:'auto',padding:'12px 14px'}}>
        {msgs.length===0&&!busy&&(
          <div style={{fontSize:11,color:'#7A8FA6',lineHeight:1.7}}>
            Try:<br/>“Add backlog item X to Boomi, flag it for dev”<br/>“Create a CCR for POS deployment next Tuesday”<br/>“Task on Peak Prep: reach out to stakeholders Friday”<br/>“What's due this week?” · “Morning brief”
          </div>
        )}
        {msgs.map((m,ix)=>m.role==='act'
          ?<div key={ix} style={{fontSize:10,color:'#5DADE2',margin:'2px 0 8px',fontStyle:'italic'}}>{m.text}</div>
          :<div key={ix} style={{marginBottom:10,display:'flex',justifyContent:m.role==='user'?'flex-end':'flex-start'}}>
            <div style={{maxWidth:'88%',background:m.role==='user'?'#C8973A':'#162436',color:m.role==='user'?'#0D1B2A':'#E8ECF1',border:m.role==='user'?'none':'1px solid #243447',borderRadius:10,padding:'8px 11px',fontSize:12,lineHeight:1.55,whiteSpace:'pre-wrap' as const}}>{m.text}</div>
          </div>
        )}
        {busy&&<div style={{fontSize:11,color:'#7A8FA6',fontStyle:'italic'}}>thinking…</div>}
      </div>
      <div style={{display:'flex',gap:7,padding:'10px 12px',borderTop:'1px solid #243447',flexShrink:0}}>
        <button onClick={()=>toggleMic()} title={listening?'Listening — tap to stop':'Tap and speak'}
          style={{background:listening?'#E74C3C':'#1E3048',border:'1px solid '+(listening?'#E74C3C':'#243447'),borderRadius:8,color:'#fff',fontSize:15,padding:'0 12px',cursor:'pointer',flexShrink:0,animation:listening?'pgPulse 1.2s infinite':'none'}}>🎤</button>
        <input value={input} onChange={e=>setInput(e.target.value)} onKeyDown={e=>{if(e.key==='Enter')send(input)}}
          placeholder={listening?'Listening…':'Tell me or ask me anything…'}
          style={{flex:1,minWidth:0,background:'#0D1B2A',border:'1px solid '+(listening?'#E74C3C':'#243447'),borderRadius:8,color:'#F4F6F8',fontSize:13,padding:'9px 11px'}}/>
        <button onClick={()=>send(input)} disabled={busy||!input.trim()}
          style={{background:'#C8973A',border:'none',borderRadius:8,color:'#0D1B2A',fontSize:13,fontWeight:800,padding:'0 15px',cursor:'pointer',opacity:busy||!input.trim()?0.5:1}}>➤</button>
      </div>
    </div>
  )
}

export default function PerfectGame() {
  useTeams() // re-render when teams are added or changed
  const [items,setItems]=useState([])
  const [projects,setProjects]=useState([])
  const [milestones,setMilestones]=useState([])
  const [tasks,setTasks]=useState<any[]>([])
  const [ccrs,setCcrs]=useState<any[]>([])
  const [ccrItems,setCcrItems]=useState<any[]>([])
  const [roles,setRoles]=useState<any[]>([])
  const [people,setPeople]=useState<any[]>([])
  const [projectRoles,setProjectRoles]=useState<any[]>([])
  const [itemAssignments,setItemAssignments]=useState<any[]>([])
  const [qBudgets,setQBudgets]=useState<any[]>([])
  const [sprints,setSprints]=useState<any[]>([])
  const [sprintAssignments,setSprintAssignments]=useState<any[]>([])
  const [sprintConfig,setSprintConfig]=useState<any[]>([])
  const [epics,setEpics]=useState<any[]>([])
  const [strategies,setStrategies]=useState<any[]>([])
  const [tracks,setTracks]=useState<any[]>([])
  const [trackGoals,setTrackGoals]=useState<any[]>([])
  const [projectDeps,setProjectDeps]=useState<any[]>([]) // work_dependencies: strategy_id null = main roadmap
  const [strategyItems,setStrategyItems]=useState<any[]>([])
  const [strategyRoles,setStrategyRoles]=useState<any[]>([])
  const [releases,setReleases]=useState<any[]>([])
  const [loading,setLoading]=useState(true)
  const me=useMe()
  const homeOK=canHome(me)
  const [activeTab,setActiveTab]=useState('desk')
  // View-only tabs: writes made while one is open are refused before they're sent
  const tabRef=useRef(activeTab);tabRef.current=activeTab
  useEffect(()=>{setWriteGuard(()=>canEdit(me,tabRef.current));return()=>setWriteGuard(null)},[me])
  const [blockedNote,setBlockedNote]=useState(false)
  const [selectedProject,setSelectedProject]=useState<any>(null) // shared so Roadmap can open the same Project detail panel Projects uses
  const [space,setSpace]=useState('work')
  const [asstOpen,setAsstOpen]=useState(false)
  const [asstSeed,setAsstSeed]=useState('')
  const mobile=useIsMobile()
  // Space-scoped views: every tab except Desk sees only the current space.
  // Scoped setters merge edits back into the full arrays so cross-space data is never dropped.
  const inSpace=(x:any)=>spaceOf(x)===space
  const scopedSetter=(setAll:any)=>(u:any)=>setAll((prev:any[])=>{
    const others=prev.filter(x=>!inSpace(x))
    const scoped=prev.filter(inSpace)
    const next=typeof u==='function'?u(scoped):u
    return[...others,...next]
  })
  // Killed work (Killed, Will Not Implement, Won't Do, Cancelled) shows on the Done tab only:
  // every other tab, and every PowerPoint, gets the arrays without it. Setters given to those
  // tabs keep the hidden killed records, so an edit there never drops them from state.
  const notKilled=(x:any)=>!isDroppedStatus(x?.status)
  const keepKilled=(set:any)=>(u:any)=>set((prev:any[])=>{
    const hidden=prev.filter(x=>!notKilled(x)),shown=prev.filter(notKilled)
    const next=typeof u==='function'?u(shown):u
    const ids=new Set(next.map((x:any)=>x?.id))
    return[...hidden.filter(h=>!ids.has(h.id)),...next]
  })
  const lItems=items.filter(notKilled),lProjects=projects.filter(notKilled),lEpics=epics.filter(notKilled)
  const setLItems=keepKilled(setItems),setLProjects=keepKilled(setProjects),setLEpics=keepKilled(setEpics)
  // Dependencies on killed work go too
  const killedKeys=new Set([...items.filter(x=>!notKilled(x)).map(x=>'item:'+x.id),...projects.filter(x=>!notKilled(x)).map(x=>'project:'+x.id),...epics.filter(x=>!notKilled(x)).map(x=>'epic:'+x.id)])
  const lDeps=projectDeps.filter((d:any)=>!killedKeys.has(`${d.blocker_type}:${d.blocker_id}`)&&!killedKeys.has(`${d.blocked_type}:${d.blocked_id}`))
  // Done tab: everything closed in this space, killed included
  const dItems=items.filter(inSpace),dProjects=projects.filter(inSpace)
  const setDItems=scopedSetter(setItems),setDProjects=scopedSetter(setProjects)
  const sItems=lItems.filter(inSpace),sProjects=lProjects.filter(inSpace),sMilestones=milestones.filter(inSpace)
  const setSItems=keepKilled(scopedSetter(setItems)),setSProjects=keepKilled(scopedSetter(setProjects)),setSMilestones=scopedSetter(setMilestones)
  // Teams & Stakeholder are work-only concepts
  useEffect(()=>{if(space==='home'&&(activeTab==='teams'||activeTab==='stakeholder'||activeTab==='budget'||activeTab==='sprints'||activeTab==='strategy'||activeTab==='planning'))setActiveTab('desk')},[space])

useEffect(()=>{
    async function load(guard?:number){
      const[{data:itemData},{data:projectData},{data:milestoneData},{data:taskData},{data:ccrData},{data:ccrItemData},{data:roleData},{data:peopleData},{data:projRoleData},{data:itemAsgData},{data:qbData},{data:sprintData},{data:sprintAsgData},{data:sprintCfgData},{data:epicData},{data:stratData},{data:trackData},{data:goalData},{data:depData},{data:stratItemData},{data:stratRoleData},{data:releaseData}]=await Promise.all([
      supabase.from('items').select('*').order('sort_order',{ascending:true}),
      supabase.from('projects').select('*').order('sort_order',{ascending:true}),
      supabase.from('milestones').select('*').order('date',{ascending:true}),
      supabase.from('tasks').select('*').order('due_date',{ascending:true}),
      supabase.from('ccrs').select('*').order('created_at',{ascending:true}),
      supabase.from('ccr_items').select('*'),
      supabase.from('roles').select('*').order('sort_order',{ascending:true}),
      supabase.from('people').select('*').order('sort_order',{ascending:true}),
      supabase.from('project_roles').select('*'),
      supabase.from('item_assignments').select('*'),
      supabase.from('quarterly_budgets').select('*').order('created_at',{ascending:true}),
      supabase.from('sprints').select('*').order('start_date',{ascending:true}),
      supabase.from('sprint_assignments').select('*'),
      supabase.from('sprint_config').select('*'),
      supabase.from('epics').select('*').order('sort_order',{ascending:true}),
      supabase.from('strategies').select('*').order('sort_order',{ascending:true}),
      supabase.from('tracks').select('*').order('sort_order',{ascending:true}),
      supabase.from('track_goals').select('*'),
      supabase.from('work_dependencies').select('*'),
      supabase.from('strategy_items').select('*'),
      supabase.from('strategy_roles').select('*'),
      supabase.from('releases').select('*').order('month',{ascending:true}),
    ])
    // A background reload that raced one of our own saves would put back the state from before
    // it: drop it and reload once the saves are done
    if(guard!==undefined&&writeCount()!==guard){reload();return}
    // People without Home-space access never get Home records
    const W=(d:any[]|null)=>d&&!homeOK?d.filter((x:any)=>spaceOf(x)==='work'):d
    if(itemData) setItems(W(itemData)!)
    if(milestoneData) setMilestones(W(milestoneData)!)
    if(taskData) setTasks(W(taskData)!)
    if(ccrData) setCcrs(ccrData)
    if(ccrItemData) setCcrItems(ccrItemData)
    if(roleData) setRoles(roleData)
    if(peopleData) setPeople(peopleData)
    if(projRoleData) setProjectRoles(projRoleData)
    if(itemAsgData) setItemAssignments(itemAsgData)
    if(qbData) setQBudgets(qbData)
    if(sprintData) setSprints(sprintData)
    if(sprintAsgData) setSprintAssignments(sprintAsgData)
    if(sprintCfgData) setSprintConfig(sprintCfgData)
    if(epicData) setEpics(W(epicData)!)
    if(stratData) setStrategies(stratData)
    if(trackData) setTracks(trackData)
    if(goalData) setTrackGoals(goalData)
    if(depData) setProjectDeps(depData)
    if(stratItemData) setStrategyItems(stratItemData)
    if(stratRoleData) setStrategyRoles(stratRoleData)
    if(releaseData) setReleases(releaseData)

    // Items that name a project that doesn't exist are shown as-is. (This used to recreate the
    // project, which brought deleted projects back and made duplicates during bulk adds.)
    if(projectData) setProjects(W(projectData)!)
    setLoading(false)
  }
  load()
  // Reloads after inserts (ours or someone else's) wait until our own saves have settled, and a
  // burst of inserts reloads once
  let reloadTimer:any=null
  function reload(){
    clearTimeout(reloadTimer)
    reloadTimer=setTimeout(()=>whenWritesSettle(()=>load(writeCount())),400)
  }
  // A change refused for view-only access: say so, and put back what's saved
  let blockedTimer:any=null,lastBlockedReload=0
  const onBlocked=()=>{
    setBlockedNote(true);clearTimeout(blockedTimer);blockedTimer=setTimeout(()=>setBlockedNote(false),4000)
    if(Date.now()-lastBlockedReload>5000){lastBlockedReload=Date.now();reload()}
  }
  window.addEventListener('pg:write-blocked',onBlocked)
  const ch1=supabase.channel('items').on('postgres_changes',{event:'INSERT',schema:'public',table:'items'},()=>reload()).subscribe()
  // UPDATE events excluded — our own bulk writes (reorders) were triggering a full reload per row
  const ch2=supabase.channel('projects').on('postgres_changes',{event:'INSERT',schema:'public',table:'projects'},()=>reload()).on('postgres_changes',{event:'DELETE',schema:'public',table:'projects'},()=>reload()).subscribe()
  const ch3=supabase.channel('milestones').on('postgres_changes',{event:'INSERT',schema:'public',table:'milestones'},()=>reload()).on('postgres_changes',{event:'DELETE',schema:'public',table:'milestones'},()=>reload()).subscribe()
 return()=>{clearTimeout(reloadTimer);clearTimeout(blockedTimer);window.removeEventListener('pg:write-blocked',onBlocked);supabase.removeChannel(ch1);supabase.removeChannel(ch2);supabase.removeChannel(ch3)}
  },[])
  const totalViolations=projects.reduce((acc,p)=>{
    if(!p.start_date||!p.end_date) return acc
    const children=items.filter(i=>i.parent_project===p.name&&i.start_date&&i.end_date)
    return acc+children.filter(i=>new Date(i.start_date)<new Date(p.start_date)||new Date(i.end_date)>new Date(p.end_date)).length
  },0)

  const TABS=[
  // In order of operation: strategy → roadmap → plan the quarter and its releases → sprints;
  // then the backlog of everything, the initiatives, and the rest
  {key:'desk',label:'Desk',icon:'✎'},
  {key:'strategy',label:'Strategy',icon:'◭'},
  {key:'roadmap',label:'Roadmap',icon:'◫'},
  ...(space==='work'?[{key:'planning',label:'Planning',icon:'🗓'}]:[]),
  {key:'sprints',label:'Sprints',icon:'⚡'},
  {key:'backlog',label:'Backlog',icon:'≡'},
  {key:'projects',label:'Initiatives',icon:'◈',badge:totalViolations>0?totalViolations:null},
  {key:'teams',label:'Teams',icon:'⬡'},
  {key:'stakeholder',label:'Stakeholder',icon:'◉'},
  {key:'done',label:'Done',icon:'✓'},
  {key:'budget',label:'Budget',icon:'$'},
  ...(me?.is_admin?[{key:'users',label:'Users',icon:'👤'}]:[]),
].filter(t=>canSee(me,t.key))
  // Land on the first tab this person can see
  const visibleKeys=TABS.filter(tab=>space==='work'||!['teams','stakeholder','budget','sprints','strategy'].includes(tab.key)).map(t=>t.key)
  const fallbackTab=visibleKeys.includes(activeTab)?null:visibleKeys[0]
  useEffect(()=>{if(fallbackTab)setActiveTab(fallbackTab)},[fallbackTab])
  const viewOnly=!canEdit(me,activeTab)

  if(loading) return(
    <div style={{height:'100vh',background:'#0D1B2A',display:'flex',alignItems:'center',justifyContent:'center',flexDirection:'column',gap:16}}>
      <div style={{width:40,height:40,borderRadius:'50%',border:'3px solid #243447',borderTopColor:'#C8973A',animation:'spin 0.8s linear infinite'}}/>
      <div style={{color:'#7A8FA6',fontSize:13}}>Loading Perfect Game...</div>
      <style>{`@keyframes spin{to{transform:rotate(360deg)}}`}</style>
    </div>
  )

  return(
    <div style={{display:'flex',flexDirection:'column',height:'100vh',background:'#0D1B2A',color:'#F4F6F8',fontFamily:"'Inter','Helvetica Neue',sans-serif",overflow:'hidden'}}>
      <div style={{display:'flex',alignItems:'center',borderBottom:'1px solid #243447',background:'#162436',flexShrink:0}}>
        <div style={{padding:'0 20px',display:'flex',alignItems:'center',gap:10,borderRight:'1px solid #243447',height:50,flexShrink:0}}>
          <div style={{width:28,height:28,borderRadius:'50%',border:'2px solid #C8973A',display:'flex',alignItems:'center',justifyContent:'center'}}>
            <div style={{width:16,height:16,borderRadius:'50%',border:'1.5px solid #C8973A',borderTopColor:'transparent',transform:'rotate(45deg)'}}/>
          </div>
          <div>
            <div style={{fontSize:13,fontWeight:800,letterSpacing:2,color:'#F4F6F8',lineHeight:1}}>PERFECT GAME</div>
            <div style={{fontSize:9,color:'#C8973A',letterSpacing:3,lineHeight:1.4}}>TRUST THE PROCESS</div>
          </div>
        </div>
        <div style={{display:'flex',height:'100%',overflowX:'auto' as const,WebkitOverflowScrolling:'touch' as any}}>
          {TABS.filter(tab=>visibleKeys.includes(tab.key)).map(tab=>(
            <button key={tab.key} onClick={()=>setActiveTab(tab.key)} style={{background:activeTab===tab.key?'#0D1B2A':'transparent',color:activeTab===tab.key?'#F4F6F8':'#7A8FA6',border:'none',borderBottom:activeTab===tab.key?'2px solid #C8973A':'2px solid transparent',padding:mobile?'0 10px':'0 13px',cursor:'pointer',fontSize:12.5,fontWeight:activeTab===tab.key?700:400,display:'flex',alignItems:'center',gap:6,height:'100%',position:'relative',whiteSpace:'nowrap' as const,flexShrink:0}}>
              <span style={{fontSize:mobile?17:15}}>{tab.icon}</span>
              {!mobile&&tab.label}
              {tab.badge&&<span style={{background:'#E74C3C',color:'#fff',borderRadius:10,padding:'1px 6px',fontSize:10,fontWeight:700,marginLeft:2}}>{tab.badge}</span>}
            </button>
          ))}
        </div>
        <div style={{marginLeft:'auto',display:'flex',gap:4,alignItems:'center',padding:'0 10px',flexShrink:0}}>
          {space==='work'&&!mobile&&<span style={{marginRight:6}}><FullPlanButton strategies={strategies} projects={lProjects} items={lItems} epics={lEpics} releases={releases} milestones={milestones} sprints={sprints}
            strategyItems={strategyItems} tracks={tracks} goals={trackGoals} deps={lDeps} strategyRoles={strategyRoles} projectRoles={projectRoles} people={people} roles={roles} teams={TEAMS}
            workTypeOf={(i:any)=>workTypeOfItem(i,projects)} epicWorkTypeOf={(e:any)=>epicWorkType(e,projects)}/></span>}
          {homeOK&&([['work','🏢','Work'],['home','🏠','Home']] as [string,string,string][]).map(([k,icon,label])=>(
            <button key={k} onClick={()=>setSpace(k)}
              style={{background:space===k?'#C8973A':'transparent',color:space===k?'#0D1B2A':'#7A8FA6',border:'1px solid '+(space===k?'#C8973A':'#243447'),borderRadius:14,padding:mobile?'4px 9px':'4px 12px',fontSize:11,fontWeight:700,cursor:'pointer',whiteSpace:'nowrap' as const}}>
              {icon}{!mobile&&' '+label}
            </button>
          ))}
        </div>
        {!mobile&&<div title="Deckers Brands · Retail Technology" style={{display:'flex',gap:8,padding:'0 16px',alignItems:'center',fontSize:11,color:'#7A8FA6',whiteSpace:'nowrap' as const}}>
          <span>{items.length} items · {projects.length} initiatives · {milestones.length} milestones</span>
        </div>}
        <button onClick={()=>supabase.auth.signOut()} title={me?.email?`Signed in as ${me.email}. Sign out`:'Sign out'}
          style={{background:'none',border:'1px solid #243447',borderRadius:14,color:'#7A8FA6',fontSize:11,padding:'4px 11px',marginRight:12,cursor:'pointer',whiteSpace:'nowrap' as const,flexShrink:0}}>Sign out</button>
      </div>
      {viewOnly&&<div style={{background:'#13283D',borderBottom:'1px solid #243447',color:'#9FC3E0',fontSize:11.5,padding:'5px 16px',flexShrink:0}}>👁 View only. You can look around and export, but changes on this tab aren’t saved.</div>}
      {blockedNote&&<div role="status" style={{position:'fixed',top:62,left:'50%',transform:'translateX(-50%)',zIndex:9000,background:'#3A1F22',border:'1px solid rgba(231,76,60,0.5)',color:'#F1A39A',fontSize:12.5,borderRadius:8,padding:'8px 14px',boxShadow:'0 6px 20px rgba(0,0,0,0.4)'}}>You have view-only access here, so that change wasn’t saved.</div>}
      <div style={{flex:1,overflow:'hidden'}}>
        {visibleKeys.length===0&&<div style={{padding:40,textAlign:'center' as const,color:'#7A8FA6',fontSize:13}}>You don’t have access to any tabs{space==='home'?' in this space':''} yet. Ask the person who invited you.</div>}
        {activeTab==='users'&&me?.is_admin&&<UsersTab/>}
        {activeTab==='backlog'&&<Backlog mode="list" items={sItems} setItems={setSItems} projects={sProjects} setProjects={setSProjects} space={space} ccrs={ccrs} ccrItems={ccrItems} setCcrItems={setCcrItems} epics={lEpics} setEpics={setLEpics} sustainPct={Number(strategies[0]?.bau_pct??30)} releases={releases} setReleases={setReleases} milestones={sMilestones} setMilestones={setSMilestones}/>}
        {activeTab==='planning'&&<Backlog mode="plan" items={sItems} setItems={setSItems} projects={sProjects} setProjects={setSProjects} space={space} ccrs={ccrs} ccrItems={ccrItems} setCcrItems={setCcrItems} epics={lEpics} setEpics={setLEpics} sustainPct={Number(strategies[0]?.bau_pct??30)} releases={releases} setReleases={setReleases} milestones={sMilestones} setMilestones={setSMilestones}/>}
        {activeTab==='strategy'&&<StrategyTab releases={releases} projects={lProjects} setProjects={setLProjects} strategies={strategies} setStrategies={setStrategies} tracks={tracks} setTracks={setTracks} goals={trackGoals} setGoals={setTrackGoals} deps={lDeps} setDeps={setProjectDeps}
          people={people} teams={TEAMS} computeCapacity={(ps:any[],prs:any[])=>capacityByMonth(ps,prs,people,roles,sItems)}
          strategyItems={strategyItems} setStrategyItems={setStrategyItems} roles={roles} projectRoles={projectRoles} setProjectRoles={setProjectRoles}
          strategyRoles={strategyRoles} setStrategyRoles={setStrategyRoles}
          onOpenProject={(p:any)=>{setSelectedProject(p);setActiveTab('projects')}} openAssistant={(t:string)=>{setAsstSeed(t);setAsstOpen(true)}}
          items={lItems.filter(inSpace)} epics={lEpics} setEpics={setLEpics}/>}
        {activeTab==='projects'&&<Projects items={sItems} setItems={setSItems} projects={sProjects} setProjects={setSProjects} milestones={sMilestones} setMilestones={setSMilestones} tasks={tasks} setTasks={setTasks} space={space} ccrs={ccrs} ccrItems={ccrItems} roles={roles} people={people} projectRoles={projectRoles} setProjectRoles={setProjectRoles} itemAssignments={itemAssignments} setItemAssignments={setItemAssignments} sprints={sprints} selectedProject={selectedProject} setSelectedProject={setSelectedProject} epics={lEpics} setEpics={setLEpics} releases={releases}/>}
{activeTab==='roadmap'&&<Roadmap strategies={strategies} tracks={tracks} trackGoals={trackGoals} strategyItems={strategyItems} releases={releases} setReleases={setReleases} epics={lEpics} setEpics={setLEpics} deps={lDeps.filter((d:any)=>!d.strategy_id)} setDeps={setProjectDeps} items={sItems} setItems={setSItems} projects={sProjects} setProjects={setSProjects} milestones={sMilestones} setMilestones={setSMilestones} tasks={tasks} setTasks={setTasks} sprints={sprints} itemAssignments={itemAssignments} projectRoles={projectRoles} people={people} roles={roles} onOpenProject={(p:any)=>{setSelectedProject(p);setActiveTab('projects')}}/>}
        {activeTab==='teams'&&<TeamPrep teams={TEAMS} strategies={strategies} projects={lProjects} items={lItems} epics={lEpics} releases={releases} milestones={milestones} sprints={sprints}
          strategyItems={strategyItems} tracks={tracks} goals={trackGoals} deps={lDeps} strategyRoles={strategyRoles} projectRoles={projectRoles} people={people} roles={roles}
          workTypeOf={(i:any)=>workTypeOfItem(i,projects)} epicWorkTypeOf={(e:any)=>epicWorkType(e,projects)} onOpenProject={(p:any)=>{setSelectedProject(p);setActiveTab('projects')}}/>}
        {activeTab==='desk'&&<Desk epics={lEpics} items={lItems} setItems={setLItems} projects={lProjects} setProjects={setLProjects} milestones={milestones} setMilestones={setMilestones} tasks={tasks} setTasks={setTasks} ccrs={ccrs} setCcrs={setCcrs} ccrItems={ccrItems} setCcrItems={setCcrItems} space={space} openAssistant={(t:string)=>{setAsstSeed(t);setAsstOpen(true)}}/>}
        {canAssistant(me)&&<Assistant open={asstOpen} setOpen={setAsstOpen} seed={asstSeed} setSeed={setAsstSeed} items={items} setItems={setItems} projects={projects} setProjects={setProjects} milestones={milestones} tasks={tasks} setTasks={setTasks} ccrs={ccrs} setCcrs={setCcrs} ccrItems={ccrItems} setCcrItems={setCcrItems} space={space}
          epics={epics} setEpics={setEpics} strategies={strategies} tracks={tracks} setTracks={setTracks} goals={trackGoals} setGoals={setTrackGoals} deps={projectDeps} setDeps={setProjectDeps}
          strategyItems={strategyItems} setStrategyItems={setStrategyItems}/>}
        {activeTab==='stakeholder'&&<Stakeholder items={sItems} setItems={setSItems} projects={sProjects} setProjects={setSProjects} milestones={sMilestones}/>}
        {activeTab==='done'&&<DoneTab items={dItems} setItems={setDItems} projects={dProjects} setProjects={setDProjects} epics={epics.filter(inSpace)} setEpics={setEpics} ccrs={ccrs} ccrItems={ccrItems} space={space}/>}
        {activeTab==='budget'&&<BudgetTab roles={roles} setRoles={setRoles} people={people} setPeople={setPeople} projects={sProjects} setProjects={setSProjects} items={sItems} projectRoles={projectRoles} setProjectRoles={setProjectRoles} itemAssignments={itemAssignments} qBudgets={qBudgets} setQBudgets={setQBudgets} onOpenProject={(p:any)=>{setSelectedProject(p);setActiveTab('projects')}}/>}
        {activeTab==='sprints'&&<SprintsTab releases={releases} items={sItems} setItems={setSItems} epics={lEpics.filter(inSpace)} setEpics={setLEpics} projects={sProjects} projectRoles={projectRoles} people={people} setPeople={setPeople} roles={roles} sprints={sprints} setSprints={setSprints} itemAssignments={itemAssignments} setItemAssignments={setItemAssignments}/>}
      </div>
    </div>
  )
}
