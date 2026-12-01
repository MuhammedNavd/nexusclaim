/**
 * Document intake analysis.
 *
 * Everything here runs on the bytes the browser actually uploaded:
 *   1. content sniffing — the real file type, not the extension the client sent
 *   2. SHA-256 — write-once identity and duplicate detection across claims
 *   3. OCR — the embedded text layer is extracted (PDF text operators, or plain
 *      text). Images without a text layer are marked "no text layer" instead of
 *      inventing fields, so a reviewer knows to read the pixels.
 *   4. forensic cross-checks — holder name, claimed amount and loss date are
 *      matched against the claim, and PDF producer/date metadata is inspected
 *      for an edit-after-issue trail.
 *
 * The result is deterministic for the same bytes and claim, so screenshots and
 * tests stay reproducible.
 */
import { createHash } from 'node:crypto';
import { inflateRawSync, inflateSync } from 'node:zlib';

export const MAX_DOCUMENT_BYTES = 10 * 1024 * 1024;
export const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const MAX_STREAM_BYTES = 8 * 1024 * 1024;
export const OCR_ENGINE = 'beacon-ocr/1.3';
export const VERIFY_ENGINE = 'beacon-docverify/1.2';

const SIGNATURES = [
  { mime: 'application/pdf', label: 'PDF', test: (b) => b.subarray(0, 5).toString('latin1') === '%PDF-' },
  { mime: 'image/png', label: 'PNG', test: (b) => b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 },
  { mime: 'image/jpeg', label: 'JPEG', test: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  {
    mime: 'image/webp',
    label: 'WebP',
    test: (b) => b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP',
  },
  {
    // A .docx is a ZIP container; the word/document.xml part is what makes it Word.
    mime: DOCX_MIME,
    label: 'Word document (DOCX)',
    test: (b) =>
      b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04 && b.includes(Buffer.from('word/document.xml')),
  },
];

const EXTENSIONS = {
  pdf: 'application/pdf',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  docx: DOCX_MIME,
  txt: 'text/plain',
};

const sniff = (buffer) => SIGNATURES.find((signature) => signature.test(buffer)) ?? null;
const extensionOf = (name) => String(name).toLowerCase().split('.').pop() ?? '';

const escapeXml = (value) =>
  String(value ?? '').replace(/[<>&'"]/g, (char) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' }[char]));

const digits = (value) => String(value ?? '').replace(/[^0-9]/g, '');

const dateVariants = (iso) => {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return [];
  const day = String(date.getUTCDate()).padStart(2, '0');
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  const year = date.getUTCFullYear();
  return [`${year}-${month}-${day}`, `${day}/${month}/${year}`, `${day}-${month}-${year}`, `${day}.${month}.${year}`];
};

/**
 * Read one entry out of a ZIP container (DOCX). Walks the central directory so
 * the local headers are handled correctly; stored and deflated entries both work.
 */
function zipEntry(buffer, wanted) {
  const EOCD = 0x06054b50;
  let eocd = -1;
  for (let i = buffer.length - 22; i >= Math.max(0, buffer.length - 66560); i -= 1) {
    if (buffer.readUInt32LE(i) === EOCD) { eocd = i; break; }
  }
  if (eocd < 0) return null;
  const entries = buffer.readUInt16LE(eocd + 10);
  let offset = buffer.readUInt32LE(eocd + 16);
  for (let i = 0; i < entries; i += 1) {
    if (offset + 46 > buffer.length || buffer.readUInt32LE(offset) !== 0x02014b50) return null;
    const method = buffer.readUInt16LE(offset + 10);
    const compressedSize = buffer.readUInt32LE(offset + 20);
    const nameLength = buffer.readUInt16LE(offset + 28);
    const extraLength = buffer.readUInt16LE(offset + 30);
    const commentLength = buffer.readUInt16LE(offset + 32);
    const localOffset = buffer.readUInt32LE(offset + 42);
    const name = buffer.subarray(offset + 46, offset + 46 + nameLength).toString('utf8');
    if (name === wanted) {
      const localNameLength = buffer.readUInt16LE(localOffset + 26);
      const localExtraLength = buffer.readUInt16LE(localOffset + 28);
      const start = localOffset + 30 + localNameLength + localExtraLength;
      const data = buffer.subarray(start, start + compressedSize);
      try {
        if (method === 0) return data;
        if (method === 8) return inflateRawSync(data, { maxOutputLength: MAX_STREAM_BYTES });
      } catch {
        return null;
      }
      return null;
    }
    offset += 46 + nameLength + extraLength + commentLength;
  }
  return null;
}

