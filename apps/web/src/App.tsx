import { Suspense, type ReactNode } from 'react';
import { Link, Navigate, Outlet, Route, Routes, useLocation } from 'react-router-dom';
import { useAuth } from './lib/auth';
import { PublicLayout, WorkspaceLayout } from './components/layout';
import { DemoRibbon, LoadingBlock, Spinner } from './components/ui';
import {
  LandingPage, ChallengesPage, ChallengeDetailPage, DepartmentsPage, HowItWorksPage, AboutPage, HelpPage, PrivacyPage, TermsPage,
  AccessibilityPage, ResourcesPage, NotFoundPage, ForbiddenPage, ServerErrorPage
} from './pages/public';
import {
  SignInPage, SignUpChoicePage, SignUpStartupPage, SignUpDepartmentPage, VerifyEmailPage, ForgotPasswordPage, ResetPasswordPage,
  AcceptInvitePage, VerificationStatusPage, OnboardingDepartmentPage, OnboardingStartupPage, AccountPage, AccountSecurityPage, NotificationsPage
} from './pages/auth';
import { AdminVerificationsPage, AdminVerificationDetailPage, AdminOrganisationsPage, AdminPeoplePage, AdminInvitationsPage, AdminAuditPage } from './pages/admin';
import { TemplatesPage, TemplateDetailPage } from './pages/templates';
import {
  GovDashboardPage, GovChallengesPage, ChallengeNewPage, ChallengeEditPage, GovChallengeDetailPage, GovStartupsPage, GovStartupDetailPage,
  GovListsPage, GovPilotsPage, GovReviewsPage, GovReportsPage
} from './pages/gov';
import {
  StartupDashboardPage, StartupProfilePage, StartupSavedPage, StartupInvitationsPage, StartupApplicationsPage, StartupApplicationDetailPage,
  StartupApplyPage, StartupPilotsPage, StartupPaymentsPage
} from './pages/startup';
import { ExpertQueuePage, ExpertAssignmentPage } from './pages/expert';
import { ValidatorQueuePage, ValidatorCasePage } from './pages/validator';
import { FinanceQueuePage, FinanceReviewPage } from './pages/finance';
import {
  PilotLayout, PilotOverviewTab, PilotAgreementTab, PilotMilestonesTab, PilotEvidenceTab, PilotObligationsTab, PilotValidationTab,
  PilotFinanceTab, PilotExpansionTab, PilotTimelineTab
} from './pages/pilot';

function RoleGate({ roles }: { roles?: string[] }) {
  const { me } = useAuth();
  const role = me?.activeWorkspace?.role;
  if (roles && (!role || !roles.includes(role))) return <ForbiddenPage />;
  return <Outlet />;
}

function AuthedArea() {
  const { me, loading } = useAuth();
  const loc = useLocation();
  if (loading) return <div className="p-10"><Spinner label="Opening your account" /></div>;
  if (!me) return <Navigate to={`/sign-in?next=${encodeURIComponent(loc.pathname + loc.search)}`} replace />;
  if (me.activeWorkspace) return <WorkspaceLayout />;
  return (
    <div className="min-h-screen bg-paper">
      <DemoRibbon />
      <header className="border-b border-rule bg-sheet">
        <div className="max-w-4xl mx-auto px-4 py-3 flex flex-wrap items-center justify-between gap-2">
          <Link to="/" className="font-serif text-xl text-ink">PilotDocket</Link>
          <nav aria-label="Account" className="flex flex-wrap gap-3 text-sm">
            {me.user.platformAdmin && <Link to="/admin/verifications" className="link">Admin</Link>}
            <Link to="/templates" className="link">Templates</Link>
            <Link to="/verification-status" className="link">Verification status</Link>
            <Link to="/challenges" className="link">Public calls</Link>
            <Link to="/account" className="link">Account</Link>
            <Link to="/notifications" className="link">Notifications</Link>
          </nav>
        </div>
      </header>
      <main id="main" className="max-w-4xl mx-auto px-4 py-6"><Outlet /></main>
    </div>
  );
}

