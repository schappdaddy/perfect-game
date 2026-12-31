// The monthly roadmap alignment: everything the Stakeholder tab's prep page shows and the
// alignment deck prints, worked out from the data for one release month. The page and the
// deck both read this, so what Casey reviews is what the stakeholders see.
//   1 Initiatives: every initiative and where it stands
//   2 The month's release: what's in it, how much is done, and callouts (not ready, blocked,
//     P1/P2 waiting for a release, the top of the uncommitted backlog)
//   3 Roadmap (dated initiatives over the next three quarters)
//   4 The quarter's release schedule, month by month
//   5 Decisions and asks (flagged for stakeholders)
//   6 Notable milestones
//   7 New ideas from intake and where they sit
// Killed (dropped) work never appears; done work stays, with its status.
import { quarterMonths, quarterKey, quarterLabel, fyQuarterOf, fmtMonthKey, releaseOf, releaseText, addMonths, monthKeyOf } from './Releases'
import { isClosedStatus, isDroppedStatus } from './WorkTypes'
import { jiraKeyOf } from './JiraLink'
import { teamShort } from './Teams'
import { typeName, typeColor } from './MilestoneTypes'

export type AlignInput={month:string,items:any[],epics:any[],projects:any[],releases:any[],milestones:any[],mTypes:any[],intakeStages:any[],updates:any[]}
export type Progress={n:number,done:number,deployed:number,ready:number,fly:number,pct:number,days:number|null,risk:'red'|'amber'|'green'|'none'}

export const SECTION_KEYS=['initiatives','release','roadmap','backlog','schedule','decisions','milestones','intake'] as const
export type SectionKey=typeof SECTION_KEYS[number]
export const SECTION_TITLES:Record<SectionKey,string>={
  initiatives:'Initiatives',release:'Release review',roadmap:'Roadmap',backlog:'Initiative backlog',schedule:'Quarter release schedule',
  decisions:'Decisions and asks',milestones:'Notable milestones',intake:'New ideas from intake',
}

