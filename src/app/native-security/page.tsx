'use client';
import { useEffect, useState } from 'react';
import { TurnstileCaptcha, isTurnstileEnabled } from '@/components/TurnstileCaptcha';
import { nativeSecurityCallback,readNativeSecurityRequest,type NativeSecurityRequest } from '@/lib/native-security';
export default function NativeSecurity(){
 const [params,setParams]=useState<NativeSecurityRequest|null>(null),[token,setToken]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState(''),[reset,setReset]=useState(0);
 useEffect(()=>{const request=readNativeSecurityRequest(new URLSearchParams(location.search));if(request)setParams(request);else setError('Invalid security request. Return to the app.');},[]);
 const finish=async()=>{
   if(!params||busy||(isTurnstileEnabled&&!token))return;
   setBusy(true);setError('');
   try{
      const url=await nativeSecurityCallback(params,isTurnstileEnabled,token,async(token,action)=>{
         const res=await fetch('/api/auth/turnstile/verify',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token,action}),cache:'no-store'});
         return res.ok;
      });
      // Only a short-lived CAPTCHA token is passed to the fixed app callback, not auth credentials.
      location.assign(url);
   }catch(e){setError(e instanceof Error?e.message:'Security check failed');setToken('');setReset(n=>n+1);setBusy(false);}
 };
 return <main className="mx-auto max-w-sm p-6 space-y-4"><h1 className="text-2xl font-bold">Ilm AI security check</h1><p className="text-sm">Complete this one-time security check to return to the app.</p>{error?<p role="alert">{error}</p>:null}{params&&isTurnstileEnabled?<TurnstileCaptcha action={params.action} onToken={setToken} resetNonce={reset}/>:null}{params?<button className="btn-primary w-full" onClick={finish} disabled={busy||(isTurnstileEnabled&&!token)}>Continue to app</button>:null}</main>;
}
