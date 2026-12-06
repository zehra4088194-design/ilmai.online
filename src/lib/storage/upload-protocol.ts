/** Bumped when the browser and upload API must agree on transport. No secret configuration. */
export const ATTACHMENT_UPLOAD_PROTOCOL = 'same-origin-b2-v2' as const;

export function uploadTicketId(ticket: unknown): string {
  const value = ticket as { assetId?: unknown; uploadProtocol?: unknown } | null;
  if (value?.uploadProtocol !== ATTACHMENT_UPLOAD_PROTOCOL) {
    throw new Error('The upload server and browser are using different releases. Refresh after the latest Online deployment.');
  }
  if (typeof value.assetId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value.assetId)) {
    throw new Error('The upload server did not return a valid file ID.');
  }
  return value.assetId;
}

export function uploadHttpError(status: number, responseText: string): string {
  try {
    const body = JSON.parse(responseText) as { error?: unknown };
    if (typeof body?.error === 'string' && body.error.length <= 500) return body.error;
  } catch { /* never display proxy HTML or arbitrary upstream data */ }
  if (status === 413) return 'The upload was rejected as too large by Ilm AI or its reverse proxy. Check the configured attachment size and proxy body limit.';
  if (status === 404 || status === 405) return 'The upload API is missing from the deployed Online release. Redeploy and refresh the page.';
  if (status === 502 || status === 503 || status === 504) return 'The Ilm AI upload server or storage is unavailable. Retry, or ask the admin to run the storage test.';
  return `Ilm AI upload failed (HTTP ${status}).`;
}
