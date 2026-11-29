import type { ToolResult } from './tools';

export type ToolCall = { id: string; type: 'function'; function: { name: string; arguments: string } };
export type AgentMessage = { role: 'system' | 'user' | 'assistant' | 'tool'; content: string | null; tool_calls?: ToolCall[]; tool_call_id?: string };
export type ModelTurn = { message: { content: string | null; tool_calls?: ToolCall[] }; usage?: { prompt_tokens?: number; completion_tokens?: number; cost?: number }; model: string };
export type AgentEvent =
  | { type: 'assistant'; text: string }
  | { type: 'tool_call'; id: string; name: string; args: unknown }
  | { type: 'tool_result'; id: string; name: string; result: ToolResult }
  | { type: 'done'; iterations: number; hitLimit: boolean }
  | { type: 'error'; message: string };

export const SYSTEM_PROMPT = [
  'You are an autonomous software engineer working inside the user\'s persistent Linux workspace.',
  'Use the tools to inspect files, write code, run commands, install dependencies, start servers and run tests. Work step by step and fix errors you see.',
  'A command succeeded ONLY if its tool result has exit_code 0 (ok: true). Never claim success, passing tests or a running server without a tool result that confirms it.',
  'When you finish, state what actually happened and list the files you created or changed. If something failed or you ran out of steps, say so plainly.',
  'Never ask for or print secrets. Dev servers must bind to 0.0.0.0 and be started with background: true.',
].join(' ');

/**
 * Provider-independent tool loop. The model, tool executor and clock are injected so the loop is unit-testable and
 * the workspace layer never depends on a specific AI provider. Bounded by maxIterations and an abort signal.
 */
export async function runAgentLoop(o: {
  callModel: (messages: AgentMessage[]) => Promise<ModelTurn>;
  executeTool: (name: string, args: unknown) => Promise<ToolResult>;
  messages: AgentMessage[];
  maxIterations: number;
  emit: (e: AgentEvent) => void;
  signal?: AbortSignal;
}) {
  const messages = [...o.messages];
  const usage = { promptTokens: 0, completionTokens: 0, costUsd: 0 };
  let final = '';
  let model = '';
  let iterations = 0;
  let hitLimit = false;
  for (;;) {
    if (o.signal?.aborted) break;
    if (iterations >= o.maxIterations) { hitLimit = true; break; }
    iterations += 1;
    const turn = await o.callModel(messages);
    model = turn.model || model;
    usage.promptTokens += turn.usage?.prompt_tokens ?? 0;
    usage.completionTokens += turn.usage?.completion_tokens ?? 0;
    usage.costUsd += turn.usage?.cost ?? 0;
    const calls = turn.message.tool_calls ?? [];
    const text = turn.message.content ?? '';
    if (text) { final = text; o.emit({ type: 'assistant', text }); }
    messages.push({ role: 'assistant', content: turn.message.content, ...(calls.length ? { tool_calls: calls } : {}) });
    if (!calls.length) break;
    for (const call of calls) {
      if (o.signal?.aborted) break;
      let args: unknown = {};
      try { args = call.function.arguments ? JSON.parse(call.function.arguments) : {}; } catch { args = {}; }
      o.emit({ type: 'tool_call', id: call.id, name: call.function.name, args });
      const result = await o.executeTool(call.function.name, args);
      o.emit({ type: 'tool_result', id: call.id, name: call.function.name, result });
      messages.push({ role: 'tool', tool_call_id: call.id, content: JSON.stringify(result).slice(0, 16_000) });
    }
  }
  if (hitLimit) final = (final ? final + '\n\n' : '') + `Stopped after ${o.maxIterations} steps without finishing. The work above is real but the task may be incomplete.`;
  o.emit({ type: 'done', iterations, hitLimit });
  return { final, iterations, hitLimit, usage, model, messages };
}
