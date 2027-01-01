import 'server-only';
import { createHmac,timingSafeEqual } from 'node:crypto';
import { cookies } from 'next/headers';

const KEY='ilmai-online-email-login-request';
const TTL=15*60;
const options={httpOnly:true,sameSite:'lax' as const,secure:process.env.NODE_ENV==='production',path:'/'};
function mac(email:string,expiry:number){
  const secret=process.env.SUPABASE_SERVICE_ROLE_KEY;
  if(!secret)throw new Error('Sign-in unavailable');
  return createHmac('sha256',secret).update(JSON.stringify(['online-login-request-v1',email.trim().toLowerCase(),expiry])).digest('hex');
}
export function issueLoginRequest(email:string,now=Date.now()){
  const expiry=Math.floor(now/1000)+TTL;
  return `${expiry}.${mac(email,expiry)}`;
}
export function validLoginRequest(email:string,proof:string|undefined,now=Date.now()){
  const m=/^(\d{10})\.([0-9a-f]{64})$/.exec(proof??'');
  if(!m||Number(m[1])<=Math.floor(now/1000))return false;
  try{return timingSafeEqual(Buffer.from(m[2],'hex'),Buffer.from(mac(email,Number(m[1])),'hex'));}catch{return false;}
}
export async function markLoginRequest(email:string){(await cookies()).set(KEY,issueLoginRequest(email),{...options,maxAge:TTL});}
export async function hasLoginRequest(email:string){return validLoginRequest(email,(await cookies()).get(KEY)?.value);}
export async function clearLoginRequest(){(await cookies()).set(KEY,'',{...options,maxAge:0});}
