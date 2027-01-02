import {describe,it} from 'node:test';
import assert from 'node:assert/strict';
import {fetchOpenRouterMedia,readOpenRouterMediaKeyHealth} from '../workers/ai-router/src/providers';
import {DatabaseSync} from 'node:sqlite';
import worker from '../workers/ai-router/src/index';
import {hmacSha256} from '../workers/ai-router/src/security';
import {RequestGate} from '../workers/ai-router/src/durable-objects';
import type {Env} from '../workers/ai-router/src/env';

describe('OpenRouter media key spend guard',()=>{
  const env={OPENROUTER_API_KEY:'test-chat',OPENROUTER_MEDIA_API_KEY:'test-media',OPENROUTER_MEDIA_KEY_CAP_USD:'2'} as Env;
  it('does not submit when media key is missing or equals chat key',async()=>{
    for(const key of [undefined,'test-chat']){
      const result=await fetchOpenRouterMedia({...env,OPENROUTER_MEDIA_API_KEY:key},'/videos',{method:'POST'});
      assert.equal(result.status,503);
    }
  });
  function budgetEnv() {
    const db=new DatabaseSync(':memory:');
    const storage={
      sql:{exec:(sql:string,...args: any[])=>{
        const stmt=db.prepare(sql);
        const rows=/^SELECT/i.test(sql)||/RETURNING/i.test(sql)?stmt.all(...args):(stmt.run(...args),[]);
        return {toArray:()=>rows};
      }},
      transactionSync:(fn:()=>unknown)=>{
        db.exec('BEGIN IMMEDIATE');
        try{const r=fn();db.exec('COMMIT');return r}catch(e){db.exec('ROLLBACK');throw e}
      },
    };
    const gate=new RequestGate({storage,blockConcurrencyWhile:(fn:()=>Promise<void>)=>fn()} as any,env);
    return {...env,REQUEST_GATES:{idFromName:(name:string)=>name,get:()=>({fetch:(url:string,init:RequestInit)=>gate.fetch(new Request(url,init))})}} as unknown as Env;
  }
  it('fails closed on uncapped key and uses only the capped key for paid calls',async()=>{
    const original=globalThis.fetch;const called:{url:string,auth:string}[]=[];
    let limit:number|null=null;
    try {
      globalThis.fetch=async(input,init)=>{
        const url=String(input); called.push({url,auth:new Headers(init?.headers).get('authorization')??''});
        if(url.endsWith('/key'))return Response.json({data:{limit,limit_remaining:limit,limit_reset:'daily'}});
        return Response.json({id:'fixture'},{status:202});
      };
      const guarded=budgetEnv();
      const blocked=await fetchOpenRouterMedia(guarded,'/videos',{method:'POST',body:'{}'},125000);
      assert.equal(blocked.status,403);assert.equal(called.length,1);
      limit=2;
      const accepted=await fetchOpenRouterMedia(guarded,'/videos',{method:'POST',body:'{}'},125000);
      assert.equal(accepted.status,202);assert.equal(called.length,3);
      assert.ok(called.every(c=>c.auth==='Bearer test-media'));
    }finally{globalThis.fetch=original}
  });
  it('rejects quotes above remaining and atomically admits only affordable concurrent requests',async()=>{
    const guarded=budgetEnv();
    const original=globalThis.fetch;let submissions=0;
    try{
      globalThis.fetch=async(input)=>{
        if(String(input).endsWith('/key'))return Response.json({data:{limit:2,limit_remaining:.2,limit_reset:'daily'}});
        submissions++;return Response.json({id:'fixture'},{status:202});
      };
      const init={method:'POST',body:'{}'};
      assert.equal((await fetchOpenRouterMedia(guarded,'/videos',init,250000)).status,403);
      assert.equal((await fetchOpenRouterMedia(guarded,'/videos',init)).status,400);
      assert.equal(submissions,0);
      const responses=await Promise.all([
        fetchOpenRouterMedia(guarded,'/videos',init,125000),
        fetchOpenRouterMedia(guarded,'/images',init,125000),
      ]);
      assert.deepEqual(responses.map(r=>r.status).sort(),[202,403]);
      assert.equal(submissions,1);
      // Remaining snapshot has not changed; previous attempt must still count.
      assert.equal((await fetchOpenRouterMedia(guarded,'/images',init,100000)).status,403);
      assert.equal(submissions,1);
    }finally{globalThis.fetch=original}
  });
  it('requires the HMAC-signed server quote and strips it from the provider request',async()=>{
    const guarded={...budgetEnv(),AI_ROUTER_SECRET:'fixture-signing-secret'};
    const original=globalThis.fetch;const upstream:string[]=[];
    async function signed(path:string,alteredPath=path){
      const body='{}',nonce=crypto.randomUUID(),timestamp=String(Date.now());
      const signature=await hmacSha256(guarded.AI_ROUTER_SECRET,[timestamp,nonce,'POST',path,body].join('.'));
      return worker.fetch(new Request('https://worker.invalid'+alteredPath,{method:'POST',body,headers:{
        'x-ilm-timestamp':timestamp,'x-ilm-nonce':nonce,'x-ilm-signature':signature,
        'x-ilm-user-id':'fixture-user','x-ilm-request-id':crypto.randomUUID(),
      }}),guarded);
    }
    try{
      globalThis.fetch=async(input)=>{
        const url=String(input);
        if(url.endsWith('/key'))return Response.json({data:{limit:2,limit_remaining:2,limit_reset:'daily'}});
        upstream.push(url);return Response.json({id:'fixture'},{status:202});
      };
      assert.equal((await signed('/v1/images')).status,400);
      assert.equal((await signed('/v1/images?ilm_media_quote_micros=125000','/v1/images?ilm_media_quote_micros=1')).status,401);
      assert.equal((await signed('/v1/images?ilm_media_quote_micros=125000')).status,202);
      assert.deepEqual(upstream,['https://openrouter.ai/api/v1/images']);
    }finally{globalThis.fetch=original}
  });
  it('keeps the budget consumed after an ambiguous provider timeout and allows GET polling',async()=>{
    const guarded=budgetEnv();
    const original=globalThis.fetch;let submissions=0;
    try{
      globalThis.fetch=async(input,init)=>{
        if(String(input).endsWith('/key'))return Response.json({data:{limit:2,limit_remaining:.15,limit_reset:'daily'}});
        if(init?.method==='GET')return Response.json({status:'processing'});
        submissions++;throw new Error('timeout');
      };
      const init={method:'POST',body:'{}'};
      await assert.rejects(fetchOpenRouterMedia(guarded,'/videos',init,125000));
      assert.equal((await fetchOpenRouterMedia(guarded,'/videos',init,125000)).status,403);
      assert.equal((await fetchOpenRouterMedia(guarded,'/videos/gen-vid-fixture',{method:'GET'})).status,200);
      assert.equal(submissions,1);
    }finally{globalThis.fetch=original}
  });
});

