'use client';
import Link from 'next/link';
import { creditGaugeState,type CreditGaugeSnapshot } from '@/lib/credit-gauge';
export function CreditGauge({credits,gauge,isAdmin,compact=false}:{credits:number;gauge:CreditGaugeSnapshot|null;isAdmin:boolean;compact?:boolean}){
 const state=creditGaugeState(credits,gauge,isAdmin);
 return <Link href="/plans" aria-label={state.detail+'; open plans and credits'} title={state.detail} className="group flex shrink-0 items-center gap-2 rounded-lg p-1 hover:bg-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary">
  <span className="relative grid h-9 w-9 shrink-0 place-items-center" aria-hidden="true">
   <svg viewBox="0 0 36 36" className="h-9 w-9" fill="none"><circle cx="18" cy="18" r="14" className="stroke-muted-foreground/30" strokeWidth="3"/>
   {state.percent!==null?<circle cx="18" cy="18" r="14" pathLength="100" strokeDasharray={state.percent+' 100'} strokeLinecap="round" strokeWidth="3" className="stroke-primary" transform="rotate(-90 18 18)" style={{transition:'stroke-dasharray 200ms'}}/>:<circle cx="18" cy="18" r="14" pathLength="100" strokeDasharray="4 5" strokeWidth="2" className="stroke-muted-foreground" transform="rotate(-90 18 18)"/>}</svg>
   <span className="absolute text-[9px] leading-none font-semibold text-primary">{state.kind==='unlimited'?'∞':state.percent!==null?Math.round(state.percent)+'%':state.total===0?'0':'—'}</span>
  </span>{!compact&&<span className="text-[11px] leading-tight text-muted-foreground">Credits</span>}
 </Link>
}
