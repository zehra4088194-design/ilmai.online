import type { Env, ModelCandidate, Provider } from './env';
import {asObject,readBoundedJson} from './media-json';

export type KeyLease = { provider: 'groq'|'gemini'; slot: number; key: string };
export type RoutedResponse = { response: Response; model: string; provider: Provider; attempts: number };

const OPENROUTER_BASE = 'https://openrouter.ai/api/v1';
const GROQ_BASE = 'https://api.groq.com/openai/v1';
const GEMINI_BASE = 'https://generativelanguage.googleapis.com/v1beta/openai';

async function keyRequest(env: Env, provider: 'groq'|'gemini', action: string, extra: Record<string, unknown> = {}) {
  const stub = env.KEY_POOLS.get(env.KEY_POOLS.idFromName(provider));
  const response = await stub.fetch('https://key-pool.internal/', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, provider, ...extra }),
  });
  return { response, data: await response.json().catch(() => ({})) as Record<string, unknown> };
}
async function lease(env: Env, provider: 'groq'|'gemini'): Promise<{ key: KeyLease } | { failure: Response }> {
  const result = await keyRequest(env, provider, 'acquire');
  if (!result.response.ok) {
    const message = typeof result.data.error === 'string' ? result.data.error : 'Provider key pool could not issue a key';
    return { failure: Response.json({ error: message, details: result.data }, { status: result.response.status }) };
  }
  const key = String(result.data.key ?? '');
  const slot = Number(result.data.slot);
  if (!key || !Number.isInteger(slot) || slot < 1 || slot > 10) {
    return { failure: Response.json({ error: 'Provider key pool returned an invalid key lease' }, { status: 503 }) };
  }
  return { key: { provider, slot, key } };
}
async function report(env: Env, key: KeyLease, status: number) {
  await keyRequest(env, key.provider, 'report', { slot: key.slot, status }).catch(() => undefined);
}
function providerUrl(provider: Provider) {
  if (provider === 'groq') return GROQ_BASE + '/chat/completions';
  if (provider === 'gemini') return GEMINI_BASE + '/chat/completions';
  return OPENROUTER_BASE + '/chat/completions';
}

export async function callChatProvider(env: Env, candidate: ModelCandidate, payload: Record<string, unknown>, signal?: AbortSignal, timeoutMs = Number(env.PROVIDER_TIMEOUT_MS || 30_000)): Promise<RoutedResponse> {
  const provider: Provider = candidate.provider ?? 'openrouter';
  if (provider === 'openrouter') {
    if (!env.OPENROUTER_API_KEY) return { response: Response.json({ error: 'OpenRouter is not configured' }, { status: 503 }), model: candidate.id, provider, attempts: 0 };
    const response = await fetch(providerUrl(provider), {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + env.OPENROUTER_API_KEY, 'Content-Type': 'application/json', 'HTTP-Referer': 'https://ilmai.online', 'X-Title': 'Ilm AI' },
      body: JSON.stringify({ ...payload, model: candidate.id }), signal,
    }).catch((error) => new Response(JSON.stringify({ error: String(error) }), { status: 502, headers: { 'Content-Type': 'application/json' } }));
    return { response, model: candidate.id, provider, attempts: 1 };
  }
  const providerPayload: Record<string, unknown> = { ...payload, model: candidate.id };
  delete providerPayload.usage;
  let attempts = 0;
  let last = new Response('Provider keys are not configured', { status: 503 });
  const attemptedSlots = new Set<number>();
  while (attempts < 10) {
    const acquired = await lease(env, provider);
    if ('failure' in acquired) return { response: acquired.failure, model: candidate.id, provider, attempts };
    const current = acquired.key;
    if (attemptedSlots.has(current.slot)) return { response: last, model: candidate.id, provider, attempts };
    attemptedSlots.add(current.slot);
    attempts++;
    const response = await fetch(providerUrl(provider), {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + current.key, 'Content-Type': 'application/json' },
      body: JSON.stringify(providerPayload),
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs),
    }).catch((error) => new Response(JSON.stringify({ error: String(error) }), { status: 502, headers: { 'Content-Type': 'application/json' } }));
    if (signal?.aborted) return { response, model: candidate.id, provider, attempts };
    await report(env, current, response.status);
    if (response.ok) return { response, model: candidate.id, provider, attempts };
    last = response;
  }
  return { response: last, model: candidate.id, provider, attempts };
}

