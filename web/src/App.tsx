import { type ReactNode } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { useSession } from './lib/session';
import { Shell } from './components/Shell';
import { ErrorBoundary } from './components/ErrorPopups';
import { Notice, Spinner } from './components/ui';
import Login from './pages/Login';
import Dashboard from './pages/Dashboard';
import Claims from './pages/Claims';
import ClaimWorkspace from './pages/ClaimWorkspace';
import Queues from './pages/Queues';
import Tasks from './pages/Tasks';
import Automation from './pages/Automation';
import Payments from './pages/Payments';
import Reports from './pages/Reports';
import Members from './pages/Members';
import Compliance from './pages/Compliance';
import Admin from './pages/Admin';
import Portal from './pages/Portal';

function Guard({ children, permission }: { children: ReactNode; permission?: string }) {
  const { user, loading, can } = useSession();
  const location = useLocation();

  if (loading) {
    return (
      <div className="grid min-h-screen place-items-center bg-canvas">
        <Spinner label="Checking your session" />
      </div>
    );
  }
  if (!user) return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  if (permission && !can(permission)) {
    return (
      <Shell>
        <Notice tone="rose">Your role does not have access to this area. Ask Compliance &amp; Security for a role review.</Notice>
      </Shell>
    );
  }
  return <Shell>{children}</Shell>;
}

function Home() {
  const { user } = useSession();
  return user?.role === 'CLIENT' ? <Navigate to="/portal" replace /> : <Dashboard />;
}

export default function App() {
  return (
    <ErrorBoundary>
      <Routes>
      <Route path="/login" element={<Login />} />
      <Route path="/" element={<Guard><Home /></Guard>} />
      <Route path="/claims" element={<Guard><Claims /></Guard>} />
      <Route path="/claims/:id" element={<Guard><ClaimWorkspace /></Guard>} />
      <Route path="/queues" element={<Guard permission="claim:read"><Queues /></Guard>} />
      <Route path="/tasks" element={<Guard permission="claim:read"><Tasks /></Guard>} />
      <Route path="/automation" element={<Guard permission="autopilot:view"><Automation /></Guard>} />
      <Route path="/payments" element={<Guard permission="claim:read"><Payments /></Guard>} />
      <Route path="/reports" element={<Guard permission="report:read"><Reports /></Guard>} />
      <Route path="/members" element={<Guard permission="customer:read"><Members /></Guard>} />
      <Route path="/compliance" element={<Guard permission="audit:read"><Compliance /></Guard>} />
      <Route path="/admin" element={<Guard permission="users:manage"><Admin /></Guard>} />
      <Route path="/portal" element={<Guard permission="customer:self"><Portal /></Guard>} />
      <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </ErrorBoundary>
  );
}
