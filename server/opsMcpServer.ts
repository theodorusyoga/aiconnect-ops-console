// Stateless Streamable HTTP MCP server at /api/mcp plus SEP-2127 Server Card discovery at /mcp/server-card.json
// and /.well-known/ai-catalog.json. Every read tool probes real live public TensorPass infrastructure;
// record_ops_finding is a real persistent write (readOnlyHint: false) so AI Connect's approval card gates it.

import express from 'express';
import { rateLimit } from 'express-rate-limit';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import {
  appendAuditLog,
  fetchCiAndPrQueue,
  fetchLivePlatformHealth,
  fetchReleaseParity,
  readAuditLog,
} from './opsData.ts';

import { createOpsMcpServer, finding } from './tools.ts';

export function createApi(origin: string, local = false) {
  const app = express();
  const base = new URL(origin);
  if (local && base.hostname !== 'localhost') throw new Error('Local writes require localhost');
  app.disable('x-powered-by');
  app.use(['/api', '/mcp', '/.well-known'], (req, res, next) => {
    const source = req.get('origin');
    if (req.headers.host !== base.host || (source && source !== base.origin)
        || (local && !['::1', '127.0.0.1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress ?? ''))
        || (local && req.method === 'POST' && source !== base.origin)) {
      return res.sendStatus(403);
    }
    res.set('Cache-Control', 'no-store');
    next();
  }, rateLimit({ windowMs: 60_000, limit: 90 }), express.json({ limit: '32kb' }));
  app.post('/api/mcp', async (req, res) => {
    if (!req.is('application/json')) return res.sendStatus(415);
    const server = createOpsMcpServer(local);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    res.on('close', () => void server.close());
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  });
  app.all('/api/mcp', (_, res) => res.set('Allow', 'POST').sendStatus(405));
  app.get('/api/health', async (req, res) => {
    const surfaces = await fetchLivePlatformHealth(local && req.query.refresh === '1');
    res.json({ surfaces, canWrite: local, auditLog: local ? readAuditLog().slice(0, 6) : [] });
  });
  app.get('/api/releases', async (_, res) => res.json(await fetchReleaseParity()));
  app.get('/api/ci', async (_, res) => res.json(await fetchCiAndPrQueue()));
  app.post('/api/findings', (req, res) => {
    if (!local) return res.sendStatus(403);
    const parsed = finding.safeParse(req.body);
    if (!parsed.success) return res.sendStatus(400);
    res.status(201).json(appendAuditLog(parsed.data));
  });
  app.get('/mcp/server-card.json', (_, res) => res.type('application/mcp-server-card+json').json({
    name: 'opspulse/tensorpass-platform-telemetry', title: 'OpsPulse',
    description: 'Live TensorPass service, release and CI checks.',
    remotes: [{ type: 'streamable-http', url: base.origin + '/api/mcp' }],
  }));
  app.get('/.well-known/ai-catalog.json', (_, res) => res.type('application/ai-catalog+json').json({
    entries: [{ type: 'application/mcp-server-card+json', url: base.origin + '/mcp/server-card.json' }],
  }));
  const onError: express.ErrorRequestHandler = (error, _req, res, next) => {
    if (res.headersSent) return next(error);
    res.sendStatus([400, 413, 415].includes(error.status) ? error.status : 500);
  };
  app.use(onError);
  return app;
}
