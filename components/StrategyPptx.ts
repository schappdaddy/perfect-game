// Export strategies to PowerPoint, drawn with native shapes and tables so it stays editable.
// For each strategy: the roadmap by track (title, FY / quarter header, in-flight work, each
// track with its goal per FY and projects, ongoing sustain work, dependency arrows, legend
// and notes), the same roadmap by team, then the budget report: summary, budget by team and
// team cost vs assigned, budget by initiative, and capacity by person. Each strategy is drawn
// from its own sandbox (strategy_items), like the Strategy tab.
import { teamShort as tShort, teamColor } from './Teams'
import { strategyBudget, reportData } from './StrategyData'
import { CLOSED_STATUSES } from './WorkTypes'
import { rosterText } from './StrategyBudget'

const PROJECT_TERMINAL=CLOSED_STATUSES
const BAD='E74C3C',GROUP='C8973A',NAVY='1F2A3C',STEEL='87A5BF',ORANGE='E07B2A',PROPOSED_FILL='F2C6A0',CREAM='FDFBF0',FREEZE='E4E4E4',GOAL_FILL='F8E9DF',INK='1F2A3C',MUTED='6B7280'
const TEAM_FILL:any={'Consumer Experience':NAVY,'Operational Efficiency':STEEL}
const MONTHS=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec']
const hex=(c:string|null|undefined,d:string)=>(c||d).replace('#','').toUpperCase()
const teamShort=(t:string)=>t?tShort(t):''
const teamFill=(t:any)=>TEAM_FILL[t]||teamColor(t,'#9AA5B1').slice(1)
const parts=(iso:string)=>{const[y,m,d]=iso.split('-').map(Number);return{y,m,d}}
const daysIn=(y:number,m:number)=>new Date(y,m,0).getDate()
// PowerPoint only shrinks text to fit its box once someone edits it, so labels are sized here
// to fit their width on one line (Calibri: about half an em a character, more in capitals)
const fitFs=(text:string,w:number,base:number,bold=false,min=6)=>{
  const t=String(text||''),caps=t.replace(/[^A-Za-z]/g,'').length>0&&t===t.toUpperCase()
  const em=(caps?0.64:0.5)+(bold?0.04:0)
  return Math.max(min,Math.min(base,w*72/Math.max(1,t.length*em)))
}
// A block of wrapping text sized so it fits its box (about the same estimate, by lines)
const fitBlockFs=(text:string,w:number,h:number,base:number,min=7)=>{
  for(let f=base;f>min;f-=0.5){const perLine=w*72/(f*0.5),lines=Math.ceil(String(text||'').length/perLine);if(lines*f*1.25/72<=h)return f}
  return min
}
const listJoin=(a:string[])=>a.length<2?a.join(''):a.slice(0,-1).join(', ')+' and '+a[a.length-1]

export async function exportStrategiesPptx({strategies,projects,strategyItems,tracks,goals,deps,strategyRoles=[],projectRoles=[],people=[],roles=[],teams=[],keyDates=[],keyDateLinks=[],intakeStages=[],releases=[],fileName}:any){
  const PptxGenJS=(await import('pptxgenjs')).default
  const pptx=new PptxGenJS()
  pptx.layout='LAYOUT_WIDE' // 13.33 × 7.5 in
  for(const s of strategies){
    const ctx={projects,strategyItems,tracks,goals,deps,teams,keyDates,keyDateLinks,projectRoles,strategyRoles,people,roles,intakeStages,releases}
    drawSlide(pptx,s,ctx,'tracks')
    drawSlide(pptx,s,ctx,'teams')
    drawSlide(pptx,s,ctx,'people')
    drawBudgetSlides(pptx,s,{projects,strategyItems,tracks,strategyRoles,projectRoles,people,roles,teams})
  }
  await pptx.writeFile({fileName:(fileName||(strategies.length===1?strategies[0].name:'Strategies'))+'.pptx'})
}

// A strategy's slides added to a deck being built elsewhere (the full-plan export)
// useMain (the full-plan deck, printed from the main area): dates, planning state, team,
// dependencies and staffing from the main roadmap; only tracks and groups from the strategy
export function addStrategySlides(pptx:any,strategy:any,{projects,strategyItems,tracks,goals,deps,strategyRoles=[],projectRoles=[],people=[],roles=[],teams=[],keyDates=[],keyDateLinks=[],useMain=false,intakeStages=[],releases=[]}:any,{roadmap=true,budget=true,byTeam=true,withPeople=true}:{roadmap?:boolean,budget?:boolean,byTeam?:boolean,withPeople?:boolean}={}){
  const ctx={projects,strategyItems,tracks,goals,deps,teams,keyDates,keyDateLinks,useMain,projectRoles,strategyRoles,people,roles,intakeStages,releases}
  // byTeam: also the roadmap with teams as the tracks (left out for one team's own roadmap)
  // …and the team view with everyone assigned listed at the end of each row
  if(roadmap){drawSlide(pptx,strategy,ctx,'tracks');if(byTeam)drawSlide(pptx,strategy,ctx,'teams');if(withPeople)drawSlide(pptx,strategy,ctx,'people')}
  if(budget)drawBudgetSlides(pptx,strategy,{projects,strategyItems,tracks,strategyRoles,projectRoles,people,roles,teams,useMain})
}

