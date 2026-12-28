import { useState } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { AuthContext } from './hooks/useAuth';
import type { LoginResponse } from './api/auth';
import { LoginPage } from './pages/LoginPage';
import { SignUpPage } from './pages/SignUpPage';
import { ConfirmEmailPage } from './pages/ConfirmEmailPage';
import { ForgotPasswordPage } from './pages/ForgotPasswordPage';
import { ResetPasswordPage } from './pages/ResetPasswordPage';
import { DashboardPage } from './pages/DashboardPage';
import { CreateTournamentPage } from './pages/CreateTournamentPage';
import { PlayersPage } from './pages/PlayersPage';
import { JudgesPage } from './pages/JudgesPage';
import { RoundPage } from './pages/RoundPage';
import { RegisterPage } from './pages/RegisterPage';
import { TournamentRegistrationsPage } from './pages/TournamentRegistrationsPage';
import { PublicTournamentPage } from './pages/PublicTournamentPage';
import { AuditLogPage } from './pages/AuditLogPage';
import { AccountPage } from './pages/AccountPage';
import { PrivacyPage } from './pages/PrivacyPage';
import { FreshVersion } from './components/FreshVersion';

export function App() {
  const [user, setUser] = useState<LoginResponse | null>(null);

  return (
    <AuthContext.Provider value={{ user, setUser }}>
      <FreshVersion />
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/signup" element={<SignUpPage />} />
        <Route path="/confirm-email" element={<ConfirmEmailPage />} />
        <Route path="/forgot-password" element={<ForgotPasswordPage />} />
        <Route path="/reset-password" element={<ResetPasswordPage />} />
        <Route path="/privacy" element={<PrivacyPage />} />
        <Route path="/account" element={<AccountPage />} />
        <Route path="/dashboard" element={<DashboardPage />} />
        <Route path="/tournaments/new" element={<CreateTournamentPage />} />
        <Route path="/t/:tournamentId/r/:roundNumber" element={<RoundPage />} />
        <Route path="/t/:tournamentId/players" element={<PlayersPage />} />
        <Route path="/t/:tournamentId/judges" element={<JudgesPage />} />
        <Route path="/t/:tournamentId/registrations" element={<TournamentRegistrationsPage />} />
        <Route path="/t/:tournamentId/audit" element={<AuditLogPage />} />
        {/* Public — no auth required, reached via the organizer's shareable link,
            or a player's own confirmation screen after registering. */}
        <Route path="/register/:token" element={<RegisterPage />} />
        <Route path="/t/:tournamentId" element={<PublicTournamentPage />} />
        {/* Not logged in: DashboardPage's fetch 401s and apiRequest bounces to
            /login itself. Logged in: lands on the dashboard, same as any
            other unrecognized path. */}
        <Route path="*" element={<Navigate to="/dashboard" replace />} />
      </Routes>
    </AuthContext.Provider>
  );
}