describe('signed read-only media health',()=>{
  it('attests only capped dedicated keys; rejects unsigned requests and never posts or returns credentials',async()=>{
    const env={AI_ROUTER_SECRET:'fixture-secret',OPENROUTER_API_KEY:'fixture-chat',OPENROUTER_MEDIA_API_KEY:'fixture-media',OPENROUTER_MEDIA_KEY_CAP_USD:'.1',REQUEST_GATES:{idFromName:(s:string)=>s,get:()=>({fetch:()=>Promise.resolve(Response.json({ok:true}))})}} as unknown as Env;
    const original=globalThis.fetch;
    const path='/providers/media-health';let called=0;let limit:number|null=.1;
    async function signed(e:Env){
      const stamp=String(Date.now()),nonce=crypto.randomUUID();
      const signature=await hmacSha256(e.AI_ROUTER_SECRET,[stamp,nonce,'GET',path,''].join('.'));
      return worker.fetch(new Request('https://worker.invalid'+path,{headers:{'x-ilm-timestamp':stamp,'x-ilm-nonce':nonce,'x-ilm-signature':signature,'x-ilm-user-id':'fixture-user','x-ilm-request-id':crypto.randomUUID()}}),e);
    }
    try{
      globalThis.fetch=async(input,init)=>{
        called++;assert.ok(String(input).endsWith('/key'));assert.equal(init?.method,'GET');assert.equal(new Headers(init?.headers).get('authorization'),'Bearer fixture-media');
        return Response.json({data:{limit,limit_remaining:limit,limit_reset:'daily',key:'must-not-leak'}});
      };
      assert.equal((await worker.fetch(new Request('https://worker.invalid'+path),env)).status,401);
      assert.equal((await (await signed({...env,OPENROUTER_MEDIA_API_KEY:'fixture-chat'})).json() as any).reason,'media_key_matches_chat');
      assert.equal(called,0);
      assert.deepEqual(await (await signed(env)).json(),{ready:true,reason:'ready',workerLimitUsd:.1,providerLimitUsd:.1,providerRemainingUsd:.1,providerReset:'daily',providerStatus:200});
      limit=null;assert.deepEqual(await (await signed(env)).json(),{ready:false,reason:'provider_limit_missing',workerLimitUsd:.1,providerLimitUsd:null,providerRemainingUsd:null,providerReset:'daily',providerStatus:200});
      assert.equal(called,2);
    }finally{globalThis.fetch=original}
  });
});

