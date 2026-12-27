import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker from './worker.ts';

const env = { REQUESTS: { limit: async () => ({ success: true }) } };
const root = 'https://ops.example';
function rpc(method: string, params = {}) {
  const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method, params });
  return new Request(root + '/api/mcp', {
    method: 'POST', body,
    headers: { 'Content-Type': 'application/json', 'Content-Length': String(body.length), Accept: 'application/json, text/event-stream' },
  });
}

test('Worker lists only the three read tools', async () => {
  const response = await worker.fetch(rpc('tools/list'), env);
  const tools = (await response.json()).result.tools;
  assert.deepEqual(tools.map((tool: {name: string}) => tool.name),
    ['check_platform_health', 'audit_release_parity', 'inspect_ci_and_prs']);
  for (const tool of tools) assert.equal(tool.annotations.readOnlyHint, true);
});
test('Worker blocks writes, log access and requests over the limit', async () => {
  const response = await worker.fetch(rpc('tools/call', { name: 'record_ops_finding', arguments: {} }), env);
  assert.match(await response.text(), /not found|unknown tool/i);
  assert.equal((await worker.fetch(new Request(root + '/api/findings', { method: 'POST' }), env)).status, 405);
  assert.equal((await worker.fetch(new Request(root + '/data/ops-audit-log.jsonl'), env)).status, 404);
  assert.equal((await worker.fetch(rpc('tools/list'), { REQUESTS: { limit: async () => ({ success: false }) } })).status, 429);
});
