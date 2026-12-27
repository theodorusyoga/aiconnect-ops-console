import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { appendAuditLog, fetchCiAndPrQueue, fetchLivePlatformHealth, fetchReleaseParity } from './opsData.ts';

const SURFACES = [
  'tensorpass-web',
  'sep2127-ai-catalog',
  'plan-gateway',
  'jsdelivr-loader-budget',
  'release-distribution',
] as const;

const SEVERITIES = ['info', 'warning', 'action-needed'] as const;

export const finding = z.object({
  surface: z.enum(SURFACES),
  severity: z.enum(SEVERITIES),
  summary: z.string().trim().min(4).max(280),
}).strict();

export function createOpsMcpServer(local = false): McpServer {
  const server = new McpServer({ name: 'opspulse-tensorpass-live', version: '0.1.0' });

  server.registerTool('check_platform_health', {
    title: 'Check live TensorPass platform health',
    description: 'Probe real live TensorPass production endpoints (tensorpass.app, SEP-2127 AI Catalog, plan.tensorpass.app, jsDelivr CDN 10 KB Shopify loader budget, and GitHub Release parity) and return HTTP status, latency, and health.',
    inputSchema: {
      refresh: z.boolean().optional().describe('Set true to bypass the two-minute cache and run fresh live probes.'),
    },
    annotations: { readOnlyHint: true, openWorldHint: true },
  }, async ({ refresh }) => ({
    content: [{ type: 'text', text: JSON.stringify(await fetchLivePlatformHealth(local && Boolean(refresh))) }],
  }));

  server.registerTool('audit_release_parity', {
    title: 'Audit npm, CDN, MCP Registry, and GitHub Release parity',
    description: 'Verify version sync across all four @tensorpass/aiconnect* npm packages, both Official MCP Registry server records, jsDelivr CDN bundle byte weights, and GitHub Release assets (including WordPress aiconnect.zip).',
    inputSchema: {
      refresh: z.boolean().optional().describe('Set true to force fresh queries to npm, jsDelivr, MCP Registry, and GitHub.'),
    },
    annotations: { readOnlyHint: true, openWorldHint: true },
  }, async ({ refresh }) => ({
    content: [{ type: 'text', text: JSON.stringify(await fetchReleaseParity(local && Boolean(refresh))) }],
  }));

  server.registerTool('inspect_ci_and_prs', {
    title: 'Inspect live GitHub Actions runs and peer-approved PR queue',
    description: 'Fetch live GitHub Actions workflow runs and the total open peer-approved PR count (peerApprovedTotal, null if unavailable) and up to ten examples on tensorpass/aiconnect, optionally filtered by workflow name.',
    inputSchema: {
      workflow: z.string().min(2).max(60).optional().describe('Optional workflow name filter, such as "CI", "Publish", or "Peer review".'),
    },
    annotations: { readOnlyHint: true, openWorldHint: true },
  }, async ({ workflow }) => ({
    content: [{ type: 'text', text: JSON.stringify(await fetchCiAndPrQueue(workflow)) }],
  }));

  if (local) server.registerTool('record_ops_finding', {
    title: 'Record an SRE release or telemetry finding',
    description: 'Persist a verified platform or release-readiness finding to the local operator JSONL audit log after operator approval.',
    inputSchema: finding.shape,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  }, ({ surface, severity, summary }) => {
    const saved = appendAuditLog({ surface, severity, summary });
    return {
      content: [{ type: 'text', text: JSON.stringify({ ok: true, entry: saved }) }],
    };
  });

  return server;
}