const PRI:any={P1:1,P2:2,P3:3,P4:4}
const EFFORT_POINTS:any={XS:0.5,S:1,M:2,L:3,XL:5}
const NOT_STARTED=['Backlog','Ready','To Do','New']
// Initiative status order on the summary: furthest along first, done last
const STATUS_ORDER=['Hypercare','Ready to Release','Ready for Acceptance','In Progress','Blocked','Ready','Backlog']
// Intake stages that aren't "new ideas": nothing to place (not needed, rejected, done) or
// already being delivered
const INTAKE_OUT=/^(not needed|done|rejected|delivery|in delivery)$/i
const pad=(n:number)=>String(n).padStart(2,'0')
const lastDay=(k:string)=>{const[y,m]=k.split('-').map(Number);return `${k}-${pad(new Date(y,m,0).getDate())}`}
const todayISO=()=>{const d=new Date();return `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}`}
// The first sentence of a description, for slides
export const brief=(t:any,n=120)=>{const x=String(t||'').replace(/\s+/g,' ').trim();if(!x)return '';const first=x.split(/(?<=[.!?])\s/)[0];return first.length>n?first.slice(0,n-1)+'…':first}
export const shortTeam=(t:any)=>t?teamShort(t)||t:''
export const fmtDate=(iso?:string|null)=>{if(!iso)return '';const[y,m,d]=iso.split('-').map(Number);return new Date(y,m-1,d).toLocaleDateString('en-US',{month:'short',day:'numeric'})}
export const fmtDateY=(iso?:string|null)=>{if(!iso)return '';const[y,m,d]=iso.split('-').map(Number);return new Date(y,m-1,d).toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric'})}
export const deployedStatus=(s:any)=>s==='Hypercare'||(isClosedStatus(s)&&!isDroppedStatus(s))
// What stakeholders see: Ready to Release (and Hypercare) is the same as Done to them
export const stakeholderStatus=(s:any)=>!s?'':deployedStatus(s)||s==='Ready to Release'?'Done':s
export const kindOf=(kind:string,x:any)=>kind==='project'?'Initiative':kind==='epic'?'Epic':x.request_type==='Bug'?'Bug':'Story'
// Flagged for stakeholders (same rule as the rest of the app)
export const flaggedForStakeholders=(x:any)=>!!x.flagged&&!isClosedStatus(x.status)&&(x.flag_audience==='stakeholder'||x.flag_audience==='both'||!x.flag_audience)

// The month the page opens on: this month's release if it hasn't gone out, else the next one
export function defaultMonth(releases:any[]){
  const now=monthKeyOf(new Date()),t=todayISO()
  for(let i=0;i<13;i++){
    const k=addMonths(now,i),r=releaseOf(releases,k)
    if(r?.no_release)continue
    if(i===0&&r?.release_date&&r.release_date<t)continue
    return k
  }
  return now
}

export function alignmentModel(inp:AlignInput){
  const{month,items,epics,projects,releases,milestones,mTypes,intakeStages,updates}=inp
  const work=(x:any)=>(x?.space||'work')==='work'
  const live=(x:any)=>work(x)&&!isDroppedStatus(x.status)
  const open=(x:any)=>live(x)&&!isClosedStatus(x.status)
  const epicById=new Map(epics.map((e:any)=>[e.id,e]))
  const projByName=new Map(projects.map((p:any)=>[p.name,p]))
  const projById=new Map(projects.map((p:any)=>[p.id,p]))
  const realInit=(p:any)=>p&&!p.sustain_quarter?p:null
  const homeOf=(kind:string,x:any)=>kind==='epic'?realInit(projById.get(x.project_id)):kind==='item'?realInit(projByName.get(x.parent_project)||(x.epic_id?projById.get(epicById.get(x.epic_id)?.project_id):null)):null
  const effRel=(i:any)=>i.release_month||(i.epic_id?epicById.get(i.epic_id)?.release_month:null)||null
  const effQ=(i:any)=>i.plan_quarter||(i.epic_id?epicById.get(i.epic_id)?.plan_quarter:null)||null
  const latest=new Map<any,any>();for(const u of [...updates].sort((a:any,b:any)=>String(b.created_at).localeCompare(String(a.created_at))))if(!latest.has(u.project_id))latest.set(u.project_id,u)
  const progressOf=(list:any[],k:string|null):Progress|null=>{
    if(!list.length)return null
    const deployed=list.filter(x=>deployedStatus(x.status)).length,ready=list.filter(x=>x.status==='Ready to Release').length
    const fly=list.filter(x=>!deployedStatus(x.status)&&x.status!=='Ready to Release'&&!NOT_STARTED.includes(x.status)).length
    const done=deployed+ready,pct=Math.round(done/list.length*100)
    const date=k?releaseOf(releases,k)?.release_date||null:null
    const days=date?Math.ceil((+new Date(date+'T12:00:00')-Date.now())/864e5):null
    const late=days!=null&&days<0&&pct<100
    const risk=late||(days!=null&&((days<=14&&pct<75)||(days<=28&&pct<40)))?'red':days!=null&&days<=42&&pct<50?'amber':pct===100?'green':'none'
    return{n:list.length,done,deployed,ready,fly,pct,days,risk}
  }
  const timeline=(p:any)=>p.ongoing?(p.start_date?`${fmtDateY(p.start_date)} → ongoing`:'Ongoing'):p.start_date&&p.end_date?`${fmtDateY(p.start_date)} → ${fmtDateY(p.end_date)}`:p.end_date?`Due ${fmtDateY(p.end_date)}`:''
  const fy=fyQuarterOf(month).fy
  const fyStart=`${fy-1}-04-01`,fyEnd=`${fy}-03-31`

  // ── 1 Initiatives ───────────────────────────────────────────────────────
  const inits=projects.filter((p:any)=>live(p)&&!p.sustain_quarter&&(!isClosedStatus(p.status)||(()=>{const d=p.end_date||String(p.updated_at||'').slice(0,10);return !!d&&d>=fyStart&&d<=fyEnd})()))
  const storiesOfInit=(p:any)=>items.filter((i:any)=>live(i)&&homeOf('item',i)?.id===p.id)
  const initRows=inits.map((p:any)=>{
    const sts=storiesOfInit(p),u=latest.get(p.id)||null
    const closed=isClosedStatus(p.status)
    return{p,desc:brief(p.description),key:jiraKeyOf(p)||'',team:shortTeam(p.team),status:p.status||'Backlog',rag:p.rag||'',proposed:p.planning_state==='proposed',
      closed,timeline:timeline(p),goLive:p.release_month||null,quarter:p.plan_quarter||null,
      progress:{n:sts.length,done:sts.filter((i:any)=>deployedStatus(i.status)||i.status==='Ready to Release').length},
      update:u,group:closed?`Done in FY${String(fy).slice(-2)}`:(STATUS_ORDER.includes(p.status)?p.status:'Other')}
  }).sort((a:any,b:any)=>{
    const oa=a.closed?99:STATUS_ORDER.indexOf(a.status),ob=b.closed?99:STATUS_ORDER.indexOf(b.status)
    const ra=({Red:0,Amber:1,Green:2} as any)[a.rag]??3,rb=({Red:0,Amber:1,Green:2} as any)[b.rag]??3
    return (oa<0?50:oa)-(ob<0?50:ob)||ra-rb||(PRI[a.p.priority]||9)-(PRI[b.p.priority]||9)||a.p.name.localeCompare(b.p.name)
  })
  const openInits=initRows.filter(r=>!r.closed)
  const initSummary={
    active:openInits.length,doneFy:initRows.length-openInits.length,
    red:openInits.filter(r=>r.rag==='Red').length,amber:openInits.filter(r=>r.rag==='Amber').length,green:openInits.filter(r=>r.rag==='Green').length,noRag:openInits.filter(r=>!r.rag).length,
    proposed:openInits.filter(r=>r.proposed).length,
    inProgress:openInits.filter(r=>!['Backlog','Ready'].includes(r.status)).length,notStarted:openInits.filter(r=>['Backlog','Ready'].includes(r.status)).length,
  }

  // ── 2 The month's release ───────────────────────────────────────────────
  const releaseFor=(k:string)=>{
    const r=releaseOf(releases,k)
    const its=items.filter((i:any)=>live(i)&&effRel(i)===k)
    const eps=epics.filter((e:any)=>live(e)&&(e.release_month===k||its.some((i:any)=>i.epic_id===e.id)))
    // Epics with no stories count by their own status, as on the Releases view
    const lone=eps.filter((e:any)=>!items.some((i:any)=>i.epic_id===e.id&&live(i)))
    const goLives=projects.filter((p:any)=>live(p)&&!p.sustain_quarter&&p.release_month===k)
    const counted=[...its,...lone]
    // What ships, at feature level: each epic with how much of it is done, and work with no
    // epic counted per initiative
    const doneish=(x:any)=>deployedStatus(x.status)||x.status==='Ready to Release'
    const features=eps.map((e:any)=>{const sts=its.filter((i:any)=>i.epic_id===e.id);return{name:e.name,home:homeOf('epic',e)?.name||'',n:sts.length,done:sts.length?sts.filter(doneish).length:(doneish(e)?1:0),ready:sts.length?sts.every(doneish):doneish(e)}})
    const loose=new Map<string,{home:string,n:number,done:number,bugs:number}>()
    for(const i of its.filter((i:any)=>!i.epic_id)){const h=homeOf('item',i)?.name||'Fixes and improvements';const g=loose.get(h)||{home:h,n:0,done:0,bugs:0};g.n++;if(doneish(i))g.done++;if(i.request_type==='Bug')g.bugs++;loose.set(h,g)}
    return{k,r,features,loose:[...loose.values()],blocked:!!r?.no_release,date:r?.release_date||null,lock:r?.scope_lock_date||null,text:releaseText(releases,k),items:its,epics:eps,goLives,
      progress:progressOf(counted.length?counted:goLives,k),points:its.filter(open).reduce((s:number,i:any)=>s+(EFFORT_POINTS[i.effort]||0),0)}
  }
  const rel=releaseFor(month)
  const relRow=(i:any)=>({x:i,key:jiraKeyOf(i)||'',kind:kindOf('item',i),name:i.name,team:shortTeam(i.team||homeOf('item',i)?.team),priority:i.priority||'',status:i.status||'',
    epic:i.epic_id?epicById.get(i.epic_id)?.name||'':'',home:homeOf('item',i)?.name||(i.parent_project&&projByName.get(i.parent_project)?.sustain_quarter?i.parent_project:'')||'No initiative'})
  const relRows=[...rel.items.map(relRow),...rel.epics.filter((e:any)=>!items.some((i:any)=>i.epic_id===e.id&&live(i))).map((e:any)=>({x:e,key:jiraKeyOf(e)||'',kind:'Epic',name:e.name,team:shortTeam(e.team||homeOf('epic',e)?.team),priority:e.priority||'',status:e.status||'',epic:'',home:homeOf('epic',e)?.name||'No initiative'}))]
  const relOrder=(s:string)=>deployedStatus(s)?0:s==='Ready to Release'?1:s==='Blocked'?2:NOT_STARTED.includes(s)?4:3
  relRows.sort((a,b)=>(a.home==='No initiative'?1:0)-(b.home==='No initiative'?1:0)||a.home.localeCompare(b.home)||relOrder(a.status)-relOrder(b.status)||(PRI[a.priority]||9)-(PRI[b.priority]||9)||a.name.localeCompare(b.name))
  const byInit=[...new Set(relRows.map(r=>r.home))].map(h=>{const rows=relRows.filter(r=>r.home===h);return{home:h,rows,done:rows.filter(r=>deployedStatus(r.status)||r.status==='Ready to Release').length}})
  const lockPassed=!!rel.lock&&rel.lock<todayISO()
  const notReady=relRows.filter(r=>!deployedStatus(r.status)&&r.status!=='Ready to Release')
  // Backlog callouts (part of the release review): what's important and not in any release
  const uncommitted=items.filter((i:any)=>open(i)&&!effRel(i)&&!effQ(i))
  const p12Waiting=items.filter((i:any)=>open(i)&&(i.priority==='P1'||i.priority==='P2')&&!effRel(i))
    .sort((a:any,b:any)=>(PRI[a.priority]||9)-(PRI[b.priority]||9)||((a.committed_priority??999)-(b.committed_priority??999))).map(relRow)
  const topBacklog=uncommitted.filter((i:any)=>i.priority!=='P1'&&i.priority!=='P2')
    .sort((a:any,b:any)=>(a.committed_priority??a.sort_order??999)-(b.committed_priority??b.sort_order??999)).slice(0,10).map(relRow)
  const msOf=(m:any)=>{const p=projById.get(m.project_id);return{m,date:m.date,name:m.name,type:typeName(mTypes,m.type),color:typeColor(mTypes,m.type),init:p?.name||'',team:shortTeam(p?.team),done:!!m.completed}}
  const msIn=(a:string,b:string)=>milestones.filter((m:any)=>work(m)&&m.date&&m.date>=a&&m.date<=b&&(!m.project_id||live(projById.get(m.project_id)||{}))).sort((x:any,y:any)=>x.date.localeCompare(y.date)).map(msOf)
  const release={...rel,label:`${fmtMonthKey(month)} release`,rows:relRows,byInit,notReady,lockPassed,
    blockedRows:relRows.filter(r=>r.status==='Blocked'),
    counts:{total:relRows.length,deployed:relRows.filter(r=>deployedStatus(r.status)).length,ready:relRows.filter(r=>r.status==='Ready to Release').length,
      fly:relRows.filter(r=>!deployedStatus(r.status)&&r.status!=='Ready to Release'&&!NOT_STARTED.includes(r.status)).length,notStarted:relRows.filter(r=>NOT_STARTED.includes(r.status)).length,
      bugs:relRows.filter(r=>r.kind==='Bug').length,stories:relRows.filter(r=>r.kind==='Story').length,epics:rel.epics.length,goLives:rel.goLives.length},
    milestones:msIn(`${month}-01`,lastDay(month)),p12Waiting,topBacklog,uncommittedCount:uncommitted.length}

  // ── 3 Roadmap: the quarter of the month and the two after it ────────────
  const q0=fyQuarterOf(month)
  const nq=(n:number)=>{let{fy,q}=q0;q+=n;while(q>4){q-=4;fy++}return{fy,q}}
  const roadQuarters=[0,1,2].map(n=>{const{fy,q}=nq(n);return{fy,q,label:quarterLabel(fy,q),months:quarterMonths(fy,q)}})
  const roadMonths=roadQuarters.flatMap(q=>q.months)
  const rStart=`${roadMonths[0]}-01`,rEnd=lastDay(roadMonths[roadMonths.length-1])
  const roadmap=initRows.filter(r=>(r.p.start_date&&(r.p.end_date||r.p.ongoing))&&r.p.start_date<=rEnd&&(r.p.ongoing||r.p.end_date>=rStart))
    .sort((a,b)=>String(a.p.start_date).localeCompare(String(b.p.start_date))||a.p.name.localeCompare(b.p.name))
  const undated=openInits.filter(r=>!(r.p.start_date&&(r.p.end_date||r.p.ongoing)))
  // Initiative backlog: open initiatives not on the roadmap (no dates yet), most important first
  const stageOf=(p:any)=>intakeStages.find((s:any)=>s.id===p.intake_stage_id)?.name||''
  const backlog=undated.map(r=>({...r,stage:stageOf(r.p),priority:r.p.priority||'',
    planned:[r.quarter?r.quarter.replace('-',' '):'',r.goLive?`go-live ${fmtMonthKey(r.goLive)}`:''].filter(Boolean).join(' · ')}))
    .sort((a,b)=>(PRI[a.priority]||9)-(PRI[b.priority]||9)||Number(a.proposed)-Number(b.proposed)||a.p.name.localeCompare(b.p.name))

  // ── 4 The quarter's release schedule, by month ──────────────────────────
  const quarter={...roadQuarters[0],qk:quarterKey(q0.fy,q0.q),
    months:roadQuarters[0].months.map(k=>{const x=releaseFor(k);return{...x,label:fmtMonthKey(k),milestones:msIn(`${k}-01`,lastDay(k)),
      goLiveNames:x.goLives.map((p:any)=>p.name),epicNames:x.epics.map((e:any)=>e.name)}})}

  // ── 5 Decisions and asks ────────────────────────────────────────────────
  const decisions={
    initiatives:projects.filter((p:any)=>live(p)&&!p.sustain_quarter&&flaggedForStakeholders(p)).map((p:any)=>({x:p,kind:'Initiative',key:jiraKeyOf(p)||'',name:p.name,team:shortTeam(p.team),status:p.status||'',rag:p.rag||'',notes:p.flag_notes||''})),
    items:items.filter((i:any)=>live(i)&&flaggedForStakeholders(i)).sort((a:any,b:any)=>(PRI[a.priority]||9)-(PRI[b.priority]||9))
      .map((i:any)=>({x:i,kind:kindOf('item',i),key:jiraKeyOf(i)||'',name:i.name,team:shortTeam(i.team),status:i.status||'',priority:i.priority||'',home:homeOf('item',i)?.name||'',notes:i.notes||''})),
  }

  // ── 6 Notable milestones: last month (what happened) through the end of the quarter after ─
  const msFrom=`${addMonths(month,-1)}-01`,msTo=lastDay(roadQuarters[1].months[2])
  const ms=msIn(msFrom,msTo)
  const milestonesOut={from:msFrom,to:msTo,past:ms.filter(m=>m.date<`${month}-01`),thisMonth:ms.filter(m=>m.date.slice(0,7)===month),ahead:ms.filter(m=>m.date>lastDay(month))}

  // ── 7 Intake: new ideas and where they sit ──────────────────────────────
  const stageById=new Map(intakeStages.map((s:any)=>[s.id,s]))
  const inIntake=(x:any)=>{const s:any=x.intake_stage_id&&stageById.get(x.intake_stage_id);return !!s&&!INTAKE_OUT.test(String(s.name||'').trim())}
  const placeOf=(kind:string,x:any)=>{
    const rk=kind==='item'?effRel(x):x.release_month||null,qk=kind==='item'?effQ(x):x.plan_quarter||null
    const dated=kind==='project'&&x.start_date&&(x.end_date||x.ongoing)
    const parts=[rk?`${fmtMonthKey(rk)} release`:'',qk?qk.replace('-',' '):'',dated?timeline(x):''].filter(Boolean)
    return{release:rk,quarter:qk,placed:parts.length>0,text:parts.join(' · ')||'Not placed yet'}
  }
  const intakeRows=[
    ...projects.filter((p:any)=>open(p)&&!p.sustain_quarter&&inIntake(p)).map((p:any)=>({kind:'project',x:p})),
    ...epics.filter((e:any)=>open(e)&&inIntake(e)).map((e:any)=>({kind:'epic',x:e})),
    ...items.filter((i:any)=>open(i)&&inIntake(i)).map((i:any)=>({kind:'item',x:i})),
  ].map(({kind,x})=>{const s:any=stageById.get(x.intake_stage_id);return{kind,x,label:kindOf(kind,x),key:jiraKeyOf(x)||'',name:x.name,stage:s?.name||'',stageColor:s?.color||'#5DADE2',stageOrder:s?.sort_order??0,
    team:shortTeam(x.team||homeOf(kind,x)?.team),priority:x.priority||'',home:kind==='project'?'':homeOf(kind,x)?.name||'',place:placeOf(kind,x),created:String(x.created_at||'').slice(0,10)}})
    .sort((a,b)=>b.stageOrder-a.stageOrder||Number(a.place.placed)-Number(b.place.placed)||(PRI[a.priority]||9)-(PRI[b.priority]||9)||a.name.localeCompare(b.name))
  const intake={rows:intakeRows,stages:[...new Set(intakeRows.map(r=>r.stage))],unplaced:intakeRows.filter(r=>!r.place.placed).length,
    backlogOpen:uncommitted.length,backlogP12:uncommitted.filter((i:any)=>i.priority==='P1'||i.priority==='P2').length}

  return{month,monthLabel:fmtMonthKey(month),fy,initRows,initSummary,release,roadQuarters,roadMonths,roadmap,undated,backlog,quarter,decisions,milestones:milestonesOut,intake}
}
export type AlignModel=ReturnType<typeof alignmentModel>
