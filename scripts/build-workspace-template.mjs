// Provisions the E2B template used by AI Workspaces (separate from the Website Builder template).
// Usage: E2B_API_KEY=... node scripts/build-workspace-template.mjs
// Template API usage mirrors scripts/build-website-sandbox.mjs (fromNodeImage / Template.build) plus runCmd/setWorkdir,
// which follow the e2b v2 template builder; confirm them against the installed SDK when you first run this.
import { Template, defaultBuildLogger } from 'e2b';

const apiKey = process.env.E2B_API_KEY?.trim();
if (!apiKey) throw new Error('Set E2B_API_KEY in your environment before building the template.');
const name = process.env.E2B_WORKSPACE_TEMPLATE?.trim() || 'ilmai-workspace-ubuntu24';

const template = Template()
  .fromImage('node:22-bookworm')
  .runCmd('apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends python3 python3-pip python3-venv git build-essential curl ca-certificates jq unzip zip ripgrep procps iproute2 net-tools && rm -rf /var/lib/apt/lists/*', { user: 'root' })
  .runCmd('mkdir -p /home/user/workspace && chown -R user:user /home/user 2>/dev/null || true', { user: 'root' })
  .setWorkdir('/home/user/workspace');
// Extending: add more languages by chaining runCmd(...) here (for example openjdk-17-jdk-headless, php-cli, golang-go),
// then rebuild. They are intentionally NOT preinstalled to keep the image small; users can also install inside a sandbox.

const build = await Template.build(template, name, { apiKey, cpuCount: 2, memoryMB: 4096, onBuildLogs: defaultBuildLogger() });
console.log('Template ready:', build.templateId);
console.log('Coolify environment variable: E2B_WORKSPACE_TEMPLATE=' + build.templateId);
