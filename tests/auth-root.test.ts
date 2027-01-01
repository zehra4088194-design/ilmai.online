import { beforeEach,describe,expect,it,vi } from 'vitest';
import { NextRequest } from 'next/server';
const m=vi.hoisted(()=>({getUser:vi.fn(),create:vi.fn()}));
vi.mock('@supabase/ssr',()=>({createServerClient:m.create}));
import { middleware } from '@/middleware';
beforeEach(()=>{
  vi.resetAllMocks();vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL','https://example.supabase.co');vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY','test-anon');
  m.create.mockReturnValue({auth:{getUser:m.getUser}});
});
describe('verified homepage route',()=>{
  it('redirects an authenticated returning visitor straight to chat',async()=>{
    m.getUser.mockResolvedValue({data:{user:{id:'user'}},error:null});
    const res=await middleware(new NextRequest('https://ilmai.online/'));
    expect(res.headers.get('location')).toBe('https://ilmai.online/chat');
    expect(res.headers.get('cache-control')).toContain('no-store');
  });
  it('preserves a visitor landing page when signed out',async()=>{
    m.getUser.mockResolvedValue({data:{user:null},error:null});
    expect((await middleware(new NextRequest('https://ilmai.online/'))).headers.get('location')).toBeNull();
  });
  it('does not trust unverifiable users or interrupt recovery pages',async()=>{
    m.getUser.mockResolvedValue({data:{user:{id:'user'}},error:new Error('invalid')});
    expect((await middleware(new NextRequest('https://ilmai.online/'))).headers.get('location')).toBeNull();
    m.getUser.mockResolvedValue({data:{user:{id:'user'}},error:null});
    for(const path of ['/forgot-password','/reset-password','/auth/callback']){
      expect((await middleware(new NextRequest('https://ilmai.online'+path))).headers.get('location')).toBeNull();
    }
  });
});