// mode: 'tracks' (by track), 'teams' (by team), or 'people' (by team, with everyone assigned to
// each initiative in a column at the end of the timeline)
function drawSlide(pptx:any,strategy:any,{projects,strategyItems,tracks,goals,deps,teams=[],keyDates=[],keyDateLinks=[],useMain=false,projectRoles=[],strategyRoles=[],people=[],roles=[],intakeStages=[],releases=[]}:any,mode:'tracks'|'teams'|'people'){
  const sRows=(strategyItems as any[]).filter(r=>r.strategy_id===strategy.id&&r.item_type==='project')
  const live=(projects as any[]).filter(p=>(p.space||'work')==='work').map(p=>{
    const r=sRows.find(x=>x.item_id===p.id)
    if(r&&useMain)return{...p,track_id:r.track_id,planning_state:p.planning_state==='proposed'?'proposed':'planned',group_name:p.group_name||null}
    return r?{...p,track_id:r.track_id,start_date:r.start_date,end_date:r.end_date,planning_state:r.planning_state||(p.planning_state==='proposed'?'proposed':'planned'),team:r.team??p.team,group_name:r.group_name||null}
      :{...p,track_id:null,planning_state:p.planning_state==='proposed'?'proposed':'planned',group_name:useMain?(p.group_name||null):null}
  })
  const rosterOfP=(pid:string)=>{const row=sRows.find(x=>x.item_id===pid)
    return !useMain&&row?.roster_custom?(strategyRoles as any[]).filter(x=>x.strategy_id===strategy.id&&x.project_id===pid):(projectRoles as any[]).filter(x=>x.project_id===pid)}
  const sTracks=(tracks as any[]).filter(t=>t.strategy_id===strategy.id).sort((a,b)=>a.sort_order-b.sort_order)
  const trackIds=new Set(sTracks.map(t=>t.id))
  const sustain=(p:any)=>p.work_type==='sustain'||p.work_type==='saas'||p.planning_state==='bau'

  // Window: from the current quarter (or the strategy's start, if later) to its last FY
  const now=new Date(),curQ=Math.floor((now.getFullYear()*12+now.getMonth())/3)*3
  const stratStart=(strategy.start_fy-1)*12+3
  const startAbs=Math.max(stratStart,curQ),endAbs=strategy.end_fy*12+2 // March of the last FY, inclusive
  const nMonths=endAbs-startAbs+1
  const winStart=`${Math.floor(startAbs/12)}-${String(startAbs%12+1).padStart(2,'0')}-01`
  const winEnd=`${strategy.end_fy}-03-31`

  // Geometry (inches)
  // LW: names; SX/SW: the status column (release, intake stage, PRD and Design); then the timeline
  const LX=0.75,LW=2.65,SX=3.45,SW=1.5,TX=5.0,PW=0,TW=7.95 // (people mode writes the names after each bar)
  const xAt=(abs:number)=>TX+(abs-startAbs)/nMonths*TW
  const xStart=(iso:string)=>{const{y,m,d}=parts(iso);return xAt(Math.max(startAbs,y*12+m-1+(d-1)/daysIn(y,m)))}
  const xEnd=(iso:string)=>{const{y,m,d}=parts(iso);return xAt(Math.min(endAbs+1,y*12+m-1+d/daysIn(y,m)))}
  const visible=(p:any)=>p.start_date&&p.start_date<=winEnd&&(p.ongoing||!p.end_date||p.end_date>=winStart)
  const byStart=(a:any,b:any)=>(a.start_date||'').localeCompare(b.start_date||'')||a.name.localeCompare(b.name)
  // Sorted by start, with each group's members kept together where its first member falls
  const ordered=(list:any[])=>{
    const sorted=[...list].sort(byStart),out:any[]=[],seen=new Set<string>()
    for(const p of sorted){
      if(!p.group_name){out.push(p);continue}
      if(seen.has(p.group_name))continue
      seen.add(p.group_name);out.push(...sorted.filter(x=>x.group_name===p.group_name))
    }
    return out
  }
  // "Name (CX)", unless the name already ends with its team
  const label=(p:any)=>{const t=p.team?teamShort(p.team):'';return t&&!p.name.trim().endsWith(`(${t})`)?`${p.name} (${t})`:p.name}

  // Rows
  type Row={kind:'section'|'goals'|'project'|'group',text?:string,color?:string,style?:string,track?:any,p?:any,members?:any[],inGroup?:boolean}
  const pushList=(list:any[])=>{
    let open:string|null=null
    for(const p of ordered(list)){
      if(p.group_name&&p.group_name!==open)rows.push({kind:'group',text:p.group_name,members:list.filter(x=>x.group_name===p.group_name)})
      open=p.group_name||null
      rows.push({kind:'project',p,inGroup:!!p.group_name})
    }
  }
  const rows:Row[]=[]
  const offTrack=live.filter(p=>!trackIds.has(p.track_id)&&!PROJECT_TERMINAL.includes(p.status)&&visible(p))
  if(mode==='tracks'){
    const inFlight=offTrack.filter(p=>!sustain(p))
    const ongoing=offTrack.filter(sustain)
    if(inFlight.length){rows.push({kind:'section',text:'IN-FLIGHT WORK (roadmap dates)',style:'light'});pushList(inFlight)}
    for(const t of sTracks){
      rows.push({kind:'section',text:`${t.name.toUpperCase()} TRACK${t.description?': '+t.description:''}`,color:hex(t.color,'5B7A99'),style:'band'})
      if((goals as any[]).some(g=>g.track_id===t.id&&g.goal))rows.push({kind:'goals',track:t})
      pushList(live.filter(p=>p.track_id===t.id&&!PROJECT_TERMINAL.includes(p.status)&&visible(p)))
    }
    if(ongoing.length){rows.push({kind:'section',text:`ONGOING DELIVERABLES: always supported (in the ${Number(strategy.bau_pct)||0}% BAU share)`,color:'6B7280',style:'band'});pushList(ongoing)}
  }else{
    // By team: everything on this roadmap (on a track, or open and in the window), per team
    const all=[...live.filter(p=>trackIds.has(p.track_id)&&visible(p)),...offTrack]
    const names=[...teams,...[...new Set(all.map(p=>p.team).filter(t=>t&&!teams.includes(t)))]]
    for(const tn of names){
      const list=all.filter(p=>p.team===tn)
      if(!list.length)continue
      rows.push({kind:'section',text:`${tn.toUpperCase()} · ${list.length} initiative${list.length!==1?'s':''}`,color:TEAM_FILL[tn]||teamColor(tn,'#5B7A99').slice(1),style:'band'})
      pushList(list)
    }
    // Initiatives without a team wait in a backlog section at the bottom
    const noTeam=all.filter(p=>!p.team)
    if(noTeam.length){rows.push({kind:'section',text:`BACKLOG · NO TEAM YET · ${noTeam.length} initiative${noTeam.length!==1?'s':''}`,style:'light'});pushList(noTeam)}
  }

  // One slide for the whole roadmap: rows share the height, and the type is as large as
  // the rows allow
  const pages:Row[][]=[rows]
  const freeze:number[]=strategy.freeze_months||[]
  const hasGroups=rows.some(r=>r.kind==='group')
  const name=(id:any)=>(projects as any[]).find(p=>p.id===id)?.name||'?'
  const sDeps=(deps as any[]).filter(d=>(useMain?!d.strategy_id:d.strategy_id===strategy.id)&&d.blocker_type==='project'&&d.blocked_type==='project')
  // Key dates in the window, and this strategy's initiatives linked to each
  const shownKds=(keyDates as any[]).filter(k=>k.date>=winStart&&k.date<=winEnd).sort((a,b)=>a.date.localeCompare(b.date))
  const sKdLinks=(keyDateLinks as any[]).filter(l=>l.strategy_id===strategy.id)
  const kdsOf=(pid:string)=>shownKds.filter(k=>sKdLinks.some(l=>l.key_date_id===k.id&&l.project_id===pid))
  const kdDrivers=(kid:string)=>sKdLinks.filter(l=>l.key_date_id===kid).map(l=>live.find(p=>p.id===l.project_id)).filter(p=>p&&!PROJECT_TERMINAL.includes(p.status)).map((p:any)=>p.name)
  const hexOf=(c:string)=>hex(c,'B07CE0')
  // Whether any dependency starts before what it waits on finishes (for the legend)
  const liveById=new Map(live.map(p=>[p.id,p]))
  const anyLate=sDeps.some(d=>{const a=liveById.get(d.blocker_id),b=liveById.get(d.blocked_id);return a&&b&&b.start_date&&!(a.end_date&&!a.ongoing&&b.start_date>a.end_date)})
  // Arrows and conflicts over the whole roadmap, for the notes
  const drawnAll:any[]=[],lateAll:any[]=[]
  pages.forEach((pageRows,pi)=>drawPage(pageRows,pi))

  function drawPage(pageRows:Row[],pi:number){
    const slide=pptx.addSlide()
    slide.background={color:CREAM}
    // Key dates get their own strip under the quarters (a second lane when tags would overlap),
    // so they never cover the quarter labels; the body starts below it
    const kdTags=shownKds.map(k=>{const x=xStart(k.date),t=`◆ ${k.name} · ${MONTHS[parts(k.date).m-1]} ${parts(k.date).d}`,w=Math.min(2.0,0.12+t.length*0.043);return{k,x,t,w,tx:Math.min(x,TX+TW-w),lane:0}})
    const laneEnd=[-1,-1]
    for(const g of kdTags){g.lane=g.tx>laneEnd[0]+0.04?0:g.tx>laneEnd[1]+0.04?1:0;laneEnd[g.lane]=g.tx+g.w}
    const KD_LANES=kdTags.length?Math.max(...kdTags.map(g=>g.lane))+1:0
    const KD_H=KD_LANES?KD_LANES*0.17+0.03:0
    const BODY_TOP=1.65+KD_H,BODY_BOTTOM=7.0
    const rowH=Math.min(0.32,(BODY_BOTTOM-BODY_TOP)/Math.max(pageRows.length,1))
    const fs=Math.max(7,Math.min(13,rowH*58)) // points: the text fills most of the row
    const bodyBottom=BODY_TOP+pageRows.length*rowH
    // One size for every name on the slide: the largest at which they all fit (not below 8pt);
    // a name still too long at that size is trimmed with an ellipsis
    const labelW=(r:Row)=>LW-(r.inGroup?0.16:0)-0.1
    const projRows=pageRows.filter(r=>r.kind==='project')
    const labelFs=Math.max(8,Math.min(fs,...projRows.map(r=>fitFs(label(r.p),labelW(r),fs))))
    const clip=(t:string,w:number,f:number)=>{const max=Math.floor(w*72/(f*0.5));return t.length>max?t.slice(0,Math.max(1,max-1)).trimEnd()+'…':t}

    // Title, and the legend in the space to its right
    slide.addShape(pptx.ShapeType.rect,{x:0.25,y:0,w:0.28,h:7.5,fill:{color:'2F3742'},line:{color:'2F3742'}})
    slide.addText(strategy.name,{x:LX,y:0.18,w:6.2,h:0.6,fontSize:fitFs(strategy.name,6.2,28,true,16),bold:true,color:INK,fontFace:'Calibri',margin:0})
    // Planned vs proposed, counted over the whole roadmap
    const projAll=rows.filter(x=>x.kind==='project'),nProp=projAll.filter(x=>x.p.planning_state==='proposed').length
    const sub=`${mode==='tracks'?'Roadmap by track':mode==='people'?'Roadmap by team, with people':'Roadmap by team'} · ${projAll.length-nProp} planned · ${nProp} proposed`
    slide.addText(sub,{x:LX,y:0.78,w:6.2,h:0.3,fontSize:fitFs(sub,6.2,15,true),bold:true,color:ORANGE,margin:0})
    const legend:[string,any][]=[['Consumer Experience',{fill:{color:NAVY},line:{color:NAVY}}],['Operational Efficiency',{fill:{color:STEEL},line:{color:STEEL}}],
      ['Proposed, not yet planned (labelled PROPOSED)',{fill:{color:PROPOSED_FILL},line:{color:ORANGE,width:1}}],
      [`Code freeze${freeze.length?' ('+[...freeze].sort((a,b)=>((a+8)%12)-((b+8)%12)).map(m=>MONTHS[m-1]).join(', ')+')':''}`,{fill:{color:FREEZE},line:{color:'C9CDD3',width:0.5}}]]
    if(hasGroups)legend.push(['Group: same initiative',{fill:{type:'none'},line:{color:GROUP,width:1.5}}])
    if(anyLate)legend.push(['Starts before what it waits on',{fill:{type:'none'},line:{color:BAD,width:1.5}}])
    const LGX=7.15,LGW=5.8,perRow=2,lh=0.28
    legend.forEach(([t,st],i)=>{
      const x=LGX+(i%perRow)*(LGW/perRow),y=0.12+Math.floor(i/perRow)*lh
      slide.addShape(pptx.ShapeType.rect,{x,y:y+0.06,w:0.34,h:0.18,...st})
      slide.addText(t,{x:x+0.42,y,w:LGW/perRow-0.45,h:lh,fontSize:fitFs(t,LGW/perRow-0.5,12),color:'2D3748',valign:'middle',margin:0})
    })

    // Header: fiscal years and quarters
    const HY=1.03
    for(let fy=strategy.start_fy;fy<=strategy.end_fy;fy++){
      const a=Math.max(startAbs,(fy-1)*12+3),b=fy*12+3
      if(b<=startAbs)continue
      slide.addText(`FY${String(fy).slice(-2)}`,{x:xAt(a)+0.01,y:HY,w:xAt(b)-xAt(a)-0.02,h:0.34,fill:{color:NAVY},color:'FFFFFF',bold:true,fontSize:14,align:'center',valign:'middle',margin:0})
    }
    for(let q=startAbs;q<=endAbs;q+=3){
      const m=q%12+1,fq=m>=4?Math.floor((m-4)/3)+1:4
      slide.addText(`Q${fq}`,{x:xAt(q),y:HY+0.35,w:xAt(q+3)-xAt(q),h:0.24,fontSize:11,color:'4A5568',align:'center',valign:'middle',margin:0})
    }
    // Code freeze columns and FY dividers, behind everything else in the body
    for(let a=startAbs;a<=endAbs;){
      if(!freeze.includes(a%12+1)){a++;continue}
      let b=a;while(b+1<=endAbs&&freeze.includes((b+1)%12+1))b++
      slide.addShape(pptx.ShapeType.rect,{x:xAt(a),y:BODY_TOP,w:xAt(b+1)-xAt(a),h:bodyBottom-BODY_TOP,fill:{color:FREEZE},line:{color:FREEZE,width:0}})
      a=b+1
    }
    for(let fy=strategy.start_fy;fy<=strategy.end_fy;fy++){
      const a=(fy-1)*12+3
      if(a>startAbs&&a<=endAbs)slide.addShape(pptx.ShapeType.line,{x:xAt(a),y:BODY_TOP,w:0,h:bodyBottom-BODY_TOP,line:{color:'B8BEC6',width:0.75}})
    }
    // Faint lines at each quarter, to read dates off the bars
    for(let a=startAbs+1;a<=endAbs;a++){
      if(a%3!==0||a%12===3)continue // quarters start Jan, Apr, Jul, Oct; FY starts (Apr) have their own line
      slide.addShape(pptx.ShapeType.line,{x:xAt(a),y:BODY_TOP,w:0,h:bodyBottom-BODY_TOP,line:{color:'DCE1E7',width:0.5}})
    }
    // Status column heading
    slide.addText('Release · Intake · P D',{x:SX,y:HY+0.35,w:SW,h:0.24,fontSize:8,bold:true,color:'4A5568',valign:'middle',margin:0})
    // Key dates: a tag in the strip under the quarters, and a line down the body
    const KY=HY+0.62
    for(const g of kdTags){
      const c=hexOf(g.k.color),ty=KY+g.lane*0.17
      slide.addShape(pptx.ShapeType.line,{x:g.x,y:ty+0.14,w:0,h:bodyBottom-ty-0.14,line:{color:c,width:1.25,dashType:'dash'}})
      slide.addText(g.t,{x:g.tx,y:ty,w:g.w,h:0.15,fontSize:7,bold:true,color:'FFFFFF',fill:{color:c},valign:'middle',margin:[0,2,0,2]})
    }
    // The people column's heading, beside the quarters


    // Body
    const yOf=new Map<string,number>(),barOf=new Map<string,{x0:number,x1:number,s:string,e:string|null}>()
    pageRows.forEach((r,i)=>{
      const y=BODY_TOP+i*rowH
      if(r.kind==='section'){
        const light=r.style==='light'
        slide.addText(r.text,{x:LX,y:y+rowH*0.02,w:TX+TW+PW-LX,h:rowH*0.96,fill:{color:light?'E2E7EE':r.color},color:light?'2D3748':'FFFFFF',bold:true,fontSize:fitFs(r.text!,TX+TW+PW-LX-0.2,Math.max(7,fs*0.88),true),valign:'middle',margin:[0,6,0,6]})
        return
      }
      if(r.kind==='goals'){
        const gl=`${r.track.name} goal at each FY start`
        slide.addText(gl,{x:LX,y,w:LW,h:rowH,color:ORANGE,bold:true,fontSize:fitFs(gl,LW-0.1,fs,true),valign:'middle',margin:[0,4,0,4]})
        for(let fy=strategy.start_fy;fy<=strategy.end_fy;fy++){
          const a=Math.max(startAbs,(fy-1)*12+3),b=fy*12+3
          if(b<=startAbs)continue
          const g=(goals as any[]).find(x=>x.track_id===r.track.id&&x.fy===fy)
          slide.addText(g?.goal||'',{x:xAt(a)+0.02,y:y+rowH*0.06,w:xAt(b)-xAt(a)-0.04,h:rowH*0.88,fill:{color:GOAL_FILL},color:INK,bold:true,fontSize:fitFs(g?.goal||'',xAt(b)-xAt(a)-0.12,fs,true),align:'center',valign:'middle',margin:0})
        }
        return
      }
      if(r.kind==='group'){
        // The group's name, and a bracket over its members' span
        const gf=Math.max(7,labelFs*0.9),gt=clip(`${r.text} · Same Initiative`,LW-0.22,gf*1.08)
        slide.addText(gt,{x:LX+0.12,y,w:LW-0.12,h:rowH,color:'9A6B12',bold:true,italic:true,fontSize:gf,valign:'middle',margin:[0,4,0,4]})
        const xs=r.members!.filter(m=>m.start_date).map(m=>({a:xStart(m.start_date),b:m.ongoing||!m.end_date?xAt(endAbs+1):xEnd(m.end_date)}))
        if(xs.length){
          const a=Math.min(...xs.map(x=>x.a)),b=Math.max(...xs.map(x=>x.b)),yb=y+rowH*0.62,tick=rowH*0.38
          const ln={line:{color:GROUP,width:1.75}}
          slide.addShape(pptx.ShapeType.line,{x:a,y:yb,w:b-a,h:0,...ln})
          slide.addShape(pptx.ShapeType.line,{x:a,y:yb,w:0,h:tick,...ln})
          slide.addShape(pptx.ShapeType.line,{x:b,y:yb,w:0,h:tick,...ln})
        }
        slide.addShape(pptx.ShapeType.line,{x:LX+0.02,y:y+rowH*0.3,w:0,h:rowH*0.7,line:{color:GROUP,width:2.5}})
        return
      }
      const p=r.p
      if(r.inGroup)slide.addShape(pptx.ShapeType.line,{x:LX+0.02,y,w:0,h:rowH,line:{color:GROUP,width:2.5}})
      slide.addText(clip(label(p),labelW(r),labelFs),{x:LX+(r.inGroup?0.16:0),y,w:LW-(r.inGroup?0.16:0),h:rowH,color:INK,fontSize:labelFs,valign:'middle',margin:[0,4,0,4]})
      // Status: the go-live release, the intake stage, and the PRD and Design approvals
      {
        const ch=Math.min(0.2,rowH*0.7),cy=y+(rowH-ch)/2,cf=Math.max(5.5,Math.min(7.5,ch*40))
        let cx=SX
        const rel=p.release_month?(releases as any[]).find((x:any)=>x.month===p.release_month):null
        if(p.release_month){
          const [ry,rm]=p.release_month.split('-').map(Number),t=`${MONTHS[rm-1]} ${String(ry).slice(-2)}`
          slide.addText(t,{x:cx,y:cy,w:0.44,h:ch,shape:pptx.ShapeType.roundRect,rectRadius:0.08,fill:{color:'FFFFFF'},line:{color:'5DADE2',width:0.75},color:'2E86AB',bold:true,fontSize:cf,align:'center',valign:'middle',margin:0})
          if(rel?.no_release)slide.addText('!',{x:cx+0.4,y:cy-0.04,w:0.08,h:0.1,fontSize:6,bold:true,color:BAD,margin:0})
        }else slide.addText('—',{x:cx,y:cy,w:0.44,h:ch,color:'B8BEC6',fontSize:cf,align:'center',valign:'middle',margin:0})
        cx+=0.48
        const st=(intakeStages as any[]).find((x:any)=>x.id===p.intake_stage_id)
        if(st){
          const c=hex(st.color,'5B6B7E'),nm=String(st.name)
          slide.addText(nm.length>11?nm.slice(0,10)+'…':nm,{x:cx,y:cy,w:0.62,h:ch,shape:pptx.ShapeType.roundRect,rectRadius:0.08,fill:{color:c,transparency:78},line:{color:c,width:0.75},color:c,bold:true,fontSize:cf,align:'center',valign:'middle',margin:0})
        }else slide.addText('Intake —',{x:cx,y:cy,w:0.62,h:ch,shape:pptx.ShapeType.roundRect,rectRadius:0.08,fill:{color:'FFFFFF'},line:{color:'B8BEC6',width:0.5,dashType:'dash'},color:'9AA5B1',fontSize:cf,align:'center',valign:'middle',margin:0})
        cx+=0.66
        // P and D dots: green tick approved, dashed not needed, amber draft or in review, grey not started
        for(const[k,l]of [['prd_status','P'],['design_status','D']] as const){
          const v=p[k]||'',d=Math.min(ch,0.17)
          const o:any=v==='approved'?{fill:{color:'27AE60'},line:{color:'27AE60',width:0.75},color:'FFFFFF'}
            :v==='na'?{fill:{color:'FFFFFF'},line:{color:'9AA5B1',width:0.75,dashType:'dash'},color:'9AA5B1'}
            :v==='draft'||v==='review'?{fill:{color:'FBEFD5'},line:{color:'E8B95A',width:0.75},color:'B9770E'}
            :{fill:{color:'FFFFFF'},line:{color:'B8BEC6',width:0.75},color:'9AA5B1'}
          slide.addText(v==='approved'?'✓':l,{x:cx,y:y+(rowH-d)/2,w:d,h:d,shape:pptx.ShapeType.ellipse,...o,bold:true,fontSize:Math.max(5.5,d*36),align:'center',valign:'middle',margin:0})
          cx+=d+0.04
        }
      }
      const x0=xStart(p.start_date),x1=p.ongoing||!p.end_date?xAt(endAbs+1):xEnd(p.end_date)
      if(x1<=x0)return
      const proposed=p.planning_state==='proposed'
      const fill=proposed?PROPOSED_FILL:teamFill(p.team)
      slide.addShape(pptx.ShapeType.rect,{x:x0,y:y+rowH*0.2,w:x1-x0,h:rowH*0.6,fill:{color:fill},line:{color:proposed?ORANGE:fill,width:proposed?1.25:0}})
      if(proposed&&x1-x0>0.7)slide.addText('PROPOSED',{x:x0,y:y+rowH*0.2,w:x1-x0,h:rowH*0.6,fontSize:Math.max(6,Math.min(8,rowH*0.6*26)),bold:true,color:'A3521A',align:'center',valign:'middle',margin:0,charSpacing:1})
      if(mode==='people'){
        // Everyone assigned, just after the bar; before it when the bar runs to the edge
        const who=rosterText(rosterOfP(p.id),people,roles)
        const pf=Math.max(6.5,Math.min(labelFs*0.8,8.5)),edge=TX+TW
        const after=edge-x1,before=x0-TX
        if(who&&(after>=1.0||after>=before)){
          slide.addText(clip(who,Math.max(0.4,after-0.12),pf),{x:x1+0.06,y,w:Math.max(0.4,after-0.06),h:rowH,fontSize:pf,color:'4A5568',valign:'middle',margin:0})
        }else if(who&&before>0.5){
          slide.addText(clip(who,before-0.12,pf),{x:TX,y,w:before-0.06,h:rowH,fontSize:pf,color:'4A5568',align:'right',valign:'middle',margin:0})
        }
      }
      yOf.set(p.id,y+rowH/2);barOf.set(p.id,{x0,x1,s:p.start_date,e:p.ongoing?null:p.end_date||null})
      // Drives toward a key date: a dashed connector to its line and a diamond on it (red when it finishes after)
      for(const k of kdsOf(p.id)){
        const kx=xStart(k.date),late=p.ongoing||!p.end_date||p.end_date>k.date,c=late?BAD:hexOf(k.color)
        const yc=y+rowH*0.8+0.03
        if(Math.abs(kx-x1)>0.02)slide.addShape(pptx.ShapeType.line,{x:Math.min(kx,x1),y:yc,w:Math.abs(kx-x1),h:0,line:{color:c,width:1.5,dashType:'dash'}})
        slide.addShape(pptx.ShapeType.diamond,{x:kx-0.07,y:yc-0.07,w:0.14,h:0.14,fill:{color:c},line:{color:'FFFFFF',width:0.5}})
      }
    })

    // Dependency lines between bars on this slide, drawn like the app's: each its own smooth
    // curve from the end of what's waited on to the start of what waits on it, so lines into
    // the same initiative never share a path. One that starts before what it waits on
    // finishes is red, and its bar is outlined in red.
    const curve=(xa:number,ya:number,xb:number,yb:number,color:string)=>{
      const dx=Math.max(0.25,Math.abs(xb-xa)/2)
      const c1x=xa+dx,c2x=xb-dx
      const left=Math.min(xa,xb,c1x,c2x),top=Math.min(ya,yb)
      const w=Math.max(Math.max(xa,xb,c1x,c2x)-left,0.01),h=Math.max(Math.abs(yb-ya),0.01)
      slide.addShape(pptx.ShapeType.custGeom,{x:left,y:top,w,h,fill:{type:'none'},line:{color,width:1.5,endArrowType:'triangle'},
        points:[{x:xa-left,y:ya-top},{x:xb-left,y:yb-top,curve:{type:'cubic',x1:c1x-left,y1:ya-top,x2:c2x-left,y2:yb-top}}]})
    }
    const barH=rowH*0.6
    const late:any[]=[]
    for(const d of sDeps){
      const a=barOf.get(d.blocker_id),b=barOf.get(d.blocked_id)
      if(!a||!b)continue
      const onTime=!!a.e&&b.s>a.e
      const y1=yOf.get(d.blocker_id)!,y2=yOf.get(d.blocked_id)!
      if(!onTime){
        if(!late.some(x=>x.blocked_id===d.blocked_id))
          slide.addShape(pptx.ShapeType.rect,{x:b.x0-0.03,y:y2-barH/2-0.03,w:b.x1-b.x0+0.06,h:barH+0.06,fill:{type:'none'},line:{color:BAD,width:1.75}})
        late.push(d);if(!lateAll.includes(d))lateAll.push(d)
      }else if(!drawnAll.includes(d))drawnAll.push(d)
      curve(a.x1,y1,b.x0,y2,onTime?ORANGE:BAD)
    }

    // Notes: the strategy's description and what the arrows mean
    const byBlocked=new Map<string,string[]>()
    for(const d of drawnAll){const k=d.blocked_id;byBlocked.set(k,[...(byBlocked.get(k)||[]),name(d.blocker_id)])}
    const arrows=[...byBlocked.entries()].map(([k,from])=>`${listJoin(from)} → ${name(k)}`)
    const lateText=late.map(d=>`${name(d.blocked_id)} starts before ${name(d.blocker_id)} finishes`)
    // Dependencies whose two bars ended up on different slides can't be drawn; list them
    const onRoadmap=new Set(rows.filter(r=>r.kind==='project').map(r=>r.p.id))
    const across=pi===pages.length-1?sDeps.filter(d=>onRoadmap.has(d.blocker_id)&&onRoadmap.has(d.blocked_id)&&!drawnAll.includes(d)&&!lateAll.includes(d)):[]
    const noteText=[pi===0?strategy.description:'',arrows.length&&pi===pages.length-1?`Arrows: ${arrows.join('; ')}.`:'',
      across.length?`Across slides: ${across.map(d=>`${name(d.blocker_id)} → ${name(d.blocked_id)}`).join('; ')}.`:'',lateText.length?`Red outline: ${lateText.join('; ')}.`:'',
      pi===pages.length-1&&shownKds.length?`Key dates: ${shownKds.map(k=>{const by=kdDrivers(k.id);return `${k.name}, ${MONTHS[parts(k.date).m-1]} ${parts(k.date).d} ${parts(k.date).y}${by.length?` (driven by ${listJoin(by)})`:''}`}).join('; ')}. Red diamond: finishes after its key date.`:'',
      'Status column: go-live release · intake stage · PRD (P) and Design (D): green tick approved, amber in progress, dashed not needed, grey not started.','FY runs Apr to Mar.'].filter(Boolean).join(' ')
    const NY=Math.min(7.04,bodyBottom+0.06)
    const nh=Math.max(0.3,7.45-NY)
    slide.addText(noteText,{x:LX,y:NY,w:12.2,h:nh,fontSize:fitBlockFs(noteText,12.2,nh,10),color:'4A5568',valign:'top',margin:0})
  }
}

