# Backblaze B2 attachment repair

This is a narrow Online-only patch. It applies to both the current main commit
`06670773fe0f31d32b67791de054d74986f7a1db` and the combined-wallet review commit
`1dc5b24cefe3861271ca5552e42b770ba1048c4a` (the seven modified files have identical Git blobs).
It does not require the wallet migration, a Supabase schema change or an AI Worker change.
For an urgent upload-only hotfix, use the existing production base; do not merge the
wallet draft just to fix uploads. Reconcile the hotfix into the wallet branch separately.

## Why the screenshot matters

The old error explicitly describes a browser-to-B2 CORS failure. Both current source
branches already use an authenticated same-origin server upload. The deployed browser
may still be using an older release or stale asset; the deployed commit could not be
verified here. The new patch adds a protocol marker to distinguish releases, validates
configuration before creating a pending media row, classifies server-side storage errors,
and avoids Next 15 middleware buffering on the raw upload route. The attachment route
still verifies authentication, ownership, feature access, declared MIME, size and bytes.
The finalization route still verifies stored bytes and publishes only validated data.

## Apply and test locally

From a clean clone of ilmai.online on the intended base:

```
git apply --check /path/to/ilmAI-online-b2-fix.patch
git apply /path/to/ilmAI-online-b2-fix.patch
npm ci
npm run typecheck
npm test
npm run build
```

`npm test` includes `tests/b2-upload.test.ts`. Review the diff and commit/push only after
checks pass. The previous combined Study/Online release is a separate change; do not
run its SQL or switch database configuration as part of this B2-only fix.

## Coolify: after deploying the tested patch

1. Confirm that the Online resource is building the intended branch and commit.
   Runtime variables (not NEXT_PUBLIC variables):

```
B2_ENDPOINT=https://s3.<actual-bucket-region>.backblazeb2.com
B2_REGION=auto
B2_BUCKET=<actual bucket name, not bucket ID>
B2_KEY_ID=<application key ID>
B2_APPLICATION_KEY=<application key>
```

   Use the endpoint shown for the private bucket, not the Native B2 download URL.
   The app accepts a bare endpoint and a matching bucket endpoint and canonicalizes it.
   Do not use a master application key. Use a manually created read/write key scoped
   to the intended private bucket, with the necessary readFiles/writeFiles/deleteFiles
   capabilities, and allow bucket listing as recommended by Backblaze for SDK compatibility.
   Do not use a filename restriction that blocks staging/, attachments/ or other
   prefixes already used by the app. Do not make the bucket public. No new CORS rule
   is necessary for this server-to-server upload transport.
2. Redeploy, including the new browser bundle. Visit `https://ilmai.online/api/health`:
   expect `uploadProtocol: "same-origin-b2-v2"`. A missing marker indicates the patched
   release is not being served. This marker alone is not a real B2 connectivity test.
   Hard-refresh the chat (Ctrl+Shift+R), or use a fresh private window.
3. As a signed-in admin, go to `/admin/media`, select **Run storage test**. It writes
   synthetic tiny private objects in staging and attachments under the admin UUID,
   checks their metadata and exact bytes, and removes the exact new B2 versions. No
   customer object or database record is created/modified. If write/read/cleanup
   fails, it reports the failed stage; do not call the test successful. A network
   failure can leave a diagnostic object; check for diagnostic-* objects only if
   cleanup could not be confirmed. Never bulk-delete existing assets.
4. In a disposable signed-in user account, attach a real small JPEG, then PDF/TXT and
   an allowed >10 MiB file. Network requests should be `POST /api/media/upload-url`,
   `POST /api/media/<uuid>/upload`, `PATCH /api/media/<uuid>` on ilmai.online. Check
   that the attachment appears, opens via a fresh signed download, and is readable
   by chat. Test wrong MIME, oversized, and another user's asset ID (must fail).
   The app has a 20 MiB hard maximum, lower admin limits and stricter office/text limits.
   A reverse-proxy HTTP 413 must be resolved in that proxy's actual configuration,
   not by removing app size limits. A server transport failure is not B2 CORS.
5. If the admin test shows a specific error, use its category to diagnose:

| Code | Check |
| --- | --- |
| storage_not_configured | Runtime variables exist in the running container. |
| storage_endpoint_invalid / storage_region_mismatch | Regional S3 endpoint and bucket region. |
| storage_credentials_rejected | Manually created application key ID/key pair, not master key. |
| storage_signature_rejected | Key pair, exact endpoint/region and server UTC clock. |
| storage_bucket_or_region | Correct bucket name and region. |
| storage_permission_denied | Read/write/delete capabilities, bucket scope and prefix. |
| storage_unreachable / storage_timeout | Container DNS, outbound TCP 443, TLS, network/proxy timeouts. |
| storage_probe_mismatch | Actual bytes or metadata differ; inspect server logs. |
| upload_record_failed | Existing media_assets table/service-role configuration, not B2. |

Do not paste credentials, signed URLs, or full environment dumps into chat/GitHub.
Existing signed generated-media uploads and private read URLs remain supported.
Existing B2 objects may have older versions; the diagnostic removes only its own
new exact versions. This patch does not redesign production account-deletion or
bucket lifecycle cleanup.

Official references:
- https://www.backblaze.com/docs/cloud-storage-call-the-s3-compatible-api
- https://www.backblaze.com/docs/cloud-storage-s3-compatible-app-keys
- https://www.backblaze.com/apidocs/s3-delete-object
- https://nextjs.org/docs/15/pages/api-reference/config/next-config-js/middlewareClientMaxBodySize

## Verification boundary

The offline harness ran the real new configuration, protocol, storage module and route
code with a fake SDK/auth/database and minimal Zod shim. It is not a real Next.js
request pipeline, real provider test, real authentication test or full build. Pure
helpers pass strict TypeScript checking. Full dependencies could not be fetched in
this environment (DNS unavailable), so the complete app typecheck/build, Next matcher
compilation and real browser/B2 smoke test are required before production use.
