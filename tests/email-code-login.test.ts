import { beforeEach,describe,expect,it,vi } from 'vitest';
import { NextRequest } from 'next/server';
const m=vi.hoisted(()=>({send:vi.fn(),verify:vi.fn(),getUser:vi.fn(),store:new Map<string,string>()}));
vi.mock('@/lib/supabase/server',()=>({createClient:async()=>({auth:{signInWithOtp:m.send,verifyOtp:m.verify,getUser:m.getUser}})}));
vi.mock('next/headers',()=>({cookies:async()=>({
 get:(key:string)=>m.store.has(key)?{value:m.store.get(key)}:undefined,
 set:(key:string,val:string,opts:{maxAge:number})=>opts.maxAge===0?m.store.delete(key):m.store.set(key,val)
})}));
import { POST } from '@/app/api/auth/login-code/route';
import { issueLoginRequest,validLoginRequest } from '@/lib/email-code-login-proof';
import { loginCodeDestination,validEmailCode } from '@/lib/email-code-login';
const user={id:'user-id',email:'test@example.test'};
const request=(body:unknown,origin='https://ilmai.online',extra={})=>new NextRequest('https://ilmai.online/api/auth/login-code',{method:'POST',headers:{origin,'content-type':'application/json',...extra},body:JSON.stringify(body)});
const req={action:'request',email:user.email,next:'/settings',captchaToken:'one-token'};
const verify={action:'verify',email:user.email,code:'012345'};
beforeEach(()=>{
 vi.resetAllMocks();m.store.clear();vi.stubEnv('NEXT_PUBLIC_SITE_URL','https://ilmai.online');vi.stubEnv('NEXT_PUBLIC_TURNSTILE_SITE_KEY','captcha');vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY','test-secret');
 m.send.mockResolvedValue({error:null});m.verify.mockResolvedValue({data:{session:{access_token:'session'},user},error:null});m.getUser.mockResolvedValue({data:{user},error:null});
});
describe('separate passwordless sign-in',()=>{
 it('sends only existing-account OTP with CAPTCHA, safe link, and matching 15m proof',async()=>{
  expect((await POST(request(req))).status).toBe(200);
  expect(m.send).toHaveBeenCalledWith({email:user.email,options:{shouldCreateUser:false,emailRedirectTo:'https://ilmai.online/auth/callback?next=%2Fsettings',captchaToken:'one-token'}});
  expect(m.store.size).toBe(1);
 });
 it('cannot treat a code sent before this login request as an app-authorized sign-in code',async()=>{
  expect((await POST(request(verify))).status).toBe(403);expect(m.verify).not.toHaveBeenCalled();
 });
 it('login verifies via provider email type, matched verified identity, and consumes request proof',async()=>{
  await POST(request(req));expect((await POST(request(verify))).status).toBe(200);
  expect(m.verify).toHaveBeenCalledWith({email:user.email,token:'012345',type:'email'});
  expect(m.getUser).toHaveBeenCalledOnce();expect(m.store.size).toBe(0);
  expect((await POST(request(verify))).status).toBe(403);
 });
 it('matches proof to the requested email; rejects expiry and signatures with wrong purpose',()=>{
  const now=Date.now(),proof=issueLoginRequest(user.email,now);
  expect(validLoginRequest(user.email,proof,now)).toBe(true);
  expect(validLoginRequest('other@example.test',proof,now)).toBe(false);
  expect(validLoginRequest(user.email,proof,now+901000)).toBe(false);
  expect(validLoginRequest(user.email,proof+'f',now)).toBe(false);
 });
 it('keeps reset and external routes out of login',async()=>{
  expect(loginCodeDestination('/reset-password')).toBe('/chat');expect(loginCodeDestination('//evil.test')).toBe('/chat');
  await POST(request({...req,next:'/reset-password'}));
  expect(m.send.mock.calls[0][0].options.emailRedirectTo).toBe('https://ilmai.online/auth/callback?next=%2Fchat');
 });
 it.each(['1234','12345x','12345678901'])('rejects malformed code',async(code)=>{
  expect(validEmailCode(code)).toBe(false);expect((await POST(request({...verify,code}))).status).toBe(400);expect(m.verify).not.toHaveBeenCalled();
 });
 it('rejects expired code, missing session, or other identity without disclosure',async()=>{
  await POST(request(req));
  for(const result of [{data:{session:null,user:null},error:{message:'secret'}},{data:{session:null,user:null},error:null},{data:{session:{},user:{email:'other@example.test'}},error:null}]){
   m.verify.mockResolvedValue(result);const r=await POST(request(verify));expect(r.status).toBe(400);expect(await r.text()).not.toContain('secret');
  }
 });
 it.each(['otp_disabled','user_not_found'])('returns generic notice without proof for unknown/disabled account',async(code)=>{
  m.send.mockResolvedValue({error:{code,message:'private'}});
  expect((await POST(request(req))).status).toBe(200);expect(m.store.size).toBe(0);
 });
 it('rate-limit is generic and missing CAPTCHA, cross-origin and bearer attempts are blocked',async()=>{
  m.send.mockResolvedValue({error:{status:429,message:'private'}});
  expect((await POST(request(req))).status).toBe(429);
  expect((await POST(request({...req,captchaToken:undefined}))).status).toBe(400);
  expect((await POST(request(req,'https://evil.test'))).status).toBe(403);
  expect((await POST(request(req,'https://ilmai.online',{authorization:'Bearer fake'}))).status).toBe(403);
 });
});