// ── Budget report slides ─────────────────────────────────────────────────────
const fmtUSD=(n:number)=>'$'+Math.round(n).toLocaleString('en-US')
const fmtK=(n:number)=>!n?'—':n>=1e6?'$'+(n/1e6).toFixed(n>=1e7?0:1)+'M':n>=1e3?'$'+Math.round(n/1e3)+'k':'$'+Math.round(n)
const fyLabel=(fy:number)=>'FY'+String(fy).slice(-2)
const fmtMon=(iso:string)=>{const[y,m]=iso.split('-').map(Number);return `${MONTHS[m-1]} ${String(y).slice(-2)}`}
const pctOf=(a:number,b:number)=>b?Math.round(a/b*100)+'%':'—'
const LINE='D9DEE5',HEAD='1F2A3C',SUB='EEF1F5'

function baseSlide(pptx:any,strategy:any,subtitle:string){
  const slide=pptx.addSlide()
  slide.background={color:CREAM}
  slide.addShape(pptx.ShapeType.rect,{x:0.25,y:0,w:0.28,h:7.5,fill:{color:'2F3742'},line:{color:'2F3742'}})
  slide.addText(strategy.name,{x:0.75,y:0.25,w:12.2,h:0.65,fontSize:30,bold:true,color:INK,fontFace:'Calibri'})
  slide.addText(subtitle,{x:0.75,y:0.85,w:12.2,h:0.28,fontSize:13,bold:true,color:ORANGE,margin:0})
  return slide
}
// Table cells
const th=(text:string,o:any={})=>({text,options:{bold:true,color:'FFFFFF',fill:{color:HEAD},align:o.align||'right',valign:'middle',fontSize:o.fontSize||9,...o}})
const td=(text:any,o:any={})=>({text,options:{color:INK,align:'right',valign:'middle',fontSize:9,...o}})
const band=(text:string,cols:number,o:any={})=>({text,options:{colspan:cols,bold:true,color:INK,fill:{color:SUB},fontSize:9,align:'left',...o}})
// An FY amount with its CapEx / OpEx underneath
const fyCellRuns=(t:number,cx:number,ox:number,bold=false)=>t?[{text:fmtK(t),options:{bold,breakLine:true}},{text:`C ${fmtK(cx)}`,options:{fontSize:7,color:MUTED,breakLine:true}},{text:`O ${fmtK(ox)}`,options:{fontSize:7,color:MUTED}}]:'—'
function table(slide:any,rows:any[],x:number,y:number,colW:number[]){
  slide.addTable(rows,{x,y,colW,border:{type:'solid',pt:0.5,color:LINE},fontFace:'Calibri',margin:[2,4,2,4]})
}
function note(slide:any,text:string,y=6.95){slide.addText(text,{x:0.75,y,w:12.2,h:0.45,fontSize:fitBlockFs(text,12.2,0.45,9),color:MUTED,valign:'top',margin:0})}

