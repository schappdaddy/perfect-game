// The monthly roadmap alignment deck, downloaded from the Stakeholder tab. Its audience is the
// leaders of stakeholder teams around the world: what's shipping and when, what it means,
// what's at risk and what needs their decision. So it stays at initiative, release and
// feature level: no story rows, points, sprints or readiness detail (that stays on the page
// for prep). Ready to Release counts as done here: to a stakeholder they're the same.
// Same seven sections, in the same order, as the prep page (see AlignmentModel).
import { titleSlide } from './PlanDeck'
import { fmtMonthKey } from './Releases'
import { fmtDate, stakeholderStatus, SECTION_TITLES, type AlignModel, type SectionKey } from './AlignmentModel'

const INK='1F2A3C',MUTED='6B7280',CREAM='FDFBF0',ORANGE='E07B2A',LINE='D9DEE5',GOLD='C8973A',BAR='2F3742',SUB='EEF1F5'
const GREEN='1E8449',AMBERC='B9770E',RED='C0392B'
const HEALTH:any={Red:{t:'Off track',c:RED},Amber:{t:'At risk',c:AMBERC},Green:{t:'On track',c:GREEN}}
const tr=(t:string,n:number)=>!t?'':t.length>n?t.slice(0,n-1)+'…':t
const monYY=(iso?:string|null)=>{if(!iso)return '';const[y,m]=iso.split('-').map(Number);return new Date(y,m-1,1).toLocaleDateString('en-US',{month:'short'})+' '+String(y).slice(2)}
const monthName=(k:string)=>{const[y,m]=k.split('-').map(Number);return new Date(y,m-1,1).toLocaleDateString('en-US',{month:'long'})}