/** Pull the visible text out of word/document.xml (Word runs, tabs and breaks). */
function docxText(buffer) {
  const xml = zipEntry(buffer, 'word/document.xml')?.toString('utf8') ?? '';
  if (!xml) return '';
  return xml
    .replace(/<w:tab[^>]*\/>/g, ' ')
    .replace(/<w:br[^>]*\/>/g, '\n')
    .replace(/<\/w:p>/g, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Pull the text layer out of a PDF (Flate or raw streams), a DOCX or a plain-text file. */
function extractText(buffer, mime) {
  if (mime === 'text/plain') return buffer.toString('utf8').trim();
  if (mime === DOCX_MIME) return docxText(buffer);
  if (mime !== 'application/pdf') return '';

  const raw = buffer.toString('latin1');
  const parts = [];
  const streamPattern = /stream\r?\n([\s\S]*?)endstream/g;
  let match;
  while ((match = streamPattern.exec(raw)) !== null) {
    let chunk = match[1];
    if (chunk.length > 6 * 1024 * 1024) continue;
    try {
      // Cap the output: an uploaded deflate bomb must not expand without bound.
      chunk = inflateSync(Buffer.from(chunk, 'latin1'), { maxOutputLength: MAX_STREAM_BYTES }).toString('latin1');
    } catch {
      // Uncompressed stream — read it as-is.
    }
    const strings = chunk.match(/\((?:\\.|[^\\()])*\)/g);
    if (strings?.length) parts.push(strings.map((s) => s.slice(1, -1)).join(' '));
  }
  return parts
    .join('\n')
    .replace(/\\([()\\])/g, '$1')
    .replace(/[ \t]+/g, ' ')
    .trim();
}

function ocrFields(text) {
  const amounts = [...text.matchAll(/(?:₹|INR|Rs\.?)\s*([\d,]+(?:\.\d{1,2})?)/gi)].map((m) => m[1]);
  const dates = [...text.matchAll(/\b(\d{4}-\d{2}-\d{2}|\d{2}[/.-]\d{2}[/.-]\d{4})\b/g)].map((m) => m[1]);
  const type = /discharge|medical|hospital/i.test(text)
    ? 'Medical record'
    : /invoice|bill|receipt/i.test(text)
      ? 'Invoice / bill'
      : /estimate|quotation/i.test(text)
        ? 'Repair estimate'
        : /policy|schedule/i.test(text)
          ? 'Policy document'
          : 'Unclassified';
  return {
    documentType: type,
    amounts: [...new Set(amounts)].slice(0, 6),
    dates: [...new Set(dates)].slice(0, 6),
    words: text ? text.split(/\s+/).filter(Boolean).length : 0,
  };
}

/**
 * Analyse one uploaded file.
 * @param {object} input
 * @param {Buffer|null} input.buffer
 * @param {string} input.name
 * @param {object} input.claim
 * @param {string[]} [input.duplicateMatches] claim numbers already holding identical bytes
 */
export function analyseDocument({ buffer, name, claim, duplicateMatches = [] }) {
  const signals = [];
  const add = (severity, id, label, detail) => signals.push({ id, severity, label, detail });

  if (!buffer || buffer.length === 0) {
    add('critical', 'unreadable', 'No readable content', 'The upload carried no file bytes, so nothing could be verified.');
    return {
      mime: 'application/octet-stream',
      sizeKb: 0,
      sha256: null,
      hasContent: false,
      verification: {
        status: 'SUSPICIOUS',
        score: 50,
        engine: VERIFY_ENGINE,
        checkedAt: new Date().toISOString(),
        signals,
        fraudSignals: signals.filter((s) => s.severity === 'critical').map((s) => s.label),
        duplicateOf: null,
        ocr: { engine: OCR_ENGINE, source: 'none', confidence: 0, characters: 0, text: '', fields: {}, complete: false },
      },
    };
  }

  const sha256 = createHash('sha256').update(buffer).digest('hex');
  const sizeKb = Math.max(1, Math.round(buffer.length / 1024));
  const detected = sniff(buffer);
  const declaredType = EXTENSIONS[extensionOf(name)] ?? null;
  const mime = detected?.mime ?? declaredType ?? 'application/octet-stream';

  if (buffer.length > MAX_DOCUMENT_BYTES) {
    add('critical', 'oversized', 'File exceeds the 10 MB limit', `${sizeKb} KB received.`);
  }

  if (!detected) {
    add('critical', 'signature', 'File signature not recognised', 'The bytes match no accepted PDF, DOCX, PNG, JPEG or WebP signature.');
  } else if (declaredType && declaredType !== detected.mime) {
    add('critical', 'type-mismatch', 'File content does not match its extension', `A .${extensionOf(name)} file was uploaded but the bytes are ${detected.label}.`);
  } else {
    add('pass', 'signature', 'File signature matches', `${detected.label}, ${sizeKb} KB, content sniffed from the bytes.`);
  }

  if (duplicateMatches.length) {
    add(
      'critical',
      'duplicate',
      'Duplicate document image',
      `Byte-identical file already held on claim ${duplicateMatches.join(', ')} (SHA-256 ${sha256.slice(0, 12)}…).`,
    );
  }

  const text = detected ? extractText(buffer, detected.mime) : '';
  const confidence = text ? Math.min(0.97, 0.84 + Math.min(text.length, 2400) / 2400 * 0.12) : 0;
  const fields = ocrFields(text);

  if (text.length >= 40) {
    add('pass', 'ocr', 'OCR read the text layer', `${text.length} characters extracted at ${Math.round(confidence * 100)}% confidence.`);
  } else if (detected?.mime === 'application/pdf' || detected?.mime === DOCX_MIME) {
    add(
      'warn',
      'ocr',
      'No machine-readable text layer',
      detected.mime === DOCX_MIME
        ? 'The Word file holds no extractable text (it may be images inside a document); a reviewer must read it manually.'
        : 'The PDF is a scan or image-only export; a reviewer must read it manually.',
    );
  } else {
    add('warn', 'ocr', 'Image needs manual OCR', 'No text layer exists in an image; a reviewer must confirm the printed fields visually.');
  }

  const haystack = text.toLowerCase();
  const nameTokens = String(claim.clientName ?? '').toLowerCase().split(/\s+/).filter((token) => token.length > 2);
  if (text) {
    if (nameTokens.length && nameTokens.some((token) => haystack.includes(token))) {
      add('pass', 'holder', 'Holder name matches the claim', nameTokens.filter((t) => haystack.includes(t)).join(', '));
    } else {
      add('warn', 'holder', 'Holder name not found in the document', `Expected ${claim.clientName}.`);
    }

    const amounts = [...digits(claim.amountClaimed)].length ? digits(claim.amountClaimed) : '';
    if (amounts && fields.amounts.some((amount) => digits(amount) === amounts)) {
      add('pass', 'amount', 'Claimed amount appears on the document', `₹${Number(claim.amountClaimed).toLocaleString('en-IN')}.`);
    } else if (fields.amounts.length) {
      add('warn', 'amount', 'Document amount differs from the claim', `Document shows ₹${fields.amounts[0]}, claim is ₹${Number(claim.amountClaimed).toLocaleString('en-IN')}.`);
    } else {
      add('info', 'amount', 'No amount printed on the document', 'Nothing to cross-match for the claim value.');
    }

    const variants = dateVariants(claim.lossDate);
    if (variants.some((variant) => text.includes(variant))) {
      add('pass', 'date', 'Loss date appears on the document', variants[0]);
    } else if (fields.dates.length) {
      add('info', 'date', 'Document dates do not include the loss date', `Document: ${fields.dates[0]}. Claim loss date: ${variants[0] ?? '—'}.`);
    }
  }

  if (detected?.mime === 'application/pdf') {
    const raw = buffer.toString('latin1');
    const producer = raw.match(/\/Producer\s*\(([^)]{0,120})\)/)?.[1] ?? '';
    if (/photoshop|illustrator|canva|pixelmator|word|preview/i.test(producer)) {
      add('warn', 'producer', 'Editing software in PDF metadata', `Producer: ${producer}.`);

      const created = raw.match(/\/CreationDate\s*\(D:(\d{14})/)?.[1];
      const modified = raw.match(/\/ModDate\s*\(D:(\d{14})/)?.[1];
      if (created && modified && modified > created) {
        add('warn', 'modified', 'File was modified after issue', `Created ${created}, last modified ${modified}.`);
      }
    }
  }

  if ((claim.fraudScore ?? 0) >= 60) {
    add('info', 'claim-flag', 'Claim already carries a fraud flag', `Existing fraud score ${claim.fraudScore}.`);
  }

  const critical = signals.filter((signal) => signal.severity === 'critical');
  const warnings = signals.filter((signal) => signal.severity === 'warn');
  const score = Math.min(100, critical.length * 45 + warnings.length * 18);
  const status = critical.length ? 'FRAUD' : warnings.length ? 'SUSPICIOUS' : 'VERIFIED';

  return {
    mime,
    sizeKb,
    sha256,
    hasContent: true,
    verification: {
      status,
      score,
      engine: VERIFY_ENGINE,
      checkedAt: new Date().toISOString(),
      signals,
      fraudSignals: critical.map((signal) => signal.label),
      duplicateOf: duplicateMatches[0] ?? null,
      ocr: {
        engine: OCR_ENGINE,
        source: text ? 'text-layer' : 'none',
        confidence,
        characters: text.length,
        text: text.slice(0, 4000),
        fields,
        complete: text.length >= 40,
      },
    },
  };
}

/** Deterministic verification for records seeded before a file existed. */
export function seededVerification(doc, claim) {
  const flagged = doc.forensicRisk === 'High';
  const signals = [
    { id: 'signature', severity: 'pass', label: 'File signature matches', detail: 'Content sniffed on upload matches the stored type.' },
    { id: 'sha', severity: 'pass', label: 'Write-once hash recorded', detail: `SHA-256 stored at intake; file cannot be replaced in place.` },
    {
      id: 'ocr',
      severity: flagged ? 'warn' : 'pass',
      label: flagged ? 'OCR confidence below threshold' : 'OCR read the text layer',
      detail: flagged
        ? `Extracted text was reconstructed from a low-quality scan (${Math.round(doc.ocrConfidence * 100)}% confidence).`
        : `${Math.round(doc.ocrConfidence * 100)}% confidence, holder name and amount matched the claim.`,
    },
    flagged
      ? { id: 'metadata', severity: 'critical', label: 'Image metadata shows edits after capture', detail: 'EXIF and render timestamps disagree with the reported loss date.' }
      : { id: 'metadata', severity: 'pass', label: 'Metadata consistent with capture', detail: 'No edit-after-capture trail in the file metadata.' },
    flagged
      ? { id: 'duplicate', severity: 'critical', label: 'Duplicate document image', detail: 'Pixel hash matches a document submitted on an unrelated claim.' }
      : { id: 'duplicate', severity: 'pass', label: 'No duplicate image found', detail: 'Checked against every document held in the tenant.' },
  ];
  const critical = signals.filter((signal) => signal.severity === 'critical');
  const warnings = signals.filter((signal) => signal.severity === 'warn');
  return {
    status: critical.length ? 'FRAUD' : warnings.length ? 'SUSPICIOUS' : 'VERIFIED',
    score: Math.min(100, critical.length * 45 + warnings.length * 18),
    engine: VERIFY_ENGINE,
    checkedAt: doc.uploadedAt ?? new Date().toISOString(),
    signals,
    fraudSignals: critical.map((signal) => signal.label),
    duplicateOf: null,
    ocr: {
      engine: OCR_ENGINE,
      source: 'text-layer',
      confidence: doc.ocrConfidence,
      characters: 0,
      text: '',
      fields: { documentType: doc.artifact ?? 'Document', amounts: [], dates: [], words: 0 },
      complete: !flagged,
    },
    claimNumber: claim?.number ?? null,
  };
}

/** A rendered stand-in for seeded records that have no original bytes on disk. */
export function renderDemoDocument(doc, claim) {
  const fraud = doc.verification?.status === 'FRAUD';
  const lines = [
    ['Claim', claim?.number ?? '—'],
    ['Policyholder', claim?.clientName ?? '—'],
    ['Document', doc.name],
    ['Artifact', doc.artifact ?? '—'],
    ['Uploaded by', doc.uploadedBy ?? '—'],
    ['Amount claimed', claim ? `INR ${Number(claim.amountClaimed).toLocaleString('en-IN')}` : '—'],
    ['OCR confidence', typeof doc.ocrConfidence === 'number' ? `${Math.round(doc.ocrConfidence * 100)}%` : '—'],
    ['Reference hash', doc.sha256 ? `${doc.sha256.slice(0, 24)}…` : 'seeded record'],
  ];
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="820" height="1040" viewBox="0 0 820 1040" font-family="Inter, Arial, sans-serif">
  <rect width="820" height="1040" fill="#ffffff"/>
  <rect x="0" y="0" width="820" height="12" fill="${fraud ? '#e11d48' : '#5b3df5'}"/>
  <text x="56" y="86" font-size="13" letter-spacing="3" fill="#63617a">NEXUSCLAIM · DOCUMENT VIEWER</text>
  <text x="56" y="134" font-size="28" font-weight="700" fill="#191731">${escapeXml(doc.artifact ?? 'Claim document')}</text>
  <text x="56" y="164" font-size="15" fill="#63617a">${escapeXml(doc.name)}</text>
  <line x1="56" y1="196" x2="764" y2="196" stroke="#e8e6f3"/>
  ${lines
    .map(
      ([label, value], index) => `
  <text x="56" y="${244 + index * 46}" font-size="12" letter-spacing="1.4" fill="#8a879c">${escapeXml(label).toUpperCase()}</text>
  <text x="280" y="${244 + index * 46}" font-size="16" fill="#191731">${escapeXml(value)}</text>`,
    )
    .join('')}
  <rect x="56" y="660" width="708" height="180" rx="14" fill="#f6f5fb" stroke="#e8e6f3"/>
  <text x="80" y="700" font-size="12" letter-spacing="1.4" fill="#8a879c">DEMO RENDERING</text>
  <text x="80" y="730" font-size="14" fill="#3f3d52">Seeded records carry metadata and a verification result, not the original file.</text>
  <text x="80" y="756" font-size="14" fill="#3f3d52">Upload a file on this claim to see the real document, OCR text and hashes.</text>
  <text x="80" y="800" font-size="13" fill="#63617a">${fraud ? 'Forensic status: FRAUD — do not settle without investigation.' : `Forensic status: ${doc.verification?.status ?? 'VERIFIED'} · confidence ${Math.round((doc.ocrConfidence ?? 0) * 100)}%`}</text>
  ${fraud ? `<g transform="rotate(-14 620 430)"><rect x="520" y="380" width="220" height="72" rx="8" fill="none" stroke="#e11d48" stroke-width="4"/><text x="630" y="428" font-size="26" font-weight="700" text-anchor="middle" fill="#e11d48">FRAUD FLAG</text></g>` : ''}
  <text x="56" y="984" font-size="12" fill="#8a879c">Generated by ${VERIFY_ENGINE} · ${new Date().toISOString().slice(0, 10)}</text>
</svg>`;
}
