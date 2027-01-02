import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
const io=vi.hoisted(()=>({rpc:vi.fn()}));
vi.mock('@/lib/supabase/admin',()=>({adminClient:()=>({schema:()=>({rpc:io.rpc})})}));
import {openRouterMediaFetch} from '@/lib/openrouter-direct';
const userId='11111111-1111-1111-1111-111111111111',reservationId='22222222-2222-2222-2222-222222222222';
const req={userId,reservationId,path:'/v1/images?ilm_media_quote_micros=100000',method:'POST' as const,body:{model:'fixture'}};
const valid=()=>Response.json({data:{limit:2,limit_remaining:2,limit_reset:'daily'}});
describe('direct OpenRouter transport',()=>{
 beforeEach(()=>{vi.resetAllMocks();vi.stubEnv('OPENROUTER_MEDIA_API_KEY','fixture-media');vi.stubEnv('OPENROUTER_API_KEY','fixture-chat');vi.stubEnv('OPENROUTER_MEDIA_KEY_CAP_USD','2');io.rpc.mockResolvedValue({data:true,error:null})});
 afterEach(()=>{vi.unstubAllEnvs();vi.unstubAllGlobals()});
 it('validates dedicated key then atomic reservation before exactly one paid POST; never forwards quote',async()=>{
  const fetcher=vi.fn(async(url,init)=>{expect(String(url)).toMatch(/^https:\/\/openrouter\.ai\/api\/v1\//);expect(new Headers(init?.headers).get('authorization')).toBe('Bearer fixture-media');expect(init?.redirect).toBe('manual');return String(url).endsWith('/key')?valid():Response.json({ok:true})});
  vi.stubGlobal('fetch',fetcher);expect((await openRouterMediaFetch(req)).status).toBe(200);
  expect(io.rpc).toHaveBeenCalledWith('admit_direct_media_attempt',{p_user:userId,p_request:reservationId,p_requested_micros:100000,p_limit_micros:2000000,p_remaining_micros:2000000});
  expect(fetcher.mock.invocationCallOrder[0]).toBeLessThan(io.rpc.mock.invocationCallOrder[0]);
  expect(io.rpc.mock.invocationCallOrder[0]).toBeLessThan(fetcher.mock.invocationCallOrder[1]);
  expect(fetcher).toHaveBeenLastCalledWith('https://openrouter.ai/api/v1/images',expect.objectContaining({method:'POST'}));expect(fetcher).toHaveBeenCalledTimes(2);
 });
 it('fails closed for database denial/unavailability and insufficient key/cap/remaining',async()=>{
  const fetcher=vi.fn(async()=>valid());vi.stubGlobal('fetch',fetcher);io.rpc.mockResolvedValue({data:false,error:null});
  expect((await openRouterMediaFetch(req)).status).toBe(403);expect(fetcher).toHaveBeenCalledTimes(1);
  io.rpc.mockRejectedValueOnce(new Error('private database error'));expect((await openRouterMediaFetch(req)).status).toBe(403);expect(fetcher).toHaveBeenCalledTimes(2);
  fetcher.mockClear();io.rpc.mockClear();for(const key of ['','fixture-chat',' fixture-media','fixture\nmedia']){vi.stubEnv('OPENROUTER_MEDIA_API_KEY',key);expect((await openRouterMediaFetch(req)).status).toBe(403)}expect(fetcher).not.toHaveBeenCalled();
  vi.stubEnv('OPENROUTER_MEDIA_API_KEY','fixture-media');vi.stubEnv('OPENROUTER_MEDIA_KEY_CAP_USD','3');expect((await openRouterMediaFetch(req)).status).toBe(403);expect(fetcher).not.toHaveBeenCalled();
  vi.stubEnv('OPENROUTER_MEDIA_KEY_CAP_USD','2');
  for(const data of [{limit:3,limit_remaining:2,limit_reset:'daily'},{limit:2,limit_remaining:0,limit_reset:'daily'},{limit:2,limit_remaining:2,limit_reset:'weekly'}]){fetcher.mockResolvedValueOnce(Response.json({data}));expect((await openRouterMediaFetch(req)).status).toBe(403)}
  expect(io.rpc).not.toHaveBeenCalled();expect(fetcher).toHaveBeenCalledTimes(3);
 });
 it('rejects unsafe paths, malformed quotes and missing reservation without network, metadata GET remains read-only',async()=>{
  const fetcher=vi.fn(async()=>Response.json({data:[]}));vi.stubGlobal('fetch',fetcher);
  for(const path of ['https://evil.test/v1/images','//evil.test/v1/images','/v1/images?ilm_media_quote_micros=10000&unused=1','/v1/images?ilm_media_quote_micros=1&ilm_media_quote_micros=2','/v1/images?ilm_media_quote_micros=2000001','/v1/images/../videos?ilm_media_quote_micros=1','/v1/chat/completions'])expect((await openRouterMediaFetch({...req,path})).status).toBe(400);
  expect((await openRouterMediaFetch({...req,reservationId:undefined})).status).toBe(400);expect(fetcher).not.toHaveBeenCalled();
  expect((await openRouterMediaFetch({userId,path:'/v1/images/models',method:'GET'})).status).toBe(200);
  expect(fetcher).toHaveBeenCalledWith('https://openrouter.ai/api/v1/images/models',expect.objectContaining({method:'GET',redirect:'manual'}));expect(io.rpc).not.toHaveBeenCalled();
 });
 it('preserves exact video idempotency without forwarding quote and blocks abort before paid request',async()=>{
  const fetcher=vi.fn(async(url)=>String(url).endsWith('/key')?valid():Response.json({ok:true}));vi.stubGlobal('fetch',fetcher);
  const video={...req,path:'/v1/videos?ilm_media_quote_micros=100000&ilm_idempotency='+reservationId};
  expect((await openRouterMediaFetch(video)).status).toBe(200);
  expect(fetcher).toHaveBeenLastCalledWith('https://openrouter.ai/api/v1/videos',expect.objectContaining({headers:expect.objectContaining({'Idempotency-Key':reservationId})}));
  const signal=new AbortController();signal.abort();fetcher.mockClear();io.rpc.mockClear();expect((await openRouterMediaFetch({...req,signal:signal.signal})).status).toBe(403);expect(fetcher).not.toHaveBeenCalled();expect(io.rpc).not.toHaveBeenCalled();
 });
});
