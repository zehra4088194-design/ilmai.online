import {beforeEach,describe,it,expect,vi} from 'vitest';
const io=vi.hoisted(()=>({send:vi.fn()}));
vi.mock('@aws-sdk/client-s3',()=>({
 S3Client:class{send(cmd:unknown,opts:unknown){return io.send(cmd,opts)}},
 HeadObjectCommand:class{constructor(public input:unknown){}},
 GetObjectCommand:class{constructor(public input:unknown){}},
 PutObjectCommand:class{constructor(public input:unknown){}},
 DeleteObjectCommand:class{constructor(public input:unknown){}},
}));
vi.mock('@aws-sdk/s3-request-presigner',()=>({getSignedUrl:vi.fn()}));
vi.mock('@/lib/env',()=>({env:{b2:{}}}));
vi.mock('@/lib/storage/b2-config',()=>({
 normalizeB2Config:()=>({endpoint:'https://s3.example.backblazeb2.com',region:'example',keyId:'fixture',appKey:'fixture',bucket:'private'}),
 classifyB2Failure:()=>({status:502,code:'test_error',message:'Storage failure'})
}));
import {streamPrivateMedia} from '@/lib/storage/b2';
const head={ContentLength:8,ContentType:'video/mp4',ETag:'etag',VersionId:'version'};
const signal=new AbortController().signal;
const body=(bytes:number[])=>({transformToWebStream:()=>new ReadableStream<Uint8Array>({start(c){c.enqueue(new Uint8Array(bytes));c.close()}})});
describe('private B2 streaming length and ETag bounds',()=>{
 beforeEach(()=>vi.resetAllMocks());
 it('pins ETag/version and requests only the selected range',async()=>{
  io.send.mockResolvedValueOnce(head).mockResolvedValueOnce({...head,ContentLength:3,ContentRange:'bytes 2-4/8',Body:body([3,4,5])});
  const stream=await streamPrivateMedia('generated/user/video/object',8,'video/mp4',{start:2,end:4},signal);
  expect(new Uint8Array(await new Response(stream).arrayBuffer())).toEqual(new Uint8Array([3,4,5]));
  expect(io.send.mock.calls[1][0].input).toMatchObject({IfMatch:'etag',VersionId:'version',Range:'bytes=2-4'});
 });
 it('rejects mismatched HEAD before GET and wrong range metadata before returning a stream',async()=>{
  io.send.mockResolvedValueOnce({...head,ContentLength:9});
  await expect(streamPrivateMedia('key',8,'video/mp4',null,signal)).rejects.toMatchObject({status:502});
  expect(io.send).toHaveBeenCalledTimes(1);
  io.send.mockResolvedValueOnce(head).mockResolvedValueOnce({...head,ContentLength:3,ContentRange:'bytes 1-3/8',Body:body([1,2,3])});
  await expect(streamPrivateMedia('key',8,'video/mp4',{start:2,end:4},signal)).rejects.toMatchObject({status:502});
 });
 it('errors the response stream on a truncated or oversized payload',async()=>{
  for(const bytes of [[1,2],[1,2,3,4]]) {
    io.send.mockResolvedValueOnce(head).mockResolvedValueOnce({...head,ContentLength:3,ContentRange:'bytes 2-4/8',Body:body(bytes)});
    const stream=await streamPrivateMedia('key',8,'video/mp4',{start:2,end:4},signal);
    await expect(new Response(stream).arrayBuffer()).rejects.toThrow('Could not complete media stream');
  }
 });
});
