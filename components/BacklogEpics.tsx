'use client'
import { TEAM_NAMES } from './Teams'
import { BACKLOG_COLS, inColumnOrder } from './BacklogColumns'
import { TagEditor } from './Tags'
import { CLOSED_STATUSES, STATUS_COLOR, EPIC_STATUSES, toEpicStatus, toStoryStatus, countsAsDone } from './WorkTypes'
import { useState } from 'react'
import { supabase } from '../lib/supabase'
import { ReleaseSelect, QuarterSelect, releaseText, fmtMonthKey, releaseOptions, releaseEndFields } from './Releases'
import { InlineSelect, InlineText, InlineDate } from './InlineEdit'
import { WORK_TYPE_KEYS, WT_LABEL, WorkTag, isWorkType, workTypeOfProject } from './WorkTypes'
import { ReadinessPips } from './Readiness'
import { IntakeBubble } from './Intake'
import { JiraChip } from './JiraLink'

// Epics in the Backlog: an epic row that sits in the same table as stories (styled apart),
// the epic side panel, and converting a story into an epic or an epic back into a story.

const ITEM_TERMINAL=CLOSED_STATUSES
const EPIC='#E07B2A'
const PRIORITY_BG:any={P1:'#C00000',P2:'#D4820A',P3:'#2E86AB'}
const STATUS_CLR:any={...STATUS_COLOR,'New':'#5DADE2','In Progress':'#27AE60','Blocked':'#E74C3C','Done':'#16A085','Testing':'#C8973A','Ready':'#8E44AD','To Do':'#5DADE2','Waiting':'#E8B95A'}
const TD={padding:'8px 12px',borderBottom:'1px solid #243447',fontSize:12,verticalAlign:'middle' as const}
const LABEL={fontSize:11,color:'#7A8FA6',marginBottom:4,letterSpacing:0.5}
const INPUT={width:'100%',boxSizing:'border-box' as const,background:'#1E3048',color:'#F4F6F8',border:'1px solid #243447',borderRadius:6,padding:'7px 10px',fontSize:13}

export const epicProject=(epic:any,projects:any[])=>epic?.project_id?projects.find((p:any)=>p.id===epic.project_id)||null:null
export function epicWorkType(epic:any,projects:any[]){
  if(isWorkType(epic.work_type))return epic.work_type
  const pr=epicProject(epic,projects)
  return pr?workTypeOfProject(pr):'new'
}
// Stories that belong to an epic: same project as the epic (an epic with no project takes any)
export function epicStories(epic:any,items:any[],projects:any[]){
  const pr=epicProject(epic,projects)
  return items.filter((i:any)=>i.epic_id===epic.id&&(!pr||i.parent_project===pr.name))
}

// One table row for an epic. Cells line up with the Backlog columns:
// drag · ID · Item Name · Project · Epic · Work · Priority · Rank · Swimlane · Status · Team · Effort ·
// Request Type · (Region … Owner: 9) · Start · End · ⚠ · 🚩 · custom columns
// Saving an epic, shared by the row's inline editors and the side panel
export async function updateEpic(epicId:any,fields:any,setEpics:any){
  setEpics((prev:any[])=>prev.map((e:any)=>e.id===epicId?{...e,...fields}:e))
  const{error}=await supabase.from('epics').update(fields).eq('id',epicId)
  if(error)alert('Failed to save epic: '+error.message)
}
// Moving an epic to another initiative: stories outside it can't stay in the epic
export async function setEpicProject(epic:any,projectId:string|null,{projects,items,setItems,setEpics}:any){
  const next=projects.find((p:any)=>p.id===projectId)
  await updateEpic(epic.id,{project_id:projectId||null},setEpics)
  const leaving=next?items.filter((i:any)=>i.epic_id===epic.id&&i.parent_project!==next.name):[]
  if(leaving.length){
    const ids=leaving.map((i:any)=>i.id)
    setItems((prev:any[])=>prev.map((i:any)=>ids.includes(i.id)?{...i,epic_id:null}:i))
    const{error}=await supabase.from('items').update({epic_id:null}).in('id',ids)
    if(error)alert('Failed to update stories: '+error.message)
  }
}

