import { existsSync, readFileSync } from 'node:fs';

export type Row = Record<string, string>;

function escape(value: string): string {
  return /[",\n\r]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

export function toCsv(rows: Row[], columns: string[], { header = true } = {}): string {
  const lines = rows.map((r) => columns.map((c) => escape(r[c] ?? '')).join(','));
  return (header ? [columns.join(','), ...lines] : lines).join('\n') + '\n';
}

export function parseCsv(text: string): Row[] {
  const records: string[][] = [];
  let field = '';
  let record: string[] = [];
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') {
      record.push(field);
      field = '';
    } else if (ch === '\n') {
      record.push(field);
      records.push(record);
      record = [];
      field = '';
    } else if (ch !== '\r') field += ch;
  }
  if (field !== '' || record.length) records.push([...record, field]);

  const [header, ...body] = records;
  if (!header) return [];
  return body.map((r) => Object.fromEntries(header.map((h, i) => [h, r[i] ?? ''])));
}

export function readCsvFile(path: string): Row[] {
  return existsSync(path) ? parseCsv(readFileSync(path, 'utf8')) : [];
}
