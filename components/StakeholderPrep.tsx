'use client'
// The Stakeholder tab: where stakeholder communication is prepared. Pick the month (its
// release), work down the seven sections, then download the alignment deck or compose the
// email. The page and the deck read the same model (AlignmentModel), so they always agree.
import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../lib/supabase'
import { alignmentModel, defaultMonth, SECTION_KEYS, SECTION_TITLES, fmtDate, deployedStatus, type SectionKey } from './AlignmentModel'
import { addMonths, monthKeyOf, fmtMonthKey, releaseText, releaseOf, releaseEndFields, releaseOptions, QuarterSelect, ReleaseSelect } from './Releases'
import { setEpicRelease } from './BacklogEpics'
import { useMilestoneTypes } from './MilestoneTypes'
import { useIntakeStages } from './Intake'
import { useKeyDates } from './KeyDates'
import { JiraChip } from './JiraLink'
import { InlineText, InlineSelect, InlineDate, InlineEditStyles } from './InlineEdit'
import { INITIATIVE_STATUSES } from './WorkTypes'

const C={card:'#162436',line:'#243447',muted:'#7A8FA6',text:'#F4F6F8',gold:'#C8973A',deep:'#0D1B2A'}
const RAG:any={Red:'#E74C3C',Amber:'#E8B95A',Green:'#27AE60'}
const stClr=(s:string)=>deployedStatus(s)?'#2ECC71':s==='Ready to Release'?'#7DCEA0':s==='Blocked'?'#E74C3C':['Backlog','Ready','To Do','New'].includes(s)?C.muted:'#5DADE2'
const SUBS:Record<SectionKey,string>={
  initiatives:'Every initiative and where it stands',
  release:'What ships this month, how much is done, and what needs attention',
  roadmap:'Dated initiatives over this quarter and the next two',
  backlog:'Active initiatives with no dates yet, most important first',
  schedule:"This quarter's releases, month by month",
  decisions:'Flagged for stakeholder discussion: edit the notes here',
  milestones:'Last month, this month and coming up',
  intake:'New ideas in intake and where they sit: place them here',
}

function Stat({label,val,color}:{label:string,val:any,color?:string}){
  return <div style={{background:C.deep,border:`1px solid ${C.line}`,borderRadius:8,padding:'10px 14px',flex:1,minWidth:100}}>
    <div style={{fontSize:22,fontWeight:800,color:color||C.text,lineHeight:1}}>{val}</div>
    <div style={{fontSize:11,color:C.muted,marginTop:4}}>{label}</div>
  </div>
}
function Box({title,children,empty,n}:{title:string,children?:any,empty:string,n:number}){
  return <div style={{background:C.deep,border:`1px solid ${C.line}`,borderRadius:8,padding:'10px 12px',minWidth:0}}>
    <div style={{fontSize:11,fontWeight:800,color:C.muted,letterSpacing:0.6,marginBottom:6}}>{title.toUpperCase()}</div>
    {n?<div style={{display:'flex',flexDirection:'column',gap:4,maxHeight:170,overflowY:'auto'}}>{children}</div>:<div style={{fontSize:12,color:'#5B6B7E',fontStyle:'italic'}}>{empty}</div>}
  </div>
}
function Sec({k,title,include,setInclude,children}:{k:SectionKey,title?:string,include:Record<SectionKey,boolean>,setInclude:any,children:any}){
  return(
    <div style={{background:C.card,border:`1px solid ${C.line}`,borderRadius:10,padding:'14px 18px',marginBottom:14,opacity:include[k]?1:0.55}}>
      <div style={{display:'flex',alignItems:'baseline',gap:10,marginBottom:10,flexWrap:'wrap' as const}}>
        <span style={{fontSize:13,fontWeight:800,color:C.gold}}>{String(SECTION_KEYS.indexOf(k)+1).padStart(2,'0')}</span>
        <span style={{fontSize:15,fontWeight:800,color:C.text}}>{title||SECTION_TITLES[k]}</span>
        <span style={{fontSize:11.5,color:C.muted}}>{SUBS[k]}</span>
        <label title="Include this section in the deck" style={{marginLeft:'auto',display:'flex',alignItems:'center',gap:5,fontSize:11,color:C.muted,cursor:'pointer',whiteSpace:'nowrap'}}>
          <input type="checkbox" checked={include[k]} onChange={e=>setInclude((x:any)=>({...x,[k]:e.target.checked}))} style={{accentColor:C.gold}}/>In deck
        </label>
      </div>
      {children}
    </div>)
}
const line=(t:any,color?:string,key?:any)=><div key={key} style={{fontSize:12,color:color||C.text,lineHeight:1.35}}>{t}</div>
const sel={background:C.deep,color:C.text,border:`1px solid ${C.line}`,borderRadius:5,fontSize:11.5,padding:'3px 6px'}

