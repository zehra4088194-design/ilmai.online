import {describe,it} from 'node:test';
import assert from 'node:assert/strict';
import {fetchOpenRouterMedia} from '../workers/ai-router/src/providers';
import type {Env} from '../workers/ai-router/src/env';

describe('OpenRouter media key spend guard',()=>{
  const env={OPENROUTER_API_KEY:'test-chat',OPENROUTER_MEDIA_API_KEY:'test-media',OPENROUTER_MEDIA_KEY_CAP_USD:'2'} as Env;
  it('does not submit when media key is missing or equals chat key',async()=>{
    for(const key of [undefined,'test-chat']){
      const result=await fetchOpenRouterMedia({...env,OPENROUTER_MEDIA_API_KEY:key},'/videos',{method:'POST'});
      assert.equal(result.status,503);
    }
  });
  it('fails closed on uncapped key and uses only the capped key for paid calls',async()=>{
    const original=globalThis.fetch;const called:{url:string,auth:string}[]=[];
    let limit:number|null=null;
    try {
      globalThis.fetch=async(input,init)=>{
        const url=String(input); called.push({url,auth:new Headers(init?.headers).get('authorization')??''});
        if(url.endsWith('/key'))return Response.json({data:{limit,limit_remaining:limit,limit_reset:'daily'}});
        return Response.json({id:'fixture'},{status:202});
      };
      const blocked=await fetchOpenRouterMedia(env,'/videos',{method:'POST',body:'{}'});
      assert.equal(blocked.status,403);assert.equal(called.length,1);
      limit=2;
      const accepted=await fetchOpenRouterMedia(env,'/videos',{method:'POST',body:'{}'});
      assert.equal(accepted.status,202);assert.equal(called.length,3);
      assert.ok(called.every(c=>c.auth==='Bearer test-media'));
    }finally{globalThis.fetch=original}
  });
});