function AdminGate() {
  const { me, loading, logout } = useAuth();
  const loc = useLocation();
  if (loading) return <div className="p-10"><Spinner label="Checking platform access" /></div>;
  if (!me) return <Navigate to={`/sign-in?next=${encodeURIComponent(loc.pathname)}`} replace />;
  if (!me.user.platformAdmin) return <ForbiddenPage />;
  const links = [
    ['/admin/verifications', 'Verifications'],
    ['/admin/organisations', 'Organisations'],
    ['/admin/people', 'People'],
    ['/admin/invitations', 'Invitations'],
    ['/templates', 'Templates'],
    ['/admin/audit', 'Audit log']
  ];
  return (
    <div className="min-h-screen bg-paper flex flex-col">
      <header className="border-b border-rule bg-sheet sticky top-0 z-30">
        <div className="max-w-[1260px] mx-auto px-4 md:px-7 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <Link to="/" className="font-semibold text-[18px] tracking-[0.03em] text-ink shrink-0">PilotDocket</Link>
            <span className="status-neutral">Platform admin</span>
          </div>
          <nav aria-label="Platform admin" className="hidden md:flex items-center gap-1">
            {links.map(([to, label]) => {
              const active = loc.pathname === to || loc.pathname.startsWith(`${to}/`);
              return <Link key={to} to={to!} className={`px-3 py-1.5 rounded-md text-[13.5px] transition-colors ${active ? 'bg-teal-soft text-teal font-semibold' : 'text-ink/85 hover:bg-paper'}`}>{label}</Link>;
            })}
          </nav>
          <div className="flex items-center gap-2 shrink-0">
            <span className="hidden xl:inline text-[13px] text-muted">{me.user.name}</span>
            {me.activeWorkspace && <Link to="/gov" className="btn-secondary btn-sm">Workspace</Link>}
            <button type="button" className="btn-ghost btn-sm" onClick={async () => { await logout('/'); }}>Sign out</button>
          </div>
        </div>
        <nav aria-label="Platform admin mobile" className="md:hidden flex gap-1 overflow-x-auto px-4 pb-2 no-scrollbar">
          {links.map(([to, label]) => {
            const active = loc.pathname === to || loc.pathname.startsWith(`${to}/`);
            return <Link key={to} to={to!} className={`px-3 py-1 rounded-md text-[13px] whitespace-nowrap ${active ? 'bg-teal-soft text-teal font-semibold' : 'text-ink/80 hover:bg-paper'}`}>{label}</Link>;
          })}
        </nav>
      </header>
      <main id="main" className="flex-1 max-w-[1260px] mx-auto px-4 md:px-7 py-6 w-full"><Outlet /></main>
      <footer className="border-t border-rule/70 px-4 md:px-7 py-3 text-[11.5px] text-muted text-center">Independent prototype · Sample data · Admin verifies accounts and never selects winners or approves payments</footer>
    </div>
  );
}

function Fallback() { return <div className="p-10"><LoadingBlock rows={4} label="Loading page" /></div>; }

