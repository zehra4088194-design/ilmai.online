import { describe, expect, it } from 'vitest';
import { fmtBytes, joinPath, parentPath, postJson, streamNdjson } from '@/components/workspace/stream';

const streamOf = (chunks: string[], ok = true, status = 200) => {
  const enc = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({ start(c) { chunks.forEach((x) => c.enqueue(enc.encode(x))); c.close(); } });
  return new Response(ok ? body : JSON.stringify({ error: 'nope' }), { status });
};

describe('web workspace stream helpers', () => {
  it('reassembles NDJSON events split across chunks and skips junk', async () => {
    globalThis.fetch = (async () => streamOf(['{"type":"start","processId":"1"}\n{"type":"stdout","da', 'ta":"hi"}\nnot json\n{"type":"exit","code":2}'])) as typeof fetch;
    const ev: unknown[] = [];
    await streamNdjson('/x', {}, (e) => ev.push(e));
    expect(ev).toEqual([{ type: 'start', processId: '1' }, { type: 'stdout', data: 'hi' }, { type: 'exit', code: 2 }]);
  });
  it('surfaces the server error message on a failed request', async () => {
    globalThis.fetch = (async () => streamOf([], false, 429)) as typeof fetch;
    await expect(streamNdjson('/x', {}, () => undefined)).rejects.toThrow();
    await expect(postJson('/x', {})).rejects.toThrow();
  });
  it('path and size helpers', () => {
    expect(joinPath('.', 'a')).toBe('a'); expect(joinPath('src/', 'a')).toBe('src/a');
    expect(parentPath('a/b/c.ts')).toBe('a/b'); expect(parentPath('c.ts')).toBe('.');
    expect(fmtBytes(2048)).toBe('2.0 KB'); expect(fmtBytes(undefined)).toBe('');
  });
});
