'use client';

import { useState } from 'react';
import { Plus, Save, Trash2, CreditCard, Wallet, History, RefreshCw } from 'lucide-react';
import { api } from '@/lib/client-api';
import { useToast } from '@/components/providers';

type Plan={
  id:'free'|'pro'|'elite';name:string;description:string;currency:'PKR'|'USD';
  price_amount:number;credits_per_period:number;period_days:number;
  paddle_price_id:string|null;paddle_product_id:string|null;paypro_enabled:boolean;
  active:boolean;display_features:string[];sort_order:number;
};
type Discount={
  id:string;code:string;description:string;discount_type:'percent'|'fixed';
  value:number;currency:string|null;paddle_discount_id:string|null;active:boolean;
  max_redemptions:number|null;per_user_limit:number;starts_at:string|null;ends_at:string|null;
};
type Payment={
  id:string;user_id?:string;customer_email?:string|null;provider:string;plan_id:string;
  amount:number;currency:string;status:string;created_at:string;paid_at?:string|null;
};
type ExchangeRate={
  usdToPkr:number;base:'USD';target:'PKR';mode:'auto'|'manual';
  lastUpdated:string|null;fetchedAt:string|null;fetchedRate:number|null;
  source:'preview'|'manual'|'ExchangeRate-API';
};
type Data={
  plans:Plan[];discounts:Discount[];payments:Payment[];
  exchangeRate:ExchangeRate;exchangeRateApiConfigured:boolean;
  providers:{paddleConfigured:boolean;payproConfigured:boolean;playConfigured?:boolean;playWriteEnabled?:boolean;playAutoSyncEnabled?:boolean};
};

function dateLabel(value:string){return new Date(value).toLocaleString();}
function money(value:number,currency:string){return new Intl.NumberFormat('en-PK',{style:'currency',currency,maximumFractionDigits:2}).format(Number(value)||0);}

