import { ATTACHMENT_UPLOAD_PROTOCOL } from '@/lib/storage/upload-protocol';

export const dynamic = 'force-dynamic';
export const GET = () => Response.json({ ok: true, time: new Date().toISOString(), uploadProtocol: ATTACHMENT_UPLOAD_PROTOCOL }, { headers: { 'Cache-Control': 'no-store' } });
