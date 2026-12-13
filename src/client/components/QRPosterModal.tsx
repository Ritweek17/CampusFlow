import { QRCodeCanvas } from 'qrcode.react';
import { Printer, X } from 'lucide-react';
import type { ServiceWithStats } from '../../worker/lib/types';
import { buildQrUrl } from '../lib/qrUrl';

interface QRPosterModalProps {
  service: ServiceWithStats | null;
  onClose: () => void;
}

export function QRPosterModal({ service, onClose }: QRPosterModalProps) {
  if (!service) return null;

  const joinUrl = buildQrUrl(`/join/${service.id}`);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="qr-poster-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#29251F]/55 p-4 overflow-y-auto backdrop-blur-xs"
    >
      <div className="relative w-full max-w-xl rounded-3xl border border-[#E8DFD3] bg-[#F7F3ED] p-5 sm:p-6 shadow-2xl">
        <div className="no-print mb-4 flex items-center justify-between gap-4">
          <div>
            <h2 id="qr-poster-title" className="font-display text-lg font-semibold text-[#29251F]">
              Printable Desk QR Poster
            </h2>
            <p className="text-xs text-[#756E63]">
              High-contrast QR formatted for instant phone camera scanning.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 rounded-full bg-[#29251F] px-4 py-2 text-xs font-medium text-white hover:bg-[#A5543D] transition-colors whitespace-nowrap"
            >
              <Printer className="h-3.5 w-3.5" />
              Print / Save PDF
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close modal"
              className="rounded-full border border-[#E8DFD3] bg-white p-2 text-[#29251F] hover:bg-[#F1EBE2]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="print-only-poster flex flex-col items-center justify-between rounded-2xl border-2 border-[#29251F] bg-white p-8 text-center">
          <div className="w-full border-b border-[#E8DFD3] pb-5">
            <p className="font-mono text-xs font-semibold uppercase tracking-[0.2em] text-[#A5543D]">
              CampusFlow · Digital Queue Desk
            </p>
            <h3 className="mt-2 font-display text-3xl font-semibold tracking-tight text-[#29251F]">
              {service.name}
            </h3>
            <p className="mt-1.5 font-mono text-xs text-[#756E63]">
              TOKEN SERIES: {service.codePrefix}-001 · HOURS: {service.openingHours}
            </p>
          </div>

          <div className="my-6 flex flex-col items-center">
            <div className="rounded-2xl border-2 border-[#29251F] bg-white p-3 leading-none">
              <QRCodeCanvas
                value={joinUrl}
                size={260}
                level="M"
                marginSize={4}
                boostLevel={false}
                fgColor="#000000"
                bgColor="#FFFEFC"
                className="block [image-rendering:pixelated]"
              />
            </div>
            <p className="mt-4 text-sm font-semibold text-[#29251F]">
              Scan with your phone camera to join this queue
            </p>
            <p className="mt-1 max-w-sm break-all font-mono text-[11px] text-[#756E63]">
              {joinUrl}
            </p>
          </div>

          <div className="grid w-full grid-cols-3 gap-3 border-t border-[#E8DFD3] pt-5 text-left text-xs text-[#756E63]">
            <div>
              <p className="font-mono font-semibold text-[#A5543D]">01. SCAN</p>
              <p className="mt-0.5">Open the link directly—no app install or login needed.</p>
            </div>
            <div>
              <p className="font-mono font-semibold text-[#A5543D]">02. TRACK</p>
              <p className="mt-0.5">Watch your live position & wait time from anywhere.</p>
            </div>
            <div>
              <p className="font-mono font-semibold text-[#A5543D]">03. ARRIVE</p>
              <p className="mt-0.5">Step up to the counter when your token chimes.</p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
