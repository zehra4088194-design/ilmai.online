import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { POST } from '@/app/api/billing/shared-checkout/route';
const mocks=vi.hoisted(()=>({auth:vi.fn(),session:vi.fn(),fetch:vi.fn()}));
vi.mock('@/lib/auth',()=>({requireUserApi:mocks.auth}));
vi.mock('@/lib/supabase/server',()=>({createClient:async()=>({auth:{getSession:mocks.session}})}));
const planId='student-pro-monthly';
const user={id:'test-user',email:'user@example.test',email_confirmed_at:'2026-01-01'};
const token='abc.def.ghi';
const url='https://ilmai.study/checkout?transaction_id=txn_0123456789abcdefghijkl&source=online';
const req=(opts:{origin?:string;auth?:string;plan?:string;site?:string}={})=>new Request('https://ilmai.online/api/billing/shared-checkout',{method:'POST',headers:{origin:opts.origin??'https://ilmai.online','sec-fetch-site':opts.site??'same-origin',...(opts.auth?{authorization:opts.auth}:{}),'content-type':'application/json'},body:JSON.stringify({planId:opts.plan??planId})});
beforeEach(()=>{vi.resetAllMocks(); vi.stubEnv('ONLINE_CHECKOUT_BRIDGE_SECRET','a'.repeat(64));vi.stubGlobal('fetch',mocks.fetch);mocks.auth.mockResolvedValue({user,profile:{plan:'free'}});mocks.session.mockResolvedValue({data:{session:{user,access_token:token}}});mocks.fetch.mockResolvedValue(Response.json({url}));});
afterEach(()=>{vi.unstubAllEnvs();vi.unstubAllGlobals();});
describe('authenticated web-only shared checkout',()=>{
 it('rejects cross-origin, mobile bearer and non-student plans without upstream',async()=>{
  expect((await POST(req({origin:'https://evil.test'}))).status).toBe(403);
  expect((await POST(req({site:'cross-site'}))).status).toBe(403);
  expect((await POST(req({auth:'Bearer '+token}))).status).toBe(403);
  expect((await POST(req({plan:'teacher-pro-monthly'}))).status).toBe(400);
  expect(mocks.fetch).not.toHaveBeenCalled();
 });
 it('rejects an account mismatch, unverified or existing paid account',async()=>{
  mocks.auth.mockResolvedValueOnce({user,profile:{plan:'pro'}});
  expect((await POST(req())).status).toBe(409);
  mocks.session.mockResolvedValueOnce({data:{session:{user:{id:'different'},access_token:token}}});
  expect((await POST(req())).status).toBe(401);
  expect(mocks.fetch).not.toHaveBeenCalled();
 });
 it('sends only the verified token and signed plan to the exact Study server and returns its safe transaction URL',async()=>{
  const response=await POST(req());
  expect(response.status).toBe(200); expect(await response.json()).toEqual({url});
  expect(mocks.fetch).toHaveBeenCalledWith('https://ilmai.study/api/payments/online-checkout',expect.objectContaining({redirect:'error',headers:expect.objectContaining({Authorization:'Bearer '+token,'x-ilmai-checkout-signature':expect.stringMatching(/^[a-f0-9]{64}$/)}),body:JSON.stringify({planId})}));
 });
 it('fails closed for an invalid redirect or missing bridge key',async()=>{
  mocks.fetch.mockResolvedValueOnce(Response.json({url:'https://evil.test/checkout?transaction_id=txn_0123456789abcdefghijkl&source=online'}));
  expect((await POST(req())).status).toBe(502);
  vi.stubEnv('ONLINE_CHECKOUT_BRIDGE_SECRET','');
  expect((await POST(req())).status).toBe(503);
 });
});
