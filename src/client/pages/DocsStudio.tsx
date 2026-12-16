import React, { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { QRCodeCanvas } from 'qrcode.react';
import {
  ArrowRight,
  CheckCircle2,
  Clock,
  FileCheck2,
  Printer,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import type { DocumentRecord, DocumentTemplateType } from '../../worker/lib/types';
import { api } from '../lib/api';
import { formatIstDateTime } from '../lib/format';
import { Layout } from '../components/Layout';
import { useToast } from '../components/Toast';

const TEMPLATES: Array<{
  id: DocumentTemplateType;
  label: string;
  title: string;
  defaultPurpose: string;
}> = [
  {
    id: 'BONAFIDE',
    label: 'Bonafide',
    title: 'BONAFIDE STUDENT CERTIFICATE',
    defaultPurpose: 'Education Loan Renewal & Passport Verification',
  },
  {
    id: 'NOC',
    label: 'NOC',
    title: 'NO OBJECTION CERTIFICATE (INTERNSHIP / TRAINING)',
    defaultPurpose: 'Summer Industrial Internship Program (May – July)',
  },
  {
    id: 'CHARACTER',
    label: 'Character',
    title: 'CHARACTER & CONDUCT CERTIFICATE',
    defaultPurpose: 'Higher Studies & Fellowship Application',
  },
];

function templateFromQuery(raw: string | null): DocumentTemplateType {
  const upper = (raw ?? '').trim().toUpperCase();
  if (upper === 'NOC') return 'NOC';
  if (upper === 'CHARACTER' || upper === 'CHR') return 'CHARACTER';
  return 'BONAFIDE';
}

export function DocsStudio() {
  const [searchParams, setSearchParams] = useSearchParams();
  const { pushToast } = useToast();

  const [templateType, setTemplateType] = useState<DocumentTemplateType>(() =>
    templateFromQuery(searchParams.get('template'))
  );
  const [studentName, setStudentName] = useState('Aarav Sharma');
  const [guardianName, setGuardianName] = useState('Rajesh Sharma');
  const [rollNumber, setRollNumber] = useState('CS23B014');
  const [course, setCourse] = useState('B.Tech Computer Science & Engineering');
  const [semester, setSemester] = useState('6th Semester');
  const [session, setSession] = useState('2025–2026');
  const [purpose, setPurpose] = useState('Education Loan Renewal & Passport Verification');
  const [instantDemoSign, setInstantDemoSign] = useState(true);

  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [issuedDoc, setIssuedDoc] = useState<DocumentRecord | null>(null);

  useEffect(() => {
    const paramTemplate = searchParams.get('template');
    if (paramTemplate) {
      const next = templateFromQuery(paramTemplate);
      setTemplateType(next);
    }
  }, [searchParams]);

  const activeTemplate = useMemo(
    () => TEMPLATES.find((t) => t.id === templateType) ?? TEMPLATES[0],
    [templateType]
  );

  const handleTemplateSelect = (next: DocumentTemplateType) => {
    setTemplateType(next);
    setIssuedDoc(null);
    setFormError(null);
    const matched = TEMPLATES.find((t) => t.id === next);
    if (matched) {
      setPurpose(matched.defaultPurpose);
    }
    setSearchParams({ template: next.toLowerCase() }, { replace: true });
  };

  const handleLoadSample = () => {
    setStudentName('Priya Menon');
    setGuardianName('Suresh Menon');
    setRollNumber('EC23B042');
    setCourse('B.Tech Electronics & Communication');
    setSemester('6th Semester');
    setSession('2025–2026');
    setPurpose(activeTemplate.defaultPurpose);
    setIssuedDoc(null);
    setFormError(null);
  };

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setSubmitting(true);
    try {
      const { certificate } = await api.generateDoc({
        templateType,
        studentName: studentName.trim(),
        guardianName: guardianName.trim(),
        rollNumber: rollNumber.trim().toUpperCase(),
        course: course.trim(),
        semester: semester.trim(),
        session: session.trim(),
        purpose: purpose.trim(),
        instantDemoSign,
      });
      setIssuedDoc(certificate);
      if (certificate.status === 'SIGNED') {
        pushToast(
          `Certificate ${certificate.certId} Signed`,
          'Cryptographically signed with HMAC-SHA256. Ready for PDF export or QR verification.',
          'success'
        );
      } else {
        pushToast(
          `Request ${certificate.certId} Queued`,
          'Submitted to Staff Desk → Doc Approvals for official registrar signature.',
          'warning'
        );
      }
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to generate certificate.');
    } finally {
      setSubmitting(false);
    }
  };

  const previewCertId =
    issuedDoc?.certId ??
    `CF-${templateType === 'BONAFIDE' ? 'BON' : templateType === 'NOC' ? 'NOC' : 'CHR'}-2026-PREVIEW`;

  const verifyUrl = `${window.location.origin}/verify/${encodeURIComponent(
    issuedDoc?.certId ?? 'CF-BON-2026-0001'
  )}`;

  const displayName = (issuedDoc?.studentName || studentName || 'Student Name').trim();
  const displayGuardian = (issuedDoc?.guardianName || guardianName || 'Guardian Name').trim();
  const displayRoll = (issuedDoc?.rollNumber || rollNumber || 'ROLL-NO').trim().toUpperCase();
  const displayCourse = (issuedDoc?.course || course || 'Degree Program').trim();
  const displaySem = (issuedDoc?.semester || semester || 'Semester').trim();
  const displaySession = (issuedDoc?.session || session || '2025–2026').trim();
  const displayPurpose = (issuedDoc?.purpose || purpose || 'Academic Purpose').trim();

  const issueDateLabel = issuedDoc?.issuedAt
    ? formatIstDateTime(issuedDoc.issuedAt)
    : formatIstDateTime(new Date().toISOString());

  const isSigned = issuedDoc?.status === 'SIGNED';
  const isRevoked = issuedDoc?.status === 'REVOKED';

  return (
    <Layout maxWidthClass="max-w-6xl">
      {/* Page Header */}
      <section className="no-print flex flex-col gap-4 border-b border-[#E8DFD3] pb-6 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="inline-flex items-center gap-2 text-xs text-[#756E63]">
            <ShieldCheck className="h-3.5 w-3.5 text-[#2C5F4F]" />
            <span>Zero-Queue Certificate Studio</span>
            <span aria-hidden="true" className="text-[#DED4C7]">
              ·
            </span>
            <span>HMAC-SHA256 Signed PDF & QR Verification</span>
          </p>
          <h1 className="mt-2 font-display text-3xl font-semibold tracking-tight text-[#29251F] sm:text-4xl">
            Instant Digital Documents
          </h1>
          <p className="mt-1.5 text-sm text-[#756E63]">
            Skip the counter queue for standard Bonafide, NOC, and Character certificates with
            tamper-evident QR verification.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link
            to="/verify/CF-BON-2026-0001"
            className="inline-flex items-center gap-1.5 rounded-full border border-[#E8DFD3] bg-white px-4 py-2 text-xs font-medium text-[#29251F] hover:border-[#29251F] transition-colors whitespace-nowrap"
          >
            <FileCheck2 className="h-3.5 w-3.5 text-[#2C5F4F]" />
            Verify Certificate
          </Link>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 rounded-full bg-[#29251F] px-4 py-2 text-xs font-medium text-white hover:bg-[#A5543D] transition-colors whitespace-nowrap"
          >
            <Printer className="h-3.5 w-3.5" />
            Print / Save Official PDF
          </button>
        </div>
      </section>

      <div className="mt-7 grid grid-cols-1 gap-7 lg:grid-cols-12 lg:items-start">
        {/* Left: Generator Form */}
        <section className="no-print cf-card rounded-3xl p-6 lg:col-span-5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-display text-lg font-semibold text-[#29251F]">
              Certificate Details
            </h2>
            <button
              type="button"
              onClick={handleLoadSample}
              className="text-xs font-medium text-[#A5543D] hover:underline"
            >
              Load Sample
            </button>
          </div>

          {/* Template Tabs */}
          <div
            role="tablist"
            aria-label="Document template type"
            className="mt-4 grid grid-cols-3 gap-1.5 rounded-2xl border border-[#E8DFD3] bg-[#F7F3ED] p-1"
          >
            {TEMPLATES.map((tpl) => {
              const active = tpl.id === templateType;
              return (
                <button
                  key={tpl.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => handleTemplateSelect(tpl.id)}
                  className={`rounded-xl px-3 py-2 text-xs font-medium transition-colors ${
                    active
                      ? 'bg-[#29251F] text-white'
                      : 'text-[#756E63] hover:text-[#29251F]'
                  }`}
                >
                  {tpl.label}
                </button>
              );
            })}
          </div>

          <form onSubmit={handleGenerate} className="mt-5 space-y-3.5">
            <div>
              <label htmlFor="doc-student-name" className="block text-xs font-medium text-[#29251F]">
                Student Full Name <span className="text-[#B83737]">*</span>
              </label>
              <input
                id="doc-student-name"
                type="text"
                required
                minLength={2}
                maxLength={80}
                value={studentName}
                onChange={(e) => setStudentName(e.target.value)}
                className="mt-1 block min-h-[42px] w-full rounded-xl border border-[#E8DFD3] bg-[#F7F3ED] px-3.5 py-2 text-sm text-[#29251F] focus:border-[#29251F] focus:bg-white focus:outline-none"
              />
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="doc-guardian-name"
                  className="block text-xs font-medium text-[#29251F]"
                >
                  Father / Guardian Name <span className="text-[#B83737]">*</span>
                </label>
                <input
                  id="doc-guardian-name"
                  type="text"
                  required
                  minLength={2}
                  maxLength={80}
                  value={guardianName}
                  onChange={(e) => setGuardianName(e.target.value)}
                  className="mt-1 block min-h-[42px] w-full rounded-xl border border-[#E8DFD3] bg-[#F7F3ED] px-3.5 py-2 text-sm text-[#29251F] focus:border-[#29251F] focus:bg-white focus:outline-none"
                />
              </div>

              <div>
                <label htmlFor="doc-roll" className="block text-xs font-medium text-[#29251F]">
                  Roll Number <span className="text-[#B83737]">*</span>
                </label>
                <input
                  id="doc-roll"
                  type="text"
                  required
                  minLength={3}
                  maxLength={32}
                  value={rollNumber}
                  onChange={(e) => setRollNumber(e.target.value.toUpperCase())}
                  className="mt-1 block min-h-[42px] w-full rounded-xl border border-[#E8DFD3] bg-[#F7F3ED] px-3.5 py-2 font-mono text-sm text-[#29251F] focus:border-[#29251F] focus:bg-white focus:outline-none"
                />
              </div>
            </div>

            <div>
              <label htmlFor="doc-course" className="block text-xs font-medium text-[#29251F]">
                Course & Department <span className="text-[#B83737]">*</span>
              </label>
              <input
                id="doc-course"
                type="text"
                required
                minLength={2}
                maxLength={80}
                value={course}
                onChange={(e) => setCourse(e.target.value)}
                className="mt-1 block min-h-[42px] w-full rounded-xl border border-[#E8DFD3] bg-[#F7F3ED] px-3.5 py-2 text-sm text-[#29251F] focus:border-[#29251F] focus:bg-white focus:outline-none"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="doc-sem" className="block text-xs font-medium text-[#29251F]">
                  Semester / Year <span className="text-[#B83737]">*</span>
                </label>
                <input
                  id="doc-sem"
                  type="text"
                  required
                  minLength={1}
                  maxLength={32}
                  value={semester}
                  onChange={(e) => setSemester(e.target.value)}
                  className="mt-1 block min-h-[42px] w-full rounded-xl border border-[#E8DFD3] bg-[#F7F3ED] px-3.5 py-2 text-sm text-[#29251F] focus:border-[#29251F] focus:bg-white focus:outline-none"
                />
              </div>

              <div>
                <label htmlFor="doc-session" className="block text-xs font-medium text-[#29251F]">
                  Academic Session <span className="text-[#B83737]">*</span>
                </label>
                <input
                  id="doc-session"
                  type="text"
                  required
                  minLength={4}
                  maxLength={32}
                  value={session}
                  onChange={(e) => setSession(e.target.value)}
                  className="mt-1 block min-h-[42px] w-full rounded-xl border border-[#E8DFD3] bg-[#F7F3ED] px-3.5 py-2 font-mono text-sm text-[#29251F] focus:border-[#29251F] focus:bg-white focus:outline-none"
                />
              </div>
            </div>

            <div>
              <label htmlFor="doc-purpose" className="block text-xs font-medium text-[#29251F]">
                Purpose of Issue <span className="text-[#B83737]">*</span>
              </label>
              <textarea
                id="doc-purpose"
                rows={2}
                required
                minLength={4}
                maxLength={200}
                value={purpose}
                onChange={(e) => setPurpose(e.target.value)}
                className="mt-1 block w-full rounded-xl border border-[#E8DFD3] bg-[#F7F3ED] px-3.5 py-2 text-sm text-[#29251F] focus:border-[#29251F] focus:bg-white focus:outline-none"
              />
            </div>

            {/* Demo Sandbox Instant Sign Toggle */}
            <label className="flex items-start gap-2.5 rounded-2xl border border-[#E8DFD3] bg-[#F7F3ED] p-3 text-xs cursor-pointer">
              <input
                type="checkbox"
                checked={instantDemoSign}
                onChange={(e) => setInstantDemoSign(e.target.checked)}
                className="mt-0.5 h-4 w-4 rounded border-[#DED4C7] accent-[#2C5F4F]"
              />
              <span>
                <span className="font-semibold text-[#29251F]">
                  Instant Demo Sign (Sandbox)
                </span>
                <span className="mt-0.5 block text-[#756E63]">
                  Uncheck to route this certificate into Staff Desk → Doc Approvals for manual
                  approval.
                </span>
              </span>
            </label>

            {formError && (
              <div className="rounded-xl bg-[#FDF2F2] px-3.5 py-2.5 text-xs font-medium text-[#9E2B2B]">
                {formError}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-full bg-[#A5543D] px-5 py-2.5 text-sm font-medium text-white hover:bg-[#85402F] disabled:opacity-60 transition-colors"
            >
              <Sparkles className="h-4 w-4" />
              {submitting
                ? 'Issuing Document...'
                : instantDemoSign
                ? 'Issue Cryptographically Signed PDF'
                : 'Submit for Staff Sign-Off'}
            </button>
          </form>

          {issuedDoc && (
            <div
              className={`mt-5 rounded-2xl border p-4 text-xs ${
                isSigned
                  ? 'border-[#C9DBD3] bg-[#EDF5F1] text-[#2C5F4F]'
                  : 'border-[#EBD9B7] bg-[#FAF4E8] text-[#8C5A14]'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 font-semibold">
                  {isSigned ? (
                    <CheckCircle2 className="h-4 w-4" />
                  ) : (
                    <Clock className="h-4 w-4" />
                  )}
                  {isSigned
                    ? `Signed · ${issuedDoc.certId}`
                    : `Pending Approval · ${issuedDoc.certId}`}
                </span>
                <Link
                  to={`/verify/${encodeURIComponent(issuedDoc.certId)}`}
                  className="inline-flex items-center gap-1 font-semibold underline underline-offset-2"
                >
                  Verify
                  <ArrowRight className="h-3 w-3" />
                </Link>
              </div>
              <p className="mt-1 opacity-90">
                {isSigned
                  ? 'QR verification is active. Click Print / Save Official PDF to export A4.'
                  : 'Open Staff Desk → Doc Approvals to approve and digitally sign this request.'}
              </p>
            </div>
          )}
        </section>

        {/* Right: Live A4 Certificate Preview (Prints cleanly as standalone document) */}
        <section className="lg:col-span-7">
          <div className="no-print mb-3 flex items-center justify-between gap-2 text-xs text-[#756E63]">
            <span>Live A4 Official Certificate Preview</span>
            <span className="font-mono font-semibold text-[#29251F]">{previewCertId}</span>
          </div>

          <article className="print-only-document cf-card relative overflow-hidden rounded-3xl bg-[#FFFEFC] p-7 sm:p-10">
            {/* Subtle Draft / Pending Watermark */}
            {!isSigned && (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 flex items-center justify-center opacity-[0.06]"
              >
                <span className="-rotate-24 font-display text-4xl font-bold tracking-[0.2em] text-[#A66E1B] sm:text-5xl">
                  {issuedDoc ? 'PENDING SIGNATURE' : 'DRAFT PREVIEW'}
                </span>
              </div>
            )}

            {isRevoked && (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 flex items-center justify-center opacity-15"
              >
                <span className="-rotate-24 font-display text-5xl font-bold tracking-[0.22em] text-[#B83737]">
                  REVOKED
                </span>
              </div>
            )}

            {/* Letterhead */}
            <header className="relative flex flex-col items-center border-b-2 border-[#29251F] pb-5 text-center sm:flex-row sm:items-center sm:justify-between sm:text-left">
              <div className="flex items-center gap-3.5">
                <svg
                  viewBox="0 0 48 48"
                  className="h-12 w-12 shrink-0"
                  aria-hidden="true"
                >
                  <circle cx="24" cy="24" r="22" fill="#29251F" />
                  <circle cx="24" cy="24" r="18" fill="none" stroke="#E8DFD3" strokeWidth="1.2" />
                  <path
                    d="M24 11 L34 17 V24 C34 30.5 29.6 35.4 24 37.5 C18.4 35.4 14 30.5 14 24 V17 Z"
                    fill="#A5543D"
                  />
                  <circle cx="24" cy="23" r="4" fill="#FFFEFC" />
                </svg>
                <div>
                  <p className="font-display text-base font-bold tracking-tight text-[#29251F] sm:text-lg">
                    INSTITUTE OF TECHNOLOGY &amp; CAMPUS ADMINISTRATION
                  </p>
                  <p className="font-mono text-[11px] tracking-wider text-[#756E63]">
                    OFFICE OF THE REGISTRAR · ACADEMIC RECORDS DIVISION
                  </p>
                </div>
              </div>

              <div className="mt-3 sm:mt-0 sm:text-right">
                <span
                  className={`inline-flex items-center rounded-full px-3 py-1 font-mono text-[10px] font-semibold uppercase tracking-wider ${
                    isSigned
                      ? 'bg-[#EDF5F1] text-[#2C5F4F]'
                      : isRevoked
                      ? 'bg-[#FDF2F2] text-[#B83737]'
                      : 'bg-[#FAF4E8] text-[#A66E1B]'
                  }`}
                >
                  {isSigned
                    ? 'Verified Digital Issue'
                    : isRevoked
                    ? 'Revoked'
                    : issuedDoc
                    ? 'Pending Staff Sign-Off'
                    : 'Live Studio Preview'}
                </span>
              </div>
            </header>

            {/* Reference & Date Strip */}
            <div className="mt-5 flex flex-wrap items-center justify-between gap-2 text-xs text-[#756E63]">
              <p>
                Ref No:{' '}
                <span className="font-mono font-semibold text-[#29251F]">{previewCertId}</span>
              </p>
              <p>
                Issued (IST):{' '}
                <span className="font-mono font-medium text-[#29251F]">{issueDateLabel}</span>
              </p>
            </div>

            {/* Title */}
            <div className="mt-7 text-center">
              <p className="font-mono text-[10px] uppercase tracking-[0.24em] text-[#756E63]">
                To Whomsoever It May Concern
              </p>
              <h2 className="mt-2 font-display text-xl font-bold tracking-tight text-[#29251F] underline decoration-[#A5543D] decoration-2 underline-offset-8 sm:text-2xl">
                {activeTemplate.title}
              </h2>
            </div>

            {/* Certificate Body */}
            <div className="mt-8 space-y-4 text-[14.5px] leading-relaxed text-[#29251F]">
              {templateType === 'BONAFIDE' && (
                <p>
                  This is to certify that <strong>{displayName}</strong>, son/daughter of{' '}
                  <strong>{displayGuardian}</strong>, bearing Roll Number{' '}
                  <strong className="font-mono">{displayRoll}</strong>, is a bonafide full-time
                  student of this institution currently enrolled in{' '}
                  <strong>{displayCourse}</strong> (<strong>{displaySem}</strong>) for the
                  academic session <strong className="font-mono">{displaySession}</strong>.
                </p>
              )}

              {templateType === 'NOC' && (
                <p>
                  This is to certify that the Office of the Registrar has{' '}
                  <strong>No Objection</strong> to <strong>{displayName}</strong> (Son/Daughter of{' '}
                  <strong>{displayGuardian}</strong>, Roll No.{' '}
                  <strong className="font-mono">{displayRoll}</strong>), a regular student of{' '}
                  <strong>{displayCourse}</strong> (<strong>{displaySem}</strong>, Session{' '}
                  <strong className="font-mono">{displaySession}</strong>), participating in the
                  stated academic/industrial activity subject to standard attendance guidelines.
                </p>
              )}

              {templateType === 'CHARACTER' && (
                <p>
                  This is to certify that <strong>{displayName}</strong>, son/daughter of{' '}
                  <strong>{displayGuardian}</strong>, bearing Roll Number{' '}
                  <strong className="font-mono">{displayRoll}</strong>, has been a student of{' '}
                  <strong>{displayCourse}</strong> (<strong>{displaySem}</strong>, Session{' '}
                  <strong className="font-mono">{displaySession}</strong>). During their tenure on
                  campus, their conduct, discipline, and moral character have been{' '}
                  <strong>Satisfactory and Exemplary</strong>.
                </p>
              )}

              <p>
                This digital certificate is issued upon the student&apos;s request strictly for{' '}
                <strong>{displayPurpose}</strong>.
              </p>
            </div>

            {/* Summary Metadata Grid */}
            <div className="mt-7 grid grid-cols-2 gap-3 rounded-2xl border border-[#E8DFD3] bg-[#F7F3ED]/60 p-4 text-xs sm:grid-cols-3">
              <div>
                <p className="text-[#756E63]">Roll Number</p>
                <p className="mt-0.5 font-mono font-semibold text-[#29251F]">{displayRoll}</p>
              </div>
              <div>
                <p className="text-[#756E63]">Academic Session</p>
                <p className="mt-0.5 font-mono font-semibold text-[#29251F]">{displaySession}</p>
              </div>
              <div className="col-span-2 sm:col-span-1">
                <p className="text-[#756E63]">Verification Status</p>
                <p
                  className={`mt-0.5 font-semibold ${
                    isSigned ? 'text-[#2C5F4F]' : 'text-[#A66E1B]'
                  }`}
                >
                  {isSigned ? 'HMAC-SHA256 Signed' : 'Awaiting Signature'}
                </p>
              </div>
            </div>

            {/* Footer: QR Verification + Official Registrar Seal */}
            <footer className="mt-9 flex flex-col justify-between gap-6 border-t border-[#E8DFD3] pt-6 sm:flex-row sm:items-end">
              <div className="flex items-center gap-3.5">
                <div className="rounded-xl border border-[#E8DFD3] bg-white p-2">
                  <QRCodeCanvas
                    value={verifyUrl}
                    size={76}
                    bgColor="#FFFFFF"
                    fgColor="#29251F"
                    level="M"
                  />
                </div>
                <div className="min-w-0 text-[11px] leading-snug text-[#756E63]">
                  <p className="font-semibold text-[#29251F]">Scan QR to Verify Authenticity</p>
                  <p className="mt-0.5 font-mono text-[10px] text-[#2C5F4F] break-all">
                    {issuedDoc?.signatureShortHash ?? 'HMAC-SHA256 signature generated on approval'}
                  </p>
                  <p className="mt-0.5 font-mono text-[10px] text-[#A79D8F]">
                    /verify/{issuedDoc?.certId ?? 'CF-BON-2026-0001'}
                  </p>
                </div>
              </div>

              <div className="flex items-end gap-4 self-end">
                {isSigned && (
                  <svg
                    viewBox="0 0 96 96"
                    className="h-20 w-20 shrink-0 text-[#2C5F4F]"
                    aria-label="Official Registrar Digital Seal"
                  >
                    <circle
                      cx="48"
                      cy="48"
                      r="43"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeDasharray="4 2"
                    />
                    <circle
                      cx="48"
                      cy="48"
                      r="34"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.2"
                    />
                    <text
                      x="48"
                      y="38"
                      textAnchor="middle"
                      fontSize="8"
                      fontWeight="700"
                      fill="currentColor"
                      letterSpacing="1.2"
                    >
                      CAMPUSFLOW
                    </text>
                    <text
                      x="48"
                      y="52"
                      textAnchor="middle"
                      fontSize="10"
                      fontWeight="800"
                      fill="currentColor"
                    >
                      VERIFIED
                    </text>
                    <text
                      x="48"
                      y="64"
                      textAnchor="middle"
                      fontSize="7"
                      fontWeight="600"
                      fill="currentColor"
                      letterSpacing="1"
                    >
                      REGISTRAR
                    </text>
                  </svg>
                )}

                <div className="text-right">
                  {isSigned ? (
                    <>
                      <svg
                        viewBox="0 0 140 34"
                        className="ml-auto h-8 w-32 text-[#29251F]"
                        aria-hidden="true"
                      >
                        <path
                          d="M6 25 C18 8, 28 30, 40 16 C52 5, 58 26, 74 17 C88 10, 102 25, 132 14"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="1.8"
                          strokeLinecap="round"
                        />
                      </svg>
                      <p className="font-display text-xs font-semibold text-[#29251F]">
                        {issuedDoc?.signerName ?? 'Dr. Meera Deshmukh'}
                      </p>
                      <p className="font-mono text-[10px] text-[#756E63]">
                        {issuedDoc?.signerDesignation ?? 'Registrar'} · Digital Signatory
                      </p>
                    </>
                  ) : (
                    <div className="border-t border-dashed border-[#A79D8F] pt-2">
                      <p className="font-mono text-[11px] font-semibold text-[#A66E1B]">
                        Pending Registrar Sign-Off
                      </p>
                      <p className="text-[10px] text-[#756E63]">Authorized Signatory</p>
                    </div>
                  )}
                </div>
              </div>
            </footer>
          </article>
        </section>
      </div>
    </Layout>
  );
}
