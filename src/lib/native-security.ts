export type NativeSecurityAction='login'|'signup'|'password_reset';
export type NativeSecurityRequest={state:string;action:NativeSecurityAction;google:boolean};
/** Only a random UUID and exact fixed actions; no client-chosen callback origin or credentials. */
export function readNativeSecurityRequest(q:URLSearchParams):NativeSecurityRequest|null{
 const state=q.get('state')??'',action=q.get('action');
 if(!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(state)||!(action==='login'||action==='signup'||action==='password_reset'))return null;
 if(q.getAll('state').length!==1||q.getAll('action').length!==1||q.getAll('google').length>1)return null;
 if(q.has('google')&&(q.get('google')!=='1'||action==='password_reset'))return null;
 return {state,action,google:q.get('google')==='1'};
}
export async function nativeSecurityCallback(request:NativeSecurityRequest,enabled:boolean,token:string,verify:(token:string,action:'login'|'signup')=>Promise<boolean>){
 if(!readNativeSecurityRequest(new URLSearchParams({state:request.state,action:request.action,...(request.google?{google:'1'}:{})})))throw Error('Invalid security request');
 if(enabled&&(!token||token.length>2048))throw Error('Security token is missing or invalid.');
 const values=new URLSearchParams({state:request.state,action:request.action,mode:enabled?'checked':'disabled'});
 if(enabled&&request.google){
   if(request.action==='password_reset'||!(await verify(token,request.action)))throw Error('Security verification failed. Try again.');
 }else if(enabled)values.set('captcha',token);
 return 'ilmai://auth/security-check#'+values.toString();
}
