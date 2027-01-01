import {it} from 'node:test';
import assert from 'node:assert/strict';
import worker from '../workers/ai-router/src/index';
import {hmacSha256} from '../workers/ai-router/src/security';
import type {Env} from '../workers/ai-router/src/env';
it('batches reviewed metadata through one signed gate with bounded concurrency and no paid submission',async()=>{
  let gated=0;const env={AI_ROUTER_SECRET:'fixture-signing',OPENROUTER_API_KEY:'fixture-chat',OPENROUTER_MEDIA_API_KEY:'fixture-media',REQUEST_GATES:{idFromName:(s:string)=>s,get:()=>({fetch:async()=>{gated++;return Response.json({ok:true})}})}} as unknown as Env;
  const ids=Array.from({length:17},(_,i)=>'provider/model-'+i),unknown='unknown/read-only';
  const path='/providers/media-catalogue?'+new URLSearchParams({mode:'image',reviewed:ids.join(',')});
  const original=globalThis.fetch,cacheDescriptor=Object.getOwnPropertyDescriptor(globalThis,'caches');
  let active=0,peak=0;const upstream:string[]=[];const cached=new Map<string,Response>();
  Object.defineProperty(globalThis,'caches',{configurable:true,value:{default:{match:async(r:Request)=>cached.get(r.url)?.clone(),put:async(r:Request,res:Response)=>{cached.set(r.url,res.clone())}}}});
  async function signed(p:string=path){
    const timestamp=String(Date.now()),nonce=crypto.randomUUID();
    const signature=await hmacSha256(env.AI_ROUTER_SECRET,[timestamp,nonce,'GET',p,''].join('.'));
    return worker.fetch(new Request('https://worker.invalid'+p,{headers:{'x-ilm-timestamp':timestamp,'x-ilm-nonce':nonce,'x-ilm-signature':signature,'x-ilm-user-id':'admin-media-catalog','x-ilm-request-id':crypto.randomUUID()}}),env);
  }
  try{
    globalThis.fetch=async (input,init)=>{
      const target=new URL(String(input));assert.equal(init?.method,'GET');assert.equal(new Headers(init?.headers).get('authorization'),'Bearer fixture-chat');
      assert.ok(target.hostname==='openrouter.ai');upstream.push(target.pathname);
      if(target.pathname==='/api/v1/images/models')return Response.json({data:[...ids,unknown].map(id=>({id,name:id,description:'fixture',privateKey:'must-not-leak'}))});
      assert.ok(target.pathname.endsWith('/endpoints'));
      active++;peak=Math.max(peak,active);await new Promise(r=>setTimeout(r,5));active--;
      return Response.json({endpoints:[{provider_tag:'fixture',pricing:[{billable:'output_image',unit:'image',cost_usd:.01}],supported_parameters:{},unrelated:'must-not-leak'}]});
    };
    assert.equal((await worker.fetch(new Request('https://worker.invalid'+path),env)).status,401);
    const r=await signed();assert.equal(r.status,200);const body=await r.json() as any;
    assert.equal(body.data.length,18);assert.equal(Object.keys(body.endpoints).length,17);assert.equal(body.endpoints[unknown],undefined);
    assert.equal(gated,1);assert.equal(upstream.length,18);assert.ok(peak<=4);assert.ok(!JSON.stringify(body).includes('must-not-leak'));
    const hit=await signed();assert.equal(hit.status,200);assert.equal(upstream.length,18);assert.equal(gated,2);
    assert.equal((await signed('/providers/media-catalogue?mode=image&reviewed=x%2Fy%2Fz')).status,400);assert.equal(upstream.length,18);
  }finally{
    globalThis.fetch=original;if(cacheDescriptor)Object.defineProperty(globalThis,'caches',cacheDescriptor);else delete (globalThis as any).caches;
  }
});
