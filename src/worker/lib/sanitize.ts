/**
 * Input sanitization and PII masking utilities shared across backend routes.
 */

const CONTROL_CHARS_RE = /[\u0000-\u001F\u007F]/g;
const HTML_TAG_CHARS_RE = /[<>]/g;
const UNSAFE_SCHEME_RE = /\b(?:javascript|data|vbscript)\s*:/gi;

export function sanitizeText(input: string, maxLength: number = 160): string {
  const cleaned = input
    .replace(CONTROL_CHARS_RE, ' ')
    .replace(HTML_TAG_CHARS_RE, '')
    .replace(UNSAFE_SCHEME_RE, '')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.slice(0, maxLength);
}

/**
 * Masks sensitive student identifiers in public lookup responses:
 * - Phone-like strings (7+ digits): `****4321`
 * - Roll numbers / alphanumeric IDs (6+ chars): preserves first 3 and last 2 (`CS2***42`)
 * - Short IDs (3-5 chars): `***` + last 2
 */
export function maskStudentIdentifier(identifier: string): string {
  const clean = identifier.trim();
  if (!clean) return '****';

  const digitsOnly = clean.replace(/[\s+\-()]/g, '');
  if (/^\d{7,}$/.test(digitsOnly)) {
    return `****${digitsOnly.slice(-4)}`;
  }

  if (clean.length >= 6) {
    return `${clean.slice(0, 3)}***${clean.slice(-2)}`;
  }

  if (clean.length >= 3) {
    return `***${clean.slice(-2)}`;
  }

  return '****';
}

export function maskStudentName(name: string | null | undefined): string | null {
  if (!name) return null;
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return null;
  if (parts.length === 1) {
    const first = parts[0];
    return first.length <= 2 ? `${first[0]}*` : `${first.slice(0, 2)}${'*'.repeat(Math.min(4, first.length - 2))}`;
  }
  return `${parts[0]} ${parts[parts.length - 1][0]}.`;
}