/** Deterministic Auto selection: Groq is reserved for the three approved helper tasks. */
export async function routeAuto(_env: Env, candidates: ModelCandidate[], _messages: unknown[], hints: string) {
  if (!candidates.length) throw new Error('No model candidates are available for Auto routing');
  const sorted = [...candidates].filter((item) => (item.provider ?? 'openrouter') !== 'groq').sort((a, b) => (a.priority ?? 100) - (b.priority ?? 100));
  if (!sorted.length) throw new Error('Auto routing has no non-Groq candidates');
  const hint = hints.toLowerCase();
  const required = hint.includes('image') || hint.includes('vision') ? 'vision'
    : hint.includes('pdf') || hint.includes('document') ? 'document' : undefined;
  const capable = required ? sorted.filter((item) => item.modalities?.includes(required)) : sorted;
  return (capable.length ? capable : sorted)[0];
}
export async function fetchOpenRouter(env: Env, path: string, init: RequestInit = {}) {
  if (!env.OPENROUTER_API_KEY) return new Response('OpenRouter is not configured', { status: 503 });
  return fetch(OPENROUTER_BASE + path, {
    ...init,
    headers: { Authorization: 'Bearer ' + env.OPENROUTER_API_KEY, 'HTTP-Referer': 'https://ilmai.online', 'X-Title': 'Ilm AI', ...(init.headers ?? {}) },
  });
}

/** Safe read-only attestation for the dedicated inference key. The /key schema
 * reports per-key USD limit and reset window, not total account balance.
 * No value from the credential, provider label, ID, or upstream error body leaves here. */
export type MediaKeyReason='ready'|'media_key_missing'|'media_key_matches_chat'|'worker_cap_invalid'|'provider_unreachable'|'media_key_format_invalid'|'media_request_aborted'|'provider_fetch_timeout'|'provider_fetch_aborted'|'provider_fetch_type_error'|'provider_redirect_rejected'|'provider_auth_failed'|'provider_http_error'|'provider_response_invalid'|'provider_management_key'|'provider_limit_missing'|'provider_limit_above_cap'|'provider_reset_not_daily'|'provider_remaining_invalid'|'provider_budget_exhausted';
export type MediaKeyHealth={ready:boolean;reason:MediaKeyReason;workerLimitUsd:number|null;providerLimitUsd:number|null;providerRemainingUsd:number|null;providerReset:'daily'|'weekly'|'monthly'|'none'|'unknown';providerStatus:number|null};
export async function readOpenRouterMediaKeyHealth(env:Env,signal?:AbortSignal):Promise<MediaKeyHealth>{
  const cap=Number(env.OPENROUTER_MEDIA_KEY_CAP_USD);
  const result:MediaKeyHealth={ready:false,reason:'media_key_missing',workerLimitUsd:Number.isFinite(cap)&&cap>0&&cap<=100?cap:null,providerLimitUsd:null,providerRemainingUsd:null,providerReset:'unknown',providerStatus:null};
  const fail=(reason:MediaKeyReason):MediaKeyHealth=>({...result,reason});
  if(!env.OPENROUTER_MEDIA_API_KEY)return fail('media_key_missing');
  if(env.OPENROUTER_MEDIA_API_KEY===env.OPENROUTER_API_KEY)return fail('media_key_matches_chat');
  if(result.workerLimitUsd===null)return fail('worker_cap_invalid');
  // Never silently normalize or print a deployed credential. Whitespace/control
  // characters can make a header invalid before fetch makes any network request.
  if(/[\s\p{Cc}\p{Cf}]/u.test(env.OPENROUTER_MEDIA_API_KEY))return fail('media_key_format_invalid');
  if(signal?.aborted)return fail('media_request_aborted');
  const mediaEnv={...env,OPENROUTER_API_KEY:env.OPENROUTER_MEDIA_API_KEY};
  let timeout:AbortSignal|undefined;
  let check:Response;
  try{
    // Fixed HTTPS /key origin; read-only and independently bounded. Manual
    // redirects are never followed, so the credential cannot be forwarded.
    timeout=AbortSignal.timeout(10000);
    check=await fetchOpenRouter(mediaEnv,'/key',{method:'GET',redirect:'manual',signal:timeout});
  }catch(error){
    if(signal?.aborted)return fail('media_request_aborted');
    const name=error instanceof Error?error.name:'';
    if(timeout?.aborted||name==='TimeoutError')return fail('provider_fetch_timeout');
    if(name==='AbortError')return fail('provider_fetch_aborted');
    if(name==='TypeError')return fail('provider_fetch_type_error');
    return fail('provider_unreachable');
  }
  result.providerStatus=check.status;
  if(signal?.aborted){await check.body?.cancel().catch(()=>undefined);return fail('media_request_aborted')}
  if(check.status>=300&&check.status<400){await check.body?.cancel().catch(()=>undefined);return fail('provider_redirect_rejected')}
  if(!check.ok){await check.body?.cancel().catch(()=>undefined);return fail(check.status===401?'provider_auth_failed':'provider_http_error')}
  const body=asObject(await readBoundedJson(check,128*1024)),data=asObject(body.data);
  if(signal?.aborted)return fail('media_request_aborted');
  if(timeout?.aborted)return fail('provider_fetch_timeout');
  if(!Object.keys(data).length)return fail('provider_response_invalid');
  if(data.is_management_key===true)return fail('provider_management_key');
  if(data.is_management_key!==undefined&&typeof data.is_management_key!=='boolean')return fail('provider_response_invalid');
  const rawLimit=data.limit,rawRemaining=data.limit_remaining,rawReset=data.limit_reset;
  result.providerReset=rawReset===null?'none':rawReset==='daily'||rawReset==='weekly'||rawReset==='monthly'?rawReset:'unknown';
  if(typeof rawLimit==='number'&&Number.isFinite(rawLimit)&&rawLimit>0&&rawLimit<=1_000_000)result.providerLimitUsd=rawLimit;
  if(typeof rawRemaining==='number'&&Number.isFinite(rawRemaining)&&rawRemaining>=0&&rawRemaining<=1_000_000)result.providerRemainingUsd=rawRemaining;
  if(rawLimit===null||rawLimit===0)return fail('provider_limit_missing');
  if(typeof rawLimit!=='number'||!Number.isFinite(rawLimit)||rawLimit<0)return fail('provider_response_invalid');
  if(rawLimit>cap)return fail('provider_limit_above_cap');
  if(result.providerReset==='unknown')return fail('provider_response_invalid');
  if(result.providerReset!=='daily')return fail('provider_reset_not_daily');
  if(typeof rawRemaining!=='number'||!Number.isFinite(rawRemaining)||rawRemaining<0||rawRemaining>rawLimit)return fail('provider_remaining_invalid');
  if(rawRemaining===0)return fail('provider_budget_exhausted');
  return {...result,ready:true,reason:'ready'};
}