// opts: {swimlanes, requestTypes, regions, vendors}; rank: drag an epic onto another, or type a position
// An epic ships when its last story ships, so its release is its final stage: changing it
// moves the open stories going out with it (no release of their own, or the epic's), and the
// database keeps the epic in step with its latest story.
export async function setEpicRelease(epic:any,month:string|null,{items,setItems,setEpics,releases=[]}:any){
  if((epic.release_month||null)===month)return
  const sts=(items as any[]).filter((i:any)=>i.epic_id===epic.id&&!ITEM_TERMINAL.includes(i.status)&&(!i.release_month||i.release_month===epic.release_month))
  // Done when the new release goes out: its end moves to the release date (see releaseEndFields)
  const ef={release_month:month,...releaseEndFields(releases,epic,month)}
  setEpics((prev:any[])=>prev.map((e:any)=>e.id===epic.id?{...e,...ef}:e))
  const{error}=await supabase.from('epics').update(ef).eq('id',epic.id)
  if(error){alert('Failed to save the release: '+error.message);return}
  if(sts.length){
    // Each story's end may move differently, so save the ones whose dates change on their own
    const sf=new Map(sts.map((z:any)=>[z.id,{release_month:month,...releaseEndFields(releases,{...z,release_month:z.release_month||epic.release_month},month)}]))
    setItems((prev:any[])=>prev.map((i:any)=>sf.has(i.id)?{...i,...sf.get(i.id)}:i))
    const plain=sts.filter((z:any)=>Object.keys(sf.get(z.id)!).length===1).map((z:any)=>z.id)
    const{error:e2}=plain.length?await supabase.from('items').update({release_month:month}).in('id',plain):{error:null}
    if(e2)alert('Failed to move its stories: '+e2.message)
    for(const z of sts.filter((z:any)=>!plain.includes(z.id))){
      const{error:e3}=await supabase.from('items').update(sf.get(z.id)!).eq('id',z.id)
      if(e3){alert('Failed to move its stories: '+e3.message);break}
    }
  }
  // The epic follows its latest story (mirrors the database rule)
  const rels=(items as any[]).filter((i:any)=>i.epic_id===epic.id&&!['Killed','Will Not Implement',"Won't Do"].includes(i.status))
    .map((i:any)=>sts.some((z:any)=>z.id===i.id)?month:i.release_month).filter(Boolean).sort()
  if(rels.length&&rels[rels.length-1]!==month)setEpics((prev:any[])=>prev.map((e:any)=>e.id===epic.id?{...e,release_month:rels[rels.length-1]}:e))
}

