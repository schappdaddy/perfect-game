// The monthly roadmap alignment deck, downloaded from the Stakeholder tab. Same sections, in
// the same order, as the prep page (see AlignmentModel): initiatives → the month's release →
// roadmap → the quarter's releases by month → decisions and asks → milestones → intake.
import { titleSlide, tableSlides, planModel, type PlanInput, type Cell } from './PlanDeck'
import { drawBoard, drawProgress } from './PlanningPptx'
import { addStrategySlides } from './StrategyPptx'
import { fmtMonthKey } from './Releases'
import { fmtDate, deployedStatus, SECTION_TITLES, type AlignModel, type SectionKey } from './AlignmentModel'

const INK='1F2A3C',MUTED='6B7280',CREAM='FDFBF0',ORANGE='E07B2A',LINE='D9DEE5',GOLD='C8973A',BAR='2F3742'
const RAGC:any={Red:'C0392B',Amber:'B8860B',Green:'1E8449'}
const STC=(s:string)=>deployedStatus(s)?'1E8449':s==='Ready to Release'?'27AE60':s==='Blocked'?'C0392B':['Backlog','Ready','To Do','New'].includes(s)?MUTED:'2E86C1'
const tr=(t:string,n:number)=>!t?'':t.length>n?t.slice(0,n-1)+'…':t

function frame(pptx:any,title:string,sub:string){
  const s=pptx.addSlide();s.background={color:CREAM}
  s.addShape(pptx.ShapeType.rect,{x:0.25,y:0,w:0.28,h:7.5,fill:{color:BAR},line:{color:BAR}})
  s.addText(title,{x:0.75,y:0.2,w:12.2,h:0.55,fontSize:26,bold:true,color:INK,margin:0})
  s.addText(sub,{x:0.75,y:0.75,w:12.2,h:0.28,fontSize:12,bold:true,color:ORANGE,margin:0})
  return s
}
function tiles(pptx:any,s:any,y:number,list:[string,number|string,string?][]){
  const X0=0.75,W=12.3,GAP=0.15,w=(W-GAP*(list.length-1))/list.length
  list.forEach(([label,val,color],i)=>{
    const x=X0+i*(w+GAP)
    s.addShape(pptx.ShapeType.rect,{x,y,w,h:1.0,fill:{color:'FFFFFF'},line:{color:LINE,width:0.75}})
    s.addShape(pptx.ShapeType.rect,{x,y,w:0.07,h:1.0,fill:{color:color||INK},line:{color:color||INK,width:0}})
    s.addText(String(val),{x:x+0.2,y:y+0.08,w:w-0.3,h:0.55,fontSize:28,bold:true,color:color||INK,margin:0})
    s.addText(label,{x:x+0.2,y:y+0.62,w:w-0.3,h:0.3,fontSize:11,color:MUTED,margin:0})
  })
}
function box(pptx:any,s:any,x:number,y:number,w:number,h:number,title:string,lines:{t:string,c?:string,b?:boolean}[],empty:string){
  s.addShape(pptx.ShapeType.rect,{x,y,w,h,fill:{color:'FFFFFF'},line:{color:LINE,width:0.75}})
  s.addText(title,{x:x+0.12,y:y+0.06,w:w-0.24,h:0.3,fontSize:11.5,bold:true,color:INK,margin:0})
  const LH=0.21,max=Math.floor((h-0.45)/LH)
  const shown=lines.length>max?lines.slice(0,max-1):lines
  const runs:any[]=shown.map((l,ix)=>({text:l.t,options:{color:l.c||INK,bold:!!l.b,breakLine:ix<shown.length-1||lines.length>shown.length}}))
  if(lines.length>shown.length)runs.push({text:`+ ${lines.length-shown.length} more`,options:{italic:true,color:MUTED}})
  if(!lines.length)runs.push({text:empty,options:{italic:true,color:'9AA3AF'}})
  s.addText(runs,{x:x+0.12,y:y+0.38,w:w-0.24,h:h-0.45,fontSize:9.5,valign:'top',margin:0,paraSpaceAfter:1})
}

