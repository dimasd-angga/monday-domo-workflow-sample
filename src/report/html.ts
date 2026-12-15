export type CardRow = Record<string, unknown>;
export type CardResults = Record<string, CardRow[]>;

const esc = (v: unknown): string =>
  String(v ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] ?? c);

function bars(rows: CardRow[], unit = '', extra?: (r: CardRow) => string): string {
  if (rows.length === 0) return '<p class="empty">No data</p>';
  const max = Math.max(...rows.map((r) => Number(r.value) || 0), 1);
  return `<div class="bars">${rows
    .map((r) => {
      const v = Number(r.value) || 0;
      return `<div class="bar-row"><span class="bar-label">${esc(r.label)}</span>
        <span class="bar-track"><span class="bar" style="width:${(v / max) * 100}%"></span></span>
        <span class="bar-value">${esc(v)}${unit}${extra ? ` <small>${extra(r)}</small>` : ''}</span></div>`;
    })
    .join('')}</div>`;
}

function table(rows: CardRow[], columns: [key: string, title: string][]): string {
  if (rows.length === 0) return '<p class="empty">None</p>';
  return `<table><thead><tr>${columns.map(([, t]) => `<th>${esc(t)}</th>`).join('')}</tr></thead><tbody>${rows
    .map((r) => `<tr>${columns.map(([k]) => `<td>${esc(r[k])}</td>`).join('')}</tr>`)
    .join('')}</tbody></table>`;
}

function card(title: string, subtitle: string, body: string, wide = false): string {
  return `<section class="card${wide ? ' wide' : ''}"><h2>${esc(title)}</h2><p class="sub">${esc(subtitle)}</p>${body}</section>`;
}

export function renderReport(cards: CardResults, generatedAt: Date): string {
  const k = cards.kpis?.[0] ?? {};
  const fresh = cards.freshness?.[0] ?? {};
  const reconciliation = (cards.reconciliation ?? []).map((r) => ({
    ...r,
    check: Number(r.rows_in_mart) === Number(r.rows_logged) ? '✓ match' : '✗ mismatch',
  }));
  const kpi = (label: string, value: unknown, unit = '') =>
    `<div class="kpi"><span class="kpi-value">${esc(value ?? '–')}${unit}</span><span class="kpi-label">${esc(label)}</span></div>`;

  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>ECR Reporting Preview</title>
<style>
:root{--bg:#f6f7f9;--panel:#fff;--text:#1d2330;--muted:#677084;--line:#e3e6ec;--accent:#3b6fd8;--ok:#1f8a4c;--bad:#c4392f}
@media (prefers-color-scheme:dark){:root{--bg:#14171d;--panel:#1d2129;--text:#e7eaf0;--muted:#9aa3b5;--line:#2d333e;--accent:#6c9bf5;--ok:#4cc38a;--bad:#f07167}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);font:14px/1.45 system-ui,-apple-system,Segoe UI,sans-serif}
header{padding:24px 16px 8px;max-width:1100px;margin:0 auto}h1{margin:0 0 4px;font-size:22px}
.note{color:var(--muted);margin:0}.note code{font-size:12px}
main{max-width:1100px;margin:0 auto;padding:16px;display:grid;grid-template-columns:repeat(auto-fit,minmax(320px,1fr));gap:16px}
.kpis{grid-column:1/-1;display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:16px}
.kpi,.card{background:var(--panel);border:1px solid var(--line);border-radius:10px;padding:16px}
.kpi-value{display:block;font-size:28px;font-weight:600}.kpi-label{color:var(--muted)}
.card.wide{grid-column:1/-1}h2{margin:0;font-size:15px}.sub{margin:2px 0 12px;color:var(--muted);font-size:12px}
.bar-row{display:grid;grid-template-columns:150px 1fr 100px;gap:8px;align-items:center;margin:6px 0}
.bar-label{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.bar-track{background:var(--line);border-radius:4px;height:12px}
.bar{display:block;height:12px;border-radius:4px;background:var(--accent)}.bar-value{text-align:right;font-variant-numeric:tabular-nums}
.bar-value small{color:var(--muted)}table{width:100%;border-collapse:collapse}th,td{text-align:left;padding:6px 4px;border-bottom:1px solid var(--line)}
th{color:var(--muted);font-weight:500}.empty{color:var(--muted)}td:last-child{font-variant-numeric:tabular-nums}
footer{max-width:1100px;margin:0 auto;padding:0 16px 32px;color:var(--muted);font-size:12px}
</style></head><body>
<header><h1>ECR Reporting Preview</h1>
<p class="note">Mirrors the Domo DataFlow, Beast Modes and cards in <code>docs/domo.md</code>, computed locally in DuckDB from the extractor's CSVs. Sample project: all data is fake.</p></header>
<main>
<div class="kpis">
${kpi('Avg cycle time, submit → approval', k.avg_cycle_days, ' d')}
${kpi('On-time approvals (≤ 3 working days)', k.on_time_pct, '%')}
${kpi('Open ECRs', k.open_ecrs)}
${kpi('Overdue approvals', k.overdue)}
</div>
${card('ECRs by status', 'Current status of every ECR (ecr_mart)', bars(cards.ecrs_by_status ?? []))}
${card('Average days per stage', 'From daily status snapshots (ecr_stage_durations)', bars(cards.avg_days_per_stage ?? [], ' d'))}
${card('Approvals by cost band', 'Approved ECRs, with on-time approval rate', bars(cards.approvals_by_cost_band ?? [], '', (r) => `${esc(r.on_time_pct)}% on time`))}
${card('Open ECRs by approver', 'Status not Closed or Rejected', bars(cards.open_by_approver ?? []))}
${card('Overdue approvals', 'Awaiting Approval past the due date', table(cards.overdue_approvals ?? [], [['name', 'ECR'], ['approver', 'Approver'], ['approval_due', 'Due'], ['days_overdue', 'Days late']]), true)}
${card('Reconciliation', 'Rows in the reporting layer vs rows the extractor logged', table(reconciliation, [['board', 'Board'], ['rows_in_mart', 'In mart'], ['rows_logged', 'Extractor logged'], ['check', 'Check']]))}
${card('Freshness', 'Alert idea: notify when hours since last run > 26', table([fresh], [['last_run_at', 'Last extract (UTC)'], ['hours_since_run', 'Hours ago']]))}
</main>
<footer>Generated ${esc(generatedAt.toISOString())} by <code>pnpm report</code>.</footer>
</body></html>
`;
}
