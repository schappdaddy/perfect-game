'use client'
import { useState, useEffect, useCallback } from 'react'
import { supabase } from '../lib/supabase'

// ── Key dates ────────────────────────────────────────────────────────────────
// Company-level milestones that aren't part of one project (a flagship store opening, a
// trade show). They're shared: every strategy and the main Roadmap draw them as a line
// down the timeline with a flag in the header. Within a strategy, initiatives can be
// linked to a key date ("drives toward"); the strategy then checks they finish in time.

export type KeyDate={id:string,name:string,date:string,color:string,note?:string|null}
export type KeyDateLink={id:string,key_date_id:string,project_id:string,strategy_id:string|null}

export const KEY_DATE_COLOR='#B07CE0'
export const KEY_DATE_COLORS=['#B07CE0','#E84393','#1ABC9C','#5DADE2','#F1C40F','#E07B2A','#27AE60','#E74C3C']

const MONTHS=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec']
export const fmtKeyDate=(iso:string)=>{const[y,m,d]=iso.split('-').map(Number);return `${MONTHS[m-1]} ${d}, ${y}`}
const byDate=(a:KeyDate,b:KeyDate)=>a.date.localeCompare(b.date)||a.name.localeCompare(b.name)

export function useKeyDates(){
  const [keyDates,setKeyDates]=useState<KeyDate[]>([])
  const [links,setLinks]=useState<KeyDateLink[]>([])
  useEffect(()=>{
    let live=true
    ;(async()=>{
      const[{data:kd},{data:ln}]=await Promise.all([
        supabase.from('key_dates').select('*').order('date',{ascending:true}),
        supabase.from('key_date_links').select('*'),
      ])
      if(!live)return
      if(kd)setKeyDates(kd as KeyDate[])
      if(ln)setLinks(ln as KeyDateLink[])
    })()
    return()=>{live=false}
  },[])

  const addKeyDate=useCallback(async(f:{name:string,date:string,color?:string,note?:string})=>{
    const row={name:f.name.trim(),date:f.date,color:f.color||KEY_DATE_COLOR,note:f.note?.trim()||null}
    if(!row.name||!row.date)return null
    const{data,error}=await supabase.from('key_dates').insert(row).select().single()
    if(error){alert('Failed to add the key date: '+error.message);return null}
    setKeyDates(cur=>[...cur,data as KeyDate].sort(byDate))
    return data as KeyDate
  },[])
  const updKeyDate=useCallback(async(id:string,fields:Partial<KeyDate>)=>{
    setKeyDates(cur=>cur.map(k=>k.id===id?{...k,...fields}:k).sort(byDate))
    const{error}=await supabase.from('key_dates').update(fields).eq('id',id)
    if(error)alert('Failed to update the key date: '+error.message)
  },[])
  const delKeyDate=useCallback(async(id:string)=>{
    setKeyDates(cur=>cur.filter(k=>k.id!==id))
    setLinks(cur=>cur.filter(l=>l.key_date_id!==id))
    const{error}=await supabase.from('key_dates').delete().eq('id',id)
    if(error)alert('Failed to delete the key date: '+error.message)
  },[])
  const linkKeyDate=useCallback(async(keyDateId:string,projectId:string,strategyId:string|null)=>{
    const{data,error}=await supabase.from('key_date_links').insert({key_date_id:keyDateId,project_id:projectId,strategy_id:strategyId}).select().single()
    if(error){alert('Failed to link the initiative: '+error.message);return}
    setLinks(cur=>[...cur,data as KeyDateLink])
  },[])
  const unlinkKeyDate=useCallback(async(link:KeyDateLink)=>{
    setLinks(cur=>cur.filter(l=>l.id!==link.id))
    const{error}=await supabase.from('key_date_links').delete().eq('id',link.id)
    if(error)alert('Failed to unlink the initiative: '+error.message)
  },[])
  // Copy one strategy's links onto another (used when a strategy is duplicated)
  const copyLinks=useCallback(async(fromStrategy:string,toStrategy:string,projectIds?:Set<string>)=>{
    const rows=links.filter(l=>l.strategy_id===fromStrategy&&(!projectIds||projectIds.has(l.project_id)))
      .map(l=>({key_date_id:l.key_date_id,project_id:l.project_id,strategy_id:toStrategy}))
    if(!rows.length)return
    const{data,error}=await supabase.from('key_date_links').insert(rows).select()
    if(error){alert('Failed to copy the key-date links: '+error.message);return}
    setLinks(cur=>[...cur,...(data as KeyDateLink[])])
  },[links])

  return{keyDates,links,addKeyDate,updKeyDate,delKeyDate,linkKeyDate,unlinkKeyDate,copyLinks}
}