describe('precise fail-closed media credential metadata',()=>{
  it('classifies independently without returning provider text or making inference calls',async()=>{
    const base={OPENROUTER_API_KEY:'fixture-chat',OPENROUTER_MEDIA_API_KEY:'fixture-media',OPENROUTER_MEDIA_KEY_CAP_USD:'2'} as Env;
    const original=globalThis.fetch;
    let paid=0,reads=0;
    const examples:[string,number,unknown][]=[
      ['provider_auth_failed',401,{error:'private upstream detail'}],
      ['provider_http_error',429,{error:'private upstream detail'}],
      ['provider_response_invalid',200,{wrong:'private upstream detail'}],
      ['provider_management_key',200,{data:{is_management_key:true,limit:2,limit_remaining:2,limit_reset:'daily'}}],
      ['provider_limit_missing',200,{data:{limit:null,limit_remaining:null,limit_reset:null}}],
      ['provider_limit_above_cap',200,{data:{limit:3,limit_remaining:3,limit_reset:'daily'}}],
      ['provider_reset_not_daily',200,{data:{limit:2,limit_remaining:2,limit_reset:'weekly'}}],
      ['provider_remaining_invalid',200,{data:{limit:2,limit_remaining:3,limit_reset:'daily'}}],
      ['provider_budget_exhausted',200,{data:{limit:2,limit_remaining:0,limit_reset:'daily'}}],
    ];
    try{
      assert.equal((await readOpenRouterMediaKeyHealth({...base,OPENROUTER_MEDIA_API_KEY:undefined})).reason,'media_key_missing');
      assert.equal((await readOpenRouterMediaKeyHealth({...base,OPENROUTER_MEDIA_API_KEY:'fixture-chat'})).reason,'media_key_matches_chat');
      assert.equal((await readOpenRouterMediaKeyHealth({...base,OPENROUTER_MEDIA_KEY_CAP_USD:'bad'})).reason,'worker_cap_invalid');
      for(const [reason,status,data] of examples){
        globalThis.fetch=async(input,init)=>{
          if(!String(input).endsWith('/key')){paid++;throw Error('unwanted inference')}
          reads++;assert.equal(init?.method,'GET');return Response.json(data,{status});
        };
        const health=await readOpenRouterMediaKeyHealth(base);
        assert.equal(health.ready,false);assert.equal(health.reason,reason);assert.equal(health.providerStatus,status);
        assert.ok(!JSON.stringify(health).includes('private upstream detail'));
        const blocked=await fetchOpenRouterMedia(base,'/images',{method:'POST',body:'{}'},1000);
        assert.equal(blocked.status,403);
      }
      assert.equal(reads,examples.length*2);assert.equal(paid,0);
    }finally{globalThis.fetch=original}
  });
});

