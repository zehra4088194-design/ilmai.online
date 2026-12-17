import { resolveReportedUsage } from '@/lib/reported-usage';
import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { handle, HttpError } from '@/lib/http';
import { requireUserApi } from '@/lib/auth';
import { requireFeature } from '@/lib/features';
import { getSettings } from '@/lib/settings';
import { getModel, getAllTextModels, canUseTier, isChatCapable, type ModelInfo } from '@/lib/models';
import { buildSystemPrompt } from '@/lib/prompt';
import { buildHistory } from '@/lib/history';
import type { ChatMessage } from '@/lib/openrouter';
import { aiRouterFetch, type RouterCandidate } from '@/lib/ai-router';
import { adminClient } from '@/lib/supabase/admin';
import { AttachmentIds, prepareChatAttachments, type ImageAnalysisUsage } from '@/lib/attachments';
import { creditsFor, getAvailableCredits, creditMultiplierFor } from '@/lib/credits';
import { logUsage } from '@/lib/usage';
import { generationEstimate, reserveGeneration, settleGeneration, releaseGeneration } from '@/lib/generations';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

const Body = z.object({
  conversationId: z.string().uuid(),
  userMessageId: z.string().uuid(),
  model: z.string().min(3).max(200),
  multi: z.boolean().optional(),
  thinking: z.enum(['low', 'medium', 'high']).optional(),
});

type Row = { id: string; role: 'user' | 'assistant' | 'system'; content: string; model: string | null; meta: { kind?: string } | null };

