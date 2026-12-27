// Live platform telemetry and release-parity probes against real public TensorPass endpoints:
// tensorpass.app, plan.tensorpass.app, SEP-2127 AI Catalog, npm registry, jsDelivr CDN bundle budget,
// Official MCP Registry, and GitHub Actions / Releases on tensorpass/aiconnect.
// Results are cached briefly so repeated UI refreshes or chained MCP calls stay snappy and polite.

import { existsSync, mkdirSync, readFileSync, appendFileSync } from 'node:fs';
import path from 'node:path';
import { gzipSync } from 'node:zlib';

export interface LiveSurfaceStatus {
  id: string;
  name: string;
  target: string;
  status: 'healthy' | 'warning' | 'degraded';
  httpStatus: number | null;
  latencyMs: number;
  versionOrMetric: string;
  detail: string;
  checkedAt: string;
}

export interface ReleaseParityReport {
  checkedAt: string;
  rootNpmVersion: string;
  allPackagesMatch: boolean;
  npmPackages: { name: string; version: string }[];
  mcpRegistry: { name: string; version: string; matchesNpm: boolean }[];
  githubRelease: { tag: string; publishedAt: string; assets: string[]; hasWordPressZip: boolean };
  cdnBundles: { file: string; rawBytes: number; gzipBytes: number | null; budgetBytes: number | null; headroomBytes: number | null }[];
  warnings: string[];
}

export interface CiAndPrReport {
  checkedAt: string;
  recentRuns: { id: number; workflow: string; status: string; conclusion: string | null; branch: string; updatedAt: string; url: string }[];
  peerApprovedTotal: number | null;
  runsAvailable: boolean;
  runsNotice?: string;
  peerApprovedExamples: { number: number; title: string; author: string; updatedAt: string; url: string }[];
}

export interface AuditLogEntry {
  id: string;
  createdAt: string;
  surface: string;
  severity: 'info' | 'warning' | 'action-needed';
  summary: string;
}

const SHOPIFY_LOADER_LIMIT_BYTES = 10_000;
const CACHE_TTL_MS = 120_000;
const USER_AGENT = 'OpsPulse-TensorPass-Telemetry/0.1';
const AUDIT_LOG_FILE = path.resolve(process.cwd(), 'data/ops-audit-log.jsonl');

const NPM_PACKAGES = [
  '@tensorpass/aiconnect-design',
  '@tensorpass/aiconnect',
  '@tensorpass/aiconnect-react',
  '@tensorpass/aiconnect-elements',
];

const MCP_SERVERS = [
  'io.github.tensorpass/aiconnect-docs',
  'io.github.tensorpass/tensorpass-account',
];

const CDN_FILES = [
  { file: 'aiconnect-loader.js', budgetBytes: SHOPIFY_LOADER_LIMIT_BYTES },
  { file: 'aiconnect-callback.js', budgetBytes: null },
  { file: 'aiconnect-elements.js', budgetBytes: null },
];

let healthCache: { expiresAt: number; data: LiveSurfaceStatus[] } | null = null;
let parityCache: { expiresAt: number; data: ReleaseParityReport } | null = null;
let ciCache: { expiresAt: number; data: CiAndPrReport } | null = null;

// Share requests across health checks, reports and MCP calls.
const githubCache = new Map<string, { expires: number; pending: ReturnType<typeof requestData> }>();

function timedFetch(url: string, accept?: string) {
  if (!url.startsWith('https://api.github.com/')) return requestData(url, accept);
  const hit = githubCache.get(url);
  if (hit && hit.expires > Date.now()) return hit.pending;
  const pending = requestData(url, accept);
  const entry = { expires: Date.now() + (url.includes('releases/latest') ? 300_000 : 120_000), pending };
  githubCache.set(url, entry);
  void pending.then(result => {
    if (result.headers?.get('x-ratelimit-remaining') === '0' && !result.ok) {
      const reset = Number(result.headers.get('x-ratelimit-reset')) * 1000;
      if (reset > Date.now()) {
        entry.expires = reset;
        result.error = 'GitHub request limit reached. Retry after ' + new Date(reset).toUTCString() + '.';
      }
    }
  });
  return pending;
}

