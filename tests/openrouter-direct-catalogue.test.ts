import {describe,it,expect,vi} from 'vitest';
vi.mock('server-only',()=>({}));
import {openRouterDirectCatalogue} from '@/lib/openrouter-direct-catalogue';
describe('direct read-only media catalogue',()=>{
 it('returns all discovered models while verifying only bounded reviewed endpoints',async()=>{
   const ids=Array.from({length:17},(_,i)=>'reviewed/model-'+i),unknown='extra/unknown:preview';
   let active=0,peak=0;const calls:string[]=[];
   const get=async(path:string,signal?:AbortSignal)=>{expect(signal?.aborted).toBe(false);calls.push(path);if(path==='/images/models')return Response.json({data:[...ids,unknown,ids[0],'bad/path/segment'].map(id=>({id,name:id,secret:'must-not-leak'}))});expect(path).toMatch(/^\/images\/models\/reviewed\/model-\d+\/endpoints$/);active++;peak=Math.max(peak,active);await new Promise(r=>setTimeout(r,2));active--;return Response.json({endpoints:[{provider_tag:'fixture',pricing:[],secret:'must-not-leak'}]})};
   const r=await openRouterDirectCatalogue('image',ids,get);expect(r.data).toHaveLength(18);expect(Object.keys(r.endpoints)).toHaveLength(17);expect(r.endpoints[unknown]).toBeUndefined();expect(calls).toHaveLength(18);expect(peak).toBeLessThanOrEqual(4);expect(JSON.stringify(r)).not.toContain('must-not-leak');expect(r.verificationIncomplete).toBe(false);
 });
 it('keeps failed reviewed endpoints unverified and includes unknown catalogue rows',async()=>{const r=await openRouterDirectCatalogue('video',['a/one','a/two'],async p=>p==='/videos/models'?Response.json({data:[{id:'a/one'},{id:'a/two'},{id:'b/unknown'}]}):p==='/models/a/one/endpoints'?Response.json({data:{endpoints:[{tag:'provider',secret:'must-not-leak'}]}}):new Response(null,{status:503}));expect(r.data).toHaveLength(3);expect(r.endpoints).toEqual({'a/one':{data:{endpoints:[{tag:'provider'}]}}});expect(r.verificationIncomplete).toBe(true)});
 it('rejects invalid reviewed IDs before a request and sanitizes provider failures',async()=>{const get=vi.fn(async()=>new Response('secret upstream body',{status:429}));await expect(openRouterDirectCatalogue('image',['bad/path/segment'],get)).rejects.toMatchObject({status:400});expect(get).not.toHaveBeenCalled();await expect(openRouterDirectCatalogue('video',['a/one'],get)).rejects.toMatchObject({status:429,message:'OpenRouter media catalogue unavailable'});await expect(openRouterDirectCatalogue('image',['a/one'],async()=>new Response(null,{status:302,headers:{Location:'https://untrusted.invalid'}}))).rejects.toMatchObject({status:503})});
 it('rejects oversized JSON without endpoint fanout',async()=>{const get=vi.fn(async()=>new Response('x'.repeat(2*1024*1024+1)));await expect(openRouterDirectCatalogue('image',['a/one'],get)).rejects.toMatchObject({status:503});expect(get).toHaveBeenCalledTimes(1)});
});