export default function StakeholderPrep({items,setItems,projects,setProjects,epics,setEpics,releases,milestones,sprints,ctx,onCompose}:any){
  const mTypes=useMilestoneTypes()
  const intakeStages=useIntakeStages()
  const kd=useKeyDates()
  // The month picked, else this month's release if it hasn't gone out, else the next
  const [picked,setMonth]=useState<string|null>(null)
  const month=picked||defaultMonth(releases)
  const [include,setInclude]=useState<Record<SectionKey,boolean>>(()=>Object.fromEntries(SECTION_KEYS.map(k=>[k,true])) as any)
  const [open,setOpen]=useState<Record<string,boolean>>({})
  const [updates,setUpdates]=useState<any[]>([])
  const [busy,setBusy]=useState(false)
  useEffect(()=>{supabase.from('project_updates').select('*').order('created_at',{ascending:false}).then(({data})=>{if(data)setUpdates(data)})},[])
  const m=useMemo(()=>alignmentModel({month,items,epics,projects,releases,milestones,mTypes,intakeStages,updates}),[month,items,epics,projects,releases,milestones,mTypes,intakeStages,updates])
  const R=m.release

  // ── Saving ──
  const tableOf=(kind:string)=>kind==='project'?'projects':kind==='epic'?'epics':'items'
  const setterOf=(kind:string)=>kind==='project'?setProjects:kind==='epic'?setEpics:setItems
  async function save(kind:string,x:any,fields:any){
    const set=setterOf(kind),before=Object.fromEntries(Object.keys(fields).map(k=>[k,x[k]??null]))
    set((prev:any[])=>prev.map(r=>r.id===x.id?{...r,...fields}:r))
    const{error}=await supabase.from(tableOf(kind)).update(fields).eq('id',x.id)
    if(error){set((prev:any[])=>prev.map(r=>r.id===x.id?{...r,...before}:r));alert('Failed to save: '+error.message)}
  }
  async function placeRelease(kind:string,x:any,k:string|null){
    if(kind==='epic')return setEpicRelease(x,k,{items,setItems,setEpics,releases})
    return save(kind,x,{release_month:k,...(kind==='item'?releaseEndFields(releases,x,k):{})})
  }
  const unflag=(kind:string,x:any)=>save(kind,x,x.flag_audience==='both'?{flagged:true,flag_audience:'dev'}:{flagged:false,flag_audience:null})
  async function addUpdate(p:any,text:string|null){
    if(!text)return
    const{data,error}=await supabase.from('project_updates').insert({project_id:p.id,update_text:text}).select().single()
    if(error){alert('Failed to save the update: '+error.message);return}
    if(data)setUpdates(u=>[data,...u])
  }
  async function download(){
    setBusy(true)
    try{
      const{exportAlignmentPptx,alignmentFileName}=await import('./AlignmentDeck')
      const strategy=(ctx.strategies||[]).filter((s:any)=>s.promoted_at).sort((a:any,b:any)=>String(b.promoted_at).localeCompare(String(a.promoted_at)))[0]||null
      await exportAlignmentPptx({model:m,include,strategy,fileName:alignmentFileName(m),
        strategyCtx:{intakeStages,releases,projects,strategyItems:ctx.strategyItems,tracks:ctx.tracks,goals:ctx.goals,deps:ctx.deps,strategyRoles:ctx.strategyRoles,projectRoles:ctx.projectRoles,people:ctx.people,roles:ctx.roles,teams:ctx.teams,keyDates:kd.keyDates,keyDateLinks:kd.links},
        plan:{items,epics,projects,releases,milestones,mTypes,sprints,teams:ctx.teams,workTypeOf:ctx.workTypeOf,epicWorkTypeOf:ctx.epicWorkTypeOf}})
    }catch(e:any){alert('Failed to build the PowerPoint: '+(e?.message||e))}
    setBusy(false)
  }

  const months:string[]=[];for(let i=-2;i<=6;i++)months.push(addMonths(monthKeyOf(new Date()),i))
  if(!months.includes(month))months.unshift(month)
  const th={fontSize:10.5,fontWeight:800,color:C.muted,textAlign:'left' as const,padding:'4px 6px',borderBottom:`1px solid ${C.line}`,whiteSpace:'nowrap' as const}
  const td={fontSize:12,color:C.text,padding:'5px 6px',borderBottom:`1px solid ${C.line}`,verticalAlign:'top' as const}
  const groupRow=(g:string,cols:number)=><tr key={'g'+g}><td colSpan={cols} style={{...td,fontSize:11,fontWeight:800,color:C.gold,paddingTop:10}}>{g}</td></tr>
  const toggle=(id:string)=>setOpen(o=>({...o,[id]:!o[id]}))
  const more=(id:string,n:number,label:string)=>n>0&&<button onClick={()=>toggle(id)} style={{background:'none',border:'none',color:C.gold,fontSize:11.5,fontWeight:700,cursor:'pointer',padding:'6px 0'}}>{open[id]?'▾ Hide':'▸ Show'} {label} ({n})</button>

  // Initiatives table, grouped by status
  // Initiatives table: every field the deck shows can be corrected here
  const ed={background:'none',border:'none',color:'inherit',font:'inherit',padding:0,cursor:'pointer'}
  const initTable=m.initRows.flatMap((r,ix)=>{
    const out:any[]=[],p=r.p,up=(f:any)=>save('project',p,f)
    if(ix===0||m.initRows[ix-1].group!==r.group)out.push(groupRow(r.group,11))
    out.push(<tr key={p.id}>
      <td style={{...td,fontWeight:700,minWidth:200}}>
        <span style={{display:'inline-block',width:8,height:8,borderRadius:2,background:p.color||'#3A4A5E',marginRight:6}}/>{p.name}
        <button onClick={()=>up({planning_state:r.proposed?'planned':'proposed'})} title={r.proposed?'Proposed: click to mark as planned (committed)':'Planned: click to mark as proposed'}
          style={{...ed,fontSize:9.5,fontWeight:800,marginLeft:6,color:r.proposed?'#E8B95A':'#3A4A5E'}}>{r.proposed?'PROPOSED':'planned'}</button>
        <div style={{fontWeight:400}}><InlineText value={p.description||''} width={260} placeholder="One line on what it is" title="Description: shown under the name in the deck" onSave={v=>up({description:v})}>
          {r.desc?<span style={{fontSize:11,color:C.muted}}>{r.desc}</span>:<span style={{fontSize:11,color:'#5B6B7E',fontStyle:'italic'}}>+ description</span>}</InlineText></div>
      </td>
      <td style={td}><JiraChip kind="project" x={p} size={10}/></td>
      <td style={{...td,color:C.muted}}><InlineSelect value={p.team||''} options={[{value:'',label:'—'},...(ctx.teams||[]).map((t:string)=>({value:t,label:t}))]} onChange={v=>up({team:v||null})}>{r.team||'—'}</InlineSelect></td>
      <td style={{...td,color:C.muted}}><InlineSelect value={p.priority||''} options={[{value:'',label:'—'},'P1','P2','P3','P4']} onChange={v=>up({priority:v||null})}>{p.priority||'—'}</InlineSelect></td>
      <td style={{...td,color:stClr(p.status),fontWeight:700,whiteSpace:'nowrap'}}><InlineSelect value={p.status||''} options={INITIATIVE_STATUSES} onChange={v=>v&&up({status:v})}>{p.status||'—'}</InlineSelect></td>
      <td style={{...td,color:RAG[r.rag]||C.muted,fontWeight:800}}><InlineSelect value={p.rag||''} options={[{value:'',label:'—'},'Green','Amber','Red']} onChange={v=>up({rag:v||null})}>{r.rag||'—'}</InlineSelect></td>
      <td style={{...td,color:C.muted,whiteSpace:'nowrap'}}><InlineDate value={p.start_date} empty="start" onSave={v=>up({start_date:v})}/></td>
      <td style={{...td,color:C.muted,whiteSpace:'nowrap'}}>{p.ongoing?'ongoing':<InlineDate value={p.end_date} empty="end" onSave={v=>up({end_date:v})}/>}</td>
      <td style={{...td,color:C.muted,whiteSpace:'nowrap'}}><InlineSelect value={p.release_month||''} options={releaseOptions(releases,p.release_month)} onChange={v=>up({release_month:v||null})}>{r.goLive?fmtMonthKey(r.goLive):'—'}</InlineSelect></td>
      <td style={{...td,color:C.muted}}>{r.progress.n?`${r.progress.done}/${r.progress.n}`:''}</td>
      <td style={{...td,maxWidth:280}}>
        <InlineText value="" width={260} placeholder="This month's update…" title="Add this month's update (also used by Compose email)" onSave={v=>addUpdate(p,v)}>
          {r.update?<span style={{fontSize:11.5,color:'#C8C8D4'}}><span style={{color:C.muted}}>{fmtDate(String(r.update.created_at).slice(0,10))}:</span> {r.update.update_text}</span>
            :<span style={{fontSize:11.5,color:'#5B6B7E',fontStyle:'italic'}}>+ add update</span>}
        </InlineText>
      </td>
    </tr>)
    return out
  })

  // Roadmap grid
  const RM=m.roadMonths
  const pos=(iso:string)=>{const k=iso.slice(0,7),i=RM.indexOf(k);if(i>=0)return(i+(Number(iso.slice(8,10))-1)/31)/RM.length;return k<RM[0]?0:1}

  return(
    <div style={{maxWidth:1180,margin:'0 auto',padding:'22px 20px 40px',overflowY:'auto',height:'100%',boxSizing:'border-box' as const}}>
      <div style={{display:'flex',alignItems:'center',gap:12,flexWrap:'wrap' as const,marginBottom:16}}>
        <div>
          <div style={{fontSize:22,fontWeight:800,color:C.text}}>Stakeholder prep</div>
          <div style={{fontSize:12.5,color:C.muted}}>Review and correct each section (click any value to change it), then download the alignment deck or compose the email.</div><InlineEditStyles/>
        </div>
        <div style={{marginLeft:'auto',display:'flex',alignItems:'center',gap:8}}>
          <span style={{fontSize:11,fontWeight:800,color:C.muted,letterSpacing:0.6}}>MONTH</span>
          <select value={month} onChange={e=>setMonth(e.target.value)} style={{...sel,fontSize:12.5,padding:'6px 8px'}}>
            {months.map(k=><option key={k} value={k} disabled={!!releaseOf(releases,k)?.no_release&&k!==month}>{fmtMonthKey(k)} · {releaseText(releases,k)}</option>)}
          </select>
          <button onClick={download} disabled={busy} style={{background:C.gold,border:'none',borderRadius:6,color:C.deep,fontSize:12,fontWeight:800,padding:'8px 14px',cursor:'pointer',opacity:busy?0.6:1}}>{busy?'Building…':`⬇ ${fmtMonthKey(month).split(' ')[0]} alignment deck`}</button>
          <button onClick={onCompose} style={{background:'none',border:`1px solid ${C.gold}`,borderRadius:6,color:C.gold,fontSize:12,fontWeight:700,padding:'7px 12px',cursor:'pointer'}}>✉ Compose email</button>
        </div>
      </div>

      <Sec include={include} setInclude={setInclude} k="initiatives">
        <div style={{display:'flex',gap:10,flexWrap:'wrap' as const,marginBottom:12}}>
          <Stat label="Active initiatives" val={m.initSummary.active}/><Stat label="Red" val={m.initSummary.red} color={RAG.Red}/><Stat label="Amber" val={m.initSummary.amber} color={RAG.Amber}/>
          <Stat label="Green" val={m.initSummary.green} color={RAG.Green}/><Stat label="Proposed" val={m.initSummary.proposed} color="#E8B95A"/><Stat label={`Done in FY${String(m.fy).slice(-2)}`} val={m.initSummary.doneFy} color="#2ECC71"/>
        </div>
        <div style={{overflowX:'auto'}}><table style={{width:'100%',borderCollapse:'collapse'}}><thead><tr>{['Initiative','Jira','Team','Pri','Status','RAG','Start','End','Go-live','Stories done','Latest update'].map(h=><th key={h} style={th}>{h}</th>)}</tr></thead><tbody>{initTable}</tbody></table></div>
      </Sec>

      <Sec include={include} setInclude={setInclude} k="release" title={`${R.label} review`}>
        {R.blocked?<div style={{fontSize:13,color:C.muted,fontStyle:'italic'}}>There's no release this month. Pick another month above.</div>:<>
        <div style={{fontSize:12.5,color:C.muted,marginBottom:10}}>{R.date?<>Goes out <b style={{color:C.text}}>{fmtDate(R.date)}</b></>:'Release date not set'}{R.lock&&<> · scope lock <b style={{color:R.lockPassed?'#E74C3C':C.text}}>{fmtDate(R.lock)}{R.lockPassed?' (passed)':''}</b></>}{R.progress?.days!=null&&<> · {R.progress.days<0?`${-R.progress.days} days ago`:`${R.progress.days} days to go`}</>}</div>
        <div style={{display:'flex',gap:10,flexWrap:'wrap' as const,marginBottom:10}}>
          <Stat label="In the release" val={R.counts.total}/><Stat label="Done (incl. ready to release)" val={R.counts.deployed+R.counts.ready} color="#2ECC71"/>
          <Stat label="In progress" val={R.counts.fly} color="#5DADE2"/><Stat label="Not started" val={R.counts.notStarted} color={C.muted}/><Stat label="Initiatives going live" val={R.counts.goLives} color={C.gold}/>
        </div>
        {R.progress&&<div style={{height:8,background:C.deep,borderRadius:4,overflow:'hidden',display:'flex',marginBottom:12}} title={`${R.progress.pct}% done`}>
          <div style={{width:`${R.progress.done/R.progress.n*100}%`,background:'#27AE60'}}/><div style={{width:`${R.progress.fly/R.progress.n*100}%`,background:'#5DADE2'}}/>
        </div>}
        <div style={{display:'grid',gridTemplateColumns:'repeat(3,minmax(0,1fr))',gap:10}}>
          <Box title="Going live" n={R.goLives.length} empty="No initiative goes live in this release.">{R.goLives.map((p:any)=>line(<><b>◈ {p.name}</b> <span style={{color:C.muted}}>· {p.status}</span></>,undefined,p.id))}</Box>
          <Box title="By initiative" n={R.byInit.length} empty="Nothing tagged to this release yet.">{R.byInit.map(g=>line(<>{g.home} <span style={{color:g.done===g.rows.length?'#2ECC71':C.muted}}>· {g.done}/{g.rows.length} done</span></>,undefined,g.home))}</Box>
          <Box title={`Milestones in ${fmtMonthKey(month).split(' ')[0]}`} n={R.milestones.length} empty="No milestones this month.">{R.milestones.map(x=>line(<><span style={{color:C.muted}}>{fmtDate(x.date)}</span> {x.name}{x.init&&<span style={{color:C.muted}}> · {x.init}</span>}{x.done&&' ✓'}</>,undefined,x.m.id))}</Box>
          <Box title={R.lockPassed?'Not done at scope lock':'Not done yet'} n={R.notReady.length} empty="Everything is done.">{R.notReady.map(r=>line(<>{r.key&&<span style={{color:C.muted}}>{r.key} </span>}{r.name} <span style={{color:stClr(r.status)}}>· {r.status}</span></>,undefined,r.x.id))}</Box>
          <Box title="P1 / P2 waiting for a release" n={R.p12Waiting.length} empty="No P1/P2 work is waiting.">{R.p12Waiting.map(r=>line(<><b style={{color:r.priority==='P1'?'#E74C3C':'#E8B95A'}}>{r.priority}</b> {r.key&&<span style={{color:C.muted}}>{r.key} </span>}{r.name}</>,undefined,r.x.id))}</Box>
          <Box title={`Top of the backlog · ${R.uncommittedCount} uncommitted`} n={R.topBacklog.length} empty="Nothing uncommitted.">{R.topBacklog.map((r,i)=>line(<><span style={{color:C.muted}}>{i+1}.</span> {r.key&&<span style={{color:C.muted}}>{r.key} </span>}{r.name}{r.priority&&<span style={{color:C.muted}}> · {r.priority}</span>}</>,undefined,r.x.id))}</Box>
        </div>
        {more('rel',R.rows.length,"everything in the release")}
        {open.rel&&<table style={{width:'100%',borderCollapse:'collapse'}}><thead><tr>{['Kind','Jira','Name','Epic','Team','Pri','Status'].map(h=><th key={h} style={th}>{h}</th>)}</tr></thead>
          <tbody>{R.byInit.flatMap(g=>[groupRow(`${g.home} · ${g.done}/${g.rows.length} done`,7),...g.rows.map(r=><tr key={r.x.id}>
            <td style={{...td,color:C.muted}}>{r.kind}</td><td style={td}><JiraChip kind={r.kind==='Epic'?'epic':'item'} x={r.x} size={10}/></td><td style={td}>{r.name}</td>
            <td style={{...td,color:C.muted}}>{r.epic}</td><td style={{...td,color:C.muted}}>{r.team}</td><td style={{...td,color:C.muted}}>{r.priority}</td><td style={{...td,color:stClr(r.status),fontWeight:700}}>{r.status}</td></tr>)])}</tbody></table>}
        </>}
      </Sec>

      <Sec include={include} setInclude={setInclude} k="roadmap">
        <div style={{display:'grid',gridTemplateColumns:`240px repeat(${RM.length},1fr)`,fontSize:11}}>
          <div/>{m.roadQuarters.map(q=><div key={q.label} style={{gridColumn:'span 3',textAlign:'center',fontWeight:800,color:C.text,background:'#1E3048',padding:'3px 0',borderLeft:`1px solid ${C.card}`}}>{q.label}</div>)}
          <div/>{RM.map(k=><div key={k} style={{textAlign:'center',color:k===month?C.gold:C.muted,fontWeight:k===month?800:600,padding:'3px 0'}}>{fmtMonthKey(k).slice(0,3)}</div>)}
        </div>
        {m.roadmap.map(r=>{const p=r.p,a=pos(p.start_date),b=p.ongoing?1:Math.min(1,pos(p.end_date)+1/31/RM.length)
          return <div key={p.id} style={{display:'grid',gridTemplateColumns:'240px 1fr',alignItems:'center',borderTop:`1px solid ${C.line}`,minHeight:26}}>
            <div style={{fontSize:12,color:C.text,fontWeight:600,whiteSpace:'nowrap',overflow:'hidden',textOverflow:'ellipsis',paddingRight:8}} title={p.name}>{p.name} <span style={{fontSize:10.5,color:r.proposed?'#E8B95A':C.muted,fontWeight:700}}>{r.team}{r.proposed?' · PROPOSED':''}</span></div>
            <div style={{position:'relative',height:26}}>
              <div style={{position:'absolute',top:0,bottom:0,left:`${RM.indexOf(month)/RM.length*100}%`,width:`${100/RM.length}%`,background:'rgba(200,151,58,0.08)'}}/>
              <div title={`${r.status} · ${r.timeline}`} style={{position:'absolute',top:5,height:16,left:`${a*100}%`,width:`${Math.max(1,(b-a)*100)}%`,borderRadius:4,
                background:r.closed?'#5B6B7E':r.proposed?'#F2C6A0':(p.color||'#2E5E8C'),border:r.rag==='Red'||r.rag==='Amber'?`2px solid ${RAG[r.rag]}`:'none',boxSizing:'border-box' as const,
                fontSize:10,fontWeight:700,color:r.proposed?'#6E3B0E':'#fff',paddingLeft:5,overflow:'hidden',whiteSpace:'nowrap',lineHeight:'16px'}}>{r.status}{r.goLive?` · go-live ${fmtMonthKey(r.goLive).slice(0,3)}`:''}</div>
            </div></div>})}
        {!m.roadmap.length&&<div style={{fontSize:12,color:C.muted,fontStyle:'italic',padding:'6px 0'}}>No dated initiatives in these quarters.</div>}
                <div style={{fontSize:11,color:C.muted,marginTop:8}}>The deck keeps it to initiatives: one timeline, with go-lives, proposed work and health.</div>
        {m.undated.length>0&&<div style={{fontSize:11.5,color:C.muted,marginTop:8}}>{m.undated.length} active initiative{m.undated.length!==1?'s have no dates and aren’t':' has no dates and isn’t'} shown: {m.undated.map(r=>r.p.name).join(', ')}</div>}
      </Sec>

      <Sec include={include} setInclude={setInclude} k="backlog">
        {!m.backlog.length?<div style={{fontSize:12,color:C.muted,fontStyle:'italic'}}>Every active initiative is on the roadmap.</div>:
        <table style={{width:'100%',borderCollapse:'collapse'}}><thead><tr>{['Initiative','Team','Priority','Intake stage','Status','Pencilled in'].map(h=><th key={h} style={th}>{h}</th>)}</tr></thead><tbody>
          {m.backlog.map(r=><tr key={r.p.id}>
            <td style={{...td,fontWeight:700}}>{r.p.name}{r.proposed&&<span style={{fontSize:9.5,fontWeight:800,color:'#E8B95A',marginLeft:6}}>PROPOSED</span>}{r.desc&&<div style={{fontSize:11,fontWeight:400,color:C.muted}}>{r.desc}</div>}</td>
            <td style={{...td,color:C.muted}}>{r.team}</td><td style={{...td,fontWeight:800,color:r.priority==='P1'?'#E74C3C':r.priority==='P2'?'#E8B95A':C.muted}}>{r.priority||'—'}</td>
            <td style={{...td,color:C.muted}}>{r.stage||'—'}</td><td style={{...td,color:C.muted}}>{r.status}</td><td style={{...td,color:r.planned?C.text:C.muted}}>{r.planned||'Not yet'}</td>
          </tr>)}</tbody></table>}
      </Sec>

      <Sec include={include} setInclude={setInclude} k="schedule" title={`${m.quarter.label} release schedule`}>
        <div style={{display:'grid',gridTemplateColumns:'repeat(3,minmax(0,1fr))',gap:10}}>
          {m.quarter.months.map(x=><div key={x.k} style={{background:C.deep,border:`1px solid ${x.k===month?C.gold:C.line}`,borderRadius:8,padding:'10px 12px'}}>
            <div style={{fontSize:13.5,fontWeight:800,color:C.text}}>{x.label}</div>
            <div style={{fontSize:11.5,color:C.muted,marginBottom:6}}>{x.blocked?'No release':x.date?`Release ${fmtDate(x.date)}${x.lock?` · lock ${fmtDate(x.lock)}`:''}`:'Date not set'}</div>
            {!x.blocked&&<>
              <div style={{fontSize:12,color:C.text,marginBottom:4}}>{x.epics.length} epic{x.epics.length!==1?'s':''} · {x.items.length} item{x.items.length!==1?'s':''}{x.progress&&<span style={{color:x.progress.risk==='red'?'#E74C3C':x.progress.risk==='amber'?'#E8B95A':x.progress.pct===100?'#2ECC71':C.muted,fontWeight:800}}> · {x.progress.pct}% done</span>}</div>
              {x.goLiveNames.map((n:string)=>line(<b>◈ {n}</b>,C.gold,n))}
              {x.epicNames.slice(0,6).map((n:string,i:number)=>line(`◆ ${n}`,'#E59866',i))}
              {x.epicNames.length>6&&line(`+ ${x.epicNames.length-6} more epics`,C.muted)}
              {x.milestones.map(z=>line(`◇ ${fmtDate(z.date)} ${z.name}`,'#B07CE0',z.m.id))}
            </>}
          </div>)}
        </div>
        <div style={{fontSize:11,color:C.muted,marginTop:8}}>The deck shows each month at feature level: go-lives, epics and milestones.</div>
      </Sec>

      <Sec include={include} setInclude={setInclude} k="decisions">
        {!(m.decisions.initiatives.length+m.decisions.items.length)?<div style={{fontSize:12,color:C.muted,fontStyle:'italic'}}>Nothing is flagged for stakeholders. Use 🚩 on any item or initiative (cycle to S or DS) to add it here.</div>:
        <table style={{width:'100%',borderCollapse:'collapse'}}><thead><tr>{['Kind','Jira','Name','Initiative / team','Status','For discussion',''].map(h=><th key={h} style={th}>{h}</th>)}</tr></thead><tbody>
          {[...m.decisions.initiatives.map(r=>({...r,k:'project',field:'flag_notes',sub:[r.team,r.rag].filter(Boolean).join(' · ')})),...m.decisions.items.map(r=>({...r,k:'item',field:'notes',sub:[r.home,r.team].filter(Boolean).join(' · ')}))].map((r:any)=><tr key={r.k+r.x.id}>
            <td style={{...td,color:C.muted,whiteSpace:'nowrap'}}>{r.kind}{r.priority?` ${r.priority}`:''}</td><td style={td}><JiraChip kind={r.k==='project'?'project':'item'} x={r.x} size={10}/></td>
            <td style={{...td,fontWeight:700}}>{r.name}</td><td style={{...td,color:C.muted}}>{r.sub}</td><td style={{...td,color:stClr(r.status)}}>{r.status}</td>
            <td style={{...td,maxWidth:360}}><InlineText value={r.notes} width={340} placeholder="What do you need from stakeholders?" onSave={v=>save(r.k,r.x,{[r.field]:v})}>
              {r.notes?<span style={{fontSize:11.5,color:'#C8C8D4',whiteSpace:'pre-wrap'}}>{r.notes}</span>:<span style={{fontSize:11.5,color:'#5B6B7E',fontStyle:'italic'}}>+ add the ask</span>}</InlineText></td>
            <td style={td}><button onClick={()=>unflag(r.k,r.x)} title="Remove from stakeholder discussion" style={{background:'none',border:`1px solid ${C.line}`,borderRadius:5,color:C.muted,fontSize:10.5,padding:'2px 7px',cursor:'pointer'}}>Unflag</button></td>
          </tr>)}</tbody></table>}
      </Sec>

      <Sec include={include} setInclude={setInclude} k="milestones">
        <div style={{display:'grid',gridTemplateColumns:'repeat(3,minmax(0,1fr))',gap:10}}>
          {([['Last month',m.milestones.past],[`This month: ${m.monthLabel}`,m.milestones.thisMonth],['Coming up',m.milestones.ahead]] as [string,any[]][]).map(([t,list])=>
            <Box key={t} title={t} n={list.length} empty="None.">{list.map(x=>line(<><span style={{color:C.muted}}>{fmtDate(x.date)}</span> <span style={{color:x.color}}>◆</span> {x.name}{x.init&&<span style={{color:C.muted}}> · {x.init}</span>}{x.done&&<span style={{color:'#2ECC71'}}> ✓</span>}</>,undefined,x.m.id))}</Box>)}
        </div>
      </Sec>

      <Sec include={include} setInclude={setInclude} k="intake">
        <div style={{display:'flex',gap:10,flexWrap:'wrap' as const,marginBottom:12}}>
          <Stat label="In intake" val={m.intake.rows.length}/><Stat label="Not placed yet" val={m.intake.unplaced} color={m.intake.unplaced?'#E74C3C':'#2ECC71'}/>
          <Stat label="Uncommitted backlog" val={m.intake.backlogOpen} color={C.muted}/><Stat label="P1 / P2 in that backlog" val={m.intake.backlogP12} color="#E8B95A"/>
        </div>
        {!m.intake.rows.length?<div style={{fontSize:12,color:C.muted,fontStyle:'italic'}}>No new ideas in intake right now.</div>:
        <table style={{width:'100%',borderCollapse:'collapse'}}><thead><tr>{['Kind','Jira','Name','Team','Pri','Initiative','Quarter','Release','Where it sits'].map(h=><th key={h} style={th}>{h}</th>)}</tr></thead><tbody>
          {m.intake.stages.flatMap(st=>[groupRow(st,9),...m.intake.rows.filter(r=>r.stage===st).map(r=><tr key={r.kind+r.x.id}>
            <td style={{...td,color:C.muted}}>{r.label}</td><td style={td}><JiraChip kind={r.kind as any} x={r.x} size={10}/></td><td style={{...td,fontWeight:700}}>{r.name}</td>
            <td style={{...td,color:C.muted}}>{r.team}</td><td style={{...td,color:C.muted}}>{r.priority}</td><td style={{...td,color:C.muted}}>{r.home}</td>
            <td style={td}>{r.kind==='item'&&!r.x.plan_quarter&&r.place.quarter?<span style={{fontSize:11,color:C.muted}}>{r.place.quarter.replace('-',' ')} (epic)</span>:<QuarterSelect value={r.x.plan_quarter} onChange={(v:any)=>save(r.kind,r.x,{plan_quarter:v})} style={sel}/>}</td>
            <td style={td}><ReleaseSelect value={r.x.release_month} releases={releases} onChange={(v:any)=>placeRelease(r.kind,r.x,v)} style={sel}/></td>
            <td style={{...td,color:r.place.placed?C.text:'#E74C3C',fontWeight:r.place.placed?400:700,fontSize:11.5}}>{r.place.text}</td>
          </tr>)])}</tbody></table>}
      </Sec>
    </div>
  )
}
