import { describe, expect, it } from 'vitest';
import { normalizeB2Config, classifyB2Failure } from '@/lib/storage/b2-config';
import { ATTACHMENT_UPLOAD_PROTOCOL, uploadHttpError, uploadTicketId } from '@/lib/storage/upload-protocol';

const base = { endpoint: 's3.us-west-004.backblazeb2.com', region: '', keyId: 'test-id', appKey: 'test-key', bucket: 'test-bucket' };
const id = 'd8bd2600-f346-4dc7-9ac1-772b2037bd3b';

describe('B2 configuration', () => {
  it('normalizes the bare endpoint and auto region', () => {
    expect(normalizeB2Config(base)).toMatchObject({ endpoint: 'https://s3.us-west-004.backblazeb2.com', region: 'us-west-004' });
  });
  it('accepts a matching path-style or virtual-host bucket endpoint without duplicating the bucket', () => {
    for (const endpoint of ['https://s3.us-west-004.backblazeb2.com/test-bucket/', 'https://test-bucket.s3.us-west-004.backblazeb2.com/']) {
      expect(normalizeB2Config({ ...base, endpoint, region: 'auto' }).endpoint).toBe('https://s3.us-west-004.backblazeb2.com');
    }
  });
  it('trims runtime values', () => {
    expect(normalizeB2Config({ ...base, keyId: ' test-id ', appKey: ' test-key ', bucket: ' test-bucket ' }).keyId).toBe('test-id');
  });
  it('rejects missing or malformed configuration before signing', () => {
    for (const endpoint of ['https://s3.us-west-004.backblazeb2.com/other-bucket', 'https://evil.test', 'https://s3.us-west-004.backblazeb2.com.evil.test', 'http://s3.us-west-004.backblazeb2.com', 'https://a:b@s3.us-west-004.backblazeb2.com', 'https://s3.us-west-004.backblazeb2.com?x=y']) {
      expect(() => normalizeB2Config({ ...base, endpoint })).toThrow();
    }
    expect(() => normalizeB2Config({ ...base, region: 'us-east-005' })).toThrow(/does not match/);
    expect(() => normalizeB2Config({ ...base, appKey: '' })).toThrow(/not configured/);
  });
  it('categorizes errors without copying provider messages', () => {
    for (const [name, code] of [['InvalidAccessKeyId', 'storage_credentials_rejected'], ['SignatureDoesNotMatch', 'storage_signature_rejected'], ['NoSuchBucket', 'storage_bucket_or_region'], ['AccessDenied', 'storage_permission_denied'], ['NoSuchKey', 'storage_object_not_found'], ['TimeoutError', 'storage_timeout']]) {
      const error = Object.assign(new Error('DO-NOT-LEAK'), { name });
      const failure = classifyB2Failure(error);
      expect(failure.code).toBe(code);
      expect(JSON.stringify(failure)).not.toContain('DO-NOT-LEAK');
    }
    expect(classifyB2Failure({ cause: { code: 'ENOTFOUND' } }).code).toBe('storage_unreachable');
    expect(classifyB2Failure({ $metadata: { httpStatusCode: 503 } }).code).toBe('storage_temporarily_unavailable');
  });
});

describe('same-origin upload contract', () => {
  it('accepts only the current protocol and valid asset id', () => {
    expect(uploadTicketId({ assetId: id, uploadProtocol: ATTACHMENT_UPLOAD_PROTOCOL })).toBe(id);
    expect(() => uploadTicketId({ assetId: id, uploadUrl: 'https://example.test/upload' })).toThrow(/different releases/);
    expect(() => uploadTicketId({ assetId: '../admin', uploadProtocol: ATTACHMENT_UPLOAD_PROTOCOL })).toThrow(/valid file ID/);
  });
  it('distinguishes an outdated deployment, proxy limit, and storage errors', () => {
    expect(uploadHttpError(404, '<html>not found</html>')).toMatch(/Redeploy/);
    expect(uploadHttpError(413, '<html>too large</html>')).toMatch(/proxy body limit/);
    expect(uploadHttpError(502, '{"error":"B2 denied access."}')).toBe('B2 denied access.');
  });
});
