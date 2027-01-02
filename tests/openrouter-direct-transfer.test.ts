import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
const io=vi.hoisted(()=>({provider:vi.fn(),sign:vi.fn(),head:vi.fn(),del:vi.fn()}));
vi.mock('@/lib/openrouter-direct',()=>({openRouterMediaFetch:io.provider}));
vi.mock('@/lib/storage/b2',()=>({signedGeneratedUploadUrl:io.sign,headObject:io.head,deleteObject:io.del}));
import {transferOpenRouterVideo} from '@/lib/openrouter-direct-transfer';
const id='315bf7e3-c22a-46ec-b2ec-bd29dbecbca7';
const source='https://openrouter.ai/api/v1/videos/gen-vid-abc/content?index=0';
const target='https://s3.us-west-004.backblazeb2.com/bucket/private?X-Amz-Signature=fixture';
const mp4=Buffer.from([0,0,0,16,102,116,121,112,105,115,111,109,1,2,3,4]);
const webm=Buffer.from([0x1a,0x45,0xdf,0xa3,0x90,0,0,0,1,2,3,4,5,6,7,8]);
describe('direct private video transfer',()=>{
 beforeEach(()=>{vi.resetAllMocks();io.provider.mockResolvedValue(new Response(mp4,{headers:{'content-length':String(mp4.length)}}));io.sign.mockResolvedValue(target);io.head.mockResolvedValue({ContentLength:mp4.length,ContentType:'video/mp4'});io.del.mockResolvedValue(null)});
 afterEach(()=>vi.unstubAllGlobals());
 it('writes exact owned MP4 bytes to signed private B2 path without authorization forwarding',async()=>{
  const fetcher=vi.fn(async(url,init)=>{expect(String(url)).toBe(target);expect(init.redirect).toBe('error');expect(init.headers).toEqual({'Content-Type':'video/mp4','Content-Length':String(mp4.length)});const chunks:Buffer[]=[];for await(const chunk of init.body)chunks.push(Buffer.from(chunk));expect(Buffer.concat(chunks)).toEqual(mp4);return new Response(null,{status:200})});vi.stubGlobal('fetch',fetcher);
  const result=await transferOpenRouterVideo(id,source,150*1024*1024);
  expect(result).toMatchObject({mime:'video/mp4',sizeBytes:mp4.length});expect(result.storageKey).toMatch(new RegExp('^generated/'+id+'/video/[0-9a-f-]+\\.mp4$'));
  expect(io.provider).toHaveBeenCalledWith(expect.objectContaining({userId:id,path:'/v1/videos/gen-vid-abc/content?index=0',method:'GET'}));expect(io.del).not.toHaveBeenCalled();
 });
 it('rejects arbitrary source, redirects, partial body, oversized/invalid bytes without upload',async()=>{
  const fetcher=vi.fn();vi.stubGlobal('fetch',fetcher);
  for(const bad of [source+'&a=1',source+'#frag',source.replace('https:','http:'),source.replace('openrouter.ai','openrouter.ai.evil.test')])await expect(transferOpenRouterVideo(id,bad,1000)).rejects.toMatchObject({status:400});
  expect(io.provider).not.toHaveBeenCalled();
  for(const r of [new Response(mp4,{status:302,headers:{location:'https://evil.test','content-length':'16'}}),new Response(mp4,{status:206,headers:{'content-length':'16'}}),new Response(mp4,{headers:{'content-length':'invalid'}}),new Response(mp4,{headers:{'content-length':'99'}}),new Response(mp4,{headers:{'content-length':'10'}}),new Response(mp4,{headers:{'content-length':'16','content-encoding':'gzip'}}),new Response(Buffer.from('not a real video'),{headers:{'content-length':'16'}})]){
    io.provider.mockResolvedValueOnce(r);await expect(transferOpenRouterVideo(id,source,1000)).rejects.toThrow();
  }
  expect(fetcher).not.toHaveBeenCalled();expect(io.sign).not.toHaveBeenCalled();
 });
 it('safely measures chunked video without content length and rejects oversized/incomplete streams',async()=>{
  const fetcher=vi.fn(async(_url,init)=>{expect(init.headers['Content-Length']).toBe(String(mp4.length));const chunks:Buffer[]=[];for await(const chunk of init.body)chunks.push(Buffer.from(chunk));expect(Buffer.concat(chunks)).toEqual(mp4);return new Response(null,{status:200})});vi.stubGlobal('fetch',fetcher);
  const chunked=()=>new Response(new ReadableStream({start(controller){controller.enqueue(mp4.subarray(0,6));controller.enqueue(mp4.subarray(6));controller.close()}}));
  io.provider.mockResolvedValueOnce(chunked());await expect(transferOpenRouterVideo(id,source,1000)).resolves.toMatchObject({mime:'video/mp4',sizeBytes:mp4.length});
  io.provider.mockResolvedValueOnce(chunked());await expect(transferOpenRouterVideo(id,source,8)).rejects.toMatchObject({code:'media_source_too_large'});
  io.provider.mockResolvedValueOnce(new Response(new Uint8Array([0,0,0,0])));await expect(transferOpenRouterVideo(id,source,1000)).rejects.toMatchObject({code:'media_source_signature_invalid'});
  expect(fetcher).toHaveBeenCalledTimes(1);
 });
 it('retains a safe stage code and never exposes raw transfer error',async()=>{
  vi.stubGlobal('fetch',vi.fn(async()=>{throw new Error('private signed url')}));
  await expect(transferOpenRouterVideo(id,source,1000)).rejects.toMatchObject({code:'media_transfer_upload_failed',message:'Could not safely store the generated OpenRouter video'});
 });
 it('recognizes WebM and cleans up only the random owned object after storage mismatch',async()=>{
  io.provider.mockResolvedValue(new Response(webm,{headers:{'content-length':String(webm.length)}}));
  io.head.mockResolvedValue({ContentLength:webm.length+1,ContentType:'video/webm'});
  const fetcher=vi.fn(async(_url,init)=>{for await(const _ of init.body){} return new Response(null,{status:200})});vi.stubGlobal('fetch',fetcher);
  await expect(transferOpenRouterVideo(id,source,1000)).rejects.toMatchObject({code:'media_storage_mismatch'});
  const key=io.sign.mock.calls[0][0];expect(key).toMatch(/\.webm$/);expect(io.del).toHaveBeenCalledExactlyOnceWith(key);
 });
});
