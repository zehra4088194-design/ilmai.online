import {describe,it} from 'node:test';
import assert from 'node:assert/strict';
import {fetchOpenRouterMedia} from '../workers/ai-router/src/providers';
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
