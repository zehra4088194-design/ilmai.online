'use client';
import { useEffect,useRef,useState } from 'react';
import Link from 'next/link';
import { useRouter,useSearchParams } from 'next/navigation';
import { z } from 'zod';
import { Loader2 } from 'lucide-react';
import { Logo } from '@/components/ui/Logo';
import { TurnstileCaptcha,isTurnstileEnabled } from '@/components/TurnstileCaptcha';
import { finishCaptchaAttempt } from '@/lib/captcha-attempt';
import { LOGIN_RESEND_SECONDS,loginCodeDestination,requestLoginCode,validEmailCode,verifyLoginCode } from '@/lib/email-code-login';

export function EmailCodeLogin(){
  const router=useRouter(),search=useSearchParams();
  const next=loginCodeDestination(search.get('next'));
  const [email,setEmail]=useState('');
  const [code,setCode]=useState('');
  const [requested,setRequested]=useState(false);
  const [requestMode,setRequestMode]=useState(true);
  const [seconds,setSeconds]=useState(0);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState<string|null>(null);
  const [captchaToken,setCaptchaToken]=useState('');
  const [captchaResetNonce,setCaptchaResetNonce]=useState(0);
  const inFlight=useRef(false);
  const nextSend=useRef(0);
  useEffect(()=>{
    if(seconds<=0)return;
    const timer=window.setTimeout(()=>setSeconds(Math.max(0,Math.ceil((nextSend.current-Date.now())/1000))),1000);
    return ()=>window.clearTimeout(timer);
  },[seconds]);
  async function submit(event:React.FormEvent){
    event.preventDefault();
    if(inFlight.current)return;
    if(requestMode&&Date.now()<nextSend.current)return;
    if(requestMode&&isTurnstileEnabled&&!captchaToken){setError('Complete the security check first.');return;}
    inFlight.current=true;setBusy(true);setError(null);
    let spent=false,succeeded=false,navigating=false;
    try{
      const address=z.string().trim().email('Enter a valid email address.').max(254).parse(email);
      if(requestMode){
        spent=isTurnstileEnabled;
        await requestLoginCode(address,next,isTurnstileEnabled?captchaToken:undefined);
        nextSend.current=Date.now()+LOGIN_RESEND_SECONDS*1000;
        setSeconds(LOGIN_RESEND_SECONDS);setRequested(true);setRequestMode(false);setCode('');
      }else{
        await verifyLoginCode(address,code);
        setCode('');navigating=true;
        router.replace(next);router.refresh();
      }
      succeeded=true;
    }catch(e){setError(e instanceof z.ZodError?e.issues[0].message:e instanceof Error?e.message:'Sign-in is temporarily unavailable. Please try again.');}
    finally{
      if(!navigating){inFlight.current=false;setBusy(false);}
      finishCaptchaAttempt({sent:spent,succeeded,clear:()=>setCaptchaToken(''),reset:()=>setCaptchaResetNonce(v=>v+1)});
    }
  }
  function requestAgain(){
    setCode('');setError(null);setRequestMode(true);setCaptchaToken('');setCaptchaResetNonce(v=>v+1);
  }
  return <main className="grid min-h-screen place-items-center px-4 py-10">
    <section className="glass w-full max-w-md rounded-3xl p-7 shadow-soft sm:p-9">
      <div className="mb-6 flex flex-col items-center gap-3 text-center">
        <Logo/>
        <h1 className="text-2xl font-extrabold">Sign in with email code</h1>
        <p className="text-sm text-muted-foreground">Request a one-time sign-in code for your existing account on this device, then enter that code. No new account or password change is requested.</p>
      </div>
      <form onSubmit={submit} className="space-y-4" aria-busy={busy}>
        {requested&&!requestMode&&<p role="status" className="text-sm text-muted-foreground">If this address can sign in by email, check your inbox and spam folder for the latest sign-in code or link.</p>}
        <label className="block space-y-1 text-sm font-medium">Email
          <input className="input" type="email" name="email" autoComplete="email" value={email} onChange={e=>{setEmail(e.target.value);setCode('');}} disabled={busy||requested&&!requestMode} required/>
        </label>
        {!requestMode&&<label className="block space-y-1 text-sm font-medium">Sign-in code
          <input className="input tracking-widest" type="text" name="sign-in-code" autoComplete="one-time-code" inputMode="numeric" pattern="[0-9]{6,10}" minLength={6} maxLength={10} value={code} onChange={e=>setCode(e.target.value.replace(/[^0-9]/g,'').slice(0,10))} required disabled={busy}/>
        </label>}
        {requestMode&&isTurnstileEnabled&&<TurnstileCaptcha action="login" onToken={setCaptchaToken} resetNonce={captchaResetNonce}/>}
        {error&&<p role="alert" className="rounded-lg bg-danger/10 p-3 text-sm text-danger">{error}</p>}
        <button className="btn-primary w-full !py-3" disabled={busy||(requestMode&&(seconds>0||(isTurnstileEnabled&&!captchaToken)))||(!requestMode&&!validEmailCode(code))}>
          {busy&&<Loader2 aria-hidden className="h-4 w-4 animate-spin motion-reduce:animate-none"/>}
          {requestMode?(seconds>0?`Send another code in ${seconds}s`:'Send sign-in email'):'Verify and sign in'}
        </button>
        {requestMode?<button className="btn-outline w-full" type="button" disabled={busy} onClick={()=>{setRequestMode(false);setError(null);}}>I already have a sign-in code</button>:<button className="btn-outline w-full" type="button" disabled={busy} onClick={requestAgain}>Request a new sign-in email</button>}
        <p className="text-center text-sm"><Link href={`/login?next=${encodeURIComponent(next)}`} className="text-primary hover:underline">Back to password or Google sign in</Link></p>
        <p className="text-center text-sm"><Link href="/forgot-password" className="text-primary hover:underline">Need to reset your password instead?</Link></p>
      </form>
    </section>
  </main>;
}
