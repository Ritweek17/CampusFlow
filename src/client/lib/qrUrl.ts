export const QR_BASE_URL_STORAGE_KEY = 'campusflow_qr_base_url';

export function normalizeBaseUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `https://${trimmed}`;
}

export function isPrivatePreviewHost(hostname: string = window.location.hostname): boolean {
  return hostname.startsWith('ais-dev-');
}

export function deriveSharedPublicOrigin(origin: string = window.location.origin): string | null {
  try {
    const parsed = new URL(origin);
    if (parsed.hostname.startsWith('ais-dev-')) {
      parsed.hostname = parsed.hostname.replace(/^ais-dev-/, 'ais-pre-');
      return parsed.origin;
    }
    return null;
  } catch {
    return null;
  }
}

export function getSavedQrBaseUrl(): string {
  try {
    return normalizeBaseUrl(window.localStorage.getItem(QR_BASE_URL_STORAGE_KEY) || '');
  } catch {
    return '';
  }
}

export function setSavedQrBaseUrl(raw: string): string {
  const normalized = normalizeBaseUrl(raw);
  try {
    if (normalized) {
      window.localStorage.setItem(QR_BASE_URL_STORAGE_KEY, normalized);
    } else {
      window.localStorage.removeItem(QR_BASE_URL_STORAGE_KEY);
    }
  } catch {
    // ignore storage errors
  }
  return normalized;
}

export function resolveQrOrigin(customBaseUrl?: string): string {
  const candidate = normalizeBaseUrl(customBaseUrl ?? getSavedQrBaseUrl());
  if (candidate) return candidate;
  return window.location.origin;
}

export function buildQrUrl(path: string, customBaseUrl?: string): string {
  const base = resolveQrOrigin(customBaseUrl);
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  return `${base}${normalizedPath}`;
}