function frame(pptx:any,title:string,sub:string){
  const s=pptx.addSlide();s.background={color:CREAM}
  s.addShape(pptx.ShapeType.rect,{x:0.25,y:0,w:0.28,h:7.5,fill:{color:BAR},line:{color:BAR}})
  s.addText(title,{x:0.75,y:0.25,w:12.2,h:0.6,fontSize:28,bold:true,color:INK,margin:0})
  s.addText(sub,{x:0.75,y:0.85,w:12.2,h:0.3,fontSize:13,bold:true,color:ORANGE,margin:0})
  return s
}
function tiles(pptx:any,s:any,y:number,list:[string,number|string,string?][],x0=0.75,W=12.3){
  const GAP=0.15,w=(W-GAP*(list.length-1))/list.length
  list.forEach(([label,val,color],i)=>{
    const x=x0+i*(w+GAP)
    s.addShape(pptx.ShapeType.rect,{x,y,w,h:1.0,fill:{color:'FFFFFF'},line:{color:LINE,width:0.75}})
    s.addShape(pptx.ShapeType.rect,{x,y,w:0.07,h:1.0,fill:{color:color||INK},line:{color:color||INK,width:0}})
    s.addText(String(val),{x:x+0.2,y:y+0.08,w:w-0.3,h:0.55,fontSize:30,bold:true,color:color||INK,margin:0})
    s.addText(label,{x:x+0.2,y:y+0.63,w:w-0.3,h:0.3,fontSize:12,color:MUTED,margin:0})
  })
}
type Ln={t:string,c?:string,b?:boolean,sub?:string}
// A titled panel of short lines (a line can carry a smaller second line)
function panel(pptx:any,s:any,x:number,y:number,w:number,h:number,title:string,lines:Ln[],empty:string,fs=12){
  s.addShape(pptx.ShapeType.rect,{x,y,w,h,fill:{color:'FFFFFF'},line:{color:LINE,width:0.75}})
  s.addShape(pptx.ShapeType.rect,{x,y,w,h:0.38,fill:{color:SUB},line:{color:LINE,width:0.75}})
  s.addText(title,{x:x+0.14,y,w:w-0.28,h:0.38,fontSize:12.5,bold:true,color:INK,margin:0,valign:'middle'})
  const per=(l:Ln)=>l.sub?2:1,LH=fs/72*1.5,max=Math.floor((h-0.55)/LH)
  const shown:Ln[]=[];let used=0
  for(const l of lines){const reserve=lines.length>shown.length+1?1:0;if(used+per(l)>max-reserve)break;shown.push(l);used+=per(l)}
  const runs:any[]=[]
  shown.forEach(l=>{runs.push({text:l.t,options:{color:l.c||INK,bold:!!l.b,breakLine:true}});if(l.sub)runs.push({text:l.sub,options:{color:MUTED,fontSize:fs-2,breakLine:true}})})
  if(lines.length>shown.length)runs.push({text:`+ ${lines.length-shown.length} more`,options:{italic:true,color:MUTED}})
  if(!lines.length)runs.push({text:empty,options:{italic:true,color:'9AA3AF'}})
  s.addText(runs,{x:x+0.14,y:y+0.48,w:w-0.28,h:h-0.55,fontSize:fs,valign:'top',margin:0,paraSpaceAfter:3})
}
function bar(pptx:any,s:any,x:number,y:number,w:number,parts:[number,string][],total:number){
  s.addShape(pptx.ShapeType.rect,{x,y,w,h:0.16,fill:{color:'DDE3EA'},line:{color:'DDE3EA',width:0}})
  let bx=x
  for(const[n,c] of parts){if(!n||!total)continue;const bw=w*n/total;s.addShape(pptx.ShapeType.rect,{x:bx,y,w:bw,h:0.16,fill:{color:c},line:{color:c,width:0}});bx+=bw}
}
// A readable table: few columns, larger type, group bands, a set number of rows a slide
// A readable table: few columns, larger type, group bands, a set number of rows a slide.
// first: draws something above the table on the first slide (which then holds firstPer rows from y0)
function table(pptx:any,title:string,sub:string,header:string[],colW:number[],rows:{group?:string,cells:any[]}[],per=9,first?:{draw:(s:any)=>void,y:number,per:number}){
  const pages:any[][]=[];let page:any[]=[],last:string|undefined,n=0
  const cap=()=>pages.length===0&&first?first.per:per
  for(const r of rows){
    if(n>=cap()){pages.push(page);page=[];n=0;last=undefined}
    if(r.group!==undefined&&r.group!==last){page.push([{text:r.group,options:{colspan:header.length,bold:true,color:INK,fill:{color:SUB},fontSize:11}}]);last=r.group}
    page.push(r.cells.map(c=>typeof c==='string'?{text:c,options:{fontSize:11,color:INK}}:c));n++
  }
  if(page.length||!pages.length)pages.push(page)
  pages.forEach((p,ix)=>{
    const s=frame(pptx,title,sub+(pages.length>1?` · ${ix+1} of ${pages.length}`:''))
    if(ix===0&&first)first.draw(s)
    if(p.length)s.addTable([header.map(t=>({text:t,options:{bold:true,color:'FFFFFF',fill:{color:BAR},fontSize:11}})),...p],{x:0.75,y:ix===0&&first?first.y:1.35,colW,border:{type:'solid',pt:0.5,color:LINE},fontFace:'Calibri',margin:[4,6,4,6],valign:'middle'})
  })
}
const nameCell=(name:string,desc:string,tag?:string)=>({text:[{text:name,options:{bold:true,color:INK,fontSize:11.5,breakLine:!!desc||!!tag}},...(tag?[{text:tag,options:{bold:true,color:AMBERC,fontSize:8.5,breakLine:!!desc}}]:[]),...(desc?[{text:desc,options:{color:MUTED,fontSize:9.5}}]:[])],options:{}})
const plural=(n:number,one:string,many:string)=>`${n} ${n===1?one:many}`

