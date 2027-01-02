import {describe,it,expect,vi} from 'vitest';
const io=vi.hoisted(()=>({auth:vi.fn(),db:vi.fn()}));
vi.mock('@/lib/auth',()=>({requireUserApi:io.auth}));
vi.mock('@/lib/supabase/admin',()=>({adminClient:io.db}));
import {GET} from '@/app/api/library/route';
import type {NextRequest} from 'next/server';
describe('library private asset URLs',()=>{
 it('returns current app-origin asset content links, no storage keys/presigned URL',async()=>{
   const id='00000000-0000-4000-8000-000000000001';
   io.auth.mockResolvedValue({profile:{id:'owner'}});
   const chain=Object.fromEntries(['select','eq','order','limit'].map(k=>[k,vi.fn()])) as Record<string,ReturnType<typeof vi.fn>>;
   for(const key of Object.keys(chain)) chain[key].mockReturnValue(chain);
   chain.limit.mockResolvedValue({data:[{id,kind:'image',mime:'image/png',size_bytes:8,prompt:'test',status:'ready',storage_key:'must-not-leak'}]});
   io.db.mockReturnValue({from:()=>chain});
   const response=await GET(new Request('https://ilmai.online/api/library') as NextRequest);
   expect(response.status).toBe(200);
   const json=await response.json();
   expect(json.assets[0].previewUrl).toBe('/api/media/'+id+'/content');
   expect(json.assets[0].downloadUrl).toBe('/api/media/'+id+'/content?download=1');
   expect(JSON.stringify(json)).not.toContain('must-not-leak');
   expect(chain.eq).toHaveBeenCalledWith('status','ready');
   expect(chain.eq).toHaveBeenCalledWith('user_id','owner');
 });
});
