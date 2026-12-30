import type { Env, ModelCandidate, Provider } from './env';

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

/** A dedicated daily-limited key and shared conservative admission budget.
 * Provider invoices may exceed a quote; this is not a hard invoice ceiling.
 * Never fall back to the chat key. */
export async function fetchOpenRouterMedia(env: Env,path:string,init:RequestInit={},quotedMicros?:number) {
  if(!env.OPENROUTER_MEDIA_API_KEY || env.OPENROUTER_MEDIA_API_KEY===env.OPENROUTER_API_KEY)
    return Response.json({error:'Dedicated OpenRouter media key is not configured'},{status:503});
  const mediaEnv={...env,OPENROUTER_API_KEY:env.OPENROUTER_MEDIA_API_KEY};
  if(init.method==='POST'){
    const cap=Number(env.OPENROUTER_MEDIA_KEY_CAP_USD);
    if(!Number.isFinite(cap)||cap<=0||cap>100)return Response.json({error:'Approved media spend ceiling is not configured'},{status:503});
    const response=await fetchOpenRouter(mediaEnv,'/key',{method:'GET',redirect:'error',signal:init.signal}).catch(()=>null);
    const body=response?.ok?await response.json().catch(()=>null) as {data?:{limit?:unknown;limit_remaining?:unknown;limit_reset?:unknown}}|null:null;
    const data=body?.data;
    if(!data||typeof data.limit!=='number'||!Number.isFinite(data.limit)||data.limit<=0||data.limit>cap||typeof data.limit_remaining!=='number'||!Number.isFinite(data.limit_remaining)||data.limit_remaining<=0||data.limit_reset!=='daily')
      return Response.json({error:'Media key needs an approved daily spending limit'},{status:403});
    // The quote is inserted by the authenticated server into the HMAC-signed
    // path (not user-supplied credits). Never pass it to the upstream provider.
    if(typeof quotedMicros!=='number'||!Number.isSafeInteger(quotedMicros)||quotedMicros<=0)
      return Response.json({error:'Verified media cost quote required'},{status:400});
    const capMicros=Math.floor(data.limit*1e6);
    const remaining=Math.floor(Math.min(data.limit_remaining,data.limit)*1e6);
    if(quotedMicros>remaining)
      return Response.json({error:'Media budget exhausted'},{status:403});
    const admission=await (async()=>{
      const gate=env.REQUEST_GATES.get(env.REQUEST_GATES.idFromName('openrouter-media-global-budget-v1'));
      return gate.fetch('https://request-gate.internal/media-budget',{
        method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({requested:quotedMicros,remaining,cap:capMicros}),
      });
    })().catch(()=>null);
    if(!admission?.ok)return Response.json({error:'Media budget unavailable or exhausted'},{status:admission?.status===403?403:503});
  }
  return fetchOpenRouter(mediaEnv,path,init);
}