// Initiatives on a time line over the roadmap's three quarters
function roadmapSlides(pptx:any,m:AlignModel,title:string,sub:string){
  const rows=m.roadmap.filter(r=>!r.closed),months=m.roadMonths,PER=13
  const pages=Math.max(1,Math.ceil(rows.length/PER))
  for(let pg=0;pg<pages;pg++){
    const s=frame(pptx,title,`${m.roadQuarters[0].label} – ${m.roadQuarters[2].label} · ${sub}${pages>1?` · ${pg+1} of ${pages}`:''}`)
    const LX=0.75,LW=3.4,GX=LX+LW,GW=13.05-GX,TOP=1.35,RH=0.4,cw=GW/months.length
    const idx=(iso:string)=>{const k=iso.slice(0,7);const i=months.indexOf(k);if(i>=0){const d=Number(iso.slice(8,10));return i+(d-1)/31}return k<months[0]?0:months.length}
    m.roadQuarters.forEach((q,qi)=>{
      s.addShape(pptx.ShapeType.rect,{x:GX+qi*3*cw,y:TOP,w:3*cw,h:0.3,fill:{color:BAR},line:{color:'FFFFFF',width:0.5}})
      s.addText(q.label,{x:GX+qi*3*cw,y:TOP,w:3*cw,h:0.3,fontSize:11,bold:true,color:'FFFFFF',align:'center',valign:'middle',margin:0})
    })
    months.forEach((k,i)=>{
      const cur=k===m.month
      s.addShape(pptx.ShapeType.rect,{x:GX+i*cw,y:TOP+0.3,w:cw,h:0.28,fill:{color:cur?'F6E3B4':SUB},line:{color:'FFFFFF',width:0.5}})
      s.addText(fmtMonthKey(k).slice(0,3),{x:GX+i*cw,y:TOP+0.3,w:cw,h:0.28,fontSize:10,bold:cur,color:INK,align:'center',valign:'middle',margin:0})
    })
    const y0=TOP+0.64,page=rows.slice(pg*PER,(pg+1)*PER)
    months.forEach((k,i)=>{if(k===m.month)s.addShape(pptx.ShapeType.rect,{x:GX+i*cw,y:y0,w:cw,h:Math.max(page.length*RH,0.3),fill:{color:'FBF3E0'},line:{color:'FBF3E0',width:0}})})
    page.forEach((r:any,ix:number)=>{
      const y=y0+ix*RH,p=r.p
      s.addShape(pptx.ShapeType.line,{x:LX,y:y+RH,w:13.05-LX,h:0,line:{color:LINE,width:0.5}})
      s.addText([{text:tr(p.name,34),options:{bold:true,color:INK}},...(r.team?[{text:`  ${r.team}`,options:{color:MUTED,fontSize:8.5}}]:[])],{x:LX,y,w:LW-0.1,h:RH,fontSize:11,valign:'middle',margin:0})
      const a=idx(p.start_date),b=p.ongoing?months.length:idx(p.end_date)+1/31
      if(b<=0||a>=months.length)return
      const x=GX+Math.max(0,a)*cw,w=Math.max(0.1,(Math.min(months.length,b)-Math.max(0,a))*cw)
      const h=HEALTH[r.rag],flag=h&&r.rag!=='Green',fill=r.proposed?'F2C6A0':(p.color||'#2E5E8C').replace('#','')
      s.addShape(pptx.ShapeType.roundRect,{x,y:y+0.08,w,h:RH-0.16,fill:{color:fill},line:{color:flag?h.c:fill,width:flag?2:0},rectRadius:0.06})
      const label=r.proposed?'Proposed':r.goLive?`Go-live ${monthName(r.goLive)}`:''
      if(label&&w>0.9)s.addText(label,{x:x+0.06,y:y+0.08,w:w-0.12,h:RH-0.16,fontSize:9,bold:true,color:r.proposed?'6E3B0E':'FFFFFF',valign:'middle',margin:0})
    })
    if(!rows.length)s.addText('No dated initiatives in these quarters.',{x:LX,y:y0+0.1,w:10,h:0.3,fontSize:13,italic:true,color:MUTED})
    s.addText([{text:'■',options:{color:'F2C6A0'}},{text:' proposed, not committed    '},{text:'▭',options:{color:AMBERC,bold:true}},{text:' at risk    '},{text:'▭',options:{color:RED,bold:true}},{text:' off track    shaded column: this month'}],
      {x:0.75,y:7.05,w:12.3,h:0.25,fontSize:9.5,color:MUTED,margin:0})
  }
}

