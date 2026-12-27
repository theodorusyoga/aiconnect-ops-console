import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { createOpsMcpServer } from './tools.ts';
import { fetchCiAndPrQueue, fetchLivePlatformHealth, fetchReleaseParity } from './opsData.ts';

interface Env {
  REQUESTS: { limit(options: { key: string }): Promise<{ success: boolean }> };
}

export default {
  async fetch(request: Request, env: Env) {
    const { pathname, origin } = new URL(request.url);
    const source = request.headers.get('Origin');
    if (source && source !== origin) return new Response('Forbidden', {status: 403});
    const { success } = await env.REQUESTS.limit({ key: request.headers.get('CF-Connecting-IP') ?? 'local' });
    if (!success) return new Response('Try again later', {status: 429});
    if (pathname === '/api/mcp') {
      if (request.method !== 'POST') return new Response(null, { status: 405, headers: { Allow: 'POST' } });
      const size = Number(request.headers.get('Content-Length'));
      if (!size || size > 32768 || request.headers.has('Content-Encoding')) return new Response(null, { status: 413 });
      const server = createOpsMcpServer();
      const transport = new WebStandardStreamableHTTPServerTransport({ enableJsonResponse: true });
      await server.connect(transport);
      try {
        return await transport.handleRequest(request);
      } finally {
        await server.close();
      }
    }
    if (request.method !== 'GET') return new Response(null, { status: 405 });
    switch (pathname) {
      case '/api/health': return Response.json({ surfaces: await fetchLivePlatformHealth(), canWrite: false, auditLog: [] });
      case '/api/ci': return Response.json(await fetchCiAndPrQueue());
      case '/api/releases': return Response.json(await fetchReleaseParity());
      case '/mcp/server-card.json': return Response.json({
        name: 'opspulse/tensorpass-platform-telemetry', title: 'OpsPulse',
        description: 'Live TensorPass service, release and CI checks.',
        remotes: [{ type: 'streamable-http', url: origin + '/api/mcp' }],
      }, { headers: { 'Content-Type': 'application/mcp-server-card+json' } });
      case '/.well-known/ai-catalog.json': return Response.json({
        entries: [{ type: 'application/mcp-server-card+json', url: origin + '/mcp/server-card.json' }],
      }, { headers: { 'Content-Type': 'application/ai-catalog+json' } });
      default: return new Response('Not found', { status: 404 });
    }
  },
};
