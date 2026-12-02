import { Navigate, Route, Routes } from 'react-router-dom';
import { Layout, type NavItem } from './components/Layout';
import { Admin } from './pages/Admin';
import { Dashboard } from './pages/Dashboard';
import { Plan } from './pages/Plan';
import { Settings } from './pages/Settings';
import { SyncIssues } from './pages/SyncIssues';
import { VarianceReport } from './pages/VarianceReport';

const NAV: NavItem[] = [
  { to: '/', label: 'Overview' },
  { to: '/plan', label: 'Plan' },
  { to: '/variance', label: 'Variance' },
  { to: '/admin', label: 'Versions & actuals' },
  { to: '/sync', label: 'Sync' },
  { to: '/settings', label: 'Settings' },
];

export function App() {
  return (
    <Layout title="Budgetline" nav={NAV}>
      <Routes>
        <Route path="/" element={<Dashboard />} />
        <Route path="/plan" element={<Plan />} />
        <Route path="/variance" element={<VarianceReport />} />
        <Route path="/admin" element={<Admin />} />
        <Route path="/sync" element={<SyncIssues />} />
        <Route path="/settings" element={<Settings />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Layout>
  );
}
