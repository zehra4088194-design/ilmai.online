import { handle, HttpError, json } from '@/lib/http';
import { requireAdminApi } from '@/lib/auth';
import { adminClient, studyDb, walletDb } from '@/lib/supabase/admin';
import { DEFAULT_SETTINGS, WALLET_SETTING_KEYS } from '@/lib/settings';
import { storageConfigured } from '@/lib/storage/b2';
import { getAllTextModels } from '@/lib/models';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const SECTIONS = ['overview','usage','users','settings','modes','skills','media','models'] as const;
type Section = typeof SECTIONS[number];
const USAGE_KINDS = ['all','chat','compare','image','image_understanding','video','presentation','test','quiz','suggest','prompt_enhance','website'] as const;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const APP_KEYS = Object.keys(DEFAULT_SETTINGS).filter(k => !(WALLET_SETTING_KEYS as readonly string[]).includes(k));
const WALLET_KEYS = [...WALLET_SETTING_KEYS];
const COLUMNS = {
  users: 'id,email,full_name,is_banned,created_at',
  usage: 'id,user_id,kind,model,provider,prompt_tokens,completion_tokens,cost_usd,cost_pkr,credits_used,plan_credits_used,wallet_credits_used,credit_multiplier,model_tier,latency_ms,status,created_at',
  modes: 'id,slug,audience,name,name_ur,icon,description,tool,is_active,sort_order',
  skills: 'id,slug,name,description,subject,is_active',
  media: 'id,user_id,kind,mime,size_bytes,model,created_at,status',
} as const;
const fail = () : never => { throw new HttpError(400, 'Invalid admin query', 'invalid_admin_query'); };
const unavailable = () : never => { throw new HttpError(503,'Unable to load admin data. Please retry.','admin_data_unavailable'); };
const missing = () : never => { throw new HttpError(404,'Not found','not_found'); };
const respond = (value:unknown) => json(value,{headers:{'Cache-Control':'private, no-store','Vary':'Authorization, Cookie'}});
type Dict = Record<string,unknown>;
const record = (x:unknown):Dict => x && typeof x==='object' && !Array.isArray(x) ? x as Dict : {};
const rows = (x:unknown):Dict[] => Array.isArray(x) ? x.map(record) : [];
const str = (v:unknown):string|null => typeof v==='string' ? v : null;
const num = (v:unknown):number|null => {
  if (typeof v!=='number' && (typeof v!=='string'||!/^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?$/i.test(v))) return null;
  const n=Number(v); return Number.isFinite(n)?n:null;
};
const bool = (v:unknown):boolean|null => typeof v==='boolean'?v:null;
const pick = (r:Dict,csv:string) => Object.fromEntries(csv.split(',').map(k=>[k,r[k]??null]));
const checked = <T>(r:{data:T|null;error:unknown}):T|null => { if(r.error) unavailable(); return r.data; };
const integer = (s:string|null,d:number,lo:number,hi:number) => {
  if(s===null)return d;
  if(!/^\d{1,5}$/.test(s))fail();
  const n=Number(s); if(!Number.isSafeInteger(n)||n<lo||n>hi)fail();return n;
};
export function parseMobileAdminQuery(url:string) {
  const p=new URL(url).searchParams;
  const s=p.get('section') as Section;
  if(!SECTIONS.includes(s))fail();
  const allowed = new Set(['section',...(['overview','settings'].includes(s)?[]:['page','limit']),...(s==='overview'?['days']:[]),...(['users','models'].includes(s)?['q']:[]),...(s==='usage'?['kind','status']:s==='models'?['status']:[]),...(['modes','skills'].includes(s)?['id']:[])]);
  for(const key of p.keys()) if(!allowed.has(key)||p.getAll(key).length!==1)fail();
  const page=integer(p.get('page'),1,1,100), limit=integer(p.get('limit'),25,1,50);
  const days=integer(p.get('days'),30,7,90);
  const q=(p.get('q')??'').trim();
  // Search is deliberately constrained to safe literal chunks, never raw PostgREST filter grammar.
  // A name/email containing another character can still be found by a safe substring.
  if(q.length>80|| (s==='users'&&!/^[-\p{L}\p{M}\p{N} .@+]*$/u.test(q)) || /[\u0000-\u001f\u007f]/u.test(q))fail();
  const kind=p.get('kind')??'all', status=p.get('status')??'all';
  if(!(USAGE_KINDS as readonly string[]).includes(kind)||!(s==='models'?['all','enabled','disabled','free']:['all','error']).includes(status))fail();
  const id=p.get('id');
  if(id!==null&&(!UUID.test(id)||p.has('page')||p.has('limit')))fail();
  return {section:s,page,limit,days,q,kind,status,id,offset:(page-1)*limit};
}
type Query = ReturnType<typeof parseMobileAdminQuery>;
const pageResult=(q:Query,items:unknown[],extra:Dict={})=>({section:q.section,page:q.page,limit:q.limit,hasMore:items.length>q.limit,items:items.slice(0,q.limit),...extra});
const idsFor = (list:Dict[],key:string) => [...new Set(list.flatMap(r=>typeof r[key]==='string'&&UUID.test(r[key] as string)?[r[key] as string]:[]))];
const safeIdMap=(list:Dict[],key:string)=>new Map(list.flatMap(r=>typeof r[key]==='string'?[[r[key] as string,r] as const]:[]));
const bounded = (value:unknown, cap=600_000) => { if(Buffer.byteLength(JSON.stringify(value),'utf8')>cap)throw new HttpError(413,'This admin record is too large for mobile editing.','admin_record_too_large'); return value; };
async function profileLabels(db:ReturnType<typeof adminClient>,list:Dict[]) {
  const ids=idsFor(list,'user_id');
  if(!ids.length)return new Map<string,Dict>();
  const r=await db.from('profiles').select('id,email').in('id',ids);
  return safeIdMap(rows(checked(r)),'id');
}
function planFor(st:Dict|undefined) {
  const tier=String(st?.subscription_tier??'FREE').toLowerCase();
  const exp=st?.subscription_expires_at;
  return (exp==null||(typeof exp==='string'&&Number.isFinite(Date.parse(exp))&&Date.parse(exp)>Date.now()))&&(tier==='pro'||tier==='elite')?tier:'free';
}
const USER_FIELDS='id,email,full_name,is_banned,created_at';
function userResult(p:Dict,s:Dict|undefined,b:Dict|undefined) {
  return {...pick(p,USER_FIELDS),plan:planFor(s),role:s?.role==='admin'?'admin':'user',credits_balance:num(b?.balance),wallet_frozen:bool(b?.frozen)};
}
const USAGE_FIELDS='id,kind,model,provider,prompt_tokens,completion_tokens,cost_usd,cost_pkr,credits_used,plan_credits_used,wallet_credits_used,credit_multiplier,model_tier,latency_ms,status,created_at';
const MEDIA_FIELDS='id,kind,mime,size_bytes,model,created_at,status';
const OVERVIEW_NUMBERS=['users_total','users_new','users_active_today','users_active_period','conversations_total','messages_total','requests_period','errors_period','tokens_period','cost_period','credits_period','avg_latency_ms','media_total','media_bytes'];
function overviewResult(x:unknown) {
  const o=record(x);
  if(!Object.keys(o).length)unavailable();
  const scalars=Object.fromEntries(OVERVIEW_NUMBERS.map(k=>[k,num(o[k])]));
  const chart=(key:string,max:number,labels:string[],numbers:string[])=>rows(o[key]).slice(0,max).map(r=>Object.fromEntries([...labels.map(k=>[k,str(r[k])]),...numbers.map(k=>[k,num(r[k])])]));
  const plans=record(o.plans);
  return {...scalars,
    plans:Object.fromEntries(['free','pro','elite'].map(k=>[k,num(plans[k]??plans[k.toUpperCase()])])),
    by_day:chart('by_day',90,['day'],['requests','tokens','cost','users']),
    signups_by_day:chart('signups_by_day',90,['day'],['signups']),
    by_model:chart('by_model',50,['model'],['requests','tokens','cost']),
    by_kind:chart('by_kind',20,['kind'],['requests','cost']),
  };
}
function safeSetting(key:string,value:unknown):unknown {
  if(value==null)return null;
  if(key==='announcement'){
    const r=record(value);
    return {enabled:bool(r.enabled),text:str(r.text)};
  }
  if(key==='usd_pkr_rate'){
    const r=record(value),n=num(r.usdToPkr);
    if(n===null||n<=0||n>=10000)return null;
    return {usdToPkr:n,base:'USD',target:'PKR',mode:r.mode==='manual'?'manual':'auto',source:['manual','ExchangeRate-API','preview'].includes(String(r.source))?r.source:null,lastUpdated:str(r.lastUpdated),fetchedAt:str(r.fetchedAt),fetchedRate:num(r.fetchedRate)};
  }
  const typ=typeof (DEFAULT_SETTINGS as unknown as Dict)[key];
  return typ==='number'?num(value):typ==='boolean'?bool(value):typ==='string'?str(value):null;
}