// A Gantt of dated initiatives over the roadmap months
function roadmapSlides(pptx:any,m:AlignModel,sub:string,title='Roadmap'){
  const rows=m.roadmap,months=m.roadMonths,PER=16
  const pages=Math.max(1,Math.ceil(rows.length/PER))
  for(let pg=0;pg<pages;pg++){
    const s=frame(pptx,title,`${m.roadQuarters[0].label} – ${m.roadQuarters[2].label} · ${sub}${pages>1?` · ${pg+1} of ${pages}`:''}`)
    const LX=0.75,LW=3.6,GX=LX+LW,GW=13.05-GX,TOP=1.2,RH=0.33,cw=GW/months.length
    const idx=(iso:string)=>{const k=iso.slice(0,7);const i=months.indexOf(k);if(i>=0){const d=Number(iso.slice(8,10));return i+(d-1)/31}return k<months[0]?0:months.length}
    // Quarter and month header
    m.roadQuarters.forEach((q,qi)=>{
      s.addShape(pptx.ShapeType.rect,{x:GX+qi*3*cw,y:TOP,w:3*cw,h:0.26,fill:{color:BAR},line:{color:'FFFFFF',width:0.5}})
      s.addText(q.label,{x:GX+qi*3*cw,y:TOP,w:3*cw,h:0.26,fontSize:10,bold:true,color:'FFFFFF',align:'center',valign:'middle',margin:0})
    })
    months.forEach((k,i)=>{
      const cur=k===m.month
      s.addShape(pptx.ShapeType.rect,{x:GX+i*cw,y:TOP+0.26,w:cw,h:0.24,fill:{color:cur?'F6E3B4':'EEF1F5'},line:{color:'FFFFFF',width:0.5}})
      s.addText(fmtMonthKey(k).slice(0,3),{x:GX+i*cw,y:TOP+0.26,w:cw,h:0.24,fontSize:9,bold:cur,color:INK,align:'center',valign:'middle',margin:0})
    })
    const y0=TOP+0.56,page=rows.slice(pg*PER,(pg+1)*PER)
    const hgt=page.length*RH
    months.forEach((k,i)=>{if(k===m.month)s.addShape(pptx.ShapeType.rect,{x:GX+i*cw,y:y0,w:cw,h:Math.max(hgt,0.3),fill:{color:'FBF3E0'},line:{color:'FBF3E0',width:0}})})
    page.forEach((r:any,ix:number)=>{
      const y=y0+ix*RH,p=r.p
      s.addShape(pptx.ShapeType.line,{x:LX,y:y+RH,w:13.05-LX,h:0,line:{color:LINE,width:0.5}})
      s.addText([{text:tr(p.name,40),options:{bold:true,color:INK}},{text:`  ${r.team||''}${r.proposed?' · PROPOSED':''}`,options:{color:r.proposed?'B9770E':MUTED,fontSize:7.5}}],{x:LX,y,w:LW-0.1,h:RH,fontSize:9,valign:'middle',margin:0})
      const a=idx(p.start_date),b=p.ongoing?months.length:idx(p.end_date)+1/31
      if(b<=0||a>=months.length)return
      const x=GX+Math.max(0,a)*cw,w=Math.max(0.08,(Math.min(months.length,b)-Math.max(0,a))*cw)
      const fill=r.closed?'9AA3AF':r.proposed?'F2C6A0':(p.color||'#2E5E8C').replace('#','')
      s.addShape(pptx.ShapeType.roundRect,{x,y:y+0.07,w,h:RH-0.14,fill:{color:fill},line:{color:r.rag==='Red'?'C0392B':r.rag==='Amber'?'D4A017':fill,width:r.rag==='Red'||r.rag==='Amber'?1.5:0},rectRadius:0.05})
      const label=[r.status,r.goLive?`go-live ${fmtMonthKey(r.goLive).slice(0,3)}`:''].filter(Boolean).join(' · ')
      if(w>1.1)s.addText(tr(label,Math.floor(w*14)),{x:x+0.05,y:y+0.07,w:w-0.1,h:RH-0.14,fontSize:7.5,bold:true,color:r.proposed?'6E3B0E':'FFFFFF',valign:'middle',margin:0})
    })
    if(!rows.length)s.addText('No dated initiatives in these quarters.',{x:LX,y:y0+0.1,w:10,h:0.3,fontSize:12,italic:true,color:MUTED})
    s.addText([{text:'■',options:{color:'F2C6A0'}},{text:' proposed   '},{text:'■',options:{color:'9AA3AF'}},{text:' done   red/amber outline = RAG   shaded column = this month\'s release'+(m.undated.length?`   · ${m.undated.length} active initiative${m.undated.length!==1?'s':''} with no dates aren't shown`:'')}],
      {x:0.75,y:7.1,w:12.3,h:0.25,fontSize:8.5,color:MUTED,margin:0})
  }
}