export const POST = handle(async (req: NextRequest) => {
  const { profile, isAdmin } = await requireUserApi();
  const body = Body.parse(await req.json());
  const settings = await getSettings();

  if (settings.maintenance_mode && !isAdmin)
    throw new HttpError(503, 'Ilm AI is under maintenance. Please try again soon.', 'maintenance');

  await requireFeature('text_chat', profile.plan, isAdmin);
  if (body.multi) await requireFeature('compare_models', profile.plan, isAdmin);

  const autoMode = body.model === 'auto';
  const allTextModels = autoMode ? await getAllTextModels() : [];
  let autoCandidates: ModelInfo[] = autoMode
    ? allTextModels.filter((candidate) =>
        (isAdmin || candidate.enabled) &&
        (isAdmin || canUseTier(profile.plan, candidate.tier))
      )
    : [];
  if (autoMode && !autoCandidates.length)
    throw new HttpError(503, 'No enabled models are available for Auto routing', 'auto_models_unavailable');
  let model = autoMode ? autoCandidates[0] : await getModel(body.model);
  if (!model || (!model.enabled && !isAdmin)) throw new HttpError(400, 'This model is not available', 'model_unavailable');
  if (!isChatCapable(model)) throw new HttpError(400, 'This model cannot be used for chat (music, speech or media model)', 'model_not_chat');
  if (!isAdmin && !canUseTier(profile.plan, model.tier)) throw new HttpError(403, 'This model needs the ' + model.tier + ' plan', 'plan_required');
  if (!isAdmin && await getAvailableCredits(profile.id) <= 0) throw new HttpError(402, 'You are out of credits', 'out_of_credits');

  const db = adminClient();
  const { data: conv } = await db.from('conversations').select('id,mode').eq('id', body.conversationId).eq('user_id', profile.id).maybeSingle();
  if (!conv) throw new HttpError(404, 'Conversation not found');
  const { data: userMsg } = await db.from('messages').select('id,content,attachments,created_at')
    .eq('id', body.userMessageId).eq('conversation_id', conv.id).eq('user_id', profile.id).eq('role', 'user').maybeSingle();
  if (!userMsg) throw new HttpError(404, 'Message not found');

  const rawAttachments = Array.isArray(userMsg.attachments) ? userMsg.attachments : [];
  const attachmentIds = AttachmentIds.parse(rawAttachments.map((item: { asset_id?: unknown }) =>
    item && typeof item === 'object' ? item.asset_id : null));
  if (attachmentIds.length) await requireFeature('file_upload', profile.plan, isAdmin);
  if (autoMode && attachmentIds.length) {
    const owned = await import('@/lib/attachments').then(({ validateAttachments }) => validateAttachments(attachmentIds, profile.id));
    const needsDocuments = owned.some((file) => file.mime === 'application/pdf');
    // Images are analyzed separately by Gemini; the selected answer model only needs PDF support.
    autoCandidates = autoCandidates.filter((candidate) => !needsDocuments || candidate.documents);
    if (!autoCandidates.length) throw new HttpError(400, 'No model on your plan supports the attached image or document', 'no_capable_model');
    model = autoCandidates[0];
  }

  const turnsToKeep = Math.max(2, Math.floor(settings.max_history_messages / 2));
  const { data: rows } = await db.from('messages').select('id,role,content,model,meta')
    .eq('conversation_id', conv.id).lt('created_at', userMsg.created_at)
    .order('created_at', { ascending: false }).limit(turnsToKeep * 6);
  const history: ChatMessage[] = buildHistory(((rows ?? []) as Row[]).reverse(), model.id, turnsToKeep);
  const preparedAttachments = attachmentIds.length
    ? await prepareChatAttachments(userMsg.content as string, attachmentIds, profile.id, { documents: model.documents, isAdmin, settings, reservationKey: userMsg.id + ':' + body.model })
    : { content: userMsg.content as string, imageAnalysis: null as ImageAnalysisUsage | null };
  const currentUserContent = preparedAttachments.content;
  const imageAnalysis = preparedAttachments.imageAnalysis;
  const messages: ChatMessage[] = [
    { role: 'system', content: buildSystemPrompt({ settings, model: autoMode ? null : { id: model.id, name: model.name, provider: model.provider } }) },
    ...history,
    { role: 'user', content: currentUserContent },
  ];

  // Reserve before the answer-model request. Photo analysis has its own reservation above.
  const maxTokens = 4096;
  const available = isAdmin ? Number.MAX_SAFE_INTEGER : await getAvailableCredits(profile.id);
  const candidatesToPrice = (autoMode ? autoCandidates : [model]).slice(0, 25);
  let minimumRequired = Number.POSITIVE_INFINITY;
  const priced = candidatesToPrice.flatMap((candidate) => {
    try {
      const credits = generationEstimate(messages, candidate, settings, maxTokens, creditMultiplierFor(candidate.tier, settings));
      minimumRequired = Math.min(minimumRequired, credits);
      return isAdmin || credits <= available ? [{ model: candidate, credits }] : [];
    } catch (error) {
      if (!autoMode) throw error;
      return [];
    }
  });
  if (!priced.length) {
    if (!Number.isFinite(minimumRequired)) throw new HttpError(400, 'This conversation exceeds the available model contexts. Start a new chat or choose a larger model.');
    throw new HttpError(402, `This response needs up to ${minimumRequired.toLocaleString('en-US')} available AI credits for its reservation. Only actual usage is charged; choose a lower-cost model or add AI credits.`, 'out_of_credits');
  }
  model = priced[0].model;
  autoCandidates = priced.map((item) => item.model);
  const kind = body.multi ? 'compare' : 'chat';
  const reservation = await reserveGeneration({
    userId: profile.id, isAdmin, kind,
    key: 'chat:' + userMsg.id + ':' + body.model,
    maxCredits: Math.max(...priced.map((item) => item.credits)),
  });
  // Answers are streamed live, so a disconnect must not cancel provider work: the user has already
  // seen text, and only a finished provider stream reports the usage needed to charge for it.
  const ac = new AbortController();
  const started = Date.now();
  const candidates: RouterCandidate[] = autoCandidates.map((candidate) => ({
    id: candidate.id, provider: 'openrouter', priority: candidate.sort + Math.round(candidate.pricePromptPerM * 10),
    modalities: [...(candidate.vision ? ['vision'] : []), ...(candidate.documents ? ['document'] : [])],
  }));
  const hints = [
    imageAnalysis ? 'Photos were already analyzed by Gemini. Use only the extracted image text; no image is attached to this model request.' : '',
    attachmentIds.length && !imageAnalysis ? 'Attached documents must be read; choose a document-capable model.' : '',
    /\b(math|mathematics|equation|integral|matrix|prove|calculate)\b/i.test(String(userMsg.content)) ? 'Mathematics or reasoning task.' : '',
    String(userMsg.content).slice(0, 500),
  ].filter(Boolean).join(' ');

  let upstream: Response;
  try {
    upstream = await aiRouterFetch({
      userId: profile.id, path: '/v1/chat/completions',
      body: {
        model: model.id, messages, max_tokens: maxTokens, stream: true, usage: { include: true },
        ...(body.thinking ? { reasoning: { effort: body.thinking } } : {}),
        routing: { provider: autoMode ? 'auto' : 'openrouter', candidates, hints },
      },
      signal: ac.signal,
    });
  } catch (error) {
    await releaseGeneration(reservation, profile.id, ac.signal.aborted);
    const message = error instanceof Error ? error.message : 'AI Router unavailable';
    await logUsage({ userId: profile.id, kind, model: model.id, status: 'error', error: message, latencyMs: Date.now() - started });
    throw error;
  }
  if (!upstream.ok || !upstream.body) {
    const t = await upstream.text().catch(() => '');
    let msg = 'Model error (' + upstream.status + ')';
    try { const parsed = JSON.parse(t); msg = parsed?.error?.message ?? parsed?.error ?? msg; } catch { /* ignore */ }
    await releaseGeneration(reservation, profile.id, ac.signal.aborted);
    await logUsage({ userId: profile.id, kind, model: model.id, status: 'error', error: String(msg), latencyMs: Date.now() - started });
    throw new HttpError(upstream.status >= 400 && upstream.status < 500 ? upstream.status : 502, String(msg), 'upstream_error');
  }
  const actualModel = upstream.headers.get('x-ilm-model') ?? model.id;
  const actualProvider = upstream.headers.get('x-ilm-provider') ?? 'openrouter';

  let full = '';
  let usage: { prompt_tokens?: number; completion_tokens?: number; cost?: number } | null = null;
  let errMsg: string | undefined;

  const finalize = async () => {
    if (!full && !usage) {
      await releaseGeneration(reservation, profile.id, ac.signal.aborted);
      if (errMsg) await logUsage({ userId: profile.id, kind, model: actualModel, provider: actualProvider,
        status: 'error', error: errMsg, latencyMs: Date.now() - started });
      return;
    }
    const billedModel = autoCandidates.find((candidate) => candidate.id === actualModel);
    if(!billedModel)throw new HttpError(502,'Provider returned a model outside the authorized reservation');
    const measured=resolveReportedUsage(usage,billedModel);
    const {promptTokens:pt,completionTokens:ct,costUsd:cost}=measured;
    const multiplier = creditMultiplierFor(billedModel.tier, settings);
    const charge = isAdmin ? 0 : creditsFor(cost, pt + ct, settings, multiplier);
    // SQL checks conversation ownership and atomically saves the answer, usage and credit debit.
    await settleGeneration({
      id: reservation, userId: profile.id, charge,
      message: full ? { conversation_id: conv.id, content: full,
        meta: { turn: userMsg.id, requested_model: body.model, provider: actualProvider, partial: ac.signal.aborted || !!errMsg } } : undefined,
      usage: {
        userId: profile.id, kind, model: actualModel, provider: actualProvider,
        modelTier: billedModel.tier, creditMultiplier: multiplier,
        promptTokens: pt, completionTokens: ct, costUsd: cost, providerUsage: usage ?? {},
        usageDetails: { requestedModel: body.model, autoMode, comparison: !!body.multi, pricingBasis: measured.basis,
          imageAnalysisBilledSeparately: !!imageAnalysis, partial: ac.signal.aborted || !!errMsg,
          ...(errMsg ? { streamError: errMsg } : {}) },
        latencyMs: Date.now() - started,
      },
    });
  };

  const enc = new TextEncoder();
  let clientGone = false;
  const stream = new ReadableStream({
    async start(controller) {
      const reader = upstream.body!.getReader();
      const dec = new TextDecoder();
      let buf = '';
      const send = (chunk: string) => {
        if (clientGone || req.signal.aborted) return;
        try { controller.enqueue(enc.encode(chunk)); } catch { clientGone = true; }
      };
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          const lines = buf.split('\n');
          buf = lines.pop() ?? '';
          for (const raw of lines) {
            const line = raw.trim();
            if (!line.startsWith('data:')) continue;
            const data = line.slice(5).trim();
            if (!data || data === '[DONE]') continue;
            try {
              const j = JSON.parse(data);
              if (j.error) { errMsg = j.error.message ?? 'Upstream error'; continue; }
              const delta = j.choices?.[0]?.delta?.content;
              if (delta) {
                full += delta;
                if (full.length > 4_000_000) { errMsg = 'Response exceeded safe size'; ac.abort(); }
                else send(delta);
              }
              if (j.usage) usage = j.usage;
            } catch { /* partial JSON – ignore */ }
          }
        }
      } catch (e) {
        if (!ac.signal.aborted) errMsg = e instanceof Error ? e.message : 'Stream error';
      } finally {
        // Text is already on screen; persist the answer and its usage before the stream is marked complete.
        // This also makes post-comparison synthesis safe to run immediately after all streams finish.
        try { await finalize(); if (errMsg) send('\n\n⚠️ ' + errMsg); }
        catch (error) {
          console.error('[chat] finalization failed:', error);
          try { await releaseGeneration(reservation, profile.id, ac.signal.aborted); }
          catch (releaseError) { console.error('[chat] reservation release failed:', releaseError); }
          send('\n\n⚠️ This answer could not be saved. Please check your history before retrying.');
        }
        try { controller.close(); } catch { /* already closed */ }
      }
    },
    cancel() { clientGone = true; },
  });

  return new Response(stream, {
    headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', 'X-Accel-Buffering': 'no', 'x-ilm-model': actualModel, 'x-ilm-provider': actualProvider },
  });
});
