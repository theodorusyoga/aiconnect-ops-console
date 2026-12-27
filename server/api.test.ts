import assert from 'node:assert/strict';
import { test, before, after } from 'node:test';
import { createServer, type RequestListener } from 'node:http';
import { once } from 'node:events';
import { createApi } from './opsMcpServer.ts';
import { parseQueue } from './opsData.ts';

test('queue total comes from GitHub, independent of example count', () => {
  const result = parseQueue(JSON.stringify({ total_count: 34, incomplete_results: false, items: [{ number: 8 }] }));
  assert.equal(result.peerApprovedTotal, 34);
  assert.equal(result.peerApprovedExamples.length, 1);
});
test('unknown, incomplete and zero counts stay distinct', () => {
  for (const input of ['', '{}', '{"incomplete_results":true,"total_count":10,"items":[]}']) {
    assert.equal(parseQueue(input).peerApprovedTotal, null);
  }
  assert.equal(parseQueue('{"incomplete_results":false,"total_count":0,"items":[]}').peerApprovedTotal, 0);
});

const origin = 'https://ops.example';
let handler: RequestListener;
const server = createServer((req, res) => handler(req, res)).listen(0, '127.0.0.1');
let url: string;
before(async () => {
  if (!server.listening) await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  url = 'http://127.0.0.1:' + address.port;
  handler = createApi(url);
});
after(() => server.close());
const post = (path: string, body: unknown, source = url) => fetch(url + path, {
  method: 'POST', headers: { origin: source, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
  body: JSON.stringify(body),
});
const finding = { surface: 'plan-gateway', severity: 'info', summary: 'Test only' };
test('refuse public write mode on a remote host', () => {
  assert.throws(() => createApi(origin, true));
});
test('reject invalid host', async () => {
  assert.equal((await fetch(url.replace('127.0.0.1', 'localhost') + '/api/health')).status, 403);
});
test('reject foreign origins and oversized bodies', async () => {
  assert.equal((await post('/api/mcp', {}, origin)).status, 403);
  assert.equal((await post('/api/mcp', { x: 'x'.repeat(33000) })).status, 413);
});
test('production blocks direct saves', async () => {
  assert.equal((await post('/api/findings', finding)).status, 403);
});
test('production lists only read tools', async () => {
  const response = await post('/api/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/list' });
  const payload = await response.text();
  for (const name of ['check_platform_health', 'inspect_ci_and_prs', 'audit_release_parity']) assert.match(payload, new RegExp(name));
  assert.doesNotMatch(payload, /record_ops_finding/);
});
test('direct MCP calls cannot invoke the write tool in production', async () => {
  const response = await post('/api/mcp', { jsonrpc: '2.0', id: 2, method: 'tools/call',
    params: { name: 'record_ops_finding', arguments: finding } });
  assert.match(await response.text(), /not found|unknown tool/i);
});
test('discovery uses the configured origin', async () => {
  const result = await fetch(url + '/mcp/server-card.json');
  assert.equal((await result.json()).remotes[0].url, url + '/api/mcp');
});
