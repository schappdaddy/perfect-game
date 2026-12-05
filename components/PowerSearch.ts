// ── Power search for the Backlog ─────────────────────────────────────────────
// Type words to match any column; every word must match (AND). Narrow a word to one column with
// field:value ("status:ready", "intake:delivery", "release:jan", "team:cx"), quote values with
// spaces ('initiative:"hoka loyalty"'), and put - in front to exclude ("-status:done").
// Jira keys and IDs match with or without the dash ("rtl12" finds RTL-1234).
import { jiraKeyOf, jpdKeyOf } from './JiraLink'
import { teamShort } from './Teams'

const MONTHS=['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec']
const MONTHS_LONG=['january','february','march','april','may','june','july','august','september','october','november','december']
const READY:Record<string,string>={'':'not started',draft:'draft',review:'in review',approved:'approved',na:'not needed'}

export type SearchTerm={field:string|null,value:string,neg:boolean}
export type SearchCtx={epics:any[],projects:any[],intakeStages:any[]}

// The columns, and the names you can use for each
export const SEARCH_FIELDS:{key:string,names:string[],label:string}[]=[
  {key:'id',names:['id','key','jira'],label:'ID or Jira key'},
  {key:'jpd',names:['jpd','intakekey'],label:'JPD (intake) key'},
  {key:'name',names:['name','title'],label:'Name'},
  {key:'desc',names:['desc','description'],label:'Description'},
  {key:'status',names:['status','st'],label:'Status'},
  {key:'priority',names:['priority','pri','p'],label:'Priority'},
  {key:'team',names:['team'],label:'Team (name or short, e.g. cx)'},
  {key:'type',names:['type','kind'],label:'Type: story, bug, epic, enhancement, tech debt'},
  {key:'swimlane',names:['swimlane','lane'],label:'Swimlane'},
  {key:'region',names:['region'],label:'Region'},
  {key:'vendor',names:['vendor'],label:'Vendor'},
  {key:'initiative',names:['initiative','init','project'],label:'Initiative'},
  {key:'epic',names:['epic'],label:'Epic'},
  {key:'tag',names:['tag','tags'],label:'Tag'},
  {key:'release',names:['release','rel'],label:'Release (jan, jan 2027, 2027-01)'},
  {key:'quarter',names:['quarter','q','qtr'],label:'Quarter (fy27 q4)'},
  {key:'intake',names:['intake'],label:'Intake stage'},
  {key:'severity',names:['severity','sev'],label:'Bug severity (s1–s4)'},
  {key:'effort',names:['effort','size'],label:'Effort'},
  {key:'owner',names:['owner'],label:'Owner'},
  {key:'notes',names:['notes','note'],label:'Notes'},
  {key:'prd',names:['prd'],label:'PRD status'},
  {key:'design',names:['design'],label:'Design status'},
]
const FIELD_OF=new Map<string,string>();for(const f of SEARCH_FIELDS)for(const n of f.names)FIELD_OF.set(n,f.key)

// Split a query into terms: words, "quoted phrases", field:value and field:"quoted value"
export function parseSearch(q:string):SearchTerm[]{
  const out:SearchTerm[]=[]
  const re=/(-?)(?:([a-z]+):)?(?:"([^"]*)"|(\S+))/gi
  let m:RegExpExecArray|null
  while((m=re.exec(q))){
    const neg=m[1]==='-',f=m[2]?.toLowerCase()||null,v=(m[3]??m[4]??'').toLowerCase().trim()
    const field=f&&FIELD_OF.has(f)?FIELD_OF.get(f)!:null
    // An unknown "word:" isn't a field: search for the whole thing
    const value=f&&!field?`${f}:${v}`:v
    if(value)out.push({field,value,neg})
  }
  return out
}

const norm=(s:string)=>s.toLowerCase().replace(/[^a-z0-9]/g,'')
const monthWords=(k:string|null|undefined)=>{
  if(!k||!/^\d{4}-\d{2}$/.test(k))return''
  const[y,m]=k.split('-').map(Number)
  return `${k} ${MONTHS[m-1]} ${MONTHS_LONG[m-1]} ${MONTHS[m-1]} ${y} ${MONTHS[m-1]} ${String(y).slice(-2)}`
}

// Each column's text for one item ('item') or epic ('epic')
function columns(x:any,kind:'item'|'epic',ctx:SearchCtx):Record<string,string>{
  const epic=kind==='item'&&x.epic_id?ctx.epics.find((e:any)=>e.id===x.epic_id):null
  const proj=kind==='epic'?ctx.projects.find((p:any)=>p.id===x.project_id):ctx.projects.find((p:any)=>p.name===x.parent_project)
  const stage=ctx.intakeStages.find((s:any)=>s.id===x.intake_stage_id)
  const type=kind==='epic'?`epic ${x.request_type||''}`:`${x.request_type==='Bug'?'bug':'story'} ${x.request_type||''}`
  const q=x.plan_quarter?`${x.plan_quarter} ${String(x.plan_quarter).replace('-',' ')}`:''
  return{
    id:`${x.item_id||''} ${jiraKeyOf(x)||''} ${jpdKeyOf(x)||''}`,jpd:jpdKeyOf(x)||'',
    name:x.name||'',desc:x.description||'',status:x.status||'',priority:x.priority||'',
    team:`${x.team||''} ${x.team?teamShort(x.team):''}`,type,swimlane:x.swimlane||'',region:x.region||'',vendor:x.vendor||'',
    initiative:proj?.name||x.parent_project||'',epic:epic?.name||'',tag:(x.tags||[]).join(' '),
    release:monthWords(x.release_month),quarter:q,intake:stage?.name||'',severity:x.severity||'',effort:x.effort||'',
    owner:x.owner||'',notes:x.notes||'',prd:READY[x.prd_status||'']||'',design:READY[x.design_status||'']||'',
  }
}

// Does an item or epic match every term?
export function matchSearch(x:any,kind:'item'|'epic',terms:SearchTerm[],ctx:SearchCtx){
  if(!terms.length)return true
  const cols=columns(x,kind,ctx)
  for(const t of terms){
    const hit=(text:string,key?:string)=>{
      const s=text.toLowerCase()
      if(s.includes(t.value))return true
      // IDs and Jira keys also match without the dash or spaces
      if((key==='id'||key==='jpd'||!key)&&norm(t.value).length>=2){const n=norm(t.value);return (key==='jpd'?cols.jpd:cols.id).split(' ').some(w=>w&&norm(w).includes(n))}
      return false
    }
    const found=t.field?hit(cols[t.field]||'',t.field):Object.entries(cols).some(([k,v])=>k==='id'?hit(v,'id'):v.toLowerCase().includes(t.value))
    if(found===t.neg)return false
  }
  return true
}
