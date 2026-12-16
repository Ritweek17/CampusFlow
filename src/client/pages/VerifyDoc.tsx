import React, { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  FileCheck2,
  Search,
  ShieldAlert,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import type { AuthUser, DocumentVerificationResult } from '../../worker/lib/types';
import { api } from '../lib/api';
import { formatIstDateTime } from '../lib/format';
import { Layout } from '../components/Layout';
import { useToast } from '../components/Toast';

export function VerifyDoc() {
  const { certId: routeCertId } = useParams<{ certId?: string }>();
  const navigate = useNavigate();
  const { pushToast } = useToast();

  const [queryId, setQueryId] = useState(routeCertId ?? 'CF-BON-2026-0001');
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<DocumentVerificationResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [staffUser, setStaffUser] = useState<AuthUser | null>(null);
  const [revokeReason, setRevokeReason] = useState('');
  const [revoking, setRevoking] = useState(false);

  const runVerification = useCallback(async (targetId: string) => {
    const clean = targetId.trim().toUpperCase();
    if (!clean) return;
    setLoading(true);
    setError(null);
    try {
      const data = await api.verifyDoc(clean);
      setResult(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to verify certificate right now.');
      setResult(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    api
      .getMe()
      .then(({ user }) => setStaffUser(user))
      .catch(() => setStaffUser(null));
  }, []);

  useEffect(() => {
    if (routeCertId) {
      const upper = routeCertId.trim().toUpperCase();
      setQueryId(upper);
      runVerification(upper);
    }
  }, [routeCertId, runVerification]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = queryId.trim().toUpperCase();
    if (!clean) return;
    navigate(`/verify/${encodeURIComponent(clean)}`);
  };

  const handleRevoke = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!result?.certificate) return;
    setRevoking(true);
    try {
      await api.revokeDoc(
        result.certificate.certId,
        revokeReason.trim() || 'Revoked by campus administration.'
      );
      pushToast(
        `Certificate ${result.certificate.certId} Revoked`,
        'Verification status updated immediately to REVOKED.',
        'warning'
      );
      setRevokeReason('');
      await runVerification(result.certificate.certId);
    } catch (err) {
      pushToast(
        'Revocation Failed',
        err instanceof Error ? err.message : 'Unable to revoke certificate.',
        'error'
      );
    } finally {
      setRevoking(false);
    }
  };

  return (
    <Layout maxWidthClass="max-w-3xl">
      <div className="mb-6 flex items-center justify-between gap-4">
        <Link
          to="/docs"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-[#756E63] hover:text-[#29251F] transition-colors"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to Quick Docs Studio
        </Link>
        <span className="font-mono text-[11px] text-[#756E63]">
          HMAC-SHA256 Public Ledger
        </span>
      </div>

      <section className="cf-card rounded-3xl p-6 sm:p-8">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-[#EDF5F1] text-[#2C5F4F]">
            <ShieldCheck className="h-5 w-5" />
          </div>
          <div>
            <h1 className="font-display text-2xl font-semibold text-[#29251F] sm:text-3xl">
              Certificate Authenticity Check
            </h1>
            <p className="mt-1 text-sm text-[#756E63]">
              Enter a CampusFlow Reference ID or scan a document QR code to verify its cryptographic
              signature.
            </p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="mt-6 flex flex-col gap-2.5 sm:flex-row">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#A79D8F]" />
            <input
              type="text"
              value={queryId}
              onChange={(e) => setQueryId(e.target.value.toUpperCase())}
              placeholder="e.g., CF-BON-2026-0001"
              className="min-h-[46px] w-full rounded-full border border-[#E8DFD3] bg-[#F7F3ED] pl-10 pr-4 font-mono text-sm text-[#29251F] focus:border-[#29251F] focus:bg-white focus:outline-none"
            />
          </div>
          <button
            type="submit"
            disabled={loading}
            className="inline-flex min-h-[46px] items-center justify-center gap-2 rounded-full bg-[#29251F] px-6 py-2.5 text-sm font-medium text-white hover:bg-[#A5543D] disabled:opacity-60 transition-colors whitespace-nowrap"
          >
            <FileCheck2 className="h-4 w-4" />
            {loading ? 'Verifying...' : 'Verify Signature'}
          </button>
        </form>

        <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-[#756E63]">
          <span>Sample records:</span>
          <button
            type="button"
            onClick={() => navigate('/verify/CF-BON-2026-0001')}
            className="rounded-full border border-[#E8DFD3] bg-[#F7F3ED] px-3 py-1 font-mono text-[11px] font-medium text-[#29251F] hover:border-[#29251F] transition-colors"
          >
            CF-BON-2026-0001
          </button>
          <button
            type="button"
            onClick={() => navigate('/verify/CF-FAKE-9999')}
            className="rounded-full border border-[#E8DFD3] bg-[#F7F3ED] px-3 py-1 font-mono text-[11px] font-medium text-[#756E63] hover:border-[#B83737] hover:text-[#B83737] transition-colors"
          >
            Test Tampered ID
          </button>
        </div>
      </section>

      {error && (
        <div className="mt-5 rounded-2xl border border-[#F2D5D5] bg-[#FDF2F2] p-4 text-sm text-[#9E2B2B]">
          {error}
        </div>
      )}

      {result && (
        <section className="cf-card cf-fade-up mt-6 overflow-hidden rounded-3xl">
          {/* Verification Status Banner */}
          <div
            className={`px-6 py-5 text-white sm:px-8 ${
              result.status === 'VALID' ? 'bg-[#2C5F4F]' : 'bg-[#B83737]'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                {result.status === 'VALID' ? (
                  <CheckCircle2 className="h-7 w-7 shrink-0" />
                ) : result.status === 'REVOKED' ? (
                  <ShieldAlert className="h-7 w-7 shrink-0" />
                ) : (
                  <XCircle className="h-7 w-7 shrink-0" />
                )}
                <div>
                  <p className="font-mono text-[11px] uppercase tracking-[0.18em] text-white/80">
                    Verification Result
                  </p>
                  <h2 className="font-display text-2xl font-semibold">
                    {result.status === 'VALID'
                      ? 'VALID & AUTHENTIC'
                      : result.status === 'REVOKED'
                      ? 'REVOKED CERTIFICATE'
                      : 'INVALID / TAMPERED'}
                  </h2>
                </div>
              </div>

              <span className="rounded-full bg-white/15 px-3.5 py-1 font-mono text-xs font-semibold">
                {result.certificate?.certId ?? queryId}
              </span>
            </div>
          </div>

          <div className="p-6 sm:p-8">
            {result.reason && (
              <div className="mb-5 flex items-start gap-2.5 rounded-2xl bg-[#FDF2F2] p-4 text-xs text-[#9E2B2B]">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{result.reason}</span>
              </div>
            )}

            {result.certificate ? (
              <div className="space-y-5">
                <div className="grid grid-cols-1 gap-4 rounded-2xl border border-[#E8DFD3] bg-[#F7F3ED]/60 p-5 sm:grid-cols-2">
                  <div>
                    <p className="text-xs text-[#756E63]">Student Name</p>
                    <p className="mt-0.5 font-display text-base font-semibold text-[#29251F]">
                      {result.certificate.studentName}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-[#756E63]">Roll Number</p>
                    <p className="mt-0.5 font-mono text-base font-semibold text-[#29251F]">
                      {result.certificate.rollNumber}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-[#756E63]">Certificate Type</p>
                    <p className="mt-0.5 text-sm font-medium text-[#29251F]">
                      {result.certificate.templateType}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-[#756E63]">Course &amp; Session</p>
                    <p className="mt-0.5 text-sm text-[#29251F]">
                      {result.certificate.course} ({result.certificate.session})
                    </p>
                  </div>
                  <div className="sm:col-span-2">
                    <p className="text-xs text-[#756E63]">Issued For</p>
                    <p className="mt-0.5 text-sm text-[#29251F]">{result.certificate.purpose}</p>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 text-xs sm:grid-cols-2">
                  <div className="rounded-2xl border border-[#E8DFD3] bg-white p-4">
                    <p className="text-[#756E63]">Authorized Signatory</p>
                    <p className="mt-1 font-semibold text-[#29251F]">
                      {result.certificate.signerName ?? 'Pending Signature'}
                    </p>
                    <p className="text-[#756E63]">
                      {result.certificate.signerDesignation ?? 'Office of the Registrar'}
                    </p>
                  </div>
                  <div className="rounded-2xl border border-[#E8DFD3] bg-white p-4">
                    <p className="text-[#756E63]">Cryptographic Signature</p>
                    <p className="mt-1 font-mono font-semibold text-[#2C5F4F] break-all">
                      {result.signatureShortHash ?? 'Unsigned / Invalid'}
                    </p>
                    <p className="mt-0.5 font-mono text-[11px] text-[#A79D8F]">
                      {result.certificate.issuedAt
                        ? `Issued ${formatIstDateTime(result.certificate.issuedAt)}`
                        : `Checked ${formatIstDateTime(result.verifiedAt)}`}
                    </p>
                  </div>
                </div>

                {staffUser &&
                  (staffUser.role === 'STAFF' || staffUser.role === 'ADMIN') &&
                  result.certificate.status !== 'REVOKED' && (
                    <form
                      onSubmit={handleRevoke}
                      className="rounded-2xl border border-[#F2D5D5] bg-[#FFFCFC] p-4"
                    >
                      <p className="text-xs font-semibold text-[#9E2B2B]">
                        Staff / Admin Certificate Control
                      </p>
                      <p className="mt-0.5 text-xs text-[#756E63]">
                        Revoke this certificate immediately if issued in error or superseded.
                      </p>
                      <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                        <input
                          type="text"
                          required
                          minLength={3}
                          maxLength={200}
                          placeholder="Reason for revocation (e.g., Incorrect academic session)"
                          value={revokeReason}
                          onChange={(e) => setRevokeReason(e.target.value)}
                          className="min-h-[40px] flex-1 rounded-xl border border-[#F2D5D5] bg-white px-3 py-1.5 text-xs text-[#29251F] focus:border-[#B83737] focus:outline-none"
                        />
                        <button
                          type="submit"
                          disabled={revoking}
                          className="rounded-full bg-[#B83737] px-4 py-2 text-xs font-medium text-white hover:bg-[#9E2B2B] disabled:opacity-60 whitespace-nowrap"
                        >
                          {revoking ? 'Revoking...' : 'Revoke Certificate'}
                        </button>
                      </div>
                    </form>
                  )}
              </div>
            ) : (
              <p className="text-sm text-[#756E63]">
                Double-check the Reference ID printed on the bottom-left corner of the PDF or scan
                the embedded QR code directly.
              </p>
            )}
          </div>
        </section>
      )}
    </Layout>
  );
}
