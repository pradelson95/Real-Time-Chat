import { Navigate, Route, Routes } from "react-router-dom";
import AdminPage from "../pages/AdminPage";
import AgentPage from "../pages/AgentPage";
import ConversationPage from "../pages/ConversationPage";
import HistoryPage from "../pages/HistoryPage";
import RequesterPage from "../pages/RequesterPage";
import AdminSettingsPage from "../pages/AdminSettingsPage";
import MetricsPage from "../pages/MetricsPage";
import AppShell from "../layouts/AppShell";
import SurveysPage from "../pages/SurveysPage";
import AuditPage from "../pages/AuditPage";
import ReportPage from "../pages/ReportPage";
import InboxPage from "../pages/InboxPage";
import type { AgentUser } from "../types";
import { routes } from "./paths";

interface AppRoutesProps {
  user: AgentUser | null;
  onLogin: () => void;
  onLogout: () => void;
}

export default function AppRoutes({ user, onLogin, onLogout }: AppRoutesProps) {
  return <Routes>
    <Route element={<AppShell user={user} onLogin={onLogin} onLogout={onLogout} />}>
      <Route path={routes.home} element={user ? <Navigate to={user.role === "admin" ? routes.admin : routes.workspace} replace /> : <RequesterPage onLogin={onLogin} />} />
      <Route path={routes.workspace} element={user?.role === "agent" ? <AgentPage /> : <Navigate to={user?.role === "admin" ? routes.admin : routes.home} replace />} />
      <Route path={routes.admin} element={user?.role === "admin" ? <AdminPage /> : <Navigate to={routes.home} replace />} />
      <Route path={routes.metrics} element={user?.role === "admin" ? <MetricsPage /> : <Navigate to={routes.home} replace />} />
      <Route path={routes.settings} element={user?.role === "admin" ? <AdminSettingsPage /> : <Navigate to={routes.home} replace />} />
      <Route path={routes.surveys} element={user?.role === "admin" ? <SurveysPage /> : <Navigate to={routes.home} replace />} />
      <Route path={routes.audit} element={user?.role === "admin" ? <AuditPage /> : <Navigate to={routes.home} replace />} />
      <Route path={routes.report} element={user?.role === "admin" ? <ReportPage /> : <Navigate to={routes.home} replace />} />
      <Route path={routes.inbox} element={user ? <InboxPage /> : <Navigate to={routes.home} replace />} />
      <Route path={routes.history} element={<HistoryPage />} />
      <Route path={routes.conversation} element={<ConversationPage />} />
    </Route>
  </Routes>;
}