export async function exportAlignmentPptx({model:m,include,strategy,strategyCtx,plan,fileName}:{model:AlignModel,include:Record<SectionKey,boolean>,strategy:any,strategyCtx:any,plan:Omit<PlanInput,'start'|'team'|'wt'>,fileName:string}){
  const PptxGenJS=(await import('pptxgenjs')).default
  const pptx=new PptxGenJS()
  pptx.layout='LAYOUT_WIDE'
  const stamp=new Date().toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric'})
  const sub=`Retail Technology · ${stamp}`
  const R=m.release
  const order=(Object.keys(SECTION_TITLES) as SectionKey[]).filter(k=>include[k])
  const num=(k:SectionKey)=>String(order.indexOf(k)+1).padStart(2,'0')
  const T=(k:SectionKey,t?:string)=>`${num(k)}  ${t||SECTION_TITLES[k]}`
  titleSlide(pptx,'Roadmap alignment',[`${m.monthLabel} · Retail Technology`,
    order.map(k=>k==='release'?`${m.monthLabel} release`:SECTION_TITLES[k]).join('  ·  '),`Exported ${stamp}`])

  // 1 Initiatives
  if(include.initiatives){
    const S=m.initSummary
    const s=frame(pptx,T('initiatives','Initiatives at a glance'),`Every active initiative and those done in FY${String(m.fy).slice(-2)} · ${sub}`)
    tiles(pptx,s,1.25,[['Active initiatives',S.active],['Red',S.red,RAGC.Red],['Amber',S.amber,RAGC.Amber],['Green',S.green,RAGC.Green],['Proposed',S.proposed,'B9770E'],[`Done in FY${String(m.fy).slice(-2)}`,S.doneFy,'1E8449']])
    const byStatus=new Map<string,number>();m.initRows.filter(r=>!r.closed).forEach(r=>byStatus.set(r.status,(byStatus.get(r.status)||0)+1))
    box(pptx,s,0.75,2.5,6.05,4.4,'By status',[...byStatus.entries()].map(([k,v])=>({t:`${k}: ${v}`,c:STC(k),b:true})),'No active initiatives.')
    const watch=m.initRows.filter(r=>!r.closed&&(r.rag==='Red'||r.rag==='Amber'))
    box(pptx,s,7.0,2.5,6.05,4.4,'Red and Amber',watch.map(r=>({t:`${r.rag==='Red'?'●':'◐'} ${r.p.name} · ${r.status}${r.update?.blockers?` · ${tr(r.update.blockers,70)}`:''}`,c:RAGC[r.rag]})),'Nothing Red or Amber.')
    tableSlides(pptx,T('initiatives'),`Status, timeline and latest update · ${sub}`,['Initiative','Jira','Team','RAG','Timeline','Go-live','Stories done','Latest update'],[2.9,0.9,0.7,0.7,2.3,0.9,0.9,3.0],
      m.initRows.map(r=>({group:r.group,cells:[r.p.name+(r.proposed?' (proposed)':''),r.key,r.team,{text:r.rag||'—',color:RAGC[r.rag]||MUTED,bold:true},r.timeline||'No dates',r.goLive?fmtMonthKey(r.goLive).slice(0,3)+' '+r.goLive.slice(2,4):'',r.progress.n?`${r.progress.done}/${r.progress.n}`:'',
        r.update?`${fmtDate(String(r.update.created_at).slice(0,10))}: ${tr(r.update.update_text||'',110)}`:''] as Cell[]})),0,15)
  }

  // 2 The month's release
  if(include.release){
    const C=R.counts
    const s=frame(pptx,T('release',R.label),R.blocked?`No release this month · ${sub}`:`${R.date?`Goes out ${fmtDate(R.date)}`:'Release date not set'}${R.lock?` · scope lock ${fmtDate(R.lock)}${R.lockPassed?' (passed)':''}`:''} · ${sub}`)
    tiles(pptx,s,1.2,[['In the release',C.total],['Completed',C.deployed,'1E8449'],['Ready to release',C.ready,'27AE60'],['In progress',C.fly,'2E86C1'],['Not started',C.notStarted,MUTED],['Initiatives going live',C.goLives,GOLD]])
    if(R.progress)drawProgress(pptx,s,0.75,2.35,12.3,R.progress as any,false,true)
    const BY=3.0,BH=1.95,BW=(12.3-0.3)/3
    const bx=(i:number)=>0.75+(i%3)*(BW+0.15),byy=(i:number)=>BY+Math.floor(i/3)*(BH+0.12)
    box(pptx,s,bx(0),byy(0),BW,BH,'Going live',R.goLives.map((p:any)=>({t:`◈ ${p.name} · ${p.status}`,b:true})),'No initiative goes live in this release.')
    box(pptx,s,bx(1),byy(1-0),BW,BH,'By initiative',R.byInit.map(g=>({t:`${tr(g.home,38)}: ${g.done}/${g.rows.length} done`,c:g.done===g.rows.length?'1E8449':INK})),'Nothing tagged to this release yet.')
    box(pptx,s,bx(2),byy(2),BW,BH,`Milestones in ${m.monthLabel.split(' ')[0]}`,R.milestones.map(x=>({t:`${fmtDate(x.date)} · ${x.name}${x.init?` · ${x.init}`:''}${x.done?' ✓':''}`})),'No milestones this month.')
    box(pptx,s,bx(3),byy(3),BW,BH,R.lockPassed?'Not ready at scope lock':'Not ready yet',R.notReady.map(r=>({t:`${r.key?r.key+' ':''}${tr(r.name,40)} · ${r.status}`,c:r.status==='Blocked'?'C0392B':INK})),'Everything is ready to release.')
    box(pptx,s,bx(4),byy(4),BW,BH,'P1 / P2 waiting for a release',R.p12Waiting.map(r=>({t:`${r.priority} · ${r.key?r.key+' ':''}${tr(r.name,40)}`,c:r.priority==='P1'?'C0392B':'C55A11'})),'No P1/P2 work is waiting.')
    box(pptx,s,bx(5),byy(5),BW,BH,`Top of the backlog (${R.uncommittedCount} uncommitted)`,R.topBacklog.map((r,i)=>({t:`${i+1}. ${r.key?r.key+' ':''}${tr(r.name,40)}${r.priority?` · ${r.priority}`:''}`})),'Nothing uncommitted.')
    if(R.rows.length)tableSlides(pptx,T('release',`What's in the ${R.label}`),`${C.deployed+C.ready} of ${C.total} done or ready · ${C.stories} stories · ${C.bugs} bugs · ${C.epics} epics · ${sub}`,['Kind','Jira','Name','Epic','Team','Pri','Status'],[0.7,1.0,4.6,2.8,0.8,0.6,1.8],
      R.rows.map(r=>({group:r.home,cells:[r.kind,r.key,r.name,r.epic,r.team,r.priority,{text:r.status,color:STC(r.status),bold:true}] as Cell[]})),2)
  }

  // 3 Roadmap
  if(include.roadmap){
    roadmapSlides(pptx,m,sub,T('roadmap'))
    if(strategy)addStrategySlides(pptx,{...strategy,name:'Retail Technology Roadmap'},{...strategyCtx,useMain:true},{roadmap:true,budget:false,byTeam:true,withPeople:false})
  }

  // 4 The quarter's releases, month by month
  if(include.schedule){
    const Q=m.quarter
    tableSlides(pptx,T('schedule',`${Q.label} release schedule`),`Each month's release · ${sub}`,['Release','Date','Scope lock','Going live','Epics','Items','Done or ready','Milestones'],[1.4,1.0,1.0,3.6,0.7,0.7,1.3,2.6],
      Q.months.map(x=>({cells:[{text:x.label,bold:true},x.blocked?'No release':x.date?fmtDate(x.date):'Not set',x.blocked?'':x.lock?fmtDate(x.lock):'',x.goLiveNames.join(', ')||'—',String(x.epics.length),String(x.items.length),
        x.progress?{text:`${x.progress.done}/${x.progress.n} · ${x.progress.pct}%`,color:x.progress.risk==='red'?'C0392B':x.progress.risk==='amber'?'B9770E':INK,bold:true}:'—',x.milestones.map(z=>`${fmtDate(z.date)} ${z.name}`).join('; ')||'—'] as Cell[]})),0)
    // The release boards for the quarter, as on the Planning tab
    try{
      const pm=planModel({...plan,start:{fy:Q.fy,q:Q.q},team:'__all',wt:'all',hideNoRel:true} as PlanInput)
      pm.releaseSlides.filter((r:any)=>r.label.startsWith(Q.label)).forEach((r:any)=>drawBoard(pptx,T('schedule',`${Q.label} by month`),`${r.label.replace(Q.label+' · ','')} · ${sub}`,r.cols,r.opts))
    }catch(e){console.warn('Release boards left out:',e)}
  }

  // 5 Decisions and asks
  if(include.decisions){
    const D=m.decisions
    tableSlides(pptx,T('decisions'),`Flagged for stakeholder discussion · ${sub}`,['Kind','Jira','Name','Initiative / team','Status','For discussion'],[0.9,0.9,3.2,2.0,1.3,4.0],
      [...D.initiatives.map(r=>({group:'Initiatives',cells:[r.kind,r.key,r.name,r.team,`${r.status}${r.rag?` · ${r.rag}`:''}`,r.notes||'—'] as Cell[]})),
       ...D.items.map(r=>({group:'Work items',cells:[`${r.kind}${r.priority?` ${r.priority}`:''}`,r.key,r.name,[r.home,r.team].filter(Boolean).join(' · '),r.status,r.notes||'—'] as Cell[]}))],2,14)
  }

  // 6 Milestones
  if(include.milestones){
    const M=m.milestones
    const row=(x:any)=>({cells:[fmtDate(x.date),x.name,x.type,x.init,x.team,x.done?{text:'✓ Done',color:'1E8449',bold:true}:''] as Cell[]})
    tableSlides(pptx,T('milestones'),`${fmtDate(M.from)} – ${fmtDate(M.to)} · ${sub}`,['Date','Milestone','Type','Initiative','Team','Done'],[0.9,4.2,1.5,3.6,0.9,1.2],
      [...M.past.map(x=>({group:'Last month',...row(x)})),...M.thisMonth.map(x=>({group:`This month: ${m.monthLabel}`,...row(x)})),...M.ahead.map(x=>({group:'Coming up',...row(x)}))],1)
  }

  // 7 Intake
  if(include.intake){
    const I=m.intake
    tableSlides(pptx,T('intake'),`${I.rows.length} in intake · ${I.unplaced} not placed yet · backlog: ${I.backlogOpen} uncommitted (${I.backlogP12} P1/P2) · ${sub}`,['Kind','Jira','Name','Team','Pri','Initiative','Where it sits'],[0.9,0.9,4.0,0.8,0.6,2.2,2.9],
      I.rows.map(r=>({group:r.stage,cells:[r.label,r.key,r.name,r.team,r.priority,r.home,{text:r.place.text,color:r.place.placed?INK:'C0392B',bold:!r.place.placed}] as Cell[]})),2)
  }
  await pptx.writeFile({fileName:fileName+'.pptx'})
}
export const alignmentFileName=(m:AlignModel)=>`Roadmap alignment ${m.monthLabel}`