export function EpicRow({colOrder=BACKLOG_COLS.map(c=>c[0]),tagProps={},epic,projects,items,isSel,onSelect,ccCount=0,releases=[],setItems,setEpics,statusOpts=[],opts={},onRank,onDragEpic,onDropEpic,onOverEpic,dragOver=false}:any){
  const upd=(f:any)=>updateEpic(epic.id,f,setEpics)
  const blank=(list:string[])=>[{value:'',label:'—'},...list.map(o=>({value:o,label:o}))]
  const pr=epicProject(epic,projects)
  const its=epicStories(epic,items,projects)
  const done=its.filter((i:any)=>countsAsDone(i.status)).length // done or ready to release
  const pct=its.length?Math.round(done/its.length*100):0
  const wt=epicWorkType(epic,projects)
  const dim={...TD,fontSize:11,color:'#3A4A5E'}
  return(
    <tr onClick={onSelect} draggable={!!onDragEpic} onDragStart={e=>{onDragEpic?.(epic);e.dataTransfer.effectAllowed='move'}}
      onDragOver={e=>{if(onDropEpic){e.preventDefault();onOverEpic?.(epic)}}} onDrop={e=>{if(onDropEpic){e.preventDefault();onDropEpic(epic)}}}
      style={{background:isSel?'#2A2418':'rgba(224,123,42,0.07)',cursor:'pointer',borderLeft:`3px solid ${EPIC}`,borderTop:dragOver?'2px solid #C8973A':undefined}}>
      <td style={{...TD,textAlign:'center' as const,color:EPIC,cursor:onDragEpic?'grab':'pointer'}} title={onDragEpic?'Drag onto another epic to rank it there':undefined}>{onDragEpic&&<span style={{color:'#3A4A5E',marginRight:3}}>⠿</span>}◆</td>
      {inColumnOrder(colOrder,{
        tags:<td style={{...TD,maxWidth:180}}><TagEditor value={epic.tags||[]} onChange={v=>upd({tags:v})} {...tagProps}/></td>,
        item_id:<td style={{...TD,fontSize:9,fontWeight:800,color:EPIC,letterSpacing:1}}>EPIC</td>,
        name:<td style={{...TD,minWidth:240}}>
        <div style={{fontSize:12.5,fontWeight:800,color:'#F4F6F8',lineHeight:1.35}}><InlineText value={epic.name} width={230} onSave={v=>v&&upd({name:v})}>{epic.name}</InlineText></div>
        <div style={{display:'flex',alignItems:'center',gap:5,marginTop:3}}>
          {setEpics&&<IntakeBubble kind="epic" x={epic} size={12} apply={(f:any)=>setEpics((p:any[])=>p.map(r=>r.id===epic.id?{...r,...f}:r))}/>}{setEpics&&<ReadinessPips kind="epic" x={epic} apply={(f:any)=>setEpics((p:any[])=>p.map(r=>r.id===epic.id?{...r,...f}:r))} size={12}/>}{setEpics&&<><JiraChip kind="epic" x={epic} apply={(f:any)=>setEpics((p:any[])=>p.map(r=>r.id===epic.id?{...r,...f}:r))} size={10}/><JiraChip link="jpd" kind="epic" x={epic} apply={(f:any)=>setEpics((p:any[])=>p.map(r=>r.id===epic.id?{...r,...f}:r))} size={10}/></>}</div>
        <div style={{display:'flex',alignItems:'center',gap:6,marginTop:4}}>
          <div style={{width:90,height:4,borderRadius:2,background:'#243447',overflow:'hidden'}}><div style={{width:pct+'%',height:'100%',background:pct===100?'#27AE60':EPIC}}/></div>
          <span title="Done or Ready to Release" style={{fontSize:10,color:'#7A8FA6'}}>{done}/{its.length} stories done</span>
        </div>
      </td>,
        parent_project:<td style={{...TD,fontSize:11,color:pr?'#F4F6F8':'#7A8FA6',minWidth:110}}>
        <InlineSelect value={epic.project_id||''} options={[{value:'',label:'No initiative'},...[...projects].sort((a:any,b:any)=>a.name.localeCompare(b.name)).map((p:any)=>({value:p.id,label:p.name}))]}
          onChange={v=>setEpicProject(epic,v,{projects,items,setItems,setEpics})}>{pr?.name||'—'}</InlineSelect></td>,
        epic:<td style={dim}>—</td>,
        work_type:<td style={TD}><InlineSelect value={epic.work_type||''} title="Work type: automatic follows the initiative"
        options={[{value:'',label:`Automatic (${WT_LABEL[epicWorkType({...epic,work_type:null},projects) as 'new']})`},...WORK_TYPE_KEYS.map(k=>({value:k,label:WT_LABEL[k]}))]} onChange={v=>upd({work_type:v})}><WorkTag wt={wt}/></InlineSelect></td>,
        release_month:<td style={TD}><InlineSelect value={epic.release_month||''} options={releaseOptions(releases,epic.release_month)} onChange={v=>setEpicRelease(epic,v||null,{items,setItems,setEpics,releases})}>{epic.release_month?<span title={`${fmtMonthKey(epic.release_month)} release · ${releaseText(releases,epic.release_month)}`} style={{fontSize:10,fontWeight:700,color:'#5DADE2',border:'1px solid rgba(93,173,226,0.4)',borderRadius:4,padding:'1px 6px',whiteSpace:'nowrap' as const}}>📦 {fmtMonthKey(epic.release_month)}</span>:<span style={{fontSize:11,color:'#3A4A5E'}}>—</span>}</InlineSelect></td>,
        priority:<td style={TD}><InlineSelect value={epic.priority||'P3'} options={['P1','P2','P3','P4']} onChange={v=>v&&upd({priority:v})}><span style={{background:PRIORITY_BG[epic.priority]||'#1E3048',color:PRIORITY_BG[epic.priority]?'#fff':'#7A8FA6',borderRadius:4,padding:'2px 8px',fontSize:10,fontWeight:700}}>{epic.priority||'P3'}</span></InlineSelect></td>,
        committed_priority:<td style={{...TD,textAlign:'center' as const,padding:'0 4px'}} onClick={e=>e.stopPropagation()}>
        {onRank&&<input key={`erk-${epic.id}-${epic.manual_rank}`} type="number" min={1} defaultValue={epic.manual_rank??''} placeholder="—" title="Epic rank: type a position, or drag the epic onto another"
          onKeyDown={e=>{if(e.key==='Enter'){const v=parseInt(e.currentTarget.value,10);if(!isNaN(v))onRank(epic,v);e.currentTarget.blur()}}}
          onBlur={e=>{const v=parseInt(e.target.value,10);if(!isNaN(v)&&v!==epic.manual_rank)onRank(epic,v)}}
          style={{width:44,background:'transparent',border:'1px solid rgba(224,123,42,0.45)',borderRadius:4,color:EPIC,fontWeight:700,fontSize:11,textAlign:'center' as const,padding:'2px 0'}}/>}
      </td>,
        swimlane:<td style={{...TD,fontSize:11,color:'#7A8FA6'}}><InlineSelect value={epic.swimlane||''} options={blank(opts.swimlanes||[])} onChange={v=>upd({swimlane:v})}>{epic.swimlane||'—'}</InlineSelect></td>,
        status:<td style={{...TD,whiteSpace:'nowrap' as const}}><InlineSelect value={epic.status||'Backlog'} options={statusOpts.length?statusOpts:EPIC_STATUSES} onChange={v=>v&&upd({status:v})}><span style={{color:STATUS_CLR[epic.status]||'#7A8FA6',fontSize:11,fontWeight:600}}>{epic.status||'New'}</span></InlineSelect></td>,
        team:<td style={{...TD,fontSize:10,color:'#7A8FA6'}}><InlineSelect value={epic.team||''} options={blank(TEAM_NAMES)} onChange={v=>upd({team:v})}>{epic.team==='Consumer Experience'?'CE':epic.team==='Operational Efficiency'?'OE':'—'}</InlineSelect></td>,
        effort:<td style={{...TD,textAlign:'center' as const,fontSize:11}}><InlineSelect value={epic.effort||''} options={blank(['S','M','L','XL'])} onChange={v=>upd({effort:v})}>{epic.effort||'—'}</InlineSelect></td>,
        request_type:<td style={{...TD,fontSize:11,color:EPIC,fontWeight:700}}><InlineSelect value={epic.request_type||''} options={[{value:'',label:'Epic'},...(opts.requestTypes||[]).map((o:string)=>({value:o,label:o}))]} onChange={v=>upd({request_type:v})}>{epic.request_type?`Epic · ${epic.request_type}`:'Epic'}</InlineSelect></td>,
        region:<td style={{...TD,fontSize:11,color:'#7A8FA6'}}><InlineSelect value={epic.region||''} options={blank(opts.regions||[])} onChange={v=>upd({region:v})}>{epic.region||'—'}</InlineSelect></td>,
        vendor:<td style={{...TD,fontSize:11,color:'#7A8FA6'}}><InlineSelect value={epic.vendor||''} options={blank(opts.vendors||[])} onChange={v=>upd({vendor:v})}>{epic.vendor||'—'}</InlineSelect></td>,
        vendor_delivery_date:<td style={TD}/>,
        wsjf:<td style={TD}/>,
        rice:<td style={TD}/>,
        reach:<td style={TD}/>,
        impact:<td style={TD}/>,
        confidence:<td style={TD}/>,
        owner:<td style={TD}/>,
        start_date:<td style={{...TD,fontSize:11,color:'#7A8FA6'}}><InlineDate value={epic.start_date} onSave={v=>upd({start_date:v})}/></td>,
        end_date:<td style={{...TD,fontSize:11,color:'#7A8FA6'}}><InlineDate value={epic.end_date} onSave={v=>upd({end_date:v})}/></td>
      })}
      <td style={TD}/><td style={TD}/>
      {ccCount>0&&<td colSpan={ccCount} style={TD}/>}
    </tr>
  )
}

