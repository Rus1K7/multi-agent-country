import { Navigate, Route, Routes } from 'react-router-dom';
import { Layout } from './components/Layout';
import OverviewPage from './pages/OverviewPage';
import BudgetPage from './pages/BudgetPage';
import ObligationsPage from './pages/ObligationsPage';
import ApplicationsPage from './pages/ApplicationsPage';
import ResultPage from './pages/ResultPage';
import HistoryPage from './pages/HistoryPage';
import ChecksPage from './pages/ChecksPage';
import ExchangePage from './pages/ExchangePage';
import { AppProvider } from './state/AppContext';

export default function App() {
  return (
    <Routes>
      {/* Отдельно от рабочего места Минфина: чужое ведомство не загружает его данные. */}
      <Route path="exchange" element={<ExchangePage />} />
      <Route
        element={
          <AppProvider>
            <Layout />
          </AppProvider>
        }
      >
        <Route index element={<Navigate to="/overview" replace />} />
        <Route path="overview" element={<OverviewPage />} />
        <Route path="budget" element={<BudgetPage />} />
        <Route path="obligations" element={<ObligationsPage />} />
        <Route path="applications" element={<ApplicationsPage />} />
        <Route path="result" element={<ResultPage />} />
        <Route path="history" element={<HistoryPage />} />
        <Route path="checks" element={<ChecksPage />} />
        <Route path="*" element={<Navigate to="/overview" replace />} />
      </Route>
    </Routes>
  );
}
