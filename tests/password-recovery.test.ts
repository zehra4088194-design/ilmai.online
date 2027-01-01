import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import type { Session } from '@supabase/supabase-js';

const m=vi.hoisted(()=>({store:new Map<string,string>(),auth:{verifyOtp:vi.fn(),getUser:vi.fn(),getSession:vi.fn(),updateUser:vi.fn(),resetPasswordForEmail:vi.fn()},createClient:vi.fn()}));
vi.mock('next/headers',()=>({cookies:async()=>({
  getAll:()=>[...m.store].map(([name,value])=>({name,value})),
  get:(name:string)=>m.store.has(name)?{name,value:m.store.get(name)}:undefined,
  set:(name:string,value:string,options:{maxAge:number})=>options.maxAge===0?m.store.delete(name):m.store.set(name,value),
})}));
vi.mock('@/lib/supabase/server',()=>({createClient:m.createClient}));
import { POST } from '@/app/api/auth/recovery/route';
import { recoveryProof,validRecoveryProof,sessionSubject,hasVerifiedRecovery,hasRecoveryRequest } from '@/lib/password-recovery';

const jwt = (uid='student',sid='session-one') => ({access_token:'x.'+Buffer.from(JSON.stringify({sub:uid,session_id:sid})).toString('base64url')+'.x',user:{id:uid,email:'student@example.test'}} as Session);
const user={id:'student',email:'student@example.test'};
function request(body:unknown,origin='https://ilmai.online',extra={}){return new NextRequest('https://ilmai.online/api/auth/recovery',{method:'POST',headers:{origin,'content-type':'application/json',...extra},body:JSON.stringify(body)});}
const verifyBody={action:'verify',email:'student@example.test',code:'012345'};
const updateBody={action:'update',password:'correct horse battery staple',confirmation:'correct horse battery staple'};
beforeEach(()=>{
  vi.resetAllMocks();m.store.clear();
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY','test-only-signing-secret');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL','https://example.supabase.co');
  vi.stubEnv('NEXT_PUBLIC_SITE_URL','https://ilmai.online');
  vi.stubEnv('NEXT_PUBLIC_TURNSTILE_SITE_KEY','test-captcha');
  m.createClient.mockResolvedValue({auth:m.auth});
  m.auth.verifyOtp.mockResolvedValue({data:{session:jwt(),user},error:null});
  m.auth.getUser.mockResolvedValue({data:{user},error:null});
  m.auth.getSession.mockResolvedValue({data:{session:jwt()},error:null});
  m.auth.updateUser.mockResolvedValue({error:null});
});
describe('recovery code, link and password controls',()=>{
  it('accepts exact recovery OTP without any original device or request cookie',async()=>{
    expect((await POST(request(verifyBody))).status).toBe(200);
    expect(m.auth.verifyOtp).toHaveBeenCalledWith({email:verifyBody.email,token:'012345',type:'recovery'});
    expect(await hasVerifiedRecovery({auth:m.auth} as never)).toBe(true);
    expect((await POST(request(updateBody))).status).toBe(200);
    expect(m.auth.updateUser).toHaveBeenCalledWith({password:updateBody.password});
    expect((await POST(request(updateBody))).status).toBe(403);
  });
  it.each([400,429])('wrong/expired/rate-limited OTP never establishes permission (%s)', async status=>{
    m.auth.verifyOtp.mockResolvedValue({data:{session:null,user:null},error:{status,message:'secret OTP'}});
    const res=await POST(request(verifyBody));
    expect(res.status).toBe(status);expect(await res.text()).not.toContain('secret');
    expect((await POST(request(updateBody))).status).toBe(403);
    expect(m.auth.updateUser).not.toHaveBeenCalled();
  });
  it('ordinary login never authorizes reset, despite a valid user and session',async()=>{
    expect((await POST(request(updateBody))).status).toBe(403);
    expect(m.auth.updateUser).not.toHaveBeenCalled();
  });
  it('recovery proof cannot be reused by a different session of the same account',async()=>{
    await POST(request(verifyBody));
    m.auth.getSession.mockResolvedValue({data:{session:jwt('student','another-session')}});
    expect((await POST(request(updateBody))).status).toBe(403);
  });
  it('recovery proof is bound to user and expires, and unsigned/forged proof fails',()=>{
    const subject=sessionSubject(jwt(),'student')!;
    const now=Date.now(),proof=recoveryProof('verified',subject,now);
    expect(validRecoveryProof('verified',subject,proof,now)).toBe(true);
    expect(validRecoveryProof('verified',subject,proof,now+901000)).toBe(false);
    expect(validRecoveryProof('verified',subject,proof.replace(/.$/,'g'),now)).toBe(false);
    expect(validRecoveryProof('request',subject,proof,now)).toBe(false);
    expect(validRecoveryProof('verified',sessionSubject(jwt('other'),'other')!,proof,now)).toBe(false);
  });
  it('requests require current CAPTCHA and keep Supabase recovery API limits',async()=>{
    const req={action:'request',email:verifyBody.email};
    expect((await POST(request(req))).status).toBe(400);
    expect(m.auth.resetPasswordForEmail).not.toHaveBeenCalled();
    m.auth.resetPasswordForEmail.mockImplementation(async()=>{m.store.set('sb-example-auth-token-code-verifier','verifier/recovery');return {error:null}});
    expect((await POST(request({...req,captchaToken:'one-token'}))).status).toBe(200);
    expect(m.auth.resetPasswordForEmail).toHaveBeenCalledWith(req.email,{captchaToken:'one-token',redirectTo:'https://ilmai.online/auth/callback?next=%2Freset-password'});
    expect(await hasRecoveryRequest()).toBe(true);
    m.store.set('sb-example-auth-token-code-verifier','different-verifier');
    expect(await hasRecoveryRequest()).toBe(false);
  });
  it.each([['https://evil.test',{}],['https://ilmai.online',{authorization:'Bearer arbitrary'}]])('blocks cross-origin and bearer attempts',async(origin,headers)=>{
    expect((await POST(request(verifyBody,origin as string,headers as object))).status).toBe(403);
    expect(m.auth.verifyOtp).not.toHaveBeenCalled();
  });
  it('rejects malformed tokens rather than trying alternate OTP types',async()=>{
    expect((await POST(request({...verifyBody,code:'12345'}))).status).toBe(400);
    expect(m.auth.verifyOtp).not.toHaveBeenCalled();
  });
  it('rejects mismatch before mutating, then allows corrected matching password',async()=>{
    await POST(request(verifyBody));
    expect((await POST(request({...updateBody,confirmation:'different'}))).status).toBe(400);
    expect(m.auth.updateUser).not.toHaveBeenCalled();
    expect((await POST(request(updateBody))).status).toBe(200);
  });
});
