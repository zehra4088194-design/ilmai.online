import 'server-only';
import { walletDb } from '@/lib/supabase/admin';
import type { CreditGaugeSnapshot } from './credit-gauge';
const integer=(v:unknown):number|null=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0?v:null;
type Balance={walletBalance?:unknown;walletReserved?:unknown;planBalance?:unknown;planReserved?:unknown;planId?:unknown;periodStart?:unknown;periodEnd?:unknown;frozen?:boolean};
export async function readCreditGauge(userId:string,credits:number,balance:Balance|null):Promise<CreditGaugeSnapshot|null>{
 if(!balance||balance.frozen||integer(credits)===null)return null;
 const rawWallet=integer(balance.walletBalance),walletReserved=integer(balance.walletReserved),rawPlan=integer(balance.planBalance),planReserved=integer(balance.planReserved);
 if(rawWallet===null||walletReserved===null||rawPlan===null||planReserved===null||walletReserved>rawWallet||planReserved>rawPlan)return null;
 const planAvailable=rawPlan-planReserved,walletAvailable=rawWallet-walletReserved;
 if(planAvailable+walletAvailable!==credits)return null;
 const fallback={total:credits,planAvailable,walletAvailable,planGrant:null};
 if(typeof balance.planId!=='string'||typeof balance.periodStart!=='string'||typeof balance.periodEnd!=='string')return fallback;
 // Exact same owner, active plan and period as the existing balance RPC. Match
 // current balances too; if rollover or concurrent settlement intervened, do
 // not show a fabricated percentage for a different snapshot.
 try{
   const {data,error}=await walletDb().from('plan_credit_buckets')
     .select('credits_granted,credits_remaining,credits_reserved').eq('user_id',userId).eq('status','active')
     .eq('plan_id',balance.planId).eq('period_start',balance.periodStart).eq('period_end',balance.periodEnd)
     .order('created_at',{ascending:false}).limit(1).maybeSingle();
   const grant=integer(data?.credits_granted);
   if(error||grant===null||grant<=0||grant<rawPlan||data?.credits_remaining!==rawPlan||data?.credits_reserved!==planReserved)return fallback;
   return {...fallback,planGrant:grant};
 }catch{return fallback}
}
