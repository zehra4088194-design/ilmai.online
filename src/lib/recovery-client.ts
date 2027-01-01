export type RecoveryAction =
  | {action:'request';email:string;captchaToken?:string}
  | {action:'verify';email:string;code:string}
  | {action:'update';password:string;confirmation:string};
export async function recoveryAction(body: RecoveryAction) {
  const response=await fetch('/api/auth/recovery',{
    method:'POST',headers:{'Content-Type':'application/json'},cache:'no-store',body:JSON.stringify(body),
  });
  const result=await response.json();
  if(!response.ok || result.ok!==true) throw new Error(typeof result.error==='string'? result.error:'Recovery failed. Please try again.');
}