export function BillingAdmin({initial}:{initial:Data}) {
  const [data,setData]=useState(initial);
  const [exchangeRate,setExchangeRate]=useState(initial.exchangeRate);
  const [rateInput,setRateInput]=useState(String(initial.exchangeRate.usdToPkr));
  const [rateBusy,setRateBusy]=useState('');
  const [discount,setDiscount]=useState({
    code:'',description:'',discount_type:'percent' as 'percent'|'fixed',value:10,
    currency:'PKR' as 'PKR'|'USD',paddle_discount_id:'',active:true,max_redemptions:'',per_user_limit:1,
  });
  const [busy,setBusy]=useState('');
  const toast=useToast();
  type PlayPreview = { fingerprint:string; sourcePrice:{currencyCode:string;units?:string;nanos?:number}; changes:{region:string;current?:{currencyCode:string;units?:string;nanos?:number};proposed:{currencyCode:string;units?:string;nanos?:number}}[] };
  const [playPreview,setPlayPreview]=useState<{planId:'pro'|'elite';preview:PlayPreview}|null>(null);
  function playMoney(value:PlayPreview['sourcePrice']|undefined) {
    return value ? money(Number(value.units??0)+(value.nanos??0)/1e9,value.currencyCode) : '—';
  }
  async function previewPlay(plan:Plan) {
    if(plan.id==='free')return;
    setBusy('play-'+plan.id);setPlayPreview(null);
    try {
      const preview=await api<PlayPreview>('/api/admin/billing/google-play','POST',{action:'preview',planId:plan.id});
      setPlayPreview({planId:plan.id,preview});
    }catch(e){toast(e instanceof Error?e.message:'Play price preview failed','err');}
    finally{setBusy('');}
  }
  async function syncPlay() {
    if(!playPreview)return;
    const {planId,preview}=playPreview;
    if(!window.confirm('Apply the previewed Google Play prices to new subscribers? Existing subscriber cohorts will not be migrated.'))return;
    setBusy('play-'+planId);
    try {
      await api('/api/admin/billing/google-play','POST',{action:'apply',planId,fingerprint:preview.fingerprint});
      setPlayPreview(null);
      toast('Google Play catalog updated; allow store propagation','ok');
    }catch(e){toast(e instanceof Error?e.message:'Play price update failed','err');}
    finally{setBusy('');}
  }

  async function save(plan:Plan) {
    setBusy(plan.id);
    try {
      // The strict server schema must not receive database-generated fields such as timestamps.
      const {id,name,description,currency,price_amount,credits_per_period,period_days,paddle_price_id,paddle_product_id,paypro_enabled,active,display_features,sort_order}=plan;
      const payload={id,name,description,currency,price_amount,credits_per_period,period_days,paddle_price_id,paddle_product_id,paypro_enabled,active,display_features,sort_order};
      const result=await api<{plan:Plan;playSync?:{status:string;message?:string}}>('/api/admin/billing','PATCH',payload);
      setData(old=>({...old,plans:old.plans.map(p=>p.id===plan.id?{...p,...result.plan}:p)}));
      setPlayPreview(null);
      if(result.playSync?.status==='failed')toast(result.playSync.message||'Saved; Play sync failed. Retry using preview.','err');
      else toast(plan.name+' saved'+(result.playSync?.status==='updated'?' · Google Play updated':''),'ok');
    }catch(e){toast(e instanceof Error?e.message:'Could not save plan','err');}
    finally{setBusy('');}
  }
  function change<K extends keyof Plan>(id:Plan['id'],key:K,value:Plan[K]) {
    setData((old)=>({...old,plans:old.plans.map((plan)=>plan.id===id?{...plan,[key]:value}:plan)}));
  }
  async function saveExchangeRate() {
    setRateBusy('save');
    try {
      const result=await api<{exchangeRate:ExchangeRate}>('/api/admin/billing/exchange-rate','PATCH',{
        mode:exchangeRate.mode,
        usdToPkr:Number(rateInput),
      });
      setExchangeRate(result.exchangeRate);
      setRateInput(String(result.exchangeRate.usdToPkr));
      toast('USD/PKR settings saved','ok');
    }catch(e){toast(e instanceof Error?e.message:'Could not save the exchange rate','err');}
    finally{setRateBusy('');}
  }
  async function refreshExchangeRate() {
    setRateBusy('refresh');
    try {
      const result=await api<{exchangeRate:ExchangeRate}>('/api/admin/billing/exchange-rate','POST',{});
      setExchangeRate(result.exchangeRate);
      setRateInput(String(result.exchangeRate.usdToPkr));
      toast('USD/PKR reference rate refreshed','ok');
    }catch(e){toast(e instanceof Error?e.message:'Could not refresh the exchange rate','err');}
    finally{setRateBusy('');}
  }
  function rateDate(value:string|null) {
    if(!value)return 'No successful API refresh yet';
    const date=new Date(value);
    return Number.isNaN(date.getTime())?'Timestamp unavailable':date.toLocaleString('en-PK',{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Karachi'});
  }

  async function addDiscount(event:React.FormEvent) {
    event.preventDefault();
    setBusy('discount');
    try {
      const result=await api<{discount:Discount}>('/api/admin/billing','POST',{
        ...discount,code:discount.code.toUpperCase(),
        max_redemptions:discount.max_redemptions===''?null:Number(discount.max_redemptions),
        currency:discount.discount_type==='percent'?null:discount.currency,
        paddle_discount_id:discount.paddle_discount_id.trim()||null,
      });
      setData((old)=>({...old,discounts:[result.discount,...old.discounts]}));
      setDiscount((old)=>({...old,code:'',description:'',paddle_discount_id:''}));
      toast('Discount created','ok');
    }catch(e){toast(e instanceof Error?e.message:'Could not create discount','err');}
    finally{setBusy('');}
  }
  async function deleteDiscount(item:Discount) {
    if(!window.confirm('Delete discount '+item.code+'?'))return;
    try {
      await api('/api/admin/billing','DELETE',{id:item.id});
      setData((old)=>({...old,discounts:old.discounts.filter((x)=>x.id!==item.id)}));
      toast('Discount deleted','ok');
    }catch(e){toast(e instanceof Error?e.message:'Could not delete discount','err');}
  }

  return <div className="space-y-6">
    <section className="card space-y-3 p-4">
      <h2 className="font-bold">Payment provider connections</h2>
      <p className="text-xs text-muted-foreground">Keys stay in Coolify server secrets. Never paste API secrets into these plan fields.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="flex items-start gap-3 rounded-xl border border-border p-3">
          <CreditCard className="mt-0.5 h-5 w-5 text-primary"/>
          <div className="min-w-0 flex-1">
            <p className="font-semibold">Paddle <span className="ml-1 text-xs font-normal">{data.providers.paddleConfigured?'Configured':'Not configured'}</span></p>
            <p className="mt-1 text-xs text-muted-foreground">USD plans · API key, webhook secret and sandbox/production environment</p>
          </div>
        </div>
        <div className="flex items-start gap-3 rounded-xl border border-border p-3">
          <Wallet className="mt-0.5 h-5 w-5 text-primary"/>
          <div className="min-w-0 flex-1">
            <p className="font-semibold">PayPro <span className="ml-1 text-xs font-normal">{data.providers.payproConfigured?'Configured':'Not configured'}</span></p>
            <p className="mt-1 text-xs text-muted-foreground">PKR plans · merchant number, app secret and API base URL</p>
          </div>
        </div>
      </div>
      <div className="rounded-xl border border-border p-3">
        <p className="font-semibold">Google Play / RevenueCat</p>
        <p className="mt-1 text-xs text-muted-foreground">{data.providers.playConfigured?'Play API configured':'Play service account and base plans not configured'} · {data.providers.playWriteEnabled?'Price writes enabled':'Preview only; price writes disabled'} · {data.providers.playAutoSyncEnabled?'Auto-sync on price change enabled':'Manual preview/apply'}</p>
        <p className="mt-1 text-xs text-muted-foreground">Save the central plan price, preview regional Play prices, then apply from this admin panel. Store prices include local tax where applicable. Existing renewals are not migrated.</p>
      </div>
      <p className="text-xs text-muted-foreground">Webhook endpoints: <code>/api/webhooks/paddle</code> and <code>/api/webhooks/paypro</code></p>
    </section>

    <section className="card space-y-4 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-bold">USD / PKR reference rate</h2>
          <p className="mt-1 text-xs text-muted-foreground">PKR plan prices use this rate to show an approximate USD equivalent on the public pricing page.</p>
        </div>
        <span className="badge">
          {data.exchangeRateApiConfigured?'ExchangeRate-API key configured':'ExchangeRate-API key missing'}
        </span>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="rounded-xl border border-border p-3">
          <p className="text-xs text-muted-foreground">Applied rate</p>
          <p className="mt-1 text-2xl font-bold tabular-nums">1 USD = Rs. {Number(exchangeRate.usdToPkr).toFixed(2)}</p>
          <p className="mt-1 text-xs text-muted-foreground">{exchangeRate.mode==='manual'?'Admin manual override':exchangeRate.source==='ExchangeRate-API'?'Daily API reference':'Preview estimate · first API sync pending'}</p>
        </div>
        <div className="rounded-xl border border-border p-3">
          <p className="text-xs text-muted-foreground">Latest fetched API rate</p>
          <p className="mt-1 text-2xl font-bold tabular-nums">{exchangeRate.fetchedRate?('Rs. '+Number(exchangeRate.fetchedRate).toFixed(2)):'Not fetched yet'}</p>
          <p className="mt-1 text-xs text-muted-foreground">Fetched: {rateDate(exchangeRate.fetchedAt)}</p>
          {exchangeRate.lastUpdated&&<p className="mt-1 text-xs text-muted-foreground">Provider data: {rateDate(exchangeRate.lastUpdated)}</p>}
        </div>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-xs font-medium">Rate mode
          <select className="input mt-1" value={exchangeRate.mode} onChange={(e)=>setExchangeRate((old)=>({...old,mode:e.target.value as ExchangeRate['mode']}))}>
            <option value="auto">Automatic daily rate</option>
            <option value="manual">Manual rate</option>
          </select>
        </label>
        <label className="text-xs font-medium">Manual rate (PKR per 1 USD)
          <input className="input mt-1" type="number" min="1" max="10000" step="0.01" value={rateInput} disabled={exchangeRate.mode!=='manual'} onChange={(e)=>setRateInput(e.target.value)}/>
        </label>
      </div>
      <div className="flex flex-wrap gap-2">
        <button className="btn-outline" disabled={rateBusy!==''||!data.exchangeRateApiConfigured} onClick={refreshExchangeRate}>
          <RefreshCw className={`h-4 w-4 ${rateBusy==='refresh'?'animate-spin':''}`}/>Refresh rate now
        </button>
        <button className="btn-primary" disabled={rateBusy!==''||(exchangeRate.mode==='manual'&&(!Number.isFinite(Number(rateInput))||Number(rateInput)<=0))} onClick={saveExchangeRate}>
          <Save className="h-4 w-4"/>Save rate settings
        </button>
      </div>
      <p className="text-xs text-muted-foreground">
        Automatic mode keeps the applied rate in sync when the daily credit cron runs. Manual mode preserves the rate you enter, while the scheduled job continues recording the latest API reference in the background.
      </p>
      {!data.exchangeRateApiConfigured&&<p className="rounded-lg bg-muted px-3 py-2 text-xs text-muted-foreground">
        Add the server-only <code>EXCHANGE_RATE_API_KEY</code> variable in Coolify. You can copy the same key from the existing ilmAI deployment if it is already configured there.
      </p>}
    </section>

    <section className="space-y-3">
      <div><h2 className="text-lg font-bold">Plan catalogue</h2><p className="text-sm text-muted-foreground">Period credits become a shared, expiring allowance for chat, image, video and tools. They are spent first; separately purchased wallet credits remain available after the plan period.</p></div>
      {data.plans.map((plan)=>{
        const paddleReady=data.providers.paddleConfigured&&plan.currency==='USD'&&!!plan.paddle_price_id;
        const payproReady=data.providers.payproConfigured&&plan.currency==='PKR'&&plan.paypro_enabled;
        return <article key={plan.id} className="card space-y-3 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div><h3 className="font-bold">{plan.name} <span className="badge">{plan.id}</span></h3><p className="text-xs text-muted-foreground">Saved price: {money(plan.price_amount,plan.currency)} · {Number(plan.credits_per_period).toLocaleString()} credits per {plan.period_days} days</p></div>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={plan.active} onChange={(e)=>change(plan.id,'active',e.target.checked)}/>Active on pricing page</label>
          </div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <label className="text-xs font-medium">Display name<input className="input mt-1" value={plan.name} onChange={(e)=>change(plan.id,'name',e.target.value)}/></label>
            <label className="text-xs font-medium">Currency<select className="input mt-1" value={plan.currency} onChange={(e)=>change(plan.id,'currency',e.target.value as Plan['currency'])}><option>PKR</option><option>USD</option></select></label>
            <label className="text-xs font-medium">Price (major units)<input className="input mt-1" type="number" min={0} step="0.01" value={plan.price_amount} onChange={(e)=>change(plan.id,'price_amount',Number(e.target.value))}/></label>
            <label className="text-xs font-medium">AI credits per period<input className="input mt-1" type="number" min={0} value={plan.credits_per_period} onChange={(e)=>change(plan.id,'credits_per_period',Number(e.target.value))}/></label>
            <label className="text-xs font-medium">Period (days)<input className="input mt-1" type="number" min={1} max={366} value={plan.period_days} onChange={(e)=>change(plan.id,'period_days',Number(e.target.value))}/></label>
            <label className="text-xs font-medium">Paddle Price ID<input className="input mt-1" value={plan.paddle_price_id??''} onChange={(e)=>change(plan.id,'paddle_price_id',e.target.value||null)} placeholder="pri_…"/></label>
            <label className="text-xs font-medium">Paddle Product ID<input className="input mt-1" value={plan.paddle_product_id??''} onChange={(e)=>change(plan.id,'paddle_product_id',e.target.value||null)} placeholder="pro_…"/></label>
            <label className="text-xs font-medium">Sort order<input className="input mt-1" type="number" min={0} value={plan.sort_order} onChange={(e)=>change(plan.id,'sort_order',Number(e.target.value))}/></label>
          </div>
          <label className="block text-xs font-medium">Description<textarea className="input mt-1 min-h-16" value={plan.description} onChange={(e)=>change(plan.id,'description',e.target.value)}/></label>
          <label className="block text-xs font-medium">Features (one per line)<textarea className="input mt-1 min-h-20" value={plan.display_features.join('\n')} onChange={(e)=>change(plan.id,'display_features',e.target.value.split('\n').map((x)=>x.trim()).filter(Boolean))}/></label>
          <div className="flex flex-wrap items-center gap-3 border-t border-border pt-3">
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={plan.paypro_enabled} onChange={(e)=>change(plan.id,'paypro_enabled',e.target.checked)}/>Enable PayPro for this PKR plan</label>
            <span className="text-xs text-muted-foreground">Paddle: {paddleReady?'ready':'not ready'} · PayPro: {payproReady?'ready':'not ready'}</span>
            {plan.id!=='free'&&<button className="btn-outline" disabled={!!busy||!data.providers.playConfigured} onClick={()=>previewPlay(plan)}><RefreshCw className="h-4 w-4"/>Preview saved price on Play</button>}
            <button className="btn-primary ml-auto" disabled={!!busy} onClick={()=>save(plan)}><Save className="h-4 w-4"/>Save {plan.name}</button>
          </div>
          {playPreview?.planId===plan.id&&<div className="space-y-3 rounded-xl border border-border p-3">
            <p className="text-sm font-semibold">Google Play preview · saved source {playMoney(playPreview.preview.sourcePrice)} (before tax)</p>
            <div className="max-h-64 overflow-auto"><table className="w-full text-left text-xs"><thead><tr><th>Region</th><th>Current</th><th>Proposed</th></tr></thead><tbody>{playPreview.preview.changes.map(c=><tr key={c.region} className="border-t border-border"><td className="py-1.5">{c.region}</td><td>{playMoney(c.current)}</td><td>{playMoney(c.proposed)}</td></tr>)}</tbody></table></div>
            <div className="flex gap-2"><button className="btn-primary" disabled={!!busy||!data.providers.playWriteEnabled} onClick={syncPlay}>Apply Play prices</button><button className="btn-outline" disabled={!!busy} onClick={()=>setPlayPreview(null)}>Close</button></div>
          </div>}
        </article>;
      })}
    </section>

    <section className="card space-y-4 p-4">
      <div><h2 className="font-bold">Create discount code</h2><p className="text-xs text-muted-foreground">For Paddle, the Paddle discount ID must match the discount type and value configured here.</p></div>
      <form onSubmit={addDiscount} className="grid gap-3 sm:grid-cols-2">
        <label className="text-xs font-medium">Code<input className="input mt-1" maxLength={40} value={discount.code} onChange={(e)=>setDiscount({...discount,code:e.target.value})} required/></label>
        <label className="text-xs font-medium">Type<select className="input mt-1" value={discount.discount_type} onChange={(e)=>setDiscount({...discount,discount_type:e.target.value as 'percent'|'fixed'})}><option value="percent">Percentage</option><option value="fixed">Fixed amount</option></select></label>
        <label className="text-xs font-medium">Value<input className="input mt-1" type="number" min={0.01} step="0.01" value={discount.value} onChange={(e)=>setDiscount({...discount,value:Number(e.target.value)})}/></label>
        {discount.discount_type==='fixed'&&<label className="text-xs font-medium">Currency<select className="input mt-1" value={discount.currency} onChange={(e)=>setDiscount({...discount,currency:e.target.value as 'PKR'|'USD'})}><option>PKR</option><option>USD</option></select></label>}
        <label className="text-xs font-medium sm:col-span-2">Paddle Discount ID (optional)<input className="input mt-1" value={discount.paddle_discount_id} onChange={(e)=>setDiscount({...discount,paddle_discount_id:e.target.value})} placeholder="dsc_…"/></label>
        <label className="text-xs font-medium">Max redemptions<input className="input mt-1" type="number" min={1} value={discount.max_redemptions} onChange={(e)=>setDiscount({...discount,max_redemptions:e.target.value})} placeholder="Unlimited"/></label>
        <label className="text-xs font-medium">Per-user limit<input className="input mt-1" type="number" min={1} max={20} value={discount.per_user_limit} onChange={(e)=>setDiscount({...discount,per_user_limit:Number(e.target.value)})}/></label>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={discount.active} onChange={(e)=>setDiscount({...discount,active:e.target.checked})}/>Active</label>
        <label className="text-xs font-medium sm:col-span-2">Description<input className="input mt-1" value={discount.description} onChange={(e)=>setDiscount({...discount,description:e.target.value})}/></label>
        <button className="btn-primary sm:col-span-2" disabled={busy==='discount'||!discount.code.trim()}><Plus className="h-4 w-4"/>Create discount</button>
      </form>
      <div className="space-y-2 border-t border-border pt-3">
        {data.discounts.map((item)=><div key={item.id} className="flex flex-wrap items-center gap-2 text-sm">
          <span className="badge">{item.code}</span>
          <span className="min-w-0 flex-1">{item.discount_type==='percent'?item.value+'%':item.value+' '+item.currency} · {item.active?'active':'inactive'}{item.paddle_discount_id?' · Paddle linked':' · no Paddle ID'}</span>
          <button className="btn-ghost text-danger" onClick={()=>deleteDiscount(item)}><Trash2 className="h-4 w-4"/>Delete</button>
        </div>)}
        {data.discounts.length===0&&<p className="text-xs text-muted-foreground">No discount codes yet.</p>}
      </div>
    </section>

    <section className="card space-y-3 p-4">
      <div className="flex items-center gap-2"><History className="h-5 w-5 text-primary"/><h2 className="font-bold">Recent payments</h2></div>
      {data.payments.length===0?<p className="text-sm text-muted-foreground">No payments recorded yet.</p>:<div className="overflow-x-auto">
        <table className="w-full min-w-[620px] text-left text-xs">
          <thead><tr className="border-b border-border text-muted-foreground"><th className="p-2">Date</th><th className="p-2">User</th><th className="p-2">Plan</th><th className="p-2">Provider</th><th className="p-2">Amount</th><th className="p-2">Status</th></tr></thead>
          <tbody>{data.payments.map((payment)=><tr key={payment.id} className="border-b border-border/60">
            <td className="p-2">{dateLabel(payment.created_at)}</td><td className="p-2">{payment.customer_email??payment.user_id??'—'}</td><td className="p-2 capitalize">{payment.plan_id}</td>
            <td className="p-2 uppercase">{payment.provider}</td><td className="p-2 tabular-nums">{money(payment.amount,payment.currency)}</td><td className="p-2 capitalize">{payment.status}</td>
          </tr>)}</tbody>
        </table>
      </div>}
    </section>
  </div>;
}
