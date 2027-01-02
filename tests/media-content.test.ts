import {beforeEach,describe,it,expect,vi} from 'vitest';
const io=vi.hoisted(()=>({auth:vi.fn(),asset:vi.fn(),stream:vi.fn()}));
vi.mock('@/lib/auth',()=>({requireUserApi:io.auth}));
vi.mock('@/lib/media',()=>({loadOwnedMedia:io.asset}));
vi.mock('@/lib/storage/b2',()=>({streamPrivateMedia:io.stream}));
import {GET} from '@/app/api/media/[id]/content/route';
import {HttpError} from '@/lib/http';
import type {NextRequest} from 'next/server';

const owner='315bf7e3-c22a-46ec-b2ec-bd29dbecbca7';
const id='00000000-0000-4000-8000-000000000001';
const payload=new Uint8Array([1,2,3,4,5,6,7,8]);
function ready(mime='image/png',kind='image',name='photo.png'){
  return {id,user_id:owner,status:'ready',storage_key:'generated/'+owner+'/'+kind+'/object',mime,kind,size_bytes:payload.length,meta:{name}};
}
function call(query='',range?:string){
  const req=new Request('https://ilmai.online/api/media/'+id+'/content'+query,{headers:range?{range}:{}});
  return GET(req as NextRequest,{params:Promise.resolve({id})});
}
describe('private media content route',()=>{
  beforeEach(()=>{
    vi.resetAllMocks();
    io.auth.mockResolvedValue({profile:{id:owner}});
    io.asset.mockResolvedValue(ready());
    io.stream.mockImplementation(async(_key,_size,_mime,range)=>new ReadableStream({
      start(c){c.enqueue(range?payload.slice(range.start,range.end+1):payload);c.close();}
    }));
  });
  it('serves inline owned PNG from app-origin with strict private headers and no redirect',async()=>{
    const r=await call();
    expect(r.status).toBe(200);
    expect(r.headers.get('location')).toBeNull();
    expect(r.headers.get('cache-control')).toBe('private, no-store');
    expect(r.headers.get('content-type')).toBe('image/png');
    expect(r.headers.get('content-disposition')).toContain('inline; filename="photo.png"');
    expect(r.headers.get('x-content-type-options')).toBe('nosniff');
    expect(r.headers.get('cross-origin-resource-policy')).toBe('same-origin');
    expect(io.asset).toHaveBeenCalledWith(id,owner);
    expect(new Uint8Array(await r.arrayBuffer())).toEqual(payload);
  });
  it('forces attachment with a safe filename; never sends active HTML inline',async()=>{
    io.asset.mockResolvedValue(ready('image/png','image','../bad\r\nfile.jpg'));
    let r=await call('?download=1');
    expect(r.headers.get('content-disposition')).toMatch(/^attachment; filename="[^"\r\n/]+\.png"/);
    io.asset.mockResolvedValue(ready('text/html','file','test.html'));
    r=await call();
    expect(r.headers.get('content-disposition')).toContain('attachment; filename="test.html"');
    expect(r.headers.get('content-type')).toBe('application/octet-stream');
  });
  it('preserves bounded video ranges including suffix and rejects multi-range',async()=>{
    io.asset.mockResolvedValue(ready('video/mp4','video','clip.mp4'));
    let r=await call('','bytes=2-4');
    expect(r.status).toBe(206);
    expect(r.headers.get('content-range')).toBe('bytes 2-4/8');
    expect(r.headers.get('content-length')).toBe('3');
    expect(new Uint8Array(await r.arrayBuffer())).toEqual(payload.slice(2,5));
    r=await call('','bytes=-2');expect(r.status).toBe(206);expect(r.headers.get('content-range')).toBe('bytes 6-7/8');
    r=await call('','bytes=0-1,3-4');expect(r.status).toBe(416);
    r=await call('','bytes=8-');expect(r.status).toBe(416);
  });
  it('rejects unauthenticated, non-owner, pending, and quarantine without storage calls',async()=>{
    io.auth.mockRejectedValueOnce(new HttpError(401,'Please sign in'));
    expect((await call()).status).toBe(401);
    io.asset.mockRejectedValueOnce(new HttpError(404,'File not found'));
    expect((await call()).status).toBe(404);
    io.asset.mockResolvedValueOnce({...ready(),status:'pending'});
    expect((await call()).status).toBe(404);
    io.asset.mockResolvedValueOnce({...ready(),storage_key:'staging/'+owner+'/x'});
    expect((await call()).status).toBe(404);
    io.asset.mockResolvedValueOnce({...ready(),storage_key:'generated/other/image/x'});
    expect((await call()).status).toBe(404);
    expect(io.stream).not.toHaveBeenCalled();
  });
  it('rejects oversize metadata before reading storage',async()=>{
    io.asset.mockResolvedValueOnce({...ready(),size_bytes:151*1024*1024});
    expect((await call()).status).toBe(404);
    expect(io.stream).not.toHaveBeenCalled();
  });
});