// Story → epic: the story's fields carry over and the story row is removed (its assignments
// and CCR links go with it, so the confirm says so).
export async function convertStoryToEpic(item:any,{projects,setItems,setEpics,epics}:any){
  if(!confirm(`Turn "${item.name}" into an epic?\n\nIts name, description, priority, status, dates, effort and team carry over. The story ${item.item_id} is removed, along with any people assigned to it and CCR links.`))return null
  const pr=projects.find((p:any)=>p.name===item.parent_project)
  const{data,error}=await supabase.from('epics').insert({
    name:item.name,description:item.description||null,project_id:pr?.id||null,
    priority:['P1','P2','P3','P4'].includes(item.priority)?item.priority:'P3',status:(item.space||'work')==='home'?(item.status||'To Do'):toEpicStatus(item.status),
    start_date:item.start_date||null,end_date:item.end_date||null,effort:item.effort||null,team:item.team||null,
    work_type:item.work_type||null,space:item.space||'work',sort_order:epics.filter((e:any)=>e.project_id===(pr?.id||null)).length,
  }).select().single()
  if(error||!data){alert('Could not create the epic: '+(error?.message||'no row returned'));return null}
  const{error:delErr}=await supabase.from('items').delete().eq('id',item.id)
  if(delErr)alert('The epic was created, but removing the story failed: '+delErr.message+'\nDelete '+item.item_id+' by hand.')
  setEpics((prev:any[])=>[...prev,data])
  if(!delErr)setItems((prev:any[])=>prev.filter((i:any)=>i.id!==item.id))
  return data
}