describe('bounded dedicated media-key fetch',()=>{
  const env={OPENROUTER_API_KEY:'fixture-chat',OPENROUTER_MEDIA_API_KEY:'fixture-media',OPENROUTER_MEDIA_KEY_CAP_USD:'2'} as Env;
  const valid=()=>Response.json({data:{limit:2,limit_remaining:2,limit_reset:'daily'}});
  it('uses independent timeout and fixed manual redirect, rejects redirect without following or admitting',async()=>{
    const original=globalThis.fetch;let reads=0;
    const inbound=new AbortController();
    try{
      globalThis.fetch=async(input,init)=>{
        reads++;assert.equal(String(input),'https://openrouter.ai/api/v1/key');assert.equal(init?.method,'GET');assert.equal(init?.redirect,'manual');
        assert.ok(init?.signal);assert.notEqual(init?.signal,inbound.signal);assert.equal(new Headers(init?.headers).get('authorization'),'Bearer fixture-media');
        return new Response(null,{status:302,headers:{location:'https://fixture.invalid/private'}});
      };
      const health=await readOpenRouterMediaKeyHealth(env,inbound.signal);
      assert.equal(health.reason,'provider_redirect_rejected');assert.equal(health.providerStatus,302);
      const blocked=await fetchOpenRouterMedia(env,'/images',{method:'POST',signal:inbound.signal,body:'{}'},1000);
      assert.equal(blocked.status,403);assert.equal((await blocked.json() as any).reason,'provider_redirect_rejected');assert.equal(reads,2);
      globalThis.fetch=async(_input,init)=>{assert.equal(init?.redirect,'manual');return valid()};
      assert.equal((await readOpenRouterMediaKeyHealth(env,inbound.signal)).ready,true);
    }finally{globalThis.fetch=original}
  });
  it('preflights malformed raw keys, catches rejected fetch before network, never exposes exceptions',async()=>{
    const original=globalThis.fetch;let reads=0;
    try{
      globalThis.fetch=async()=>{reads++;throw new TypeError('secret raw failure fixture')};
      for(const key of [' fixture-media','fixture-media ','fixture\nmedia','fixture\tmedia','fixture\u0000media','fixture\u200bmedia']){
        assert.equal((await readOpenRouterMediaKeyHealth({...env,OPENROUTER_MEDIA_API_KEY:key})).reason,'media_key_format_invalid');
      }
      assert.equal(reads,0);
      const failed=await readOpenRouterMediaKeyHealth(env);
      assert.equal(failed.reason,'provider_fetch_type_error');assert.equal(failed.providerStatus,null);assert.ok(!JSON.stringify(failed).includes('secret raw failure'));
      for(const [name,reason] of [['AbortError','provider_fetch_aborted'],['TimeoutError','provider_fetch_timeout'],['Other','provider_unreachable']]){
        globalThis.fetch=async()=>{throw new DOMException('secret raw failure fixture',name)};
        assert.equal((await readOpenRouterMediaKeyHealth(env)).reason,reason);
      }
    }finally{globalThis.fetch=original}
  });
  it('fails closed before health, during health and after admission for cancelled requests',async()=>{
    const original=globalThis.fetch;let reads=0,paid=0,admissions=0;
    const before=new AbortController();before.abort();
    const during=new AbortController(),after=new AbortController();
    const guarded={...env,REQUEST_GATES:{idFromName:(s:string)=>s,get:()=>({fetch:async()=>{admissions++;after.abort();return Response.json({ok:true})}})}} as unknown as Env;
    const run=(signal:AbortSignal)=>fetchOpenRouterMedia(guarded,'/images',{method:'POST',signal,body:'{}'},1000);
    try{
      globalThis.fetch=async(input)=>{if(String(input).endsWith('/key')){reads++;during.abort();return valid()}paid++;throw new Error('must not send paid request')};
      assert.equal((await (await run(before.signal)).json() as any).reason,'media_request_aborted');assert.equal(reads,0);
      assert.equal((await (await run(during.signal)).json() as any).reason,'media_request_aborted');assert.equal(reads,1);assert.equal(admissions,0);
      globalThis.fetch=async(input)=>{if(String(input).endsWith('/key')){reads++;return valid()}paid++;throw new Error('must not send paid request')};
      assert.equal((await (await run(after.signal)).json() as any).reason,'media_request_aborted');assert.equal(admissions,1);assert.equal(paid,0);
    }finally{globalThis.fetch=original}
  });
});
