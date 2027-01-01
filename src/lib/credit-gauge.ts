export type CreditGaugeSnapshot={total:number;planAvailable:number;walletAvailable:number;planGrant:number|null};
const integer=(value:unknown):number|null=>typeof value==='number'&&Number.isSafeInteger(value)&&value>=0?value:null;
export function creditGaugeState(credits:unknown,gauge:unknown,isAdmin=false){
 const total=integer(credits);
 if(isAdmin)return {total,percent:null,label:'Unlimited credits',detail:'Administrator: unlimited credits',kind:'unlimited' as const};
 const x=typeof gauge==='object'&&gauge!==null?gauge as Record<string,unknown>:{};
 const plan=integer(x.planAvailable),wallet=integer(x.walletAvailable),grant=integer(x.planGrant);
 const matching=total!==null&&integer(x.total)===total&&plan!==null&&wallet!==null&&plan+wallet===total;
 const exact=matching&&grant!==null&&grant>0&&plan<=grant;
 const detail=total===null?'Credit balance unavailable':total.toLocaleString()+' credits available'+(matching?' · Plan '+plan.toLocaleString()+' · Wallet '+wallet.toLocaleString():'');
 if(exact){const percent=plan/grant*100;return {total,percent,label:Math.round(percent)+'% plan remaining',detail:detail+' · '+plan.toLocaleString()+' of '+grant.toLocaleString()+' plan credits available',kind:'plan' as const};}
 return {total,percent:null,label:total===0?'No credits remaining':matching&&plan===0?'Wallet credits':'Credits available',detail:detail+' · No verified allowance for the percentage',kind:'unknown' as const};
}
