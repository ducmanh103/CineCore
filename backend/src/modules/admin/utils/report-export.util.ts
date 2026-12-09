export type HourSlotKey = 'MORNING' | 'AFTERNOON' | 'EVENING' | 'LATE_NIGHT';

export function round1(n: number): number {
  return Math.round((Number(n) || 0) * 10) / 10;
}

/**
 * Classifies a timestamp into a Vietnam (UTC+7) operational hour slot.
 */
export function classifyHourSlotVietnam(dateInput: Date | string): HourSlotKey {
  const date = typeof dateInput === 'string' ? new Date(dateInput) : dateInput;
  if (isNaN(date.getTime())) return 'EVENING';
  const vnTime = new Date(date.getTime() + 7 * 60 * 60 * 1000);
  const hour = vnTime.getUTCHours();
  if (hour < 12) return 'MORNING';
  if (hour < 17) return 'AFTERNOON';
  if (hour < 22) return 'EVENING';
  return 'LATE_NIGHT';
}

/**
 * Neutralizes spreadsheet formula injection (CSV/Excel cells beginning with =, +, -, @, \t, \r)
 * while leaving actual numeric types untouched.
 */
export function sanitizeSpreadsheetCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') {
    return Number.isFinite(value) ? String(value) : '';
  }
  const str = String(value);
  if (!str) return '';
  const trimmedStart = str.replace(/^[\s\uFEFF]+/, '');
  if (/^[=+\-@\t\r]/.test(str) || /^[=+\-@\t\r]/.test(trimmedStart)) {
    return `'${str}`;
  }
  return str;
}

function escapeCsvField(raw: unknown): string {
  const safe = sanitizeSpreadsheetCell(raw);
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

/**
 * Builds an RFC 4180 CSV string prefixed with UTF-8 BOM so Vietnamese characters
 * open cleanly in Microsoft Excel.
 */
export function buildCsvWithBom(
  headers: string[],
  rows: Array<Array<string | number | null | undefined>>,
): string {
  const lines: string[] = [headers.map((h) => escapeCsvField(h)).join(',')];
  for (const row of rows) {
    lines.push(row.map((cell) => escapeCsvField(cell)).join(','));
  }
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function sanitizeSheetName(name: string, idx: number): string {
  const cleaned = name
    .replace(/[\[\]:*?\/\\]/g, '_')
    .trim()
    .slice(0, 31);
  return cleaned || `Sheet_${idx + 1}`;
}

export interface ExcelSheetDefinition {
  name: string;
  headers: string[];
  rows: Array<Array<string | number | null | undefined>>;
}

/**
 * Builds a multi-sheet Excel SpreadsheetML 2003 XML workbook (.xls) with typed cells,
 * header styling, and formula-injection sanitization.
 */
export function buildExcelXmlWorkbook(sheets: ExcelSheetDefinition[]): string {
  const renderedSheets = sheets
    .map((sheet, idx) => {
      const safeName = escapeXml(sanitizeSheetName(sheet.name, idx));
      const headerRowXml = `<Row ss:StyleID="sHeader">${sheet.headers
        .map(
          (h) =>
            `<Cell ss:StyleID="sHeader"><Data ss:Type="String">${escapeXml(
              sanitizeSpreadsheetCell(h),
            )}</Data></Cell>`,
        )
        .join('')}</Row>`;

      const dataRowsXml = sheet.rows
        .map((row) => {
          const cellsXml = row
            .map((cell) => {
              if (typeof cell === 'number' && Number.isFinite(cell)) {
                return `<Cell><Data ss:Type="Number">${cell}</Data></Cell>`;
              }
              return `<Cell><Data ss:Type="String">${escapeXml(
                sanitizeSpreadsheetCell(cell),
              )}</Data></Cell>`;
            })
            .join('');
          return `<Row>${cellsXml}</Row>`;
        })
        .join('');

      return `<Worksheet ss:Name="${safeName}"><Table>${headerRowXml}${dataRowsXml}</Table></Worksheet>`;
    })
    .join('');

  return (
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<?mso-application progid="Excel.Sheet"?>\n` +
    `<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" ` +
    `xmlns:o="urn:schemas-microsoft-com:office:office" ` +
    `xmlns:x="urn:schemas-microsoft-com:office:excel" ` +
    `xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">\n` +
    `<Styles>` +
    `<Style ss:ID="Default" ss:Name="Normal"><Font ss:FontName="Arial" ss:Size="10"/></Style>` +
    `<Style ss:ID="sHeader"><Font ss:FontName="Arial" ss:Size="10" ss:Bold="1" ss:Color="#FFFFFF"/><Interior ss:Color="#1E293B" ss:Pattern="Solid"/></Style>` +
    `</Styles>\n` +
    `${renderedSheets}\n` +
    `</Workbook>`
  );
}
