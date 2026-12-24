import { describe, it, expect } from 'vitest';
import { csvCell, buildCsv } from './services/pdf.js';
import { uniqueSlug, slugify } from './services/challenges.js';
import { safeOriginalName, detectKind, validateContent } from './storage.js';

describe('storage helpers', () => {
  it('accepts only allowlisted extensions and content', () => {
    expect(detectKind('claim.csv')).toBe('csv');
    expect(detectKind('evidence.pdf')).toBe('pdf');
    expect(detectKind('photo.JPEG')).toBe('jpeg');
    expect(detectKind('payload.svg')).toBeNull();
    expect(detectKind('archive.zip')).toBeNull();
    expect(detectKind('run.exe')).toBeNull();
  });
  it('rejects binary CSV and script-looking PDF', () => {
    expect(() => validateContent('csv', Buffer.from([0x50, 0x00, 0x01]))).toThrow();
    expect(() => validateContent('pdf', Buffer.from('<script>alert(1)</script>'))).toThrow();
    expect(() => validateContent('json', Buffer.from('{bad'))).toThrow();
  });
  it('sanitises original names', () => {
    expect(safeOriginalName('../../etc/passwd')).toBe('passwd');
    expect(safeOriginalName('claim\u0000-88.csv')).toBe('claim-88.csv');
    expect(safeOriginalName('..\\secret\\report.csv')).toBe('report.csv');
  });
});

describe('CSV export safety', () => {
  it('neutralises formula cells and escapes quotes', () => {
    expect(csvCell('=SUM(A1:A2)')).toBe("'=SUM(A1:A2)");
    expect(csvCell('+1')).toBe("'+1");
    expect(csvCell('-1')).toBe("'-1");
    expect(csvCell('@cmd')).toBe("'@cmd");
    expect(csvCell('a "quoted" value')).toBe('"a ""quoted"" value"');
    const out = buildCsv(['id', 'note'], [['P001', '+danger'], ['P002', 'ok']]);
    expect(out.split('\r\n')[1]).toBe("P001,'+danger");
  });
});

describe('slug helpers', () => {
  it('make readable slugs', () => {
    expect(slugify('Improve on-time waste collection in Vadodara')).toBe('improve-on-time-waste-collection-in-vadodara');
    expect(slugify('!!!')).toBe('challenge');
  });
});
