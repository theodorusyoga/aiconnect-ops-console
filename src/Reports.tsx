import { useState } from 'react';
import type { CiAndPrReport, ReleaseParityReport } from '../server/opsData.ts';

type Report = { type: 'ci'; data: CiAndPrReport } | { type: 'releases'; data: ReleaseParityReport };

export function Reports() {
  const [report, setReport] = useState<Report>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);

  async function open(type: Report['type']) {
    setBusy(true);
    setError(false);
    setReport(undefined);
    try {
      const response = await fetch('/api/' + type);
      if (!response.ok) throw new Error();
      setReport({ type, data: await response.json() });
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }

  return <section className="tp-card reports">
    <p className="tp-card-kicker">Reports · No AI account needed</p>
    <div className="report-actions">
      <button className="tp-btn" disabled={busy} onClick={() => void open('releases')}>Compare releases</button>
      <button className="tp-btn" disabled={busy} onClick={() => void open('ci')}>Check CI and PRs</button>
      {report && <button className="tp-btn" onClick={() => setReport(undefined)}>Close</button>}
    </div>
    <div aria-live="polite">
      {busy && <p>Loading report…</p>}
      {error && <p>Could not load the report. Try again.</p>}
      {report && <p>Checked at {new Date(report.data.checkedAt).toLocaleTimeString()}</p>}
      {report?.type === 'releases' && <>
        <h3>GitHub {report.data.githubRelease.tag}</h3>
        {[...report.data.npmPackages, ...report.data.mcpRegistry].map(pkg =>
          <div className="metric" key={pkg.name}><span>{pkg.name}</span><strong>{pkg.version}</strong></div>)}
        {report.data.cdnBundles.map(file =>
          <div className="metric" key={file.file}><span>{file.file}</span><strong>{file.rawBytes ? file.rawBytes.toLocaleString() + ' B' : 'Unavailable'}</strong></div>)}
        {report.data.warnings.map(w => <p key={w}>{w}</p>)}
      </>}
      {report?.type === 'ci' && <>
        <h3>Recent workflow runs</h3>
        {!report.data.runsAvailable && <p>{report.data.runsNotice ?? 'Workflow data unavailable.'}</p>}
        {report.data.recentRuns.map(run => <div className="metric" key={run.id}>
          <a target="_blank" rel="noreferrer" href={run.url}>{run.workflow} #{run.id}</a>
          <strong>{run.conclusion ?? run.status}</strong>
        </div>)}
        <h3>Open PRs with peer approval</h3>
        <p>{report.data.peerApprovedTotal === null ? 'GitHub count unavailable.' :
          `${report.data.peerApprovedTotal} total · ${report.data.peerApprovedExamples.length} shown`}</p>
        {report.data.peerApprovedExamples.map(pr => <p key={pr.number}>
          <a href={pr.url} target="_blank" rel="noreferrer">#{pr.number} {pr.title}</a>
        </p>)}
      </>}
    </div>
  </section>;
}
