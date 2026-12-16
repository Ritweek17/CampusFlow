import { lazy, Suspense } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { ToastProvider } from './client/components/Toast';

const Home = lazy(() => import('./client/pages/Home').then((m) => ({ default: m.Home })));
const JoinQueue = lazy(() =>
  import('./client/pages/JoinQueue').then((m) => ({ default: m.JoinQueue }))
);
const ScanHub = lazy(() => import('./client/pages/ScanHub').then((m) => ({ default: m.ScanHub })));
const StaffDesk = lazy(() =>
  import('./client/pages/StaffDesk').then((m) => ({ default: m.StaffDesk }))
);
const DisplayBoard = lazy(() =>
  import('./client/pages/DisplayBoard').then((m) => ({ default: m.DisplayBoard }))
);
const AdminDashboard = lazy(() =>
  import('./client/pages/AdminDashboard').then((m) => ({ default: m.AdminDashboard }))
);
const LaunchReel = lazy(() =>
  import('./client/pages/LaunchReel').then((m) => ({ default: m.LaunchReel }))
);
const DocsStudio = lazy(() =>
  import('./client/pages/DocsStudio').then((m) => ({ default: m.DocsStudio }))
);
const VerifyDoc = lazy(() =>
  import('./client/pages/VerifyDoc').then((m) => ({ default: m.VerifyDoc }))
);

function RouteFallback() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-[#F7F3ED] p-6">
      <div className="h-7 w-7 animate-spin rounded-full border-2 border-[#E8DFD3] border-t-[#29251F]" />
    </div>
  );
}

export default function App() {
  return (
    <ToastProvider>
      <BrowserRouter>
        <Suspense fallback={<RouteFallback />}>
          <Routes>
            <Route path="/" element={<Home />} />
            <Route path="/scan" element={<ScanHub />} />
            <Route path="/join/:serviceId" element={<JoinQueue />} />
            <Route path="/join" element={<Navigate to="/scan" replace />} />
            <Route path="/docs" element={<DocsStudio />} />
            <Route path="/verify" element={<VerifyDoc />} />
            <Route path="/verify/:certId" element={<VerifyDoc />} />
            <Route path="/staff" element={<StaffDesk />} />
            <Route path="/display" element={<DisplayBoard />} />
            <Route path="/admin" element={<AdminDashboard />} />
            <Route path="/reel" element={<LaunchReel />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Suspense>
      </BrowserRouter>
    </ToastProvider>
  );
}