export async function exportAlignmentPptx({model:m,include,fileName}:{model:AlignModel,include:Record<SectionKey,boolean>,fileName:string,[k:string]:any}){
  const PptxGenJS=(await import('pptxgenjs')).default
  const pptx=new PptxGenJS()
  pptx.layout='LAYOUT_WIDE'
  const stamp=new Date().toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric'})
  const sub='Retail Technology'
  const R=m.release,MON=monthName(m.month)
  const order=(Object.keys(SECTION_TITLES) as SectionKey[]).filter(k=>include[k])
  const names:Record<SectionKey,string>={initiatives:'Where our initiatives stand',release:`The ${MON} release`,roadmap:'The roadmap',backlog:'Initiative backlog: not on the roadmap yet',schedule:`${m.quarter.label} releases`,decisions:'Decisions we need from you',milestones:'Milestones',intake:'New ideas coming in'}
  const T=(k:SectionKey,t?:string)=>`${String(order.indexOf(k)+1).padStart(2,'0')}  ${t||names[k]}`
  titleSlide(pptx,`Roadmap alignment · ${MON} ${m.month.slice(0,4)}`,['Retail Technology',stamp])

  // Agenda: the sections in this deck, numbered as their slides are
  {
    const s=frame(pptx,'Agenda',`Roadmap alignment · ${MON} ${m.month.slice(0,4)} · ${sub}`)
    const BLURB:Record<SectionKey,string>={initiatives:'Status and health of every initiative',release:`What ships in the ${MON} release`,roadmap:'Initiatives over the next three quarters',
      backlog:'Initiatives waiting for a slot on the roadmap',schedule:"This quarter's releases, month by month",decisions:'What we need you to decide',milestones:'What we hit and what is coming',intake:'New ideas and where they sit'}
    const n=order.length,top=1.5,rowH=Math.min(0.68,(6.9-top)/Math.max(n,1))
    order.forEach((k,i)=>{
      const y=top+i*rowH
      s.addText(String(i+1).padStart(2,'0'),{x:0.75,y,w:0.9,h:rowH,fontSize:26,bold:true,color:GOLD,margin:0,valign:'middle'})
      s.addText([{text:names[k],options:{bold:true,fontSize:18,color:INK,breakLine:true}},{text:BLURB[k],options:{fontSize:12,color:MUTED}}],{x:1.7,y,w:11.2,h:rowH,margin:0,valign:'middle'})
      if(i<n-1)s.addShape(pptx.ShapeType.line,{x:1.7,y:y+rowH,w:11.3,h:0,line:{color:LINE,width:0.5}})
    })
  }

  // 1 Initiatives
  if(include.initiatives){
    const S=m.initSummary,FY=`FY${String(m.fy).slice(-2)}`
    // One slide: a status strip, then every initiative
    const strip=(sl:any)=>{
      const chips:[string,number,string][]=[['active',S.active,INK],['on track',S.green,GREEN],['at risk',S.amber,AMBERC],['off track',S.red,RED],['proposed',S.proposed,ORANGE],[`delivered in ${FY}`,S.doneFy,GREEN]]
      const W=12.3,GAP=0.12,w=(W-GAP*(chips.length-1))/chips.length
      chips.forEach(([l,v,c],i)=>{const x=0.75+i*(w+GAP)
        sl.addShape(pptx.ShapeType.rect,{x,y:1.3,w,h:0.55,fill:{color:'FFFFFF'},line:{color:LINE,width:0.75}})
        sl.addShape(pptx.ShapeType.rect,{x,y:1.3,w:0.06,h:0.55,fill:{color:c},line:{color:c,width:0}})
        sl.addText([{text:String(v),options:{bold:true,fontSize:20,color:c}},{text:`  ${l}`,options:{fontSize:11,color:MUTED}}],{x:x+0.16,y:1.3,w:w-0.2,h:0.55,margin:0,valign:'middle'})})
    }
    const order3=(r:any)=>r.closed||stakeholderStatus(r.status)==='Done'?2:['Backlog','Ready'].includes(r.status)?1:0
    const grp=(r:any)=>[`In delivery`,'Planned, not started',`Delivered in ${FY}`][order3(r)]
    const rows=[...m.initRows].sort((a,b)=>order3(a)-order3(b))
    table(pptx,T('initiatives'),`${S.active} active · ${S.doneFy} delivered in ${FY} · ${sub}`,['Initiative','Team','Status','Health','Timeline','Go-live','Latest'],[3.9,0.7,1.3,1.0,1.5,0.9,3.0],
      rows.map(r=>{const h=HEALTH[r.rag];const tl=r.p.ongoing?`${monYY(r.p.start_date)} → ongoing`:r.p.start_date&&r.p.end_date?`${monYY(r.p.start_date)} – ${monYY(r.p.end_date)}`:'To be scheduled'
        return{group:grp(r),cells:[nameCell(r.p.name,tr(r.desc,85),r.proposed?'PROPOSED':''),r.team,r.closed?'Delivered':stakeholderStatus(r.status),h?{text:h.t,options:{bold:true,color:h.c,fontSize:11}}:{text:'—',options:{color:MUTED,fontSize:11}},
          tl,r.goLive&&!r.closed?monYY(r.goLive+'-01'):'',{text:tr(r.update?.blockers?`${r.update.update_text||''} Blocker: ${r.update.blockers}`:r.update?.update_text||'',110),options:{fontSize:9.5,color:INK}}]}}),9,{draw:strip,y:2.0,per:7})
  }

  // 2 The month's release
  if(include.release){
    const C=R.counts,done=C.deployed+C.ready
    const s=frame(pptx,T('release'),R.blocked?'No release this month':`${R.date?`Goes out ${fmtDate(R.date)}`:'Date to be confirmed'} · ${sub}`)
    if(!R.blocked){
      s.addText([{text:`${done} of ${C.total}`,options:{bold:true,fontSize:30,color:INK}},{text:`  changes done${C.goLives?`  ·  ${plural(C.goLives,'initiative','initiatives')} going live`:''}`,options:{fontSize:15,color:MUTED}}],{x:0.75,y:1.3,w:12.3,h:0.55,margin:0,valign:'middle'})
      bar(pptx,s,0.75,1.95,12.3,[[done,'27AE60'],[C.fly,'5DADE2']],C.total)
      const BW=(12.3-0.3)/3,X=(i:number)=>0.75+i*(BW+0.15)
      panel(pptx,s,X(0),2.35,BW,2.4,'Going live',R.goLives.map((p:any)=>{const r=m.initRows.find(x=>x.p.id===p.id);return{t:`◈  ${p.name}`,b:true,sub:tr(r?.desc||'',70)||undefined}}),'No initiative goes live in this release.')
      const feats:Ln[]=[...R.features.map(f=>({t:`${f.ready?'✓':'◷'}  ${f.name}`,c:f.ready?GREEN:INK,sub:f.home||undefined})),
        ...R.loose.map(g=>({t:`${g.done===g.n?'✓':'◷'}  ${plural(g.n,g.bugs===g.n?'fix':'improvement',g.bugs===g.n?'fixes':'fixes and improvements')}`,c:g.done===g.n?GREEN:INK,sub:g.home==='Fixes and improvements'?undefined:g.home}))]
      panel(pptx,s,X(1),2.35,BW,4.6,"What's in it",feats,'Nothing in this release yet.',11.5)
      // Still open, summed up per initiative
      const att=new Map<string,{n:number,blocked:number}>();for(const r of R.notReady){const a=att.get(r.home)||{n:0,blocked:0};a.n++;if(r.status==='Blocked')a.blocked++;att.set(r.home,a)}
      panel(pptx,s,X(2),2.35,BW,2.4,R.lockPassed?'Not done at scope lock':'Still in progress',[...att.entries()].map(([h,a])=>({t:`${h}: ${a.n} open${a.blocked?`, ${a.blocked} blocked`:''}`,c:a.blocked?RED:INK,b:!!a.blocked})),'Everything is done.')
      panel(pptx,s,X(0),4.9,BW,2.05,`Milestones in ${MON}`,R.milestones.map(x=>({t:`${fmtDate(x.date)}  ${x.name}${x.done?'  ✓':''}`,sub:x.init||undefined})),'No milestones this month.')
      panel(pptx,s,X(2),4.9,BW,2.05,'Next in line',[...R.p12Waiting.slice(0,3).map(r=>({t:`${r.priority}  ${r.name}`,c:r.priority==='P1'?RED:AMBERC,b:true})),...R.topBacklog.slice(0,4).map(r=>({t:r.name}))],'Nothing waiting.',11)
    }else s.addText('There is no release this month.',{x:0.75,y:1.5,w:12,h:0.4,fontSize:16,italic:true,color:MUTED})
  }

  // 3 Roadmap
  if(include.roadmap)roadmapSlides(pptx,m,T('roadmap'),sub)

  // Initiative backlog: initiatives with no dates yet
  if(include.backlog){
    const B=m.backlog
    if(B.length)table(pptx,T('backlog'),`${plural(B.length,'initiative','initiatives')} waiting for a slot on the roadmap · ${sub}`,['Initiative','Team','Priority','Intake stage','Status','Pencilled in'],[5.0,0.9,1.0,2.0,1.4,2.0],
      B.map(r=>({cells:[nameCell(r.p.name,tr(r.desc,95),r.proposed?'PROPOSED':''),r.team,{text:r.priority||'—',options:{fontSize:11,bold:true,color:r.priority==='P1'?RED:r.priority==='P2'?AMBERC:INK}},r.stage||'—',stakeholderStatus(r.status),r.planned||'Not yet']})),9)
    else frame(pptx,T('backlog'),sub).addText('Every active initiative is on the roadmap.',{x:0.75,y:1.5,w:12,h:0.4,fontSize:16,italic:true,color:MUTED})
  }

  // 4 The quarter's releases, month by month
  if(include.schedule){
    const s=frame(pptx,T('schedule'),`What goes out each month · ${sub}`)
    const W=(12.3-0.3)/3
    m.quarter.months.forEach((x,i)=>{
      const X=0.75+i*(W+0.15),cur=x.k===m.month
      s.addShape(pptx.ShapeType.rect,{x:X,y:1.35,w:W,h:0.75,fill:{color:cur?GOLD:BAR},line:{color:cur?GOLD:BAR,width:0}})
      s.addText([{text:monthName(x.k),options:{bold:true,fontSize:17,color:'FFFFFF',breakLine:true}},{text:x.blocked?'No release':x.date?`Release ${fmtDate(x.date)}`:'Date to be confirmed',options:{fontSize:11,color:cur?'2F2A1C':'E8B95A'}}],{x:X+0.15,y:1.35,w:W-0.3,h:0.75,margin:0,valign:'middle'})
      if(x.blocked)return
      const lines:Ln[]=[...x.goLives.map((p:any)=>({t:`◈  ${p.name} goes live`,b:true,c:'8A6512'})),...x.features.map(f=>({t:`◆  ${f.name}`,sub:f.home||undefined})),
        ...x.loose.map(g=>({t:`▪  ${plural(g.n,'fix or improvement','fixes and improvements')}`,sub:g.home==='Fixes and improvements'?undefined:g.home})),...x.milestones.map(z=>({t:`◇  ${fmtDate(z.date)} ${z.name}`,c:'7D3C98'}))]
      panel(pptx,s,X,2.15,W,4.8,x.progress?`${x.progress.pct}% done`:'Planned',lines,'Nothing planned yet.',11)
    })
  }

  // 5 Decisions and asks
  if(include.decisions){
    const all=[...m.decisions.initiatives.map(r=>({name:r.name,ctx:[stakeholderStatus(r.status),HEALTH[r.rag]?.t].filter(Boolean).join(' · '),notes:r.notes})),
      ...m.decisions.items.map(r=>({name:r.name,ctx:[r.home,stakeholderStatus(r.status)].filter(Boolean).join(' · '),notes:r.notes}))]
    const PER=6,pages=Math.max(1,Math.ceil(all.length/PER))
    for(let pg=0;pg<pages;pg++){
      const s=frame(pptx,T('decisions'),`${plural(all.length,'item','items')} for discussion · ${sub}${pages>1?` · ${pg+1} of ${pages}`:''}`)
      const W=(12.3-0.15)/2,H=1.75
      all.slice(pg*PER,(pg+1)*PER).forEach((d,i)=>{
        const x=0.75+(i%2)*(W+0.15),y=1.35+Math.floor(i/2)*(H+0.12)
        s.addShape(pptx.ShapeType.rect,{x,y,w:W,h:H,fill:{color:'FFFFFF'},line:{color:LINE,width:0.75}})
        s.addShape(pptx.ShapeType.rect,{x,y,w:0.08,h:H,fill:{color:GOLD},line:{color:GOLD,width:0}})
        s.addText([{text:d.name,options:{bold:true,fontSize:14,color:INK,breakLine:true}},{text:d.ctx,options:{fontSize:10,color:MUTED,breakLine:true}},{text:tr(d.notes,260)||'Discussion point to be added.',options:{fontSize:12,color:d.notes?INK:'9AA3AF',italic:!d.notes}}],
          {x:x+0.25,y:y+0.1,w:W-0.4,h:H-0.2,margin:0,valign:'top',paraSpaceAfter:4})
      })
      if(!all.length)s.addText('Nothing needs a decision this month.',{x:0.75,y:1.5,w:12,h:0.4,fontSize:16,italic:true,color:MUTED})
    }
  }

  // 6 Milestones
  if(include.milestones){
    const M=m.milestones
    const s=frame(pptx,T('milestones'),sub)
    const W=(12.3-0.3)/3,ln=(x:any):Ln=>({t:`${fmtDate(x.date)}  ${x.name}${x.done?'  ✓':''}`,b:true,c:x.done?GREEN:INK,sub:x.init||undefined})
    panel(pptx,s,0.75,1.35,W,5.6,'Last month',M.past.map(ln),'None.')
    panel(pptx,s,0.75+W+0.15,1.35,W,5.6,`In ${MON}`,M.thisMonth.map(ln),'None.')
    panel(pptx,s,0.75+2*(W+0.15),1.35,W,5.6,'Coming up',M.ahead.map(ln),'None.')
  }

  // 7 Intake
  if(include.intake){
    const I=m.intake
    const s=frame(pptx,T('intake'),`${plural(I.rows.length,'idea','ideas')} in intake · ${I.unplaced} still to be scheduled · ${sub}`)
    const stages=[...I.stages].reverse()
    if(stages.length)tiles(pptx,s,1.35,stages.slice(0,6).map(st=>[st,I.rows.filter(r=>r.stage===st).length,'2E86C1'] as [string,number,string]))
    const rows=I.rows.slice(0,9)
    if(rows.length)s.addTable([['Idea','Stage','Team','Where it sits'].map(t=>({text:t,options:{bold:true,color:'FFFFFF',fill:{color:BAR},fontSize:11}})),
      ...rows.map(r=>[nameCell(r.name,r.home?`Part of ${r.home}`:''),{text:r.stage,options:{fontSize:11,color:INK}},{text:r.team,options:{fontSize:11,color:INK}},{text:r.place.placed?r.place.text:'To be scheduled',options:{fontSize:11,bold:!r.place.placed,color:r.place.placed?INK:AMBERC}}])],
      {x:0.75,y:stages.length?2.6:1.35,colW:[5.6,2.4,1.1,3.2],border:{type:'solid',pt:0.5,color:LINE},fontFace:'Calibri',margin:[4,6,4,6],valign:'middle'})
    else s.addText('No new ideas in intake.',{x:0.75,y:1.5,w:12,h:0.4,fontSize:16,italic:true,color:MUTED})
    if(I.rows.length>rows.length)s.addText(`+ ${I.rows.length-rows.length} more on the Stakeholder tab`,{x:0.75,y:7.05,w:12,h:0.25,fontSize:10,italic:true,color:MUTED,margin:0})
  }
  await pptx.writeFile({fileName:fileName+'.pptx'})
}
export const alignmentFileName=(m:AlignModel)=>`Roadmap alignment ${m.monthLabel}`
