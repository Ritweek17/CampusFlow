import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { ToastProvider } from './client/components/Toast';
import { Home } from './client/pages/Home';
import { JoinQueue } from './client/pages/JoinQueue';
import { ScanHub } from './client/pages/ScanHub';
import { StaffDesk } from './client/pages/StaffDesk';
import { DisplayBoard } from './client/pages/DisplayBoard';
import { AdminDashboard } from './client/pages/AdminDashboard';

export default function App() {
  return (
    <ToastProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/scan" element={<ScanHub />} />
          <Route path="/join/:serviceId" element={<JoinQueue />} />
          <Route path="/join" element={<Navigate to="/scan" replace />} />
          <Route path="/staff" element={<StaffDesk />} />
          <Route path="/display" element={<DisplayBoard />} />
          <Route path="/admin" element={<AdminDashboard />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
    </ToastProvider>
  );
}
