/** Pure configuration and error policy: no SDK, credentials, or network access. */
export type B2Config = { endpoint: string; region: string; keyId: string; appKey: string; bucket: string };
export type StorageFailure = { status: number; code: string; message: string };

export class B2ConfigError extends Error {
  constructor(public code: string, message: string) { super(message); }
}

export function normalizeB2Config(input: B2Config): B2Config {
  const { endpoint, region, keyId, appKey, bucket } = Object.fromEntries(
    Object.entries(input).map(([key, value]) => [key, value.trim()]),
  ) as B2Config;
  if (!endpoint || !keyId || !appKey || !bucket) {
    throw new B2ConfigError('storage_not_configured', 'B2 storage is not configured. Check the runtime B2_ENDPOINT, B2_BUCKET, B2_KEY_ID and B2_APPLICATION_KEY in Coolify.');
  }
  if (!/^[a-z0-9-]{6,50}$/i.test(bucket)) {
    throw new B2ConfigError('storage_bucket_invalid', 'B2_BUCKET must contain the bucket name only, not its ID or URL.');
  }
  // Backblaze shows a bare regional host in its console. Accept that as well as
  // HTTPS, and normalize a URL containing this exact bucket to the regional host.
  let url: URL;
  try { url = new URL(endpoint.includes('://') ? endpoint : `https://${endpoint}`); }
  catch { throw new B2ConfigError('storage_endpoint_invalid', 'B2_ENDPOINT must be the bucket’s regional S3-compatible HTTPS endpoint.'); }
  const match = /^(?:([a-z0-9-]+)\.)?s3\.([a-z0-9-]+)\.backblazeb2\.com$/i.exec(url.hostname);
  const path = url.pathname.replace(/\/$/, '');
  if (!match || url.protocol !== 'https:' || url.username || url.password || url.port || url.search || url.hash ||
      (match[1] && match[1].toLowerCase() !== bucket.toLowerCase()) ||
      (path && (match[1] || path !== `/${bucket}`))) {
    throw new B2ConfigError('storage_endpoint_invalid', 'B2_ENDPOINT must be the bucket’s regional S3-compatible HTTPS endpoint, e.g. https://s3.us-west-004.backblazeb2.com.');
  }
  const endpointRegion = match[2].toLowerCase();
  if (region && region.toLowerCase() !== 'auto' && region.toLowerCase() !== endpointRegion) {
    throw new B2ConfigError('storage_region_mismatch', 'B2_REGION does not match B2_ENDPOINT. Use the bucket’s region or set B2_REGION=auto.');
  }
  if (/\s/.test(keyId) || /\s/.test(appKey)) {
    throw new B2ConfigError('storage_credentials_invalid', 'B2 credentials contain whitespace. Check the application key and key ID in Coolify.');
  }
  return { endpoint: `https://s3.${endpointRegion}.backblazeb2.com`, region: endpointRegion, keyId, appKey, bucket };
}

/** Never include arbitrary SDK messages, URLs, keys, or request headers in client responses. */
export function classifyB2Failure(error: unknown): StorageFailure {
  if (error instanceof B2ConfigError) return { status: 503, code: error.code, message: error.message };
  const codes = new Set<string>();
  let current: unknown = error;
  let status: number | undefined;
  for (let depth = 0; depth < 4 && current && typeof current === 'object'; depth++) {
    const item = current as { name?: unknown; code?: unknown; Code?: unknown; $metadata?: { httpStatusCode?: number }; cause?: unknown };
    for (const value of [item.name, item.code, item.Code]) if (typeof value === 'string') codes.add(value);
    status ??= item.$metadata?.httpStatusCode;
    current = item.cause;
  }
  const has = (...values: string[]) => values.some((value) => codes.has(value));
  if (has('InvalidAccessKeyId', 'InvalidToken', 'ExpiredToken', 'InvalidSecurity', 'InvalidClientTokenId') || status === 401)
    return { status: 502, code: 'storage_credentials_rejected', message: 'B2 rejected the application key. Check the key ID and application key (not the master key). Ask the admin to run the storage test.' };
  if (has('SignatureDoesNotMatch', 'AuthorizationHeaderMalformed', 'InvalidSignatureException', 'RequestTimeTooSkewed', 'RequestExpired'))
    return { status: 502, code: 'storage_signature_rejected', message: 'B2 rejected the request signature. Check the key pair, bucket region and server clock.' };
  if (has('NoSuchBucket', 'PermanentRedirect', 'IncorrectEndpoint') || status === 301 || status === 307)
    return { status: 502, code: 'storage_bucket_or_region', message: 'B2 could not locate the bucket at this endpoint. Check the bucket name and region.' };
  if (has('AccessDenied', 'Forbidden', 'UnauthorizedAccess', 'Unauthorized') || status === 403)
    return { status: 502, code: 'storage_permission_denied', message: 'B2 denied access. Check the application key’s bucket, read/write/delete permissions and filename prefix restrictions.' };
  if (has('NoSuchKey', 'NotFound', 'NoSuchVersion') || status === 404)
    return { status: 502, code: 'storage_object_not_found', message: 'B2 could not find the stored object. Retry the upload or ask the admin to run the storage test.' };
  if (has('AbortError', 'TimeoutError', 'ETIMEDOUT', 'ESOCKETTIMEDOUT', 'RequestTimeout'))
    return { status: 504, code: 'storage_timeout', message: 'The Ilm AI server timed out communicating with B2. Please retry.' };
  if (has('ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'ECONNRESET', 'ENETUNREACH', 'EHOSTUNREACH', 'UND_ERR_CONNECT_TIMEOUT', 'CERT_HAS_EXPIRED', 'UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'SELF_SIGNED_CERT_IN_CHAIN'))
    return { status: 502, code: 'storage_unreachable', message: 'The Ilm AI server cannot reach B2. Check server DNS, outbound HTTPS and TLS.' };
  if (status === 429 || has('SlowDown', 'Throttling', 'ServiceUnavailable') || (status !== undefined && status >= 500))
    return { status: 503, code: 'storage_temporarily_unavailable', message: 'B2 storage is temporarily unavailable. Please retry shortly.' };
  return { status: 502, code: 'storage_operation_failed', message: 'B2 storage request failed. Ask the admin to run the storage test and check the server logs.' };
}