// Every read uses existing server-verified administrator identity; no service credentials leave the server.
const get = handle(async(req:Request)=>{
  await requireAdminApi(); // must precede even query/data preparation
  const q=parseMobileAdminQuery(req.url), db=adminClient();
  const end=q.offset+q.limit; // inclusive range gives one extra record for hasMore
  switch(q.section){
    case 'users':{
      let query=db.from('profiles').select(COLUMNS.users).order('created_at',{ascending:false}).order('id',{ascending:true}).range(q.offset,end);
      if(q.q)query=query.or('email.ilike.%'+q.q+'%,full_name.ilike.%'+q.q+'%');
      const list=rows(checked(await query));
      const ids=idsFor(list.slice(0,q.limit),'id');
      const [s,w]=ids.length?await Promise.all([
        studyDb().from('profiles').select('id,subscription_tier,subscription_expires_at,role').in('id',ids),
        walletDb().from('balances').select('user_id,balance,frozen').in('user_id',ids),
      ]):[{data:[],error:null},{data:[],error:null}];
      const sm=safeIdMap(rows(checked(s)),'id'),wm=safeIdMap(rows(checked(w)),'user_id');
      return respond(pageResult(q,list.map(p=>userResult(p,sm.get(String(p.id)),wm.get(String(p.id))))));
    }
    case 'usage':{
      let query=walletDb().from('usage_events').select(COLUMNS.usage).eq('app','online').order('created_at',{ascending:false}).order('id',{ascending:false}).range(q.offset,end);
      if(q.kind!=='all')query=query.eq('kind',q.kind);
      if(q.status!=='all')query=query.eq('status',q.status);
      const list=rows(checked(await query)),labels=await profileLabels(db,list.slice(0,q.limit));
      return respond(pageResult(q,list.map(r=>({...pick(r,USAGE_FIELDS),email:str(labels.get(String(r.user_id))?.email)}))));
    }
    case 'settings':{
      const [a,w]=await Promise.all([
        db.from('app_settings').select('key,value').in('key',APP_KEYS),
        walletDb().from('settings').select('key,value').in('key',WALLET_KEYS),
      ]);
      const am=safeIdMap(rows(checked(a)),'key'),wm=safeIdMap(rows(checked(w)),'key');
      const settings=Object.fromEntries([...APP_KEYS.map(k=>[k,safeSetting(k,am.get(k)?.value)]),...WALLET_KEYS.map(k=>[k,safeSetting(k,wm.get(k)?.value)])]);
      const missingKeys=Object.keys(settings).filter(k=>settings[k]===null);
      return respond(bounded({section:q.section,settings,readonlyKeys:WALLET_KEYS,missingKeys}));
    }
    case 'modes':
    case 'skills':{
      const modes=q.section==='modes';
      const cols=modes?COLUMNS.modes:COLUMNS.skills;
      if(q.id){
        const detail=modes?cols+',system_prompt,starters':cols+',instructions,schema_json,template_html';
        const item=checked(await db.from(q.section).select(detail).eq('id',q.id).maybeSingle());
        if(!item)missing();
        return respond(bounded({section:q.section,item:pick(record(item),detail)}));
      }
      const list=rows(checked(await db.from(q.section).select(cols).order('sort_order',{ascending:true}).order('id',{ascending:true}).range(q.offset,end)));
      return respond(pageResult(q,list.map(r=>pick(r,cols))));
    }
    case 'media':{
      const list=rows(checked(await db.from('media_assets').select(COLUMNS.media).order('created_at',{ascending:false}).order('id',{ascending:false}).range(q.offset,end)));
      const labels=await profileLabels(db,list.slice(0,q.limit));
      return respond(pageResult(q,list.map(r=>({...pick(r,MEDIA_FIELDS),email:str(labels.get(String(r.user_id))?.email)})),{storageConfigured:storageConfigured()}));
    }
    case 'models':{
      // Same public catalogue and admin override projection as the existing web admin.
      // Catalogue discovery is metadata-only; no model inference or paid media requests.
      const list = await getAllTextModels().catch(()=>unavailable());
      const search=q.q.toLowerCase();
      const filtered=list.filter(m =>
        (q.status==='all'||(q.status==='enabled'?m.enabled:q.status==='disabled'?!m.enabled:m.isFree)) &&
        (!search||m.name.toLowerCase().includes(search)||m.id.toLowerCase().includes(search))
      );
      const selected=filtered.slice(q.offset,end+1).map(m=>({
        id:m.id,name:m.name,provider:m.provider,context:m.context,pricePromptPerM:m.pricePromptPerM,
        priceCompletionPerM:m.priceCompletionPerM,isFree:m.isFree,tier:m.tier,enabled:m.enabled,isDefault:m.isDefault,
      }));
      return respond(pageResult(q,selected,{total:filtered.length}));
    }
    case 'overview':{
      const since=new Date(Date.now()-q.days*864e5).toISOString();
      const [o,z,a,s]=await Promise.all([
        db.rpc('admin_overview',{p_days:q.days}),
        db.from('quizzes').select('id',{count:'exact',head:true}).gte('created_at',since),
        db.from('quiz_attempts').select('score,total',{count:'exact'}).gte('created_at',since).order('created_at',{ascending:false}).limit(2000),
        walletDb().from('usage_events').select('id',{count:'exact',head:true}).eq('app','online').eq('kind','suggest').gte('created_at',since),
      ]);
      const overview=overviewResult(checked(o));
      checked(z);checked(s); const attempts=rows(checked(a));
      const ratios=attempts.flatMap(r=>{const n=num(r.score),d=num(r.total);return n!==null&&d!==null&&d>0?[n/d]:[]});
      return respond({section:q.section,days:q.days,overview,learning:{quizzes:z.count??null,attemptsTotal:a.count??null,attemptsSample:attempts.length,averageScore:ratios.length?Math.round(ratios.reduce((x,y)=>x+y,0)/ratios.length*100):null,suggestions:s.count??null}});
    }
  }
});

export const GET = async (req:Request) => {
  const res=await get(req);
  // Also cover authorization, validation and service-error responses.
  res.headers.set('Cache-Control','private, no-store');
  res.headers.set('Vary','Authorization, Cookie');
  return res;
};