async function requestData(url: string, accept = 'application/json, text/html, */*'): Promise<{
  ok: boolean;
  status: number | null;
  latencyMs: number;
  text: string;
  headers: Headers | null;
  error?: string;
}> {
  const started = Date.now();
  try {
    const response = await fetch(url, {
      headers: { 'User-Agent': USER_AGENT, Accept: accept },
      signal: AbortSignal.timeout(8_000),
    });
    const text = await response.text();
    return {
      ok: response.ok,
      status: response.status,
      latencyMs: Date.now() - started,
      text,
      headers: response.headers,
    };
  } catch (error) {
    return {
      ok: false,
      status: null,
      latencyMs: Date.now() - started,
      text: '',
      headers: null,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

export function evaluateLoaderBudget(rawBytes: number, limitBytes = SHOPIFY_LOADER_LIMIT_BYTES): {
  status: 'healthy' | 'warning' | 'degraded';
  headroomBytes: number;
  pctUsed: number;
} {
  const headroomBytes = limitBytes - rawBytes;
  const pctUsed = Number(((rawBytes / limitBytes) * 100).toFixed(1));
  if (rawBytes > limitBytes) {
    return { status: 'degraded', headroomBytes, pctUsed };
  }
  // Within 300 bytes of Shopify's 10 KB app-embed limit warrants an early platform warning.
  return { status: headroomBytes < 300 ? 'warning' : 'healthy', headroomBytes, pctUsed };
}

export async function fetchLivePlatformHealth(forceRefresh = false): Promise<LiveSurfaceStatus[]> {
  if (!forceRefresh && healthCache && healthCache.expiresAt > Date.now()) {
    return healthCache.data;
  }
  const checkedAt = new Date().toISOString();

  const [web, catalog, gateway, npmCore, loaderCdn, ghRelease] = await Promise.all([
    timedFetch('https://tensorpass.app/'),
    timedFetch('https://tensorpass.app/.well-known/ai-catalog.json', 'application/ai-catalog+json, application/json'),
    timedFetch('https://plan.tensorpass.app/'),
    timedFetch('https://registry.npmjs.org/@tensorpass/aiconnect/latest', 'application/json'),
    timedFetch('https://cdn.jsdelivr.net/npm/@tensorpass/aiconnect-elements@latest/dist/aiconnect-loader.js', '*/*'),
    timedFetch('https://api.github.com/repos/tensorpass/aiconnect/releases/latest', 'application/vnd.github+json'),
  ]);

  let catalogEntries = 0;
  try {
    const parsed = JSON.parse(catalog.text) as { entries?: unknown[] };
    catalogEntries = Array.isArray(parsed.entries) ? parsed.entries.length : 0;
  } catch {
    catalogEntries = 0;
  }

  let npmVersion = 'unknown';
  try {
    npmVersion = String((JSON.parse(npmCore.text) as { version?: string }).version ?? 'unknown');
  } catch {
    npmVersion = 'unknown';
  }

  const loaderBytes = Buffer.byteLength(loaderCdn.text, 'utf8');
  const loaderGzip = loaderCdn.ok ? gzipSync(Buffer.from(loaderCdn.text, 'utf8')).length : 0;
  const budget = evaluateLoaderBudget(loaderBytes);

  let releaseTag = 'unknown';
  let releaseAssets: string[] = [];
  try {
    const rel = JSON.parse(ghRelease.text) as { tag_name?: string; assets?: { name: string }[] };
    releaseTag = rel.tag_name ?? 'unknown';
    releaseAssets = (rel.assets ?? []).map((a) => a.name);
  } catch {
    releaseTag = 'unknown';
  }
  const hasWpZip = releaseAssets.includes('aiconnect.zip');

  // The plugin upload was added in PR 1389 after v0.1.27 shipped.
  const beforePlugin = releaseTag === 'v0.1.27';
  const surfaces: LiveSurfaceStatus[] = [
    {
      id: 'tensorpass-web',
      name: 'TensorPass Web & Docs Origin',
      target: 'https://tensorpass.app/',
      status: web.ok ? 'healthy' : 'degraded',
      httpStatus: web.status,
      latencyMs: web.latencyMs,
      versionOrMetric: `HTTP ${web.status ?? 'ERR'}`,
      detail: web.ok
        ? `Edge cache: ${web.headers?.get('cf-cache-status') ?? 'origin'} (${(Buffer.byteLength(web.text) / 1024).toFixed(0)} KB HTML)`
        : (web.error ?? 'Origin failed'),
      checkedAt,
    },
    {
      id: 'sep2127-ai-catalog',
      name: 'SEP-2127 AI Catalog & MCP Discovery',
      target: 'https://tensorpass.app/.well-known/ai-catalog.json',
      status: catalog.ok && catalogEntries > 0 ? 'healthy' : 'degraded',
      httpStatus: catalog.status,
      latencyMs: catalog.latencyMs,
      versionOrMetric: `${catalogEntries} Server Cards`,
      detail: catalog.ok
        ? `Publishes ${catalogEntries} MCP server card(s) (docs & connector)`
        : (catalog.error ?? 'Catalog unreachable'),
      checkedAt,
    },
    {
      id: 'plan-gateway',
      name: 'TensorPass OAuth & Plan Gateway',
      target: 'https://plan.tensorpass.app/',
      status: gateway.ok ? 'healthy' : 'degraded',
      httpStatus: gateway.status,
      latencyMs: gateway.latencyMs,
      versionOrMetric: `HTTP ${gateway.status ?? 'ERR'}`,
      detail: gateway.ok
        ? 'The plan homepage responded. Sign-in and chat were not tested.'
        : (gateway.error ?? 'Gateway failed'),
      checkedAt,
    },
    {
      id: 'jsdelivr-loader-budget',
      name: 'jsDelivr CDN & Shopify 10 KB Loader Budget',
      target: 'cdn.jsdelivr.net/.../aiconnect-loader.js',
      status: loaderCdn.ok ? budget.status : 'degraded',
      httpStatus: loaderCdn.status,
      latencyMs: loaderCdn.latencyMs,
      versionOrMetric: `${loaderBytes} / ${SHOPIFY_LOADER_LIMIT_BYTES} B (${budget.pctUsed}%)`,
      detail: loaderCdn.ok
        ? `${loaderGzip} B gzipped — ${budget.headroomBytes} B raw headroom left under Shopify's 10,000 B app-embed limit`
        : 'jsDelivr CDN fetch failed',
      checkedAt,
    },
    {
      id: 'release-distribution',
      name: 'npm vs. GitHub Release Asset Parity',
      target: `npm@${npmVersion} / GitHub ${releaseTag}`,
      status: !npmCore.ok || !ghRelease.ok ? 'degraded' : ((hasWpZip || beforePlugin) && `v${npmVersion}` === releaseTag ? 'healthy' : 'warning'),
      httpStatus: ghRelease.status,
      latencyMs: Math.max(npmCore.latencyMs, ghRelease.latencyMs),
      versionOrMetric: `npm ${npmVersion} · GH ${releaseTag}`,
      detail: !npmCore.ok || !ghRelease.ok ? (ghRelease.error ?? 'Could not compare npm and GitHub.')
        : `${releaseTag === 'v' + npmVersion ? 'Versions match' : 'Versions differ'}. GitHub lists ${releaseAssets.length} assets. ${hasWpZip ? 'Plugin ZIP available.' : beforePlugin ? 'Plugin uploads start after v0.1.27.' : 'No plugin ZIP attached.'}`,
      checkedAt,
    },
  ];

  healthCache = { expiresAt: Date.now() + CACHE_TTL_MS, data: surfaces };
  return surfaces;
}

export async function fetchReleaseParity(forceRefresh = false): Promise<ReleaseParityReport> {
  if (!forceRefresh && parityCache && parityCache.expiresAt > Date.now()) {
    return parityCache.data;
  }
  const checkedAt = new Date().toISOString();

  const npmResponses = await Promise.all(
    NPM_PACKAGES.map(async (pkg) => {
      const res = await timedFetch(`https://registry.npmjs.org/${pkg}/latest`, 'application/json');
      let version = 'unknown';
      try {
        version = String((JSON.parse(res.text) as { version?: string }).version ?? 'unknown');
      } catch {
        version = 'error';
      }
      return { name: pkg, version };
    }),
  );

  const rootNpmVersion = npmResponses.find((p) => p.name === '@tensorpass/aiconnect')?.version ?? 'unknown';
  const allPackagesMatch = npmResponses.every((p) => p.version === rootNpmVersion && !['unknown', 'error'].includes(rootNpmVersion));

  const mcpChecks = await Promise.all(
    MCP_SERVERS.map(async (serverName) => {
      const encoded = encodeURIComponent(serverName);
      const exact = await timedFetch(
        `https://registry.modelcontextprotocol.io/v0/servers/${encoded}/versions/${rootNpmVersion}`,
        'application/json',
      );
      return {
        name: serverName,
        version: exact.status === 200 ? rootNpmVersion : `HTTP ${exact.status ?? 'ERR'}`,
        matchesNpm: exact.status === 200,
      };
    }),
  );

  const ghRes = await timedFetch('https://api.github.com/repos/tensorpass/aiconnect/releases/latest', 'application/vnd.github+json');
  let tag = 'unknown';
  let publishedAt = '';
  let assets: string[] = [];
  try {
    const parsed = JSON.parse(ghRes.text) as { tag_name?: string; published_at?: string; assets?: { name: string }[] };
    tag = parsed.tag_name ?? 'unknown';
    publishedAt = parsed.published_at ?? '';
    assets = (parsed.assets ?? []).map((a) => a.name);
  } catch {
    tag = 'error';
  }

  const cdnBundles = await Promise.all(
    CDN_FILES.map(async ({ file, budgetBytes }) => {
      const url = `https://cdn.jsdelivr.net/npm/@tensorpass/aiconnect-elements@${rootNpmVersion}/dist/${file}`;
      const res = await timedFetch(url, '*/*');
      const rawBytes = res.ok ? Buffer.byteLength(res.text, 'utf8') : 0;
      const gzipBytes = rawBytes > 100_000 ? null : res.ok ? gzipSync(Buffer.from(res.text, 'utf8')).length : 0;
      return {
        file,
        rawBytes,
        gzipBytes,
        budgetBytes,
        headroomBytes: res.ok && budgetBytes !== null ? budgetBytes - rawBytes : null,
      };
    }),
  );

  const warnings: string[] = [];
  if (!allPackagesMatch) {
    warnings.push('npm package versions across the four @tensorpass/aiconnect* packages are out of sync.');
  }
  for (const mcp of mcpChecks) {
    if (!mcp.matchesNpm) {
      warnings.push(`MCP Registry record ${mcp.name} does not list version ${rootNpmVersion}.`);
    }
  }
  if (!ghRes.ok) warnings.push(ghRes.error ?? 'GitHub release data unavailable.');
  else if (tag !== 'v0.1.27' && !assets.includes('aiconnect.zip')) {
    warnings.push(`GitHub Release ${tag} has no attached aiconnect.zip WordPress plugin asset yet.`);
  }
  const loader = cdnBundles.find((b) => b.file === 'aiconnect-loader.js');
  if (loader && loader.headroomBytes !== null && loader.headroomBytes < 300) {
    warnings.push(`aiconnect-loader.js is ${loader.rawBytes} B (${loader.headroomBytes} B below Shopify's 10,000 B cap).`);
  }

  const report: ReleaseParityReport = {
    checkedAt,
    rootNpmVersion,
    allPackagesMatch,
    npmPackages: npmResponses,
    mcpRegistry: mcpChecks,
    githubRelease: { tag, publishedAt, assets, hasWordPressZip: assets.includes('aiconnect.zip') },
    cdnBundles,
    warnings,
  };
  parityCache = { expiresAt: Date.now() + CACHE_TTL_MS, data: report };
  return report;
}

export async function fetchCiAndPrQueue(workflowFilter?: string): Promise<CiAndPrReport> {
  if (ciCache && ciCache.expiresAt > Date.now()) {
    return filterRuns(ciCache.data, workflowFilter);
  }
  const checkedAt = new Date().toISOString();
  const [runsRes, prsRes] = await Promise.all([
    timedFetch('https://api.github.com/repos/tensorpass/aiconnect/actions/runs?per_page=15', 'application/vnd.github+json'),
    timedFetch('https://api.github.com/search/issues?q=repo%3Atensorpass%2Faiconnect+is%3Apr+is%3Aopen+label%3Apeer-approved&per_page=10', 'application/vnd.github+json'),
  ]);

  let recentRuns: CiAndPrReport['recentRuns'] = [];
  try {
    const parsed = JSON.parse(runsRes.text) as {
      workflow_runs?: {
        id: number;
        name: string;
        status: string;
        conclusion: string | null;
        head_branch: string;
        updated_at: string;
        html_url: string;
      }[];
    };
    recentRuns = (parsed.workflow_runs ?? []).map((r) => ({
      id: r.id,
      workflow: r.name,
      status: r.status,
      conclusion: r.conclusion,
      branch: r.head_branch,
      updatedAt: r.updated_at,
      url: r.html_url,
    }));
  } catch {
    recentRuns = [];
  }

  const report: CiAndPrReport = {
    checkedAt,
    recentRuns,
    runsNotice: runsRes.error,
    runsAvailable: runsRes.ok && recentRuns.length > 0,
    ...parseQueue(prsRes.ok ? prsRes.text : ''),
  };
  ciCache = { expiresAt: Date.now() + 60_000, data: report };
  return filterRuns(report, workflowFilter);
}

function filterRuns(report: CiAndPrReport, workflow?: string) {
  return { ...report, recentRuns: workflow
    ? report.recentRuns.filter(r => r.workflow.toLowerCase().includes(workflow.toLowerCase()))
    : report.recentRuns.slice(0, 8) };
}

export function parseQueue(text: string): Pick<CiAndPrReport, 'peerApprovedTotal' | 'peerApprovedExamples'> {
  const unavailable = { peerApprovedTotal: null, peerApprovedExamples: [] };
  try {
    const result = JSON.parse(text);
    if (result.incomplete_results !== false || !Number.isSafeInteger(result.total_count)
        || result.total_count < 0 || !Array.isArray(result.items)) return unavailable;
    return {
      peerApprovedTotal: result.total_count,
      peerApprovedExamples: result.items.slice(0, 10).map((pr: {
        number: number; title: string; user?: {login: string}; updated_at: string; html_url: string
      }) => ({
        number: pr.number, title: pr.title, author: pr.user?.login ?? 'unknown',
        updatedAt: pr.updated_at, url: pr.html_url,
      })),
    };
  } catch {
    return unavailable;
  }
}

export function readAuditLog(): AuditLogEntry[] {
  if (!existsSync(AUDIT_LOG_FILE)) {
    return [];
  }
  return readFileSync(AUDIT_LOG_FILE, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line) as AuditLogEntry)
    .reverse();
}

export function appendAuditLog(entry: Omit<AuditLogEntry, 'id' | 'createdAt'>): AuditLogEntry {
  mkdirSync(path.dirname(AUDIT_LOG_FILE), { recursive: true });
  const record: AuditLogEntry = {
    id: `aud_${Date.now().toString(36)}`,
    createdAt: new Date().toISOString(),
    ...entry,
  };
  appendFileSync(AUDIT_LOG_FILE, `${JSON.stringify(record)}\n`, 'utf8');
  return record;
}
