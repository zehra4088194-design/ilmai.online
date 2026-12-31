import { describe,it,expect,vi } from 'vitest';
import { nativeSecurityCallback,readNativeSecurityRequest } from '../src/lib/native-security';
const state='4d8cbac9-7f55-4aac-9df3-f203b90a7867';
const request={state,action:'login' as const,google:false};
describe('native Turnstile handoff',()=>{
 it('requires unique state, action and supported Google mode',()=>{
  expect(readNativeSecurityRequest(new URLSearchParams({state,action:'login'}))).toEqual(request);
  expect(readNativeSecurityRequest(new URLSearchParams({state:'bad',action:'login'}))).toBeNull();
  expect(readNativeSecurityRequest(new URLSearchParams({state,action:'password_reset',google:'1'}))).toBeNull();
  expect(readNativeSecurityRequest(new URLSearchParams({state,action:'other'}))).toBeNull();
 });
 it('returns only an action-bound short-lived CAPTCHA via fixed callback fragment',async()=>{
  const verify=vi.fn();
  const result=await nativeSecurityCallback(request,true,'captcha&token',verify);
  expect(result.startsWith('ilmai://auth/security-check#')).toBe(true);
  const p=new URLSearchParams(new URL(result).hash.slice(1));
  expect(p.get('captcha')).toBe('captcha&token');
  expect(p.get('state')).toBe(state);
  expect(verify).not.toHaveBeenCalled();
  await expect(nativeSecurityCallback(request,true,'',verify)).rejects.toThrow();
 });
 it('Google requires successful siteverify and returns no token',async()=>{
  const verify=vi.fn(async()=>true);
  const url=await nativeSecurityCallback({...request,google:true},true,'token',verify);
  expect(verify).toHaveBeenCalledWith('token','login');
  expect(url).not.toContain('captcha=');
  await expect(nativeSecurityCallback({...request,google:true},true,'token',async()=>false)).rejects.toThrow();
 });
 it('disabled widget mode returns no token',async()=>{
  const verify=vi.fn();
  const url=await nativeSecurityCallback(request,false,'ignored',verify);
  expect(url).toContain('mode=disabled');expect(url).not.toContain('captcha=');expect(verify).not.toHaveBeenCalled();
 });
});
