import { resolveReportedUsage } from '@/lib/reported-usage';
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
import { creditMultiplierFor, creditsFor, getAvailableCredits } from '@/lib/credits';
import { logUsage } from '@/lib/usage';
import { generationEstimate, reserveGeneration, settleGeneration, releaseGeneration } from '@/lib/generations';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;
type Ctx = { params: Promise<{ id: string }> };
const Body = z.object({ prompt: z.string().trim().min(1).max(8000), model: z.string().min(3).max(200), requestId: z.string().uuid() });

/**
 * AI agent that works inside the conversation's own workspace. The tool loop runs on the authenticated backend; the
 * model can only touch THIS user's sandbox. Streams NDJSON AgentEvent lines. Each model turn reserves and settles before its result is returned to the tool loop.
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

  const ac = new AbortController();
  if (req.signal.aborted) ac.abort();
  req.signal.addEventListener('abort', () => ac.abort(), { once: true });
  const started = Date.now();
  let turnNumber = 0;
  let creditsCharged = 0;

  const callModel = async (messages: AgentMessage[]): Promise<ModelTurn> => {
    const maxTokens = 4096;
    const available = isAdmin ? Number.MAX_SAFE_INTEGER : await getAvailableCredits(userId);
    let minimumRequired = Number.POSITIVE_INFINITY;
    const priced = (auto ? candidates : [model]).slice(0, 25).flatMap((candidate) => {
      try {
        const credits = generationEstimate([...messages, { tools: WORKSPACE_TOOLS }], candidate, settings, maxTokens, creditMultiplierFor(candidate.tier, settings));
        minimumRequired = Math.min(minimumRequired, credits);
        return isAdmin || credits <= available ? [{ model: candidate, credits }] : [];
      } catch (error) {
        if (!auto) throw error;
        return [];
      }
    });
    if (!priced.length) {
      if (!Number.isFinite(minimumRequired)) throw new HttpError(400, 'The agent history exceeds the available model contexts. Start a new request.');
      throw new HttpError(402, `Not enough available credits to reserve the next agent step (up to ${minimumRequired.toLocaleString('en-US')} AI credits). Only actual usage is charged.`, 'out_of_credits');
    }
    const selected = priced[0].model;
    const routed: RouterCandidate[] = priced.map(({ model: candidate }) => ({ id: candidate.id, provider: 'openrouter', priority: candidate.sort + Math.round(candidate.pricePromptPerM * 10) }));
    turnNumber += 1;
    const reservation = await reserveGeneration({ userId, isAdmin, kind: 'workspace',
      key: `workspace-agent:${body.requestId}:turn:${turnNumber}`, maxCredits: Math.max(...priced.map((item) => item.credits)) });
    const turnStarted = Date.now();
    try {
      const res = await aiRouterFetch({
        userId, path: '/v1/chat/completions', signal: ac.signal,
        body: { model: selected.id, messages, max_tokens: maxTokens, tools: WORKSPACE_TOOLS, tool_choice: 'auto', stream: false, usage: { include: true }, routing: { provider: auto ? 'auto' : 'openrouter', candidates: routed, hints: body.prompt.slice(0, 500) } },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new HttpError(res.status >= 400 && res.status < 500 ? res.status : 502, data?.error?.message ?? data?.error ?? 'The model could not be reached', 'upstream_error');
      const actual = res.headers.get('x-ilm-model') ?? selected.id;
      const usedModel = priced.find(({ model: candidate }) => candidate.id === actual)?.model;
      if(!usedModel)throw new HttpError(502,'Provider returned an unauthorized model');
      const message = data?.choices?.[0]?.message ?? { content: null };
      const measured=resolveReportedUsage(data?.usage,usedModel);
      const {promptTokens,completionTokens,costUsd}=measured;
      const multiplier = creditMultiplierFor(usedModel.tier, settings);
      const charge = isAdmin ? 0 : creditsFor(costUsd, promptTokens + completionTokens, settings, multiplier);
      await settleGeneration({ id: reservation, userId, charge, usage: {
        userId, kind: 'workspace', model: actual, provider: res.headers.get('x-ilm-provider') ?? 'openrouter',
        promptTokens, completionTokens, costUsd, modelTier: usedModel.tier, creditMultiplier: multiplier,
        providerUsage: data?.usage ?? {}, latencyMs: Date.now() - turnStarted,
        usageDetails: { pricingBasis:measured.basis, workspaceId: workspace.id, requestId: body.requestId, turn: turnNumber },
      } });
      creditsCharged += charge;
      // No answer or tool call reaches the loop before its debit has committed.
      return { message, usage: { prompt_tokens: promptTokens, completion_tokens: completionTokens, cost: costUsd }, model: actual };
    } catch (error) {
      await releaseGeneration(reservation, userId, ac.signal.aborted);
      throw error;
    }
  };

  const enc = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const emit = (e: AgentEvent) => { try { controller.enqueue(enc.encode(JSON.stringify(e) + '\n')); } catch { /* client went away */ } };
      const db = deps.db;
      let final = ''; let tokens = { p: 0, c: 0, cost: 0 }; let actualModel = model.id; let failed: string | undefined;
      const { data: userMsg, error: userMessageError } = await db.from('messages').insert({ conversation_id: workspace.conversation_id, user_id: userId, role: 'user', content: body.prompt, meta: { kind: 'workspace_agent', request: body.requestId } }).select('id').single();
      if (userMessageError || !userMsg) {
        emit({ type: 'error', message: 'Could not save your request. Please try again.' });
        controller.close();
        return;
      }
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
        if (final) {
          const saved = await db.from('messages').insert({ conversation_id: workspace.conversation_id, user_id: userId, role: 'assistant', content: final, model: actualModel, prompt_tokens: tokens.p, completion_tokens: tokens.c, cost_usd: tokens.cost, meta: { kind: 'workspace_agent', turn: userMsg.id, request: body.requestId, credits_used: creditsCharged } });
          if (saved.error) throw saved.error;
          const updated = await db.from('conversations').update({ updated_at: new Date().toISOString() }).eq('id', workspace.conversation_id).eq('user_id', userId);
          if (updated.error) throw updated.error;
        }
        if (failed) await logUsage({ userId, kind: 'workspace', model: actualModel,
          latencyMs: Date.now() - started, status: 'error', error: failed,
          usageDetails: { pricingBasis:measured.basis, workspaceId: workspace.id, requestId: body.requestId, completedTurns: turnNumber, creditsCharged } });
        await audit(deps, userId, workspace.id, 'agent_run', { requestId: body.requestId, failed: !!failed, creditsCharged, turns: turnNumber });
      } catch (err) { console.error('[workspace] agent finalize failed', err); emit({ type: 'error', message: 'Your completed steps were billed, but their history could not be saved. Please check your workspace before retrying.' }); }
      try { controller.close(); } catch { /* closed */ }
    },
    cancel() { ac.abort(); },
  });
  return new Response(stream, { headers: { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', 'X-Accel-Buffering': 'no' } });
});