// Full-height marker lines. `x` maps an ISO date to a pixel offset (null when off the timeline).
export function KeyDateLines({keyDates,x,highlight}:{keyDates:KeyDate[],x:(iso:string)=>number|null,highlight?:string|null}){
  return(<>
    {keyDates.map(k=>{
      const px=x(k.date)
      if(px==null)return null
      const on=highlight===k.id
      return(
        <div key={k.id} style={{position:'absolute',left:px-1,top:0,bottom:0,width:on?3:2,background:k.color,opacity:on?0.95:0.7,pointerEvents:'none',
          boxShadow:`0 0 ${on?10:6}px ${k.color}`}}/>
      )
    })}
  </>)
}

// Flags for a header strip: a ◆ at the date and the name beside it. Flags that would run
// into the next one are shortened (the full name is in the tooltip).
export function KeyDateFlags({keyDates,x,onClick,height=20,selected}:{keyDates:KeyDate[],x:(iso:string)=>number|null,onClick?:(k:KeyDate)=>void,height?:number,selected?:string|null}){
  const placed=keyDates.map(k=>({k,px:x(k.date)})).filter((f):f is {k:KeyDate,px:number}=>f.px!=null).sort((a,b)=>a.px-b.px)
  return(<>
    {placed.map(({k,px},i)=>{
      const next=placed[i+1]
      const maxW=next?Math.max(14,next.px-px-6):220
      return(
        <div key={k.id} onClick={onClick?e=>{e.stopPropagation();onClick(k)}:undefined}
          title={`${k.name} · ${fmtKeyDate(k.date)}${k.note?'\n'+k.note:''}`}
          style={{position:'absolute',left:px-6,top:0,height,maxWidth:maxW+6,display:'flex',alignItems:'center',gap:4,cursor:onClick?'pointer':'default',zIndex:1}}>
          <span style={{color:k.color,fontSize:12,lineHeight:1,flexShrink:0,filter:`drop-shadow(0 0 3px ${k.color})`}}>◆</span>
          <span style={{fontSize:10,fontWeight:800,color:'#0D1B2A',background:k.color,borderRadius:3,padding:'1px 5px',whiteSpace:'nowrap' as const,overflow:'hidden',textOverflow:'ellipsis',minWidth:0,
            outline:selected===k.id?'2px solid #F4F6F8':'none'}}>{k.name} · {fmtKeyDate(k.date).replace(/, \d{4}$/,'')}</span>
        </div>
      )
    })}
  </>)
}

const INPUT={width:'100%',boxSizing:'border-box' as const,background:'#1E3048',border:'1px solid #243447',borderRadius:5,color:'#F4F6F8',fontSize:12,padding:'6px 8px'}

// Form for a new key date, or the fields of an existing one
export function KeyDateForm({initial,onSave,onCancel,saveLabel='Add'}:{initial?:Partial<KeyDate>,onSave:(f:{name:string,date:string,color:string,note:string})=>void,onCancel?:()=>void,saveLabel?:string}){
  const [f,setF]=useState({name:initial?.name||'',date:initial?.date||'',color:initial?.color||KEY_DATE_COLOR,note:initial?.note||''})
  const ok=!!f.name.trim()&&!!f.date
  return(
    <div style={{display:'flex',flexDirection:'column',gap:6}}>
      <input autoFocus placeholder="Name, e.g. Flagship store opens" value={f.name} onChange={e=>setF({...f,name:e.target.value})} style={INPUT}
        onKeyDown={e=>{if(e.key==='Enter'&&ok)onSave(f);if(e.key==='Escape')onCancel?.()}}/>
      <input type="date" value={f.date} onChange={e=>setF({...f,date:e.target.value})} style={INPUT}/>
      <ColorPick value={f.color} onChange={c=>setF({...f,color:c})}/>
      <textarea placeholder="Note (optional)" rows={2} value={f.note} onChange={e=>setF({...f,note:e.target.value})} style={{...INPUT,resize:'vertical' as const,fontFamily:'inherit'}}/>
      <div style={{display:'flex',gap:6}}>
        <button disabled={!ok} onClick={()=>onSave(f)} style={{flex:1,background:ok?'#C8973A':'#3A4A5E',color:'#0D1B2A',border:'none',borderRadius:5,padding:'6px 0',fontSize:12,fontWeight:700,cursor:ok?'pointer':'default'}}>{saveLabel}</button>
        {onCancel&&<button onClick={onCancel} style={{background:'transparent',color:'#7A8FA6',border:'1px solid #243447',borderRadius:5,padding:'6px 10px',fontSize:12,cursor:'pointer'}}>Cancel</button>}
      </div>
    </div>
  )
}

export function ColorPick({value,onChange}:{value:string,onChange:(c:string)=>void}){
  return(
    <div style={{display:'flex',gap:5,alignItems:'center'}}>
      {KEY_DATE_COLORS.map(c=>(
        <button key={c} onClick={()=>onChange(c)} title={c} style={{width:18,height:18,borderRadius:'50%',background:c,border:value===c?'2px solid #F4F6F8':'2px solid transparent',cursor:'pointer',padding:0}}/>
      ))}
    </div>
  )
}