function drawBudgetSlides(pptx:any,strategy:any,{projects,strategyItems,tracks,strategyRoles,projectRoles,people,roles,teams,useMain=false}:any){
  if(!people.length||!roles.length)return
  const b=strategyBudget(strategy,{projects,strategyItems,tracks,strategyRoles,projectRoles,people,roles,useMain})
  const fys:number[]=b.fys
  const r=reportData({...b,people,roles,teams})
  const{costed,sumFy,sumAll,fyOf}=r
  // (initiative totals are on each section's first slide)
  const cols=fys.length

  // Two sections, each opened by a divider: everyone (employees and contractors together), then
  // contractors only. Each starts with the cost of ownership (what the people cost whether or not
  // they're assigned) against what's allocated to initiatives.
  const E=r.ownership(()=>true),C=r.ownership((p:any)=>p.type==='contractor')
  const sumO=(o:Record<number,number>)=>fys.reduce((t:number,fy:number)=>t+(o[fy]||0),0)
  const fullAll=sumO(E.full),fullC=sumO(C.full)
  const divider=(title:string,blurb:string)=>{
    const sl=pptx.addSlide();sl.background={color:HEAD}
    sl.addShape(pptx.ShapeType.rect,{x:0.6,y:2.55,w:0.12,h:1.7,fill:{color:'C8973A'},line:{color:'C8973A',width:0}})
    sl.addText(strategy.name,{x:0.95,y:2.2,w:11.5,h:0.4,fontSize:14,color:'C9D3DF',margin:0})
    sl.addText(title,{x:0.95,y:2.6,w:11.5,h:0.9,fontSize:36,bold:true,color:'FFFFFF',margin:0})
    sl.addText(blurb,{x:0.95,y:3.5,w:11.3,h:1.2,fontSize:14,color:'C9D3DF',margin:0,valign:'top'})
  }
  const cards=(slide:any,list:[string,string,string][],y=1.3)=>{
    const cw=12.2/list.length
    list.forEach(([l,v,sub],ix)=>{
      const x=0.75+ix*cw
      slide.addShape(pptx.ShapeType.rect,{x:x+0.03,y,w:cw-0.08,h:0.95,fill:{color:'FFFFFF'},line:{color:LINE,width:0.75}})
      slide.addText(l,{x:x+0.1,y:y+0.04,w:cw-0.2,h:0.22,fontSize:8,bold:true,color:MUTED,margin:0})
      slide.addText(v,{x:x+0.1,y:y+0.26,w:cw-0.2,h:0.36,fontSize:fitFs(v,cw-0.25,ix===0?16:14,true),bold:true,color:ix===0?ORANGE:INK,margin:0})
      slide.addText(sub,{x:x+0.1,y:y+0.63,w:cw-0.2,h:0.26,fontSize:fitFs(sub,cw-0.25,8),color:MUTED,margin:0})
    })
  }
  // Cost of ownership vs allocated, by FY. key: 'cost' (everyone) or 'contractor'
  const ownershipSlide=(title:string,O:any,key:'cost'|'contractor',who:string,whoPl:string)=>{
    const slide=baseSlide(pptx,strategy,title)
    const full=sumO(O.full),alloc=sumO(O.alloc),un=Math.max(0,full-alloc)
    const open:Record<number,number>={};for(const fy of fys)open[fy]=Math.max(0,sumFy(costed,fy,key)-(O.allAlloc[fy]||0))
    const openT=sumO(open),initT=sumAll(costed,key),cap=sumO(O.capex)
    cards(slide,[
      ['FULL COST OF OWNERSHIP',fmtUSD(full),`${O.heads} ${O.heads===1?who:whoPl}, every working day`],
      ['ALLOCATED TO INITIATIVES',fmtUSD(alloc),`${pctOf(alloc,full)} of the full cost`],
      ['NOT ALLOCATED',fmtUSD(un),`${pctOf(un,full)} of the full cost`],
      ['OPEN ROLES',fmtUSD(openT),'Roles with no one yet: on top of the full cost'],
      ['CAPEX · OPEX',`${pctOf(cap,full)} · ${pctOf(full-cap,full)}`,`${fmtK(cap)} · ${fmtK(full-cap)} of the full cost`],
    ])
    const rows:any[]=[[th(key==='cost'?'Everyone':'Contractors',{align:'left'}),...fys.map(fy=>th(fyLabel(fy))),th('Total')]]
    const line=(label:string,fn:(fy:number)=>string,tot:string,o:any={})=>rows.push([td(label,{align:'left',...o}),...fys.map(fy=>td(fn(fy),o)),td(tot,{bold:true,...o})])
    line('Full cost of ownership',fy=>fmtUSD(O.full[fy]||0),fmtUSD(full),{bold:true,color:ORANGE})
    line('   Allocated to initiatives',fy=>fmtUSD(O.alloc[fy]||0),fmtUSD(alloc))
    line('   % allocated',fy=>pctOf(O.alloc[fy]||0,O.full[fy]||0),pctOf(alloc,full),{bold:true})
    line('   Not allocated',fy=>fmtUSD(Math.max(0,(O.full[fy]||0)-(O.alloc[fy]||0))),fmtUSD(un),{color:'B9770E'})
    line('   CapEx (capitalisable share of allocated)',fy=>fmtK(O.capex[fy]||0),fmtK(cap),{color:MUTED})
    line('   OpEx (the rest)',fy=>fmtK(Math.max(0,(O.full[fy]||0)-(O.capex[fy]||0))),fmtK(full-cap),{color:MUTED})
    rows.push([band('Initiative cost',cols+2)])
    line('   Allocated people',fy=>fmtUSD(Math.max(0,sumFy(costed,fy,key)-open[fy])),fmtUSD(Math.max(0,initT-openT)))
    line('   Open roles (not filled yet)',fy=>fmtUSD(open[fy]),fmtUSD(openT),{color:'B9770E'})
    line('   Total initiative cost',fy=>fmtUSD(sumFy(costed,fy,key)),fmtUSD(initT),{bold:true})
    if(key==='cost'){
      const planned=costed.filter((x:any)=>x.state==='planned'),proposed=costed.filter((x:any)=>x.state==='proposed'),nw=costed.filter((x:any)=>x.workType==='new'),su=costed.filter((x:any)=>x.workType!=='new')
      line('      Planned · proposed',fy=>`${fmtK(sumFy(planned,fy))} · ${fmtK(sumFy(proposed,fy))}`,`${fmtK(sumAll(planned))} · ${fmtK(sumAll(proposed))}`,{color:MUTED})
      line('      New · sustain',fy=>`${fmtK(sumFy(nw,fy))} · ${fmtK(sumFy(su,fy))}`,`${pctOf(sumAll(nw),initT)} · ${pctOf(sumAll(su),initT)} (target ${100-(Number(strategy.bau_pct)||0)}/${Number(strategy.bau_pct)||0})`,{color:MUTED})
    }
    table(slide,rows,0.75,2.45,[3.4,...fys.map(()=>(12.2-3.4-1.6)/cols),1.6])
    note(slide,`Full cost of ownership: ${key==='cost'?'everyone on the teams':'every contractor on the teams'}, 8 hours × every working day of the fiscal year × their rate, assigned or not. Allocated: the part of that time assigned to initiatives in this strategy. Open roles are roster roles with no one in them yet, costed at the role's rate: cost on top of the people you have.`)
  }
  // Groups (teams or vendors): full cost, allocated and % by FY, four groups to a slide
  const groupSlides=(title:string,groups:{label:string,list:any[]}[],noteText:string)=>{
    const g0=(title.split(' · ')[1]||'').replace(/^by /,'');const header=[th(g0?g0[0].toUpperCase()+g0.slice(1):'Group',{align:'left'}),...fys.map(fy=>th(fyLabel(fy))),th('Total')]
    const blocks:any[][]=[]
    const tot=(list:any[],k:'full'|'alloc')=>fys.reduce((t:number,fy:number)=>t+list.reduce((u:number,x:any)=>u+(x[k][fy]||0),0),0)
    for(const g of groups){
      const fy=(k:'full'|'alloc',f:number)=>g.list.reduce((u:number,x:any)=>u+(x[k][f]||0),0)
      const F=tot(g.list,'full'),A=tot(g.list,'alloc')
      blocks.push([
        [band(`${g.label} · ${g.list.length} ${g.list.length===1?'person':'people'}`,cols+2)],
        [td('   Full cost of ownership',{align:'left'}),...fys.map(f=>td(fmtK(fy('full',f)))),td(fmtUSD(F),{bold:true})],
        [td('   Allocated to initiatives',{align:'left'}),...fys.map(f=>td(fmtK(fy('alloc',f)))),td(fmtUSD(A),{bold:true})],
        [td('   % allocated',{align:'left',bold:true}),...fys.map(f=>td(pctOf(fy('alloc',f),fy('full',f)),{bold:true})),td(pctOf(A,F),{bold:true})],
        [td('   Not allocated',{align:'left',color:'B9770E'}),...fys.map(f=>td(fmtK(Math.max(0,fy('full',f)-fy('alloc',f))),{color:'B9770E'})),td(fmtUSD(Math.max(0,F-A)),{bold:true,color:'B9770E'})],
      ])
    }
    const colW=[3,...fys.map(()=>(12.2-3-1.6)/cols),1.6]
    if(!blocks.length){const sl=baseSlide(pptx,strategy,title);note(sl,'No one here.',2);return}
    for(let i=0,n=1;i<blocks.length;i+=4,n++){
      const slide=baseSlide(pptx,strategy,`${title}${n>1?' (continued)':''}`)
      table(slide,[header,...blocks.slice(i,i+4).flat()],0.75,1.3,colW)
      note(slide,noteText)
    }
  }
  // People: allocated, full cost and % by FY, grouped
  const peopleSlides=(title:string,groups:{label:string,list:any[]}[],showVendor:boolean,noteText:string)=>{
    const header=[th(showVendor?'Contractor':'Person',{align:'left'}),th(showVendor?'Role · team':'Role',{align:'left'}),...fys.map(fy=>th(fyLabel(fy))),th('Allocated'),th('Full cost'),th('%'),th('Working on',{align:'left'})]
    const body:any[]=[]
    for(const g of groups){
      const A=g.list.reduce((t:number,x:any)=>t+sumO(x.alloc),0),F=g.list.reduce((t:number,x:any)=>t+sumO(x.full),0)
      body.push([band(`${g.label} · ${fmtUSD(A)} of ${fmtUSD(F)} allocated (${pctOf(A,F)})`,cols+6)])
      for(const x of g.list){
        const a=sumO(x.alloc),f=sumO(x.full)
        const role=(x.role||'—')+(showVendor?(x.team?` · ${x.team}`:''):(x.person.type==='contractor'?` · contractor${x.person.vendor?` (${x.person.vendor})`:''}`:''))
        const leaves=x.person.termination_date?` · leaves ${fmtMon(x.person.termination_date)}`:''
        body.push([td(x.person.name+leaves,{align:'left',bold:true}),td(role,{align:'left',color:MUTED,fontSize:8}),
          ...fys.map(fy=>{const v=x.full[fy]?Math.round((x.alloc[fy]||0)/x.full[fy]*100):0;return td(v<1?'·':v+'%',{bold:v>=1,color:v<1?'B8BEC6':v>=99.5?'1E8449':'B9770E'})}),
          td(a?fmtK(a):'—',{bold:!!a}),td(fmtK(f),{color:MUTED}),td(pctOf(a,f),{bold:true}),td(x.projects.join(', ')||'Available',{align:'left',fontSize:8,color:x.projects.length?INK:MUTED})])
      }
    }
    const fw=(12.2-2.0-2.2-0.9-0.9-0.6-2.8)/cols
    const colW=[2.0,2.2,...fys.map(()=>fw),0.9,0.9,0.6,2.8]
    const per=18
    if(!body.length){const sl=baseSlide(pptx,strategy,title);note(sl,'No one here.',2);return}
    for(let i=0,n=1;i<body.length;i+=per,n++){
      const slide=baseSlide(pptx,strategy,`${title}${n>1?' (continued)':''}`)
      table(slide,[header,...body.slice(i,i+per)],0.75,1.3,colW)
      note(slide,noteText)
    }
  }

  // ═══ Section A · Everyone ═══
  divider('Budget · everyone','Employees and contractors together. First the full cost of ownership (everyone on the teams, assigned or not) against what\'s allocated to initiatives, then by team, by initiative and by person.')
  ownershipSlide('Everyone · cost of ownership vs allocated',E,'cost','person','people')
  if(!costed.length){const sl=baseSlide(pptx,strategy,'Everyone · by initiative');note(sl,'Nothing is costed yet: assign people to initiatives in this strategy.',2)}
  groupSlides('Everyone · by team',r.personTeams.map((t:string)=>({label:t,list:E.list.filter((x:any)=>x.team===t)})).filter((g:any)=>g.list.length),
    'Each team\'s people at their full cost of ownership, and the part allocated to initiatives in this strategy. People count under their own team, whatever initiatives they work on.')
  // A3 · Everyone · by initiative, grouped by team (continues over as many slides as needed)
  {
    const header=[th('Initiative',{align:'left'}),th('Dates',{align:'left'}),th('People',{align:'left'}),...fys.map(fy=>th(fyLabel(fy))),th('Total'),th('% of full'),th('CapEx'),th('OpEx')]
    const body:any[]=[]
    for(const g of r.byTeam){
      body.push({h:0.28,cells:[band(g.team.toUpperCase(),cols+7)]})
      for(const x of g.list){
        const names=r.peopleText(x)||'No one assigned yet'
        const tag=(x.state==='proposed'?' (proposed)':'')+(x.workType==='sustain'?' · sustain':x.workType==='saas'?' · SaaS':'')
        const dates=x.s&&x.e?`${fmtMon(x.s)} – ${fmtMon(x.e)}`:'No dates'
        const costedRow=x.cost?.total>0
        // Rows grow with the people list (about 48 characters a line at this size)
        const lines=Math.max(1,Math.ceil(names.length/48))
        body.push({h:Math.max(costedRow?0.5:0.28,0.12+lines*0.15),cells:[td(x.p.name+tag,{align:'left',bold:true}),td(dates,{align:'left',color:MUTED}),td(names,{align:'left',color:MUTED,fontSize:8}),
          ...(costedRow?[...fys.map(fy=>td(fyCellRuns(fyOf(x,fy,'cost'),fyOf(x,fy,'capex'),fyOf(x,fy,'opex')))),td(fmtUSD(sumAll([x])),{bold:true}),td(pctOf(sumAll([x]),fullAll),{color:MUTED}),td(fmtK(sumAll([x],'capex'))),td(fmtK(sumAll([x],'opex')))]
            :[td(`Not costed: ${x.reason||'no cost'}`,{colspan:cols+4,align:'center',color:'B9770E'})])]})
      }
      body.push({h:0.3,cells:[td(`${g.team} subtotal`,{align:'left',bold:true,color:MUTED,colspan:3}),...fys.map(fy=>td(fmtK(sumFy(g.list,fy)),{bold:true})),td(fmtUSD(sumAll(g.list)),{bold:true}),td(pctOf(sumAll(g.list),fullAll),{bold:true}),td(fmtK(sumAll(g.list,'capex')),{bold:true}),td(fmtK(sumAll(g.list,'opex')),{bold:true})]})
    }
    const fw=(12.2-2.6-1.2-2.6-1.0-0.7-0.7-0.7)/cols
    const colW=[2.6,1.2,2.6,...fys.map(()=>fw),1.0,0.7,0.7,0.7]
    let page:any[]=[],h=0,n=0
    const flush=()=>{if(!page.length)return;n++;const slide=baseSlide(pptx,strategy,`Everyone · by initiative${n>1?' (continued)':''}`);table(slide,[header,...page.map(p=>p.cells)],0.75,1.3,colW)
      note(slide,'What each initiative costs (employees and contractors, open roles included). "% of full" is its share of the full cost of ownership of everyone.');page=[];h=0}
    for(const row of body){if(h+row.h>5.4)flush();page.push(row);h+=row.h}
    flush()
  }

  peopleSlides('Everyone · by person',r.personTeams.map((t:string)=>({label:t,list:E.list.filter((x:any)=>x.team===t)})).filter((g:any)=>g.list.length),false,
    'FY columns: the share of each fiscal year\'s working days the person is allocated to initiatives in this strategy. Allocated and full cost are over all the fiscal years shown. Someone on two overlapping initiatives is split evenly between them.')

  // ═══ Section B · Contractors only ═══
  divider('Budget · contractors only','Contractors only, the same way: their full cost of ownership against what\'s allocated to initiatives, then by vendor, by person and by initiative. Every number in this section is contractors only.')
  ownershipSlide('Contractors · cost of ownership vs allocated',C,'contractor','contractor','contractors')
  const byVendor=[...new Set(C.list.map((x:any)=>x.vendor))].map((v:any)=>({label:String(v),list:C.list.filter((x:any)=>x.vendor===v)}))
    .sort((a:any,b:any)=>b.list.reduce((t:number,x:any)=>t+sumO(x.full),0)-a.list.reduce((t:number,x:any)=>t+sumO(x.full),0))
  groupSlides('Contractors · by vendor',byVendor,`Each vendor's contractors at their full cost of ownership, and the part allocated to initiatives in this strategy. All contractors: ${fmtUSD(fullC)} full cost, ${fmtUSD(sumO(C.alloc))} allocated (${pctOf(sumO(C.alloc),fullC)}).`)
  peopleSlides('Contractors · by person',byVendor,true,'FY columns: the share of each fiscal year\'s working days the contractor is allocated to initiatives in this strategy. Allocated and full cost are over all the fiscal years shown.')
  // B4 · Contractor cost by initiative, grouped by team
  {
    const header=[th('Initiative',{align:'left'}),th('Contractors',{align:'left'}),...fys.map(fy=>th(fyLabel(fy))),th('Total'),th('Of initiative'),th('% of full')]
    const body:any[]=[]
    for(const g of r.byTeam){
      const list=g.list.filter((x:any)=>sumAll([x],'contractor')>0)
      if(!list.length)continue
      body.push({h:0.28,cells:[band(`${g.team.toUpperCase()} · ${fmtUSD(sumAll(list,'contractor'))}`,cols+5)]})
      for(const x of list.sort((a:any,b:any)=>sumAll([b],'contractor')-sumAll([a],'contractor'))){
        const who=r.contractorsOn(x).join(', ')||'Open contractor roles',lines=Math.max(1,Math.ceil(who.length/48))
        body.push({h:Math.max(0.3,0.12+lines*0.15),cells:[td(x.p.name,{align:'left',bold:true}),td(who,{align:'left',color:MUTED,fontSize:8}),
          ...fys.map(fy=>td(fyOf(x,fy,'contractor')?fmtK(fyOf(x,fy,'contractor')):'·',{color:fyOf(x,fy,'contractor')?INK:'B8BEC6'})),
          td(fmtUSD(sumAll([x],'contractor')),{bold:true}),td(pctOf(sumAll([x],'contractor'),sumAll([x])),{color:MUTED}),td(pctOf(sumAll([x],'contractor'),fullC),{color:MUTED})]})
      }
    }
    const fw=(12.2-2.8-2.8-1.1-0.9-0.8)/cols
    const colW=[2.8,2.8,...fys.map(()=>fw),1.1,0.9,0.8]
    let page:any[]=[],h=0,n=0
    const flush=()=>{if(!page.length)return;n++;const slide=baseSlide(pptx,strategy,`Contractors · by initiative${n>1?' (continued)':''}`);table(slide,[header,...page.map(pp=>pp.cells)],0.75,1.3,colW)
      note(slide,'Contractor cost of each initiative (open contractor roles included). "Of initiative": the contractor share of that initiative\'s cost. "% of full": its share of all contractors\' full cost of ownership.');page=[];h=0}
    for(const row of body){if(h+row.h>5.4)flush();page.push(row);h+=row.h}
    if(!body.length){const sl=baseSlide(pptx,strategy,'Contractors · by initiative');note(sl,'No contractor cost on any initiative.',2)}
    flush()
  }
}
