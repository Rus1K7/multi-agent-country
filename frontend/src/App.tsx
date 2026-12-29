import { lazy, Suspense } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { Layout } from './components/Layout';
import { SeatShell } from './pages/SeatShell';
import { AppProvider } from './state/AppContext';

const OverviewPage = lazy(() => import('./pages/OverviewPage'));
const BudgetPage = lazy(() => import('./pages/BudgetPage'));
const ObligationsPage = lazy(() => import('./pages/ObligationsPage'));
const ApplicationsPage = lazy(() => import('./pages/ApplicationsPage'));
const ResultPage = lazy(() => import('./pages/ResultPage'));
const HistoryPage = lazy(() => import('./pages/HistoryPage'));
const ChecksPage = lazy(() => import('./pages/ChecksPage'));
const CountryPage = lazy(() => import('./pages/CountryPage'));
const ExchangePage = lazy(() => import('./pages/ExchangePage'));
const IndicatorsPage = lazy(() => import('./pages/IndicatorsPage'));
const KnowledgePage = lazy(() => import('./pages/KnowledgePage'));
const ProtocolPage = lazy(() => import('./pages/ProtocolPage'));

export default function App() {
  return (
    <Suspense
      fallback={
        <div className="ng-loading" role="status">
          Открываем раздел…
        </div>
      }
    >
      <Routes>
        {/* Отдельно от рабочего места Минфина: чужое ведомство не загружает его данные. */}
        <Route element={<SeatShell />}>
          <Route index element={<Navigate to="/exchange" replace />} />
          <Route path="state" element={<CountryPage />} />
          <Route path="exchange" element={<ExchangePage />} />
          <Route path="knowledge" element={<KnowledgePage />} />
          <Route path="protocol" element={<ProtocolPage />} />
          <Route path="indicators" element={<IndicatorsPage />} />
        </Route>
        <Route
          element={
            <AppProvider>
              <Layout />
            </AppProvider>
          }
        >
          <Route path="overview" element={<OverviewPage />} />
          <Route path="budget" element={<BudgetPage />} />
          <Route path="obligations" element={<ObligationsPage />} />
          <Route path="applications" element={<ApplicationsPage />} />
          <Route path="result" element={<ResultPage />} />
          <Route path="history" element={<HistoryPage />} />
          <Route path="checks" element={<ChecksPage />} />
          <Route path="*" element={<Navigate to="/exchange" replace />} />
        </Route>
      </Routes>
    </Suspense>
  );
}