/** A dedicated daily-limited key and shared conservative admission budget.
 * Provider invoices may exceed a quote; this is not a hard invoice ceiling.
 * Never fall back to the chat key. */
export async function fetchOpenRouterMedia(env: Env,path:string,init:RequestInit={},quotedMicros?:number) {
  if(!env.OPENROUTER_MEDIA_API_KEY || env.OPENROUTER_MEDIA_API_KEY===env.OPENROUTER_API_KEY)
    return Response.json({error:'Dedicated OpenRouter media key is not configured'},{status:503});
  const mediaEnv={...env,OPENROUTER_API_KEY:env.OPENROUTER_MEDIA_API_KEY};
  if(init.method==='POST'){
    const rejectedAborted=()=>Response.json({error:'Media key needs an approved daily spending limit',reason:'media_request_aborted',providerStatus:null},{status:403});
    if(init.signal?.aborted)return rejectedAborted();
    const health=await readOpenRouterMediaKeyHealth(env,init.signal??undefined);
    if(!health.ready||health.providerLimitUsd===null||health.providerRemainingUsd===null){
      if(health.reason==='worker_cap_invalid')return Response.json({error:'Approved media spend ceiling is not configured'},{status:503});
      return Response.json({error:'Media key needs an approved daily spending limit',reason:health.reason,providerStatus:health.providerStatus},{status:403});
    }
    if(init.signal?.aborted)return rejectedAborted();
    // The quote is inserted by the authenticated server into the HMAC-signed
    // path (not user-supplied credits). Never pass it to the upstream provider.
    if(typeof quotedMicros!=='number'||!Number.isSafeInteger(quotedMicros)||quotedMicros<=0)
      return Response.json({error:'Verified media cost quote required'},{status:400});
    const capMicros=Math.floor(health.providerLimitUsd*1e6);
    const remaining=Math.floor(Math.min(health.providerRemainingUsd,health.providerLimitUsd)*1e6);
    if(quotedMicros>remaining)
      return Response.json({error:'Media budget exhausted'},{status:403});
    if(init.signal?.aborted)return rejectedAborted();
    const admission=await (async()=>{
      const gate=env.REQUEST_GATES.get(env.REQUEST_GATES.idFromName('openrouter-media-global-budget-v1'));
      return gate.fetch('https://request-gate.internal/media-budget',{
        method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({requested:quotedMicros,remaining,cap:capMicros}),
      });
    })().catch(()=>null);
    if(!admission?.ok)return Response.json({error:'Media budget unavailable or exhausted'},{status:admission?.status===403?403:503});
    if(init.signal?.aborted)return rejectedAborted();
  }
  return fetchOpenRouter(mediaEnv,path,init);
}