// Epic → story: becomes a normal backlog item with a new RTL id; its stories stay in the
// backlog without an epic.
export async function convertEpicToStory(epic:any,{projects,items,setItems,setEpics,nextId}:any){
  const its=items.filter((i:any)=>i.epic_id===epic.id)
  if(!confirm(`Turn the epic "${epic.name}" into a story?${its.length?`\n\nIts ${its.length} stor${its.length!==1?'ies':'y'} stay in the backlog without an epic.`:''}`))return null
  const pr=epicProject(epic,projects)
  const{data,error}=await supabase.from('items').insert({
    item_id:nextId,name:epic.name,description:epic.description||null,parent_project:pr?.name||null,
    priority:epic.priority||'P3',status:(epic.space||'work')==='home'?(epic.status||'To Do'):toStoryStatus(epic.status),start_date:epic.start_date||null,end_date:epic.end_date||null,
    effort:epic.effort||'M',team:epic.team||pr?.team||null,work_type:epic.work_type||null,request_type:'Enhancement',
    swimlane:'POS',region:'',vendor:'',flagged:false,sort_order:items.length,space:epic.space||'work',
  }).select().single()
  if(error||!data){alert('Could not create the story: '+(error?.message||'no row returned'));return null}
  if(its.length){
    const{error:e2}=await supabase.from('items').update({epic_id:null}).eq('epic_id',epic.id)
    if(e2)alert('Could not detach the epic\'s stories: '+e2.message)
  }
  const{error:delErr}=await supabase.from('epics').delete().eq('id',epic.id)
  if(delErr)alert('The story was created, but removing the epic failed: '+delErr.message)
  setItems((prev:any[])=>[...prev.map((i:any)=>i.epic_id===epic.id?{...i,epic_id:null}:i),data])
  if(!delErr)setEpics((prev:any[])=>prev.filter((e:any)=>e.id!==epic.id))
  return data
}

