import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, Search, Ticket, X } from 'lucide-react';
import type { TokenStatusDetail } from '../../worker/lib/types';
import { api } from '../lib/api';
import { formatEstimatedTurnTime } from '../lib/format';
import { getSavedStudentProfile } from '../lib/studentProfile';
import { StatusPill } from './StatusPill';
import { ACTIVE_TOKEN_STORAGE_KEY } from '../pages/Home';

interface FindPassModalProps {
  open: boolean;
  onClose: () => void;
}

export const FindPassModal: React.FC<FindPassModalProps> = ({ open, onClose }) => {
  const navigate = useNavigate();
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<TokenStatusDetail[]>([]);
  const [searched, setSearched] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedIdHint, setSavedIdHint] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const saved = getSavedStudentProfile();
    setSavedIdHint(saved?.studentIdentifier ?? null);
    setError(null);

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const runSearch = async (raw: string) => {
    const cleaned = raw.trim();
    if (cleaned.length < 2) {
      setError('Enter at least 2 characters (e.g., CS24B042, phone, or DOC-001).');
      return;
    }

    setError(null);
    setLoading(true);
    setSearched(true);
    try {
      const res = await api.lookupTokens(cleaned);
      setResults(Array.isArray(res?.tokens) ? res.tokens : []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to search tokens right now.');
      setResults([]);
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    runSearch(query);
  };

  const handleOpenToken = (token: TokenStatusDetail) => {
    if (['WAITING', 'CALLED', 'SERVING', 'SKIPPED'].includes(token.status)) {
      window.localStorage.setItem(ACTIVE_TOKEN_STORAGE_KEY, token.id);
    }
    onClose();
    navigate(`/join/${token.serviceId}?token=${encodeURIComponent(token.id)}`);
  };

  const nowMs = Date.now();

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="find-pass-title"
      onClick={onClose}
      className="cf-backdrop-in fixed inset-0 z-50 flex items-end justify-center bg-[#141413]/45 p-0 sm:items-center sm:p-4 backdrop-blur-xs"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="cf-sheet-in w-full max-w-lg rounded-t-3xl sm:rounded-3xl border border-[#E8E8E3] bg-white p-6 shadow-2xl"
      >
        <div className="flex items-start justify-between gap-3 border-b border-[#EFEFEA] pb-4">
          <div>
            <p className="font-mono text-[11px] uppercase tracking-wider text-[#6E6E68]">
              Pass Recovery
            </p>
            <h2
              id="find-pass-title"
              className="mt-1 font-display text-xl font-semibold text-[#141413]"
            >
              Find My Pass
            </h2>
            <p className="mt-0.5 text-xs text-[#6E6E68]">
              Recover today&apos;s digital token by Roll Number, phone, or token code.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Find My Pass"
            className="rounded-full p-1.5 text-[#6E6E68] hover:bg-[#F2F2EE] transition-colors"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-4">
          <div className="flex items-center gap-2">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#9A9A92]" />
              <input
                type="text"
                autoFocus
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                maxLength={40}
                autoComplete="off"
                placeholder="e.g., CS24B042 or DOC-006"
                aria-label="Roll Number, Phone, or Token Code"
                className="block min-h-[44px] w-full rounded-xl border border-[#E8E8E3] bg-[#F8F8F6] pl-10 pr-3.5 py-2 font-mono text-sm text-[#141413] placeholder:font-sans placeholder:text-[#9A9A92] focus:border-[#141413] focus:bg-white focus:outline-none"
              />
            </div>
            <button
              type="submit"
              disabled={loading}
              className="inline-flex min-h-[44px] shrink-0 items-center justify-center rounded-xl bg-[#141413] px-4 py-2 text-xs font-medium text-white hover:bg-[#2C5F4F] disabled:opacity-60 transition-colors"
            >
              {loading ? 'Searching...' : 'Search'}
            </button>
          </div>

          {savedIdHint && !searched && (
            <div className="mt-2.5 flex items-center gap-2 text-xs text-[#6E6E68]">
              <span>Last used on this device:</span>
              <button
                type="button"
                onClick={() => {
                  setQuery(savedIdHint);
                  runSearch(savedIdHint);
                }}
                className="font-mono font-semibold text-[#2C5F4F] underline decoration-[#2C5F4F]/40 underline-offset-2 hover:decoration-[#2C5F4F]"
              >
                {savedIdHint}
              </button>
            </div>
          )}
        </form>

        {error && (
          <div className="mt-3 rounded-xl bg-[#FDF2F2] px-3.5 py-2.5 text-xs font-medium text-[#9E2B2B]">
            {error}
          </div>
        )}

        <div className="mt-4 max-h-72 overflow-y-auto">
          {loading ? (
            <div className="space-y-2.5">
              {[1, 2].map((n) => (
                <div
                  key={n}
                  className="h-16 animate-pulse rounded-2xl border border-[#EFEFEA] bg-[#F8F8F6]"
                />
              ))}
            </div>
          ) : searched && results.length === 0 && !error ? (
            <div className="rounded-2xl border border-[#EFEFEA] bg-[#F8F8F6] px-4 py-6 text-center">
              <Ticket className="mx-auto h-5 w-5 text-[#9A9A92]" />
              <p className="mt-2 text-sm font-medium text-[#141413]">
                No matching pass found today
              </p>
              <p className="mt-0.5 text-xs text-[#6E6E68]">
                Check the Roll Number, phone number, or token code and try again.
              </p>
            </div>
          ) : results.length > 0 ? (
            <div className="space-y-2">
              <p className="font-mono text-[11px] text-[#9A9A92]">
                {results.length} matching {results.length === 1 ? 'pass' : 'passes'} today
              </p>
              {results.map((token) => (
                <button
                  key={token.id}
                  type="button"
                  onClick={() => handleOpenToken(token)}
                  className="flex w-full items-center justify-between gap-3 rounded-2xl border border-[#E8E8E3] bg-white px-4 py-3 text-left transition-colors hover:border-[#141413] hover:bg-[#F8F8F6]"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-base font-semibold tabular-nums text-[#141413]">
                        {token.tokenCode}
                      </span>
                      <StatusPill status={token.status} />
                      {token.isReserved && <StatusPill status="RESERVED" />}
                    </div>
                    <p className="mt-0.5 text-xs text-[#6E6E68] truncate">
                      <span className="font-medium text-[#141413]">{token.serviceName}</span>
                      <span className="mx-1.5 text-[#D4D4CD]">·</span>
                      <span className="font-mono">{token.studentIdentifier}</span>
                      {token.status === 'WAITING'
                        ? token.deskState === 'CLOSED'
                          ? ` · Opens ${token.deskNextOpenLabel}`
                          : ` · ${token.positionAhead} ahead · Est. ${formatEstimatedTurnTime(
                              token.etaSec,
                              nowMs
                            )}`
                        : token.counterName
                        ? ` · ${token.counterName}`
                        : ''}
                    </p>
                  </div>
                  <ArrowRight className="h-4 w-4 shrink-0 text-[#9A9A92]" />
                </button>
              ))}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
};
