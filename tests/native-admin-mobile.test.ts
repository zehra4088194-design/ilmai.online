import { beforeEach, describe, expect, it, vi } from 'vitest';
import { HttpError } from '@/lib/http';

const m=vi.hoisted(()=>({requireAdmin:vi.fn(),admin:vi.fn(),study:vi.fn(),wallet:vi.fn(),storage:vi.fn(),models:vi.fn()}));
vi.mock('@/lib/auth',()=>({requireAdminApi:m.requireAdmin}));
vi.mock('@/lib/supabase/admin',()=>({adminClient:m.admin,studyDb:m.study,walletDb:m.wallet}));
vi.mock('@/lib/settings',()=>({DEFAULT_SETTINGS:{site_name:'Ilm AI',maintenance_mode:false,signups_enabled:true,announcement:{enabled:false,text:''},system_prompt:'default',default_credits:500,daily_free_credits:100,credits_per_usd:10000,standard_model_multiplier:1,premium_model_multiplier:4,min_credits_per_msg:1,usd_pkr_rate:{}},WALLET_SETTING_KEYS:['default_credits','daily_free_credits','credits_per_usd','standard_model_multiplier','premium_model_multiplier','min_credits_per_msg','usd_pkr_rate']}));
vi.mock('@/lib/storage/b2',()=>({storageConfigured:m.storage}));
vi.mock('@/lib/models',()=>({getAllTextModels:m.models}));
import { GET,parseMobileAdminQuery } from '@/app/api/admin/mobile/route';

type Result={data:unknown;error:unknown;count?:number|null};
function query(result:Result){
  const q:Record<string,unknown>={};
  for(const method of ['select','eq','in','or','order','range','gte','limit','maybeSingle']) q[method]=vi.fn().mockReturnValue(q);
  q.then=(resolve:(r:Result)=>unknown)=>Promise.resolve(result).then(resolve);
  return q as {[key:string]:ReturnType<typeof vi.fn>};
}
const request=(queryString:string)=>new Request('https://ilmai.online/api/admin/mobile?'+queryString);
const ok=(data:unknown,count?:number)=>({data,error:null,count});
const ID='11111111-1111-4111-8111-111111111111';
const ID2='22222222-2222-4222-8222-222222222222';
beforeEach(()=>{vi.resetAllMocks();m.requireAdmin.mockResolvedValue({isAdmin:true});m.storage.mockReturnValue(true);});