export function EpicPanel({epic,projects,items,setItems,setEpics,statusOpts,priorities,teams,efforts,onClose,onConvert,onDelete,releases=[],opts={}}:any){
  const pr=epicProject(epic,projects)
  const its=epicStories(epic,items,projects)
  const candidates=items.filter((i:any)=>i.epic_id!==epic.id&&!ITEM_TERMINAL.includes(i.status)&&(!pr||!i.parent_project||i.parent_project===pr.name))
    .sort((a:any,b:any)=>(a.item_id||'').localeCompare(b.item_id||''))
  const [name,setName]=useState(epic.name)
  const [desc,setDesc]=useState(epic.description||'')

  const upd=(fields:any)=>updateEpic(epic.id,fields,setEpics)
  const setProject=(projectId:string)=>setEpicProject(epic,projectId,{projects,items,setItems,setEpics})
  async function setStoryEpic(itemId:any,epicId:any){
    // Adding to an epic that has an initiative links the story to that initiative too
    const f:any={epic_id:epicId};if(epicId&&pr)f.parent_project=pr.name
    setItems((prev:any[])=>prev.map((i:any)=>i.id===itemId?{...i,...f}:i))
    const{error}=await supabase.from('items').update(f).eq('id',itemId)
    if(error)alert('Failed to update story: '+error.message)
  }
  const sel=(field:string,opts:string[],blank?:string)=>(
    <select value={epic[field]||''} onChange={e=>upd({[field]:e.target.value||null})} style={{...INPUT,cursor:'pointer'}}>
      {blank!==undefined&&<option value="">{blank}</option>}
      {opts.map(o=><option key={o} value={o}>{o}</option>)}
    </select>
  )
  return(
    <div style={{width:320,borderLeft:'1px solid #243447',background:'#162436',overflowY:'auto',flexShrink:0,display:'flex',flexDirection:'column'}}>
      <div style={{padding:'14px 16px',borderBottom:'1px solid #243447',borderTop:`3px solid ${EPIC}`,display:'flex',alignItems:'center',gap:8}}>
        <div style={{flex:1}}>
          <div style={{fontSize:10,color:EPIC,fontWeight:800,letterSpacing:1,display:'flex',alignItems:'center',gap:8}}>◆ EPIC
            <JiraChip kind="epic" x={epic} add size={10} apply={(f:any)=>setEpics((p:any[])=>p.map((r:any)=>r.id===epic.id?{...r,...f}:r))}/><JiraChip link="jpd" kind="epic" x={epic} add size={10} apply={(f:any)=>setEpics((p:any[])=>p.map((r:any)=>r.id===epic.id?{...r,...f}:r))}/>
            <IntakeBubble kind="epic" x={epic} size={11} apply={(f:any)=>setEpics((p:any[])=>p.map((r:any)=>r.id===epic.id?{...r,...f}:r))}/></div>
          <div style={{fontSize:13,fontWeight:700,color:'#F4F6F8',marginTop:2,lineHeight:1.3}}>{epic.name}</div>
        </div>
        <button onClick={onClose} style={{background:'none',border:'none',cursor:'pointer',fontSize:20,color:'#7A8FA6'}}>×</button>
      </div>
      <div style={{padding:16,display:'flex',flexDirection:'column',gap:14}}>
        <div><div style={LABEL}>EPIC NAME</div>
          <input value={name} onChange={e=>setName(e.target.value)} onBlur={()=>name.trim()&&name!==epic.name&&upd({name:name.trim()})} style={INPUT}/></div>
        <div><div style={LABEL}>TAGS</div>
          <TagEditor value={epic.tags||[]} onChange={v=>upd({tags:v})} size={11} max={20} placeholder="+ Add a tag"/></div>
        <div><div style={LABEL}>DESCRIPTION</div>
          <textarea value={desc} rows={3} onChange={e=>setDesc(e.target.value)} onBlur={()=>desc!==(epic.description||'')&&upd({description:desc||null})} style={{...INPUT,resize:'vertical' as const,fontFamily:'inherit'}}/></div>
        <div><div style={LABEL}>INITIATIVE</div>
          <select value={epic.project_id||''} onChange={e=>setProject(e.target.value)} style={{...INPUT,cursor:'pointer'}}>
            <option value="">No initiative yet</option>
            {[...projects].sort((a:any,b:any)=>a.name.localeCompare(b.name)).map((p:any)=><option key={p.id} value={p.id}>{p.name}</option>)}
          </select></div>
        <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:10}}>
          <div><div style={LABEL}>PRIORITY</div>{sel('priority',priorities)}</div>
          <div><div style={LABEL}>STATUS</div>{sel('status',statusOpts)}</div>
          <div><div style={LABEL}>TEAM</div>{sel('team',teams,'—')}</div>
          <div><div style={LABEL}>EFFORT</div>{sel('effort',efforts,'—')}</div>
          <div><div style={LABEL}>SWIMLANE</div>{sel('swimlane',opts.swimlanes||[],'—')}</div>
          <div><div style={LABEL}>REQUEST TYPE</div>{sel('request_type',opts.requestTypes||[],'—')}</div>
          <div><div style={LABEL}>REGION</div>{sel('region',opts.regions||[],'—')}</div>
          <div><div style={LABEL}>VENDOR</div>{sel('vendor',opts.vendors||[],'—')}</div>
        </div>
        <div style={{display:'flex',gap:8}}>
          <div style={{flex:1}}><div style={LABEL}>QUARTER</div>
            <QuarterSelect value={epic.plan_quarter} onChange={(v:any)=>upd({plan_quarter:v})} style={{...INPUT,cursor:'pointer'}}/></div>
          <div style={{flex:1}}><div style={LABEL}>RELEASE</div>
            <ReleaseSelect value={epic.release_month} releases={releases} onChange={(v:any)=>setEpicRelease(epic,v||null,{items,setItems,setEpics,releases})} style={{...INPUT,cursor:'pointer'}}/></div>
        </div>
        <div><div style={LABEL}>WORK TYPE</div>
          <select value={epic.work_type||''} onChange={e=>upd({work_type:e.target.value||null})} style={{...INPUT,cursor:'pointer'}}>
            <option value="">Automatic: {WT_LABEL[epicWorkType({...epic,work_type:null},projects) as 'new']}{pr?' (from initiative)':''}</option>
            <option value="new">New</option>
            <option value="sustain">Sustain (tech debt, stabilization & enhancements)</option>
            <option value="saas">SaaS deliverable</option>
          </select></div>
        <div><div style={LABEL}>DATES (SHOWN ON THE STRATEGY ROADMAP)</div>
          <div style={{display:'flex',gap:6}}>
            <input type="date" value={epic.start_date||''} onChange={e=>upd({start_date:e.target.value||null})} style={INPUT}/>
            <input type="date" value={epic.end_date||''} onChange={e=>upd({end_date:e.target.value||null})} style={INPUT}/>
          </div>
          {!epic.start_date&&<div style={{fontSize:10,color:'#7A8FA6',marginTop:4}}>No dates: the roadmap uses the span of its stories&apos; dates.</div>}
        </div>
        <div>
          <div style={LABEL}>STORIES ({its.length})</div>
          {its.length===0&&<div style={{fontSize:11,color:'#3A4A5E',fontStyle:'italic'}}>No stories yet</div>}
          {its.map((i:any)=>(
            <div key={i.id} style={{display:'flex',alignItems:'center',gap:6,fontSize:11,padding:'3px 0'}}>
              <span style={{fontFamily:'monospace',fontSize:10,color:'#7A8FA6'}}>{i.item_id}</span>
              <span style={{flex:1,color:ITEM_TERMINAL.includes(i.status)?'#7A8FA6':'#C8C8D4',textDecoration:ITEM_TERMINAL.includes(i.status)?'line-through':'none',overflow:'hidden',whiteSpace:'nowrap',textOverflow:'ellipsis'}}>{i.name}</span>
              <button onClick={()=>setStoryEpic(i.id,null)} title="Remove from epic" style={{background:'none',border:'none',color:'#7A8FA6',cursor:'pointer',fontSize:11}}>✕</button>
            </div>
          ))}
          {candidates.length>0&&<select value="" onChange={e=>e.target.value&&setStoryEpic(e.target.value,epic.id)} style={{...INPUT,marginTop:6,fontSize:11,color:'#7A8FA6',borderStyle:'dashed'}}>
            <option value="">+ Add a story to this epic…</option>
            {candidates.map((i:any)=><option key={i.id} value={i.id}>{i.item_id} · {i.name}</option>)}
          </select>}
        </div>
        <div style={{display:'flex',flexDirection:'column',gap:6,borderTop:'1px solid #243447',paddingTop:14}}>
          <button onClick={onConvert} style={{background:'none',border:'1px solid #3A4A5E',borderRadius:6,color:'#C8C8D4',fontSize:12,padding:'7px 0',cursor:'pointer'}}>↓ Convert to a story</button>
          <button onClick={onDelete} style={{background:'none',border:'1px solid #5C2B2B',borderRadius:6,color:'#E74C3C',fontSize:12,padding:'7px 0',cursor:'pointer'}}>Delete epic</button>
        </div>
      </div>
    </div>
  )
}