export default function App() {
  return (
    <Suspense fallback={<Fallback />}>
      <Routes>
        <Route element={<PublicLayout />}>
          <Route path="/" element={<LandingPage />} />
          <Route path="/challenges" element={<ChallengesPage />} />
          <Route path="/challenges/:slug" element={<ChallengeDetailPage />} />
          <Route path="/departments" element={<DepartmentsPage />} />
          <Route path="/how-it-works" element={<HowItWorksPage />} />
          <Route path="/about" element={<AboutPage />} />
          <Route path="/help" element={<HelpPage />} />
          <Route path="/privacy" element={<PrivacyPage />} />
          <Route path="/terms" element={<TermsPage />} />
          <Route path="/accessibility" element={<AccessibilityPage />} />
          <Route path="/resources" element={<ResourcesPage />} />
          <Route path="/forbidden" element={<ForbiddenPage />} />
          <Route path="/error" element={<ServerErrorPage />} />
          <Route path="*" element={<NotFoundPage />} />
        </Route>

        {/* Authentication and onboarding (own shells) */}
        <Route path="/sign-in" element={<SignInPage />} />
        <Route path="/sign-up" element={<SignUpChoicePage />} />
        <Route path="/sign-up/startup" element={<SignUpStartupPage />} />
        <Route path="/sign-up/department" element={<SignUpDepartmentPage />} />
        <Route path="/verify-email" element={<VerifyEmailPage />} />
        <Route path="/forgot-password" element={<ForgotPasswordPage />} />
        <Route path="/reset-password" element={<ResetPasswordPage />} />
        <Route path="/accept-invite" element={<AcceptInvitePage />} />
        <Route path="/verification-status" element={<VerificationStatusPage />} />
        <Route path="/onboarding/department" element={<OnboardingDepartmentPage />} />
        <Route path="/onboarding/startup" element={<OnboardingStartupPage />} />

        {/* Account area & templates work with or without an active workspace */}
        <Route element={<AuthedArea />}>
          <Route path="/account" element={<AccountPage />} />
          <Route path="/account/security" element={<AccountSecurityPage />} />
          <Route path="/notifications" element={<NotificationsPage />} />
          <Route path="/templates" element={<TemplatesPage />} />
          <Route path="/templates/:id" element={<TemplateDetailPage />} />
        </Route>

        {/* Admin */}
        <Route element={<AdminGate />}>
          <Route path="/admin" element={<Navigate to="/admin/verifications" replace />} />
          <Route path="/admin/verifications" element={<AdminVerificationsPage />} />
          <Route path="/admin/verifications/:id" element={<AdminVerificationDetailPage />} />
          <Route path="/admin/organisations" element={<AdminOrganisationsPage />} />
          <Route path="/admin/people" element={<AdminPeoplePage />} />
          <Route path="/admin/invitations" element={<AdminInvitationsPage />} />
          <Route path="/admin/audit" element={<AdminAuditPage />} />
        </Route>

        {/* Workspace routes */}
        <Route element={<WorkspaceLayout />}>

          <Route element={<RoleGate roles={['OFFICER']} />}>
            <Route path="/gov" element={<GovDashboardPage />} />
            <Route path="/gov/challenges" element={<GovChallengesPage />} />
            <Route path="/gov/challenges/new" element={<ChallengeNewPage />} />
            <Route path="/gov/challenges/:id/edit" element={<ChallengeEditPage />} />
            <Route path="/gov/challenges/:id" element={<GovChallengeDetailPage />} />
            <Route path="/gov/startups" element={<GovStartupsPage />} />
            <Route path="/gov/startups/:profileId" element={<GovStartupDetailPage />} />
            <Route path="/gov/lists" element={<GovListsPage />} />
            <Route path="/gov/pilots" element={<GovPilotsPage />} />
            <Route path="/gov/reviews" element={<GovReviewsPage />} />
            <Route path="/gov/reports" element={<GovReportsPage />} />
          </Route>

          <Route element={<RoleGate roles={['STARTUP_MEMBER']} />}>
            <Route path="/startup" element={<StartupDashboardPage />} />
            <Route path="/startup/profile" element={<StartupProfilePage />} />
            <Route path="/startup/saved" element={<StartupSavedPage />} />
            <Route path="/startup/invitations" element={<StartupInvitationsPage />} />
            <Route path="/startup/applications" element={<StartupApplicationsPage />} />
            <Route path="/startup/applications/:id" element={<StartupApplicationDetailPage />} />
            <Route path="/startup/challenges/:roundId/apply" element={<StartupApplyPage />} />
            <Route path="/startup/pilots" element={<StartupPilotsPage />} />
            <Route path="/startup/payments" element={<StartupPaymentsPage />} />
          </Route>

          <Route element={<RoleGate roles={['EXPERT']} />}>
            <Route path="/expert" element={<ExpertQueuePage />} />
            <Route path="/expert/assignments/:id" element={<ExpertAssignmentPage />} />
          </Route>

          <Route element={<RoleGate roles={['VALIDATOR']} />}>
            <Route path="/validator" element={<ValidatorQueuePage />} />
            <Route path="/validator/reviews/:id" element={<ValidatorCasePage />} />
          </Route>

          <Route element={<RoleGate roles={['FINANCE']} />}>
            <Route path="/finance" element={<FinanceQueuePage />} />
            <Route path="/finance/reviews/:id" element={<FinanceReviewPage />} />
          </Route>

          <Route element={<RoleGate roles={['OFFICER', 'STARTUP_MEMBER', 'VALIDATOR', 'FINANCE']} />}>
            <Route path="/pilots/:id" element={<PilotLayout />}>
              <Route index element={<PilotOverviewTab />} />
              <Route path="agreement" element={<PilotAgreementTab />} />
              <Route path="milestones" element={<PilotMilestonesTab />} />
              <Route path="evidence" element={<PilotEvidenceTab />} />
              <Route path="obligations" element={<PilotObligationsTab />} />
              <Route path="validation" element={<PilotValidationTab />} />
              <Route path="finance" element={<PilotFinanceTab />} />
              <Route path="expansion" element={<PilotExpansionTab />} />
              <Route path="timeline" element={<PilotTimelineTab />} />
            </Route>
          </Route>
        </Route>
      </Routes>
    </Suspense>
  );
}

export function RouteFallback({ children }: { children: ReactNode }) { return <Suspense fallback={<Fallback />}>{children}</Suspense>; }