describe('native Online administrator read adapter',()=>{
  it('rejects unauthorized and suspended users before any service read; errors are private no-store',async()=>{
    for(const status of [401,403]){
      m.requireAdmin.mockRejectedValueOnce(new HttpError(status,'Denied'));
      const r=await GET(request('section=users'));
      expect(r.status).toBe(status);expect(r.headers.get('Cache-Control')).toBe('private, no-store');
    }
    expect(m.admin).not.toHaveBeenCalled();expect(m.study).not.toHaveBeenCalled();expect(m.wallet).not.toHaveBeenCalled();
  });
  it('bounds page size, rejects duplicate/unknown filters and PostgREST grammar',async()=>{
    const invalid=['section=users&limit=51','section=usage&page=101','section=users&q=a%2Cis_banned.eq.true','section=users&q=%25','section=users&section=media','section=overview&days=1000','section=modes&id=not-a-uuid','section=settings&key=secret','section=media&limit=0'];
    for(const qs of invalid)expect((await GET(request(qs))).status).toBe(400);
    expect(m.admin).not.toHaveBeenCalled();
    expect(parseMobileAdminQuery(request('section=users&page=2&limit=10&q=Ali').url)).toMatchObject({offset:10,limit:10,q:'Ali'});
  });
  it('lists bounded Online users with only existing admin identity and central wallet fields',async()=>{
    const p=query(ok([{id:ID,email:'a@example.test',full_name:'A',is_banned:false,created_at:'2026-01-01',phone:'secret',token:'secret'},{id:ID2,email:'b@example.test'}]));
    const s=query(ok([{id:ID,subscription_tier:'PRO',role:'user',subscription_expires_at:'2000-01-01'}]));
    const w=query(ok([{user_id:ID,balance:32,frozen:false,token:'secret'}]));
    m.admin.mockReturnValue({from:vi.fn(()=>p)});m.study.mockReturnValue({from:vi.fn(()=>s)});m.wallet.mockReturnValue({from:vi.fn(()=>w)});
    const r=await GET(request('section=users&limit=1&q=Ali'));const body=await r.json();
    expect(r.status).toBe(200);expect(p.range).toHaveBeenCalledWith(0,1);
    expect(s.in).toHaveBeenCalledWith('id',[ID]);expect(w.in).toHaveBeenCalledWith('user_id',[ID]);
    expect(body).toMatchObject({section:'users',limit:1,hasMore:true,items:[{id:ID,plan:'free',role:'user',credits_balance:32,wallet_frozen:false}]});
    expect(JSON.stringify(body)).not.toMatch(/phone|secret|token/);
  });
  it('scopes usage to Online and omits raw provider payload, prompts, errors and user ID',async()=>{
    const u=query(ok([{id:7,user_id:ID,model:'model',kind:'chat',provider:'x',status:'error',prompt:'private',error:'provider key',provider_usage:{token:'secret'},usage_details:{private:true}}]));
    const p=query(ok([{id:ID,email:'a@example.test',phone:'secret'}]));
    m.admin.mockReturnValue({from:vi.fn(()=>p)});m.wallet.mockReturnValue({from:vi.fn(()=>u)});
    const body=await(await GET(request('section=usage&kind=chat&status=error'))).json();
    expect(u.eq).toHaveBeenCalledWith('app','online');expect(u.eq).toHaveBeenCalledWith('status','error');expect(u.eq).toHaveBeenCalledWith('kind','chat');
    expect(body.items[0]).toMatchObject({id:7,email:'a@example.test',status:'error'});
    expect(body.items[0]).not.toHaveProperty('user_id');expect(body.items[0]).not.toHaveProperty('error');expect(body.items[0]).not.toHaveProperty('provider_usage');expect(JSON.stringify(body)).not.toMatch(/secret|provider key|private/);
  });
  it('returns central wallet settings read-only and never old fallback quotas or arbitrary keys',async()=>{
    const a=query(ok([{key:'site_name',value:'New name'},{key:'default_credits',value:999},{key:'api_key',value:'secret'}]));
    const w=query(ok([{key:'default_credits',value:50},{key:'daily_free_credits',value:10},{key:'api_key',value:'secret'}]));
    m.admin.mockReturnValue({from:vi.fn(()=>a)});m.wallet.mockReturnValue({from:vi.fn(()=>w)});
    const body=await(await GET(request('section=settings'))).json();
    expect(body.settings).toMatchObject({site_name:'New name',default_credits:50,daily_free_credits:10,credits_per_usd:null});
    expect(body.readonlyKeys).toContain('default_credits');expect(body.missingKeys).toContain('credits_per_usd');expect(JSON.stringify(body)).not.toMatch(/api_key|secret|999/);
  });
  it('exposes modes and skills editable details only with explicit UUID, lists metadata only',async()=>{
    const k=query(ok([{id:ID,name:'Skill',instructions:'admin template',schema_json:{a:1},template_html:'<p>test</p>',private_key:'secret'}]));
    m.admin.mockReturnValue({from:vi.fn(()=>k)});
    const list=await(await GET(request('section=skills'))).json();
    expect(list.items[0]).not.toHaveProperty('instructions');expect(list.items[0]).not.toHaveProperty('template_html');
    const d=query(ok({id:ID,name:'Skill',instructions:'admin template',schema_json:{a:1},template_html:'<p>test</p>',private_key:'secret'}));
    m.admin.mockReturnValue({from:vi.fn(()=>d)});
    const detail=await(await GET(request('section=skills&id='+ID))).json();
    expect(d.eq).toHaveBeenCalledWith('id',ID);expect(detail.item).toMatchObject({id:ID,instructions:'admin template',template_html:'<p>test</p>'});
    expect(JSON.stringify(detail)).not.toContain('secret');
  });
  it('media metadata only: no raw prompt, storage key or signing URL; never probes storage',async()=>{
    const a=query(ok([{id:ID,user_id:ID2,kind:'image',model:'m',prompt:'private',storage_key:'private',url:'secret'}]));
    const p=query(ok([{id:ID2,email:'a@example.test'}]));
    m.admin.mockReturnValue({from:vi.fn((table:string)=>table==='media_assets'?a:p)});
    const body=await(await GET(request('section=media'))).json();
    expect(body.storageConfigured).toBe(true);expect(body.items[0]).toMatchObject({id:ID,kind:'image',email:'a@example.test'});
    expect(JSON.stringify(body)).not.toMatch(/storage_key|private|secret/);expect(m.storage).toHaveBeenCalledOnce();
  });
  it('overview strips arbitrary RPC fields/top users identities and discloses sampling',async()=>{
    const overview=query(ok({users_total:3,plans:{free:2,pro:1,token:'secret'},top_users:[{email:'private'}],by_model:[{model:'x',requests:2,tokens:3,cost:1,token:'secret'}],provider_key:'secret'}));
    const q=query(ok(null,4)),a=query(ok([{score:3,total:4}],8)),s=query(ok(null,2));
    m.admin.mockReturnValue({rpc:vi.fn(()=>overview),from:vi.fn((table:string)=>table==='quizzes'?q:a)});m.wallet.mockReturnValue({from:vi.fn(()=>s)});
    const body=await(await GET(request('section=overview&days=7'))).json();
    expect(body.overview.users_total).toBe(3);expect(body.learning).toMatchObject({attemptsTotal:8,attemptsSample:1,averageScore:75,quizzes:4,suggestions:2});
    expect(JSON.stringify(body)).not.toMatch(/secret|private|top_users|provider_key/);
  });
  it('includes disabled text models, supports bounded filtering, and strips provider secrets',async()=>{
    m.admin.mockReturnValue({});
    m.models.mockResolvedValue([
      {id:'vendor/enabled',name:'Enabled',provider:'vendor',context:1000,pricePromptPerM:0,priceCompletionPerM:0,isFree:true,tier:'free',enabled:true,isDefault:false,api_key:'secret'},
      {id:'vendor/disabled',name:'Disabled',provider:'vendor',context:2000,pricePromptPerM:1,priceCompletionPerM:2,isFree:false,tier:'pro',enabled:false,isDefault:false,notes:'secret'},
    ]);
    let body=await(await GET(request('section=models&limit=1'))).json();
    expect(body).toMatchObject({total:2,hasMore:true,items:[{id:'vendor/enabled',enabled:true}]});
    body=await(await GET(request('section=models&status=disabled&q=vendor%2Fdisabled'))).json();
    expect(body).toMatchObject({total:1,hasMore:false,items:[{id:'vendor/disabled',enabled:false}]});
    expect(JSON.stringify(body)).not.toContain('secret');
  });
  it('fails closed and sanitizes DB failure, rather than exposing raw error or false empty data',async()=>{
    m.admin.mockReturnValue({from:vi.fn(()=>query({data:null,error:{message:'token leaked'}}))});
    const r=await GET(request('section=modes'));
    expect(r.status).toBe(503);expect(r.headers.get('Cache-Control')).toBe('private, no-store');expect(JSON.stringify(await r.json())).not.toContain('token leaked');
  });
});
