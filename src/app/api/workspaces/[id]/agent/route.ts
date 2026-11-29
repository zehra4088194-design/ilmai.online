import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { handle, HttpError } from '@/lib/http';
import { sandboxFor } from '@/lib/workspace/service';
import { runAgentLoop, SYSTEM_PROMPT, type AgentEvent, type AgentMessage, type ModelTurn } from '@/lib/workspace/agent';
import { executeWorkspaceTool, WORKSPACE_TOOLS } from '@/lib/workspace/tools';
import { audit } from '@/lib/workspace/manager';
import { aiRouterFetch, type RouterCandidate } from '@/lib/ai-router';
import { getAllTextModels, getModel, canUseTier, isChatCapable, type ModelInfo } from '@/lib/models';
import { getSettings } from '@/lib/settings';
import { chargeCredits, creditMultiplierFor, creditsFor, getAvailableCredits } from '@/lib/credits';
import { logUsage } from '@/lib/usage';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;
type Ctx = { params: Promise<{ id: string }> };
const Body = z.object({ prompt: z.string().trim().min(1).max(8000), model: z.string().min(3).max(200), requestId: z.string().uuid() });

/**
 * AI agent that works inside the conversation's own workspace. The tool loop runs on the authenticated backend; the
 * model can only touch THIS user's sandbox. Streams NDJSON AgentEvent lines. Credits are charged once per requestId.
 */
export const POST = handle(async (req: NextRequest, c: Ctx) => {
  const { id } = z.object({ id: z.string().uuid() }).parse(await c.params);
  const body = Body.parse(await req.json().catch(() => ({})));
  const { auth, deps, userId, workspace, sb } = await sandboxFor(id, { action: 'agent', perMinute: () => 6 });
  if (!workspace.conversation_id) throw new HttpError(409, 'This workspace has no conversation', 'no_conversation');
  const { profile, isAdmin } = auth;
  const settings = await getSettings();

  const auto = body.model === 'auto';
  const all = auto ? await getAllTextModels() : [];
  const candidates: ModelInfo[] = auto ? all.filter((m) => (isAdmin || m.enabled) && (isAdmin || canUseTier(profile.plan, m.tier)) && isChatCapable(m)) : [];
  const model = auto ? candidates[0] : await getModel(body.model);
  if (!model || (!model.enabled && !isAdmin)) throw new HttpError(400, 'This model is not available', 'model_unavailable');
  if (!isChatCapable(model)) throw new HttpError(400, 'This model cannot be used for chat', 'model_not_chat');
  if (!isAdmin && !canUseTier(profile.plan, model.tier)) throw new HttpError(403, `This model needs the ${model.tier} plan`, 'plan_required');
  if (!isAdmin && (await getAvailableCredits(userId)) <= 0) throw new HttpError(402, 'You are out of credits', 'out_of_credits');

  const routed: RouterCandidate[] = (auto ? candidates : [model]).slice(0, 25).map((m) => ({ id: m.id, provider: 'openrouter', priority: m.sort + Math.round(m.pricePromptPerM * 10) }));
  const ac = new AbortController();
  req.signal.addEventListener('abort', () => ac.abort());
  const started = Date.now();
  let usedModel = model;

  const callModel = async (messages: AgentMessage[]): Promise<ModelTurn> => {
    const res = await aiRouterFetch({
      userId, path: '/v1/chat/completions', signal: ac.signal,
      body: { model: model.id, messages, tools: WORKSPACE_TOOLS, tool_choice: 'auto', stream: false, usage: { include: true }, routing: { provider: auto ? 'auto' : 'openrouter', candidates: routed, hints: body.prompt.slice(0, 500) } },
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new HttpError(res.status >= 400 && res.status < 500 ? res.status : 502, data?.error?.message ?? data?.error ?? 'The model could not be reached', 'upstream_error');
    const actual = res.headers.get('x-ilm-model') ?? model.id;
    usedModel = (auto ? candidates.find((m) => m.id === actual) : undefined) ?? model;
    return { message: data?.choices?.[0]?.message ?? { content: null }, usage: data?.usage, model: actual };
  };

  const enc = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const emit = (e: AgentEvent) => { try { controller.enqueue(enc.encode(JSON.stringify(e) + '\n')); } catch { /* client went away */ } };
      const db = deps.db;
      let final = ''; let tokens = { p: 0, c: 0, cost: 0 }; let actualModel = model.id; let failed: string | undefined;
      const { data: userMsg } = await db.from('messages').insert({ conversation_id: workspace.conversation_id, user_id: userId, role: 'user', content: body.prompt, meta: { kind: 'workspace_agent', request: body.requestId } }).select('id').single();
      try {
        const out = await runAgentLoop({
          callModel, signal: ac.signal, emit, maxIterations: deps.cfg.maxToolIterations,
          executeTool: (name, args) => executeWorkspaceTool(sb, name, args, () => '(use the Preview tab to open the running app)'),
          messages: [{ role: 'system', content: SYSTEM_PROMPT }, { role: 'user', content: body.prompt }],
        });
        final = out.final; tokens = { p: out.usage.promptTokens, c: out.usage.completionTokens, cost: out.usage.costUsd }; actualModel = out.model || model.id;
      } catch (e) {
        failed = e instanceof HttpError ? e.message : 'The agent stopped unexpectedly.';
        emit({ type: 'error', message: failed });
      }
      try {
        if (final) await db.from('messages').insert({ conversation_id: workspace.conversation_id, user_id: userId, role: 'assistant', content: final, model: actualModel, prompt_tokens: tokens.p, completion_tokens: tokens.c, cost_usd: tokens.cost, meta: { kind: 'workspace_agent', turn: userMsg?.id ?? null, request: body.requestId } });
        let credits = 0;
        let requestedCredits = 0;
        let billingError: string | undefined;
        if (!isAdmin && (tokens.p + tokens.c > 0 || tokens.cost > 0)) {
          const mult = creditMultiplierFor(usedModel.tier, settings);
          requestedCredits = creditsFor(tokens.cost, tokens.p + tokens.c, settings, mult);
          try {
            await chargeCredits(userId, requestedCredits, 'workspace_agent:' + actualModel, 'workspace-agent:' + body.requestId);
            credits = requestedCredits;
          } catch (err) {
            billingError = err instanceof Error ? err.message.slice(0, 300) : 'Credit debit failed';
            failed = failed ?? 'The answer was generated, but its credit charge could not be confirmed. Please contact support.';
            emit({ type: 'error', message: failed });
            console.error('[workspace] agent debit failed', billingError);
          }
        }
        await logUsage({ userId, kind: 'workspace', model: actualModel, promptTokens: tokens.p, completionTokens: tokens.c, costUsd: tokens.cost, creditsUsed: credits, latencyMs: Date.now() - started, status: failed ? 'error' : 'ok', error: failed, usageDetails: { workspaceId: workspace.id, requestId: body.requestId, requestedCredits, billingError } });
        await audit(deps, userId, workspace.id, 'agent_run', { requestId: body.requestId, failed: !!failed, creditsCharged: credits, requestedCredits, billingError });
      } catch (err) { console.error('[workspace] agent finalize failed', err); }
      try { controller.close(); } catch { /* closed */ }
    },
    cancel() { ac.abort(); },
  });
  return new Response(stream, { headers: { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', 'X-Accel-Buffering': 'no' } });
});
