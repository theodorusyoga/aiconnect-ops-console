import { useState } from 'react';

export function Connection() {
  const [copy, setCopy] = useState('');
  const endpoint = import.meta.env.DEV
    ? 'http://localhost:4611/api/mcp'
    : new URL('/api/mcp', window.location.origin).href;
  async function copyUrl() {
    try {
      await navigator.clipboard.writeText(endpoint);
      setCopy('Copied');
    } catch {
      setCopy('Select the address and copy it manually.');
    }
  }
  return <section className="tp-card connection">
    <p className="tp-card-kicker">MCP · Read only</p>
    <h2 className="tp-card-heading">Connect your AI tools</h2>
    <p>Use an AI client that supports MCP over Streamable HTTP.</p>
    <label htmlFor="server-url">Server URL</label>
    <div className="report-actions">
      <input id="server-url" readOnly value={endpoint} onFocus={event => event.target.select()} />
      <button className="tp-btn" onClick={copyUrl}>Copy URL</button>
    </div>
    <div role="status">{copy}</div>
    <ul>
      <li>Check service health</li>
      <li>Compare release versions</li>
      <li>Inspect builds and pull requests</li>
    </ul>
    <details>
      <summary>View setup instructions</summary>
      <ol>
        {import.meta.env.DEV && <li>Run <code>npm start</code> after you build the app. Use a client on this computer.</li>}
        <li>Open the MCP settings in your AI client.</li>
        <li>Add a server. Select Streamable HTTP and paste the server URL.</li>
        <li>Save the connection. No API key is required for this server.</li>
        <li>Ask your assistant to check the TensorPass loader size.</li>
      </ol>
      <p>Your AI provider may charge for replies. This connection cannot save findings or read your local log.</p>
    </details>
  </section>;
}
