import { useEffect, useState, type ReactNode } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Building2, Eye, EyeOff, MailCheck, Rocket, ShieldCheck } from 'lucide-react';
import { api, ApiError, downloadFile } from '../lib/api';
import { useAuth, roleHome, roleLabel } from '../lib/auth';
import { fmtIST, humanise } from '../lib/format';
import { Logo } from '../components/brand';
import { ActionButton, Card, Checkbox, EmptyState, ErrorPanel, Field, Input, LoadingBlock, Notice, PageHeader, Select, StatusBadge, StepProgress, Textarea } from '../components/ui';

function AuthShell({
  kicker, title, description, children, asideTitle, aside, step
}: {
  kicker: string; title: string; description?: ReactNode; children: ReactNode; asideTitle: string; aside: ReactNode; step?: { steps: string[]; current: number };
}) {
  return (
    <div className="min-h-screen flex flex-col bg-paper">
      <header className="border-b border-rule bg-sheet">
        <div className="max-w-public mx-auto px-4 md:px-6 h-16 flex items-center justify-between gap-4">
          <Link to="/" aria-label="PilotDocket home"><Logo size={26} /></Link>
          <div className="flex items-center gap-3 text-[13.5px]">
            <Link to="/challenges" className="text-muted hover:text-ink transition-colors hidden sm:inline">Challenges</Link>
            <Link to="/" className="inline-flex items-center gap-1.5 text-teal font-medium hover:text-teal-dark transition-colors">
              <ArrowLeft size={15} aria-hidden="true" /> Back to home
            </Link>
          </div>
        </div>
      </header>
      <div className="flex-1 grid lg:grid-cols-[minmax(0,1fr)_minmax(380px,44%)]">
        <main id="main" className="bg-sheet px-4 md:px-10 py-10 md:py-14 flex flex-col justify-center">
          <div className="w-full max-w-[490px] mx-auto lg:mr-10 lg:ml-auto">
            {step && <StepProgress steps={step.steps} current={step.current} />}
            <p className="kicker text-teal mb-1.5">{kicker}</p>
            <h1 className="font-serif text-3xl md:text-[38px] text-ink leading-[1.12]">{title}</h1>
            {description && <p className="text-muted mt-2.5 text-[14.5px] leading-relaxed">{description}</p>}
            <div className="mt-7">{children}</div>
          </div>
        </main>
        <aside className="hidden lg:flex flex-col justify-center px-12 xl:px-16 py-12 bg-paper drafting-grid border-l border-rule">
          <div className="max-w-[420px]">
            <p className="kicker text-teal mb-2">How access works</p>
            <h2 className="font-serif text-[28px] leading-[1.2] text-ink">{asideTitle}</h2>
            <div className="text-[14.5px] text-muted mt-4 space-y-3.5 leading-relaxed">{aside}</div>
            <div className="mt-8 pt-6 border-t border-rule space-y-2.5 text-[13px] text-ink/85">
              <div className="flex items-start gap-2.5"><ShieldCheck size={16} className="text-teal mt-0.5 shrink-0" aria-hidden="true" /><span>Roles are assigned strictly from verified memberships — never chosen on sign-in.</span></div>
              <div className="flex items-start gap-2.5"><ShieldCheck size={16} className="text-teal mt-0.5 shrink-0" aria-hidden="true" /><span>HttpOnly cookie sessions with CSRF protection and Argon2id password hashing.</span></div>
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}

function passwordStrength(pw: string): { score: number; label: string; color: string } {
  let score = 0;
  if (pw.length >= 10) score++;
  if (/[a-z]/.test(pw) && /[A-Z]/.test(pw)) score++;
  if (/\d/.test(pw)) score++;
  if (/[^A-Za-z0-9]/.test(pw)) score++;
  if (score <= 1) return { score, label: 'Weak', color: 'bg-red-text' };
  if (score === 2) return { score, label: 'Fair', color: 'bg-[#C0893D]' };
  if (score === 3) return { score, label: 'Good', color: 'bg-[#3D7E73]' };
  return { score, label: 'Strong', color: 'bg-teal' };
}

export function SignInPage() {
  const { login, me } = useAuth();
  const [sp] = useSearchParams();
  const nav = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const next = safeNext(sp.get('next'));
  const nextMatchesRole = (path: string | null, role: string | null, platformAdmin: boolean) => {
    if (!path) return false;
    if (path.startsWith('/admin')) return platformAdmin;
    if (path.startsWith('/gov')) return role === 'OFFICER';
    if (path.startsWith('/startup')) return role === 'STARTUP_MEMBER';
    if (path.startsWith('/expert')) return role === 'EXPERT';
    if (path.startsWith('/validator')) return role === 'VALIDATOR';
    if (path.startsWith('/finance')) return role === 'FINANCE';
    if (path.startsWith('/pilots')) return ['OFFICER', 'STARTUP_MEMBER', 'VALIDATOR', 'FINANCE'].includes(role ?? '');
    return true;
  };
  const landing = (m: { activeWorkspace: { role: string } | null; user: { platformAdmin: boolean } }) => {
    const role = m.activeWorkspace?.role ?? null;
    if (next && nextMatchesRole(next, role, m.user.platformAdmin)) return next;
    return role ? roleHome(role) : m.user.platformAdmin ? '/admin/verifications' : '/account';
  };
  useEffect(() => {
    if (me) nav(landing(me), { replace: true });
  }, [me, nav, next]);
  return (
    <AuthShell
      kicker="Sign in"
      title="Open your workspace"
      description="Sign in with your registered email. Access opens directly into your approved department, startup, reviewer, validator, finance or admin workspace."
      asideTitle="Every role sees only what belongs to it."
      aside={
        <>
          <p>Department officers manage challenge drafts, eligibility simulations and site clearances. Startups track invitations, applications and evidence submissions.</p>
          <p>Assigned experts review anonymised bids after conflict checks. Validators sign outcomes and finance reviews earned milestones separately.</p>
          <div className="sheet p-4 mt-4 grid grid-cols-2 gap-3 text-[12.5px]">
            <div>
              <p className="font-semibold text-ink">Department officer</p>
              <p className="text-muted mt-0.5 leading-snug">Challenges, invitations &amp; clearances</p>
            </div>
            <div>
              <p className="font-semibold text-ink">Startup team</p>
              <p className="text-muted mt-0.5 leading-snug">Bids, pilot milestones &amp; evidence</p>
            </div>
            <div className="pt-2.5 border-t border-rule">
              <p className="font-semibold text-ink">Expert &amp; validator</p>
              <p className="text-muted mt-0.5 leading-snug">Blind scoring &amp; outcome sign-off</p>
            </div>
            <div className="pt-2.5 border-t border-rule">
              <p className="font-semibold text-ink">Finance &amp; admin</p>
              <p className="text-muted mt-0.5 leading-snug">Milestone review &amp; verification</p>
            </div>
          </div>
        </>
      }
    >
      <form className="space-y-4" onSubmit={async (e) => { e.preventDefault(); setBusy(true); setErr(null); try { const m = await login(email, password); nav(landing(m), { replace: true }); } catch (e2) { setErr(e2); } finally { setBusy(false); } }}>
        {err ? <ErrorPanel error={err} /> : null}
        {err instanceof ApiError && (err.code === 'EMAIL_NOT_VERIFIED' || err.code === 'ACCOUNT_UNAVAILABLE') && (
          <Notice kind="warn">Verify your email with your 6-digit code or request a new one at <Link to="/verify-email" className="link">Verify email</Link>, or check <Link to="/verification-status" className="link">Verification status</Link>.</Notice>
        )}
        <Field label="Email address" htmlFor="si-email"><Input id="si-email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@organisation.org" /></Field>
        <Field label="Password" htmlFor="si-password">
          <div className="relative">
            <Input id="si-password" type={show ? 'text' : 'password'} autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} className="pr-12" />
            <button type="button" onClick={() => setShow((v) => !v)} aria-label={show ? 'Hide password' : 'Show password'} className="absolute right-1 top-1 h-8 w-8 grid place-items-center text-muted rounded hover:bg-paper">{show ? <EyeOff size={16} /> : <Eye size={16} />}</button>
          </div>
        </Field>
        <div className="flex flex-wrap justify-between items-center gap-2 text-[13px]">
          <Link to="/forgot-password" className="link">Forgot password?</Link>
          <Link to="/verify-email" className="link">Resend verification</Link>
        </div>
        <ActionButton type="submit" busy={busy} className="w-full">Sign in</ActionButton>
        <p className="text-[13.5px] text-muted text-center pt-2 border-t border-rule">
          New here? <Link to="/sign-up" className="link font-medium">Create an account</Link> · Invited reviewer? <Link to="/accept-invite" className="link">Accept invitation</Link>
        </p>
      </form>
    </AuthShell>
  );
}

function safeNext(v: string | null): string | null {
  if (!v) return null;
  if (!v.startsWith('/') || v.startsWith('//')) return null;
  return v;
}

export function SignUpChoicePage() {
  const cards = [
    {
      to: '/sign-up/startup',
      icon: <Rocket size={18} aria-hidden="true" />,
      k: 'Startup',
      t: 'Offer a solution to a public need',
      d: 'Register your organisation, verify email and submit readiness evidence. Browse calls immediately; eligible final bids require review and readiness confirmation.'
    },
    {
      to: '/sign-up/department',
      icon: <Building2 size={18} aria-hidden="true" />,
      k: 'Department officer',
      t: 'Publish measurable pilot challenges',
      d: 'Verify your official work email and submit department affiliation details. Recognised domains only suggest a department; platform review grants authority.'
    }
  ];
  return (
    <AuthShell
      kicker="Create account"
      title="Choose your account type"
      description="Two public registration paths exist. Experts, validators, finance reviewers and additional officers join through expiring one-time invitations."
      asideTitle="Identity, affiliation and readiness stay separate."
      aside={
        <>
          <p>Confirming your email proves inbox ownership only. It never approves a department, certifies a startup or lets anyone publish tenders.</p>
          <p>After email confirmation, you complete a focused onboarding form and track independent review decisions in real time.</p>
        </>
      }
    >
      <div className="space-y-3.5">
        {cards.map((c) => (
          <Link key={c.to} to={c.to} className="sheet p-5 block hover:border-teal hover:shadow-sheet transition-all group">
            <div className="flex items-start gap-3.5">
              <span className="h-10 w-10 rounded-md bg-teal-soft text-teal grid place-items-center shrink-0 mt-0.5">{c.icon}</span>
              <div>
                <p className="kicker">{c.k}</p>
                <h2 className="font-semibold text-[16.5px] mt-0.5 group-hover:text-teal transition-colors">{c.t}</h2>
                <p className="text-[13.5px] text-muted mt-1.5 leading-relaxed">{c.d}</p>
                <span className="inline-block text-[13px] font-medium text-teal mt-3">Continue as {c.k.toLowerCase()} →</span>
              </div>
            </div>
          </Link>
        ))}
        <p className="text-[13.5px] text-muted text-center pt-3 border-t border-rule">
          Already have an account? <Link to="/sign-in" className="link font-medium">Sign in</Link> · Received an invitation? <Link to="/accept-invite" className="link">Accept it</Link>
        </p>
      </div>
    </AuthShell>
  );
}

function SignUpForm({ path }: { path: 'startup' | 'department' }) {
  const nav = useNavigate();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const isDept = path === 'department';
  const strength = passwordStrength(password);

  return (
    <AuthShell
      step={{ steps: ['Verify email', 'Organisation details', 'Review'], current: 1 }}
      kicker={isDept ? 'Department officer sign-up' : 'Startup sign-up'}
      title={isDept ? 'Request department access' : 'Create your startup account'}
      description="Create your credentials first. We will email you a 6-digit verification code and a single-use link before unlocking the onboarding form."
      asideTitle={isDept ? 'Verified email ≠ verified authority' : 'Reviewed profile, not self-certification'}
      aside={isDept ? (
        <>
          <p>Use an official work email address. Matching domains suggest an existing department, while unrecognised domains trigger enhanced manual verification with an authorisation letter or named sponsor.</p>
          <p>Do not upload Aadhaar numbers or personal identity scans.</p>
        </>
      ) : (
        <>
          <p>Optional recognition numbers (e.g. Startup India / DPIIT) are stored strictly as unverified references until reviewed. PilotDocket never claims government certification.</p>
          <p>Your profile remains excluded from the officer directory until approved and explicitly opted in.</p>
        </>
      )}
    >
      <form className="space-y-4" onSubmit={async (e) => {
        e.preventDefault(); setBusy(true); setErr(null);
        try {
          await api('/api/v1/auth/register', { body: { path, name, email, password, passwordConfirm: confirm } });
          nav(`/verify-email?email=${encodeURIComponent(email)}&sent=1&path=${path}`);
        } catch (e2) { setErr(e2); } finally { setBusy(false); }
      }}>
        {err ? <ErrorPanel error={err} /> : null}
        <Field label="Full name" htmlFor="su-name"><Input id="su-name" autoComplete="name" required minLength={2} value={name} onChange={(e) => setName(e.target.value)} placeholder={isDept ? 'e.g. Aarav Desai' : 'e.g. Meera Patel'} /></Field>
        <Field label="Work email address" hint="Enter an email inbox you can access to receive your 6-digit code and link." htmlFor="su-email"><Input id="su-email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder={isDept ? 'name@vadodara.example' : 'founder@startup.example'} /></Field>
        <Field label="Password" hint="Minimum 10 characters with upper & lower case, a number and a symbol." htmlFor="su-password">
          <div className="relative">
            <Input id="su-password" type={show ? 'text' : 'password'} autoComplete="new-password" required value={password} onChange={(e) => setPassword(e.target.value)} className="pr-12" />
            <button type="button" onClick={() => setShow((v) => !v)} aria-label={show ? 'Hide password' : 'Show password'} className="absolute right-1 top-1 h-8 w-8 grid place-items-center text-muted rounded hover:bg-paper">{show ? <EyeOff size={16} /> : <Eye size={16} />}</button>
          </div>
          {password && (
            <div className="mt-2 flex items-center gap-2">
              <div className="flex-1 h-1.5 rounded-full bg-paper overflow-hidden flex gap-0.5">
                {[1, 2, 3, 4].map((i) => <span key={i} className={`flex-1 rounded-full ${i <= strength.score ? strength.color : 'bg-rule/60'}`} />)}
              </div>
              <span className="text-[11.5px] font-medium text-muted w-12 text-right">{strength.label}</span>
            </div>
          )}
        </Field>
        <Field label="Confirm password" htmlFor="su-confirm"><Input id="su-confirm" type={show ? 'text' : 'password'} autoComplete="new-password" required value={confirm} onChange={(e) => setConfirm(e.target.value)} /></Field>
        <ActionButton type="submit" busy={busy} className="w-full">Create account &amp; send code</ActionButton>
        <p className="text-[13.5px] text-muted text-center pt-2 border-t border-rule">
          <Link to="/sign-up" className="link">← Choose the other path</Link> · <Link to="/sign-in" className="link">Sign in</Link>
        </p>
      </form>
    </AuthShell>
  );
}
export function SignUpStartupPage() { return <SignUpForm path="startup" />; }
export function SignUpDepartmentPage() { return <SignUpForm path="department" />; }

const verifyRequests = new Map<string, Promise<{ verified: boolean; next: string }>>();

function verifyEmailOnce(token: string): Promise<{ verified: boolean; next: string }> {
  const existing = verifyRequests.get(token);
  if (existing) return existing;
  const req = api<{ verified: boolean; next: string }>('/api/v1/auth/verify-email', { body: { token } })
    .finally(() => {
      // Keep the promise briefly so React StrictMode double-effects share one POST,
      // then clear it so any later intentional visit still checks single-use status.
      window.setTimeout(() => { verifyRequests.delete(token); }, 5000);
    });
  verifyRequests.set(token, req);
  return req;
}

function OtpCodeInput({
  id, value, onChange, disabled
}: {
  id: string; value: string; onChange: (v: string) => void; disabled?: boolean;
}) {
  const [focused, setFocused] = useState(false);
  const digits = value.replace(/\D/g, '').slice(0, 6);
  const activeIdx = Math.min(digits.length, 5);
  return (
    <div className="relative">
      <input
        id={id}
        type="text"
        inputMode="numeric"
        autoComplete="one-time-code"
        pattern="\d{6}"
        maxLength={6}
        disabled={disabled}
        value={digits}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        onChange={(e) => onChange(e.target.value.replace(/\D/g, '').slice(0, 6))}
        aria-label="6-digit verification code"
        className="absolute inset-0 w-full h-full opacity-0 cursor-text disabled:cursor-not-allowed z-10"
      />
      <div className="grid grid-cols-6 gap-2 sm:gap-2.5" aria-hidden="true">
        {[0, 1, 2, 3, 4, 5].map((i) => {
          const ch = digits[i] ?? '';
          const isCurrent = focused && i === activeIdx && !disabled;
          return (
            <div
              key={i}
              className={[
                'h-14 rounded-lg border bg-sheet grid place-items-center font-mono text-2xl font-semibold text-ink tabular-nums transition-all select-none',
                isCurrent ? 'border-teal ring-2 ring-teal/20 shadow-sm' : ch ? 'border-ink/40' : 'border-rule',
                disabled ? 'opacity-60 bg-paper' : ''
              ].join(' ')}
            >
              {ch || (isCurrent ? <span className="h-6 w-0.5 bg-teal animate-pulse rounded-full" /> : <span className="h-1.5 w-1.5 rounded-full bg-rule" />)}
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function VerifyEmailPage() {
  const [sp] = useSearchParams();
  const token = sp.get('token');
  const emailParam = sp.get('email') ?? '';
  const pathParam = sp.get('path') === 'department' ? 'department' : 'startup';
  const [email, setEmail] = useState(emailParam);
  const [otp, setOtp] = useState('');
  const [status, setStatus] = useState<'idle' | 'verifying' | 'done' | 'error'>(token ? 'verifying' : 'idle');
  const [message, setMessage] = useState<string>('');
  const [resendMessage, setResendMessage] = useState<string>('');
  const [error, setError] = useState<unknown>(null);
  const [otpError, setOtpError] = useState<unknown>(null);
  const [verifyBusy, setVerifyBusy] = useState(false);
  const [resendBusy, setResendBusy] = useState(false);
  const [cooldown, setCooldown] = useState<number>(sp.get('sent') ? 60 : 0);
  const metaQ = useQuery<{ smtp?: string }>({ queryKey: ['meta'], queryFn: () => api('/api/v1/meta'), staleTime: 60_000 });
  const localMail = metaQ.data?.smtp !== 'configured';

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = window.setInterval(() => setCooldown((c) => (c > 1 ? c - 1 : 0)), 1000);
    return () => window.clearInterval(t);
  }, [cooldown]);

  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    setStatus('verifying');
    setError(null);
    verifyEmailOnce(token)
      .then((r) => { if (!cancelled) { setStatus('done'); setMessage(r.next); } })
      .catch((e) => { if (!cancelled) { setStatus('error'); setError(e); } });
    return () => { cancelled = true; };
  }, [token]);

  async function verifyOtp() {
    setVerifyBusy(true); setOtpError(null); setResendMessage('');
    try {
      const r = await api<{ verified: boolean; next: string }>('/api/v1/auth/verify-email-otp', { body: { email: email.trim(), otp } });
      setOtp('');
      setStatus('done');
      setMessage(r.next);
    } catch (e: any) {
      setOtpError(e);
      if (e?.code === 'OTP_EXPIRED' || e?.code === 'OTP_LOCKED') setOtp('');
    } finally {
      setVerifyBusy(false);
    }
  }

  async function resend() {
    if (!email.trim() || cooldown > 0) return;
    setResendBusy(true); setOtpError(null); setResendMessage('');
    try {
      const r = await api<{ message: string; resendCooldownSeconds?: number }>('/api/v1/auth/resend', { body: { email: email.trim(), purpose: 'verify' } });
      setOtp('');
      setCooldown(r.resendCooldownSeconds ?? 60);
      setResendMessage(r.message || 'If that address still needs verification, a fresh 6-digit code and link are on their way.');
    } catch (e: any) {
      if (e?.code === 'RESEND_COOLDOWN') {
        const retry = Number(e?.details?.retryAfterSeconds);
        if (Number.isFinite(retry) && retry > 0) setCooldown(Math.ceil(retry));
      }
      setOtpError(e);
    } finally {
      setResendBusy(false);
    }
  }

  const nextHint = message.includes('startup') || (!message && pathParam === 'startup') ? 'startup' : 'department';

  return (
    <AuthShell
      step={status === 'done' ? { steps: ['Verify email', 'Organisation details', 'Review'], current: 2 } : { steps: ['Verify email', 'Organisation details', 'Review'], current: 1 }}
      kicker="Email verification"
      title={status === 'done' ? 'Email confirmed' : 'Verify your email'}
      description={status === 'done' ? undefined : 'Enter the 6-digit code from your email — or click the verification link in the same message.'}
      asideTitle="6-digit code or single-use link"
      aside={
        <>
          <p>Every verification email includes both a 6-digit numeric code (valid for <strong>10 minutes</strong>, up to <strong>5 attempts</strong>) and a single-use link (valid for <strong>24 hours</strong>).</p>
          <p>Completing either option immediately confirms your inbox and invalidates the other so nothing can be replayed.</p>
          {localMail ? <p>In local development without SMTP, open the JSON file in <span className="font-mono">.data/mail</span> to view the code and link. Neither value is ever returned by the API.</p> : <p>Resending a code enforces a 60-second cooldown and cancels any earlier code or link.</p>}
        </>
      }
    >
      {status === 'verifying' && <LoadingBlock label="Verifying your link" rows={2} />}
      {status === 'done' && (
        <div className="sheet p-5 space-y-4" role="status">
          <p className="flex items-center gap-2 font-medium text-teal"><MailCheck size={18} aria-hidden="true" />Your email address is confirmed.</p>
          <p className="text-sm text-muted">Next, complete your {nextHint} onboarding request. Signing in before approval shows only your pending status.</p>
          <div className="flex flex-wrap gap-2">
            <Link to={message || `/onboarding/${pathParam}`} className="btn-primary">Continue onboarding</Link>
            <Link to="/sign-in" className="btn-secondary">Sign in</Link>
          </div>
        </div>
      )}
      {(status === 'idle' || status === 'error') && (
        <div className="space-y-5">
          {status === 'error' && (
            <Notice kind="bad" live>
              {(error as any)?.message ?? 'This link is invalid, expired or already used.'}
              {(error as any)?.code === 'TOKEN_USED' ? '. If you just opened this link or reloaded the page, your email may already be confirmed — try signing in below.' : ''}
            </Notice>
          )}
          {status === 'idle' && sp.get('sent') ? (
            <Notice kind="good" live>
              Account created. We sent a 6-digit code and a single-use verification link to <strong>{email || 'your email'}</strong>.{localMail ? ' (In local dev without SMTP, open .data/mail.)' : ''}
            </Notice>
          ) : null}

          <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); verifyOtp(); }}>
            <Field label="Email address" htmlFor="ve-email">
              <Input id="ve-email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" />
            </Field>
            <Field label="6-digit verification code" hint="Expires in 10 minutes · up to 5 attempts · paste or type all 6 digits." htmlFor="ve-otp">
              <OtpCodeInput id="ve-otp" value={otp} onChange={(v) => { setOtp(v); if (otpError) setOtpError(null); }} disabled={verifyBusy} />
            </Field>
            {otpError ? (
              (otpError as any)?.code === 'ALREADY_VERIFIED' ? (
                <Notice kind="good" live>
                  {(otpError as any).message} <Link to="/sign-in" className="link font-medium">Sign in →</Link>
                </Notice>
              ) : (
                <ErrorPanel error={otpError} />
              )
            ) : null}
            {resendMessage ? <Notice kind="info" live>{resendMessage}</Notice> : null}
            <ActionButton type="submit" busy={verifyBusy} disabled={!email.trim() || otp.length !== 6} className="w-full">
              Verify code
            </ActionButton>
          </form>

          <div className="pt-4 border-t border-rule flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <p className="text-[13px] text-muted">
              Did not receive it? Check spam{localMail ? ' or .data/mail' : ''} or send a fresh code &amp; link.
            </p>
            <ActionButton
              variant="secondary"
              busy={resendBusy}
              disabled={!email.trim() || cooldown > 0}
              onClick={resend}
              className="shrink-0"
            >
              {cooldown > 0 ? `Resend in ${cooldown}s` : 'Resend code & link'}
            </ActionButton>
          </div>
          <p className="text-sm text-muted text-center">Already verified? <Link to="/sign-in" className="link font-medium">Sign in</Link></p>
        </div>
      )}
    </AuthShell>
  );
}

export function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  return (
    <AuthShell kicker="Password help" title="Reset your password" asideTitle="Generic responses" aside={<p>Recovery responses never reveal whether an address has an account. Links are single-use, last one hour and are bound to your account. Resetting a password signs out every other session.</p>}>
      <form className="space-y-4" onSubmit={async (e) => { e.preventDefault(); setBusy(true); setErr(null); try { await api('/api/v1/auth/forgot-password', { body: { email } }); setSent(true); } catch (e2) { setErr(e2); } finally { setBusy(false); } }}>
        {sent && <Notice kind="good" live>If that address has an account, a reset link is on its way. In development, open the local mail catcher to copy it. The link expires in one hour.</Notice>}
        {err ? <ErrorPanel error={err} /> : null}
        <Field label="Email address" htmlFor="fp-email"><Input id="fp-email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
        <ActionButton type="submit" busy={busy} className="w-full">Send reset link</ActionButton>
        <p className="text-sm"><Link to="/sign-in" className="link">← Back to sign in</Link></p>
      </form>
    </AuthShell>
  );
}

export function ResetPasswordPage() {
  const [sp] = useSearchParams();
  const token = sp.get('token') ?? '';
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  return (
    <AuthShell kicker="Password reset" title="Choose a new password" asideTitle="Sessions are revoked" aside={<p>A successful reset signs out all other sessions. If the link is expired or already used, request a new one from the forgot password page.</p>}>
      {done ? <div className="sheet p-5 space-y-3"><Notice kind="good" live>Password changed. Sign in with the new password.</Notice><Link to="/sign-in" className="btn-primary">Sign in</Link></div> : (
        <form className="space-y-4" onSubmit={async (e) => { e.preventDefault(); setBusy(true); setErr(null); try { await api('/api/v1/auth/reset-password', { body: { token, password, passwordConfirm: confirm } }); setDone(true); } catch (e2) { setErr(e2); } finally { setBusy(false); } }}>
          {!token && <Notice kind="warn">This page needs the single-use link from your reset email. Request a new one from <Link to="/forgot-password" className="link">Forgot password</Link>.</Notice>}
          {err ? <ErrorPanel error={err} /> : null}
          <Field label="New password" htmlFor="rp-password"><Input id="rp-password" type="password" autoComplete="new-password" required value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
          <Field label="Confirm new password" htmlFor="rp-confirm"><Input id="rp-confirm" type="password" autoComplete="new-password" required value={confirm} onChange={(e) => setConfirm(e.target.value)} /></Field>
          <ActionButton type="submit" busy={busy} disabled={!token} className="w-full">Change password</ActionButton>
        </form>
      )}
    </AuthShell>
  );
}

export function AcceptInvitePage() {
  const [sp] = useSearchParams();
  const token = sp.get('token') ?? '';
  const nav = useNavigate();
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const [done, setDone] = useState<{ message: string } | null>(null);
  return (
    <AuthShell kicker="Invitation" title="Accept your scoped invitation" asideTitle="Bound to one email and role" aside={<p>Invitations for officers, experts, validators and finance reviewers are single-use, email-bound and expire. Accepting activates only the role and organisation named on the invitation. If you already have an account with that email, leave the password blank.</p>}>
      {done ? <div className="sheet p-5 space-y-3"><Notice kind="good" live>{done.message}</Notice><Link to="/sign-in" className="btn-primary">Sign in</Link></div> : (
        <form className="space-y-4" onSubmit={async (e) => { e.preventDefault(); setBusy(true); setErr(null); try { const r = await api<{ message: string }>('/api/v1/auth/accept-invite', { body: { token, ...(name ? { name } : {}), ...(password ? { password } : {}) } }); setDone(r); } catch (e2) { setErr(e2); } finally { setBusy(false); } }}>
          {!token && <Notice kind="warn">This page needs the invitation link from the local mail catcher. Ask the inviting administrator to send or resend the invitation.</Notice>}
          {err ? <ErrorPanel error={err} /> : null}
          <Field label="Your full name (new accounts only)" htmlFor="ai-name"><Input id="ai-name" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} /></Field>
          <Field label="Password (new accounts only)" hint="Leave blank if you already have an account with this email address." htmlFor="ai-password"><Input id="ai-password" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
          <ActionButton type="submit" busy={busy} disabled={!token} className="w-full">Accept invitation</ActionButton>
        </form>
      )}
    </AuthShell>
  );
}

export function VerificationStatusPage() {
  const { me, loading, refresh } = useAuth();
  const reqs = useQuery<{ requests: any[] }>({ queryKey: ['my-verification'], queryFn: () => api('/api/v1/verification-requests/mine'), enabled: Boolean(me) });
  if (loading) return <div className="max-w-public mx-auto px-4 py-10"><LoadingBlock /></div>;
  if (!me) return <Navigate to="/sign-in?next=/verification-status" replace />;
  return (
    <div className="max-w-public mx-auto px-4 md:px-6 py-8 md:py-10">
      <PageHeader kicker="Account review" title="Verification status" description="Email ownership, onboarding review and membership approval are separate facts. A pending applicant can edit permitted requests, check status, browse public calls and sign out." actions={<ActionButton variant="secondary" onClick={() => { refresh(); reqs.refetch(); }}>Refresh status</ActionButton>} />
      {reqs.isLoading ? <LoadingBlock /> : reqs.isError ? <ErrorPanel error={reqs.error} onRetry={() => reqs.refetch()} /> : (reqs.data?.requests ?? []).length === 0 ? (
        <EmptyState title="No onboarding request yet" action={<div className="flex gap-2 justify-center flex-wrap"><Link to="/onboarding/department" className="btn-primary">Department onboarding</Link><Link to="/onboarding/startup" className="btn-secondary">Startup onboarding</Link></div>}>Your account email is {me.user.emailVerified ? 'confirmed' : 'not confirmed yet'}. Start an onboarding request to seek a membership.</EmptyState>
      ) : (
        <div className="space-y-4">
          {(reqs.data?.requests ?? []).map((r) => (
            <Card key={r.id}>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="font-mono text-[12px] text-muted">{r.caseNumber ?? 'DRAFT REQUEST'} · {humanise(r.type)} · v{r.version}</p>
                  <h2 className="font-semibold mt-1">{r.data?.organisationName || r.data?.proposedDepartmentName || r.data?.existingDepartmentName || 'Onboarding request'}</h2>
                </div>
                <StatusBadge value={r.status} />
              </div>
              <dl className="grid sm:grid-cols-3 gap-4 text-sm mt-4">
                <div><dt className="kicker">Submitted</dt><dd className="mt-0.5">{r.submittedAt ? fmtIST(r.submittedAt) : 'Not submitted yet'}</dd></div>
                <div><dt className="kicker">Last action</dt><dd className="mt-0.5">{r.decidedAt ? fmtIST(r.decidedAt) : 'None yet'}</dd></div>
                <div><dt className="kicker">Request type</dt><dd className="mt-0.5">{r.type === 'STARTUP' ? 'Startup review' : 'Department officer'}</dd></div>
              </dl>
              {r.publicReason && <div className="mt-4"><p className="kicker">Reviewer’s public reason</p><p className="text-sm mt-1">{r.publicReason}</p></div>}
              {r.requestedCorrections?.length ? (
                <div className="mt-3 bg-amber-bg text-amber-text rounded p-3">
                  <p className="text-[13px] font-medium">Requested corrections</p>
                  <ul className="list-disc pl-5 text-sm mt-1 space-y-0.5">{r.requestedCorrections.map((c: string, i: number) => <li key={i}>{c}</li>)}</ul>
                </div>
              ) : null}
              {r.decisionHistory?.length ? (
                <details className="mt-4 text-sm"><summary className="cursor-pointer text-teal font-medium">Decision history ({r.decisionHistory.length})</summary>
                  <ol className="mt-2 space-y-2 border-l-2 border-rule pl-3">{r.decisionHistory.map((d: any, i: number) => <li key={i}><span className="font-medium">{humanise(d.decision)}</span> · v{d.version} · {fmtIST(d.decidedAt)}<div className="text-muted">{d.publicReason}</div></li>)}</ol>
                </details>
              ) : null}
              {['CHANGES_REQUESTED', 'EMAIL_CONFIRMED', 'DRAFT'].includes(r.status) && (
                <div className="mt-4 flex flex-wrap gap-2">
                  {r.type === 'STARTUP' ? <Link to={`/onboarding/startup?request=${r.id}`} className="btn-primary btn-sm">{r.status === 'CHANGES_REQUESTED' ? 'Correct and resubmit' : 'Continue onboarding'}</Link> : <Link to={`/onboarding/department?request=${r.id}`} className="btn-primary btn-sm">{r.status === 'CHANGES_REQUESTED' ? 'Correct and resubmit' : 'Continue onboarding'}</Link>}
                  {r.status !== 'CHANGES_REQUESTED' && <span className="text-[13px] text-muted self-center">A correction creates a new request version and keeps earlier decisions.</span>}
                </div>
              )}
            </Card>
          ))}
        </div>
      )}
      <div className="mt-6 flex flex-wrap gap-2"><Link to="/challenges" className="btn-secondary">Browse public calls</Link><Link to="/account" className="btn-ghost">Account</Link></div>
    </div>
  );
}

const TAG_OPTIONS = ['routing', 'gps', 'dispatch', 'water', 'sensors', 'analytics', 'field-teams'];

function uploadOnboardingFile(file: File): Promise<{ id: string; name: string; size: number }> {
  const fd = new FormData(); fd.append('file', file);
  return api('/api/v1/verification-requests/files', { form: fd }).then((r) => r.file);
}

export function OnboardingDepartmentPage() {
  const { me, loading, refresh } = useAuth();
  const nav = useNavigate();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const [departments, setDepartments] = useState<any[]>([]);
  const [uploading, setUploading] = useState(false);
  const [f, setF] = useState<any>({
    fullName: '', state: '', district: '', departmentChoice: 'new', existingDepartmentId: '', proposedDepartmentName: '',
    officialUnit: '', designation: '', workEmail: '', officeReference: '', reasonForAccess: '',
    authorisationMethod: 'letter', sponsorName: '', sponsorEmail: '', sponsorDesignation: '', authorisationLetterFileId: '', consent: false
  });
  const set = (k: string, v: any) => setF((p: any) => ({ ...p, [k]: v }));
  const mine = useQuery<{ requests: any[] }>({ queryKey: ['my-verification'], queryFn: () => api('/api/v1/verification-requests/mine'), enabled: Boolean(me) });
  const existing = mine.data?.requests?.find((r) => r.type === 'DEPARTMENT_OFFICER');
  useEffect(() => {
    if (!me) return;
    setF((p: any) => ({ ...p, fullName: p.fullName || me.user.name, workEmail: p.workEmail || me.user.email }));
    api('/api/v1/organisations/departments').then((r) => setDepartments(r.departments)).catch(() => undefined);
  }, [me]);
  useEffect(() => {
    if (!existing) return;
    setF((p: any) => ({ ...p, ...Object.fromEntries(Object.entries(existing.data ?? {}).filter(([, v]) => v !== undefined && v !== null)) }));
  }, [existing?.id]);
  if (loading) return <div className="max-w-public mx-auto px-4 py-10"><LoadingBlock /></div>;
  if (!me) return <Navigate to="/sign-in?next=/onboarding/department" replace />;
  const locked = existing && ['SUBMITTED', 'IN_REVIEW', 'APPROVED', 'REJECTED', 'SUSPENDED'].includes(existing.status);
  const draft = { ...f };
  const saveDraft = async (): Promise<any> => {
    const r = await api('/api/v1/verification-requests', { body: { type: 'DEPARTMENT_OFFICER', data: draft, consent: f.consent } });
    return r.request;
  };
  const submit = async () => {
    setBusy(true); setErr(null);
    try {
      const req = existing && ['EMAIL_CONFIRMED', 'CHANGES_REQUESTED'].includes(existing.status) ? existing : await saveDraft();
      const r = await api(`/api/v1/verification-requests/${req.id}/submit`, { body: { consent: true, data: draft, expectedVersion: req.lockVersion } });
      setFlash(`Request ${r.request.caseNumber} submitted for independent review.`);
      await refresh(); await mine.refetch();
    } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  return (
    <div className="min-h-screen bg-paper">
      <header className="border-b border-rule bg-sheet">
        <div className="max-w-public mx-auto px-4 md:px-6 h-16 flex items-center justify-between gap-4">
          <Link to="/" aria-label="PilotDocket home"><Logo size={26} /></Link>
          <div className="flex items-center gap-3 text-[13.5px]">
            <Link to="/verification-status" className="text-muted hover:text-ink">Verification status</Link>
            <Link to="/challenges" className="text-muted hover:text-ink hidden sm:inline">Challenges</Link>
          </div>
        </div>
      </header>
      <div className="max-w-4xl mx-auto px-4 md:px-6 py-8 md:py-10">
      <StepProgress steps={['Verify email', 'Organisation details', 'Independent review']} current={2} />
      <PageHeader kicker="Department onboarding" title="Request officer access" description="Complete the fields below, review and consent. A private draft is saved on the server; submission needs a confirmed email and an independent platform decision." />
      {!me.user.emailVerified && <Notice kind="warn">Confirm your email address first. <Link to="/verify-email" className="link">Resend verification</Link></Notice>}
      {locked && <Notice kind="info">Your latest request is {humanise(existing!.status)}. <Link to="/verification-status" className="link">Check its status</Link>.</Notice>}
      {flash && <Notice kind="good" live>{flash}</Notice>}
      {err ? <div className="mt-3"><ErrorPanel error={err} /></div> : null}
      <form className="sheet p-5 mt-4 space-y-5" onSubmit={(e) => e.preventDefault()}>
        <fieldset disabled={Boolean(locked)} className="space-y-5">
          <div className="grid md:grid-cols-2 gap-4">
            <Field label="Full name" htmlFor="od-name"><Input id="od-name" value={f.fullName} onChange={(e) => set('fullName', e.target.value)} /></Field>
            <Field label="Work email" htmlFor="od-email"><Input id="od-email" type="email" value={f.workEmail} onChange={(e) => set('workEmail', e.target.value)} /></Field>
            <Field label="State" htmlFor="od-state" hint="Use invented examples in the demo, e.g. Gujarat."><Input id="od-state" value={f.state} onChange={(e) => set('state', e.target.value)} /></Field>
            <Field label="District" htmlFor="od-district"><Input id="od-district" value={f.district} onChange={(e) => set('district', e.target.value)} /></Field>
          </div>
          <div className="rule-t pt-4">
            <p className="kicker mb-2">Department</p>
            <div className="grid md:grid-cols-2 gap-4">
              <Field label="Existing or new department?" htmlFor="od-choice">
                <Select id="od-choice" value={f.departmentChoice} onChange={(e) => set('departmentChoice', e.target.value)}>
                  <option value="new">Request a new department or unit</option>
                  <option value="existing">Join an approved department</option>
                </Select>
              </Field>
              {f.departmentChoice === 'existing' ? (
                <Field label="Approved department" htmlFor="od-existing">
                  <Select id="od-existing" value={f.existingDepartmentId} onChange={(e) => set('existingDepartmentId', e.target.value)}>
                    <option value="">Select a department</option>
                    {departments.map((d) => <option key={d.id} value={d.id}>{d.name} ({d.district})</option>)}
                  </Select>
                </Field>
              ) : (
                <Field label="Proposed department or unit name" htmlFor="od-proposed" hint="A free-text name creates only a draft organisation for review. It never grants authority."><Input id="od-proposed" value={f.proposedDepartmentName} onChange={(e) => set('proposedDepartmentName', e.target.value)} /></Field>
              )}
              <Field label="Official unit" htmlFor="od-unit"><Input id="od-unit" value={f.officialUnit} onChange={(e) => set('officialUnit', e.target.value)} /></Field>
              <Field label="Designation" htmlFor="od-desig"><Input id="od-desig" value={f.designation} onChange={(e) => set('designation', e.target.value)} /></Field>
              <Field label="Office reference" htmlFor="od-ref"><Input id="od-ref" value={f.officeReference} onChange={(e) => set('officeReference', e.target.value)} /></Field>
              <Field label="Reason for access" htmlFor="od-reason"><Textarea id="od-reason" value={f.reasonForAccess} onChange={(e) => set('reasonForAccess', e.target.value)} /></Field>
            </div>
          </div>
          <div className="rule-t pt-4">
            <p className="kicker mb-2">Authority</p>
            <div className="grid md:grid-cols-2 gap-4">
              <Field label="Authorisation method" htmlFor="od-method">
                <Select id="od-method" value={f.authorisationMethod} onChange={(e) => set('authorisationMethod', e.target.value)}>
                  <option value="letter">Authorisation letter</option>
                  <option value="sponsor">Named official sponsor</option>
                </Select>
              </Field>
              <Field label="Authorisation letter (PDF, PNG or JPEG; synthetic only)" htmlFor="od-letter">
                <Input id="od-letter" type="file" accept=".pdf,.png,.jpg,.jpeg" onChange={async (e) => {
                  const file = e.target.files?.[0]; if (!file) return;
                  setUploading(true); setErr(null);
                  try { const up = await uploadOnboardingFile(file); set('authorisationLetterFileId', up.id); setFlash(`Attached ${up.name} privately.`); }
                  catch (e2) { setErr(e2); } finally { setUploading(false); }
                }} />
                <p className="hint">{uploading ? 'Uploading…' : f.authorisationLetterFileId ? 'Private letter attached.' : 'Required for unrecognised email domains when using a letter.'}</p>
              </Field>
              <Field label="Sponsor name" htmlFor="od-sname"><Input id="od-sname" value={f.sponsorName} onChange={(e) => set('sponsorName', e.target.value)} /></Field>
              <Field label="Sponsor work email" htmlFor="od-semail"><Input id="od-semail" type="email" value={f.sponsorEmail} onChange={(e) => set('sponsorEmail', e.target.value)} /></Field>
              <Field label="Sponsor designation" htmlFor="od-sdesig"><Input id="od-sdesig" value={f.sponsorDesignation} onChange={(e) => set('sponsorDesignation', e.target.value)} /></Field>
            </div>
            <p className="hint mt-2">Never upload Aadhaar, personal identity scans or real departmental documents. Existing departments need a named sponsor.</p>
          </div>
          <div className="rule-t pt-4">
            <Checkbox label="I consent to an independent platform reviewer checking these details and recorded evidence for this prototype. I understand this is not a government certification." checked={Boolean(f.consent)} onChange={(v) => set('consent', v)} />
          </div>
          <div className="flex flex-wrap gap-2 rule-t pt-4">
            <ActionButton variant="secondary" busy={busy && false} disabled={Boolean(locked) || !me.user.emailVerified} onClick={async () => { setErr(null); try { await saveDraft(); setFlash('Draft saved on the server.'); await mine.refetch(); } catch (e) { setErr(e); } }}>Save private draft</ActionButton>
            <ActionButton busy={busy} disabled={Boolean(locked) || !me.user.emailVerified} onClick={submit}>Submit for independent review</ActionButton>
          </div>
        </fieldset>
      </form>
      <div className="mt-4 text-sm text-muted">Already submitted? <Link to="/verification-status" className="link">Track status and corrections</Link>.</div>
      </div>
    </div>
  );
}

export function OnboardingStartupPage() {
  const { me, loading, refresh } = useAuth();
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const [f, setF] = useState<any>({
    representativeName: '', organisationName: '', operatingLocation: '', state: '', district: '', sector: 'sanitation', foundedDate: '',
    productSummary: '', capabilityTags: ['routing'], serviceAreas: '', readinessEvidence: '', readinessFileIds: [],
    turnoverLakh: 0, turnoverUnit: 'INR_LAKH', turnoverPeriod: 'Last financial year (FY 2025-26)', yearsOperating: 0,
    recognitionReference: '', financialFileIds: [], contactPermission: false, directoryOptIn: false, consent: false
  });
  const set = (k: string, v: any) => setF((p: any) => ({ ...p, [k]: v }));
  const mine = useQuery<{ requests: any[] }>({ queryKey: ['my-verification'], queryFn: () => api('/api/v1/verification-requests/mine'), enabled: Boolean(me) });
  const existing = mine.data?.requests?.find((r) => r.type === 'STARTUP');
  useEffect(() => { if (me) setF((p: any) => ({ ...p, representativeName: p.representativeName || me.user.name })); }, [me]);
  useEffect(() => {
    if (!existing?.data) return;
    setF((p: any) => ({ ...p, ...Object.fromEntries(Object.entries(existing.data ?? {}).filter(([, v]) => v !== undefined && v !== null)) }));
  }, [existing?.id]);
  if (loading) return <div className="max-w-public mx-auto px-4 py-10"><LoadingBlock /></div>;
  if (!me) return <Navigate to="/sign-in?next=/onboarding/startup" replace />;
  const locked = existing && ['SUBMITTED', 'IN_REVIEW', 'APPROVED', 'REJECTED', 'SUSPENDED'].includes(existing.status);
  const payload = () => ({
    ...f,
    serviceAreas: typeof f.serviceAreas === 'string' ? f.serviceAreas.split(',').map((s: string) => s.trim()).filter(Boolean) : (f.serviceAreas ?? []),
    turnoverLakh: Number(f.turnoverLakh) || 0, yearsOperating: Number(f.yearsOperating) || 0,
    foundedDate: f.foundedDate || null, recognitionReference: f.recognitionReference || null,
    readinessFileIds: f.readinessFileIds ?? [], financialFileIds: f.financialFileIds ?? []
  });
  const saveDraft = async () => {
    const r = await api('/api/v1/verification-requests', { body: { type: 'STARTUP', data: payload(), consent: f.consent } });
    return r.request;
  };
  const submit = async () => {
    setBusy(true); setErr(null);
    try {
      const req = existing && ['EMAIL_CONFIRMED', 'CHANGES_REQUESTED'].includes(existing.status) ? existing : await saveDraft();
      const r = await api(`/api/v1/verification-requests/${req.id}/submit`, { body: { consent: true, data: payload(), expectedVersion: req.lockVersion } });
      setFlash(`Request ${r.request.caseNumber} submitted for independent review.`);
      await refresh(); await mine.refetch();
    } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  const upload = async (file: File, key: 'readinessFileIds' | 'financialFileIds') => {
    setUploading(true); setErr(null);
    try { const up = await uploadOnboardingFile(file); set(key, [...(f[key] ?? []), up.id]); setFlash(`Attached ${up.name} privately.`); }
    catch (e) { setErr(e); } finally { setUploading(false); }
  };
  return (
    <div className="min-h-screen bg-paper">
      <header className="border-b border-rule bg-sheet">
        <div className="max-w-public mx-auto px-4 md:px-6 h-16 flex items-center justify-between gap-4">
          <Link to="/" aria-label="PilotDocket home"><Logo size={26} /></Link>
          <div className="flex items-center gap-3 text-[13.5px]">
            <Link to="/verification-status" className="text-muted hover:text-ink">Verification status</Link>
            <Link to="/challenges" className="text-muted hover:text-ink hidden sm:inline">Challenges</Link>
          </div>
        </div>
      </header>
      <div className="max-w-4xl mx-auto px-4 md:px-6 py-8 md:py-10">
      <StepProgress steps={['Verify email', 'Organisation details', 'Independent review']} current={2} />
      <PageHeader kicker="Startup onboarding" title="Request startup review" description="Tell reviewers what your organisation does and show readiness evidence. Financial files, letters and contacts stay private and never appear in directory search." />
      {!me.user.emailVerified && <Notice kind="warn">Confirm your email address first. <Link to="/verify-email" className="link">Resend verification</Link></Notice>}
      {locked && <Notice kind="info">Your latest request is {humanise(existing!.status)}. <Link to="/verification-status" className="link">Check its status</Link>.</Notice>}
      {flash && <Notice kind="good" live>{flash}</Notice>}
      {err ? <div className="mt-3"><ErrorPanel error={err} /></div> : null}
      <form className="sheet p-5 mt-4 space-y-5" onSubmit={(e) => e.preventDefault()}>
        <fieldset disabled={Boolean(locked)} className="space-y-5">
          <div className="grid md:grid-cols-2 gap-4">
            <Field label="Representative name" htmlFor="os-rep"><Input id="os-rep" value={f.representativeName} onChange={(e) => set('representativeName', e.target.value)} /></Field>
            <Field label="Organisation name" htmlFor="os-org" hint="Matching an existing organisation's name is refused unless you have an approved invitation."><Input id="os-org" value={f.organisationName} onChange={(e) => set('organisationName', e.target.value)} /></Field>
            <Field label="Operating location" htmlFor="os-loc"><Input id="os-loc" value={f.operatingLocation} onChange={(e) => set('operatingLocation', e.target.value)} /></Field>
            <Field label="State" htmlFor="os-state"><Input id="os-state" value={f.state} onChange={(e) => set('state', e.target.value)} /></Field>
            <Field label="District" htmlFor="os-district"><Input id="os-district" value={f.district} onChange={(e) => set('district', e.target.value)} /></Field>
            <Field label="Sector" htmlFor="os-sector"><Input id="os-sector" value={f.sector} onChange={(e) => set('sector', e.target.value)} /></Field>
            <Field label="Founding date" htmlFor="os-founded"><Input id="os-founded" type="date" value={f.foundedDate ?? ''} onChange={(e) => set('foundedDate', e.target.value)} /></Field>
            <Field label="Service areas" hint="Comma-separated, e.g. Vadodara, Surat." htmlFor="os-areas"><Input id="os-areas" value={Array.isArray(f.serviceAreas) ? f.serviceAreas.join(', ') : f.serviceAreas} onChange={(e) => set('serviceAreas', e.target.value)} /></Field>
          </div>
          <Field label="Product summary" htmlFor="os-summary"><Textarea id="os-summary" value={f.productSummary} onChange={(e) => set('productSummary', e.target.value)} /></Field>
          <div>
            <p className="label">Capability tags</p>
            <div className="flex flex-wrap gap-3 mt-1">{TAG_OPTIONS.map((t) => (
              <Checkbox key={t} label={t} checked={f.capabilityTags.includes(t)} onChange={(v) => set('capabilityTags', v ? [...new Set([...f.capabilityTags, t])] : f.capabilityTags.filter((x: string) => x !== t))} />
            ))}</div>
            <p className="hint">Normalised lowercase tags. Relevance counts distinct requested tags present; it never affects eligibility or score.</p>
          </div>
          <Field label="Readiness evidence" hint="Describe field readiness. A reviewer records readiness separately; unverified is not the same as ineligible." htmlFor="os-ready"><Textarea id="os-ready" value={f.readinessEvidence} onChange={(e) => set('readinessEvidence', e.target.value)} /></Field>
          <div className="grid md:grid-cols-3 gap-4">
            <Field label="Turnover" htmlFor="os-turn"><Input id="os-turn" type="number" min={0} value={f.turnoverLakh} onChange={(e) => set('turnoverLakh', e.target.value)} /></Field>
            <Field label="Turnover unit" htmlFor="os-turn-unit"><Select id="os-turn-unit" value={f.turnoverUnit} onChange={(e) => set('turnoverUnit', e.target.value)}><option value="INR_LAKH">₹ lakh</option><option value="INR">₹ rupees</option></Select></Field>
            <Field label="Turnover period" htmlFor="os-period"><Input id="os-period" value={f.turnoverPeriod} onChange={(e) => set('turnoverPeriod', e.target.value)} /></Field>
            <Field label="Years operating" htmlFor="os-years"><Input id="os-years" type="number" min={0} value={f.yearsOperating} onChange={(e) => set('yearsOperating', e.target.value)} /></Field>
            <Field label="Recognition reference (optional)" hint="Stored as an unverified reference only. It never displays DPIIT or government verification." htmlFor="os-recog"><Input id="os-recog" value={f.recognitionReference ?? ''} onChange={(e) => set('recognitionReference', e.target.value)} /></Field>
          </div>
          <div className="grid md:grid-cols-2 gap-4">
            <Field label="Readiness evidence file (PDF, PNG or JPEG)" htmlFor="os-ready-file">
              <Input id="os-ready-file" type="file" accept=".pdf,.png,.jpg,.jpeg" onChange={(e) => { const file = e.target.files?.[0]; if (file) upload(file, 'readinessFileIds'); }} />
              <p className="hint">{uploading ? 'Uploading…' : `${f.readinessFileIds?.length ?? 0} private file(s) attached.`}</p>
            </Field>
            <Field label="Financial evidence file (private; optional)" htmlFor="os-fin-file">
              <Input id="os-fin-file" type="file" accept=".pdf,.png,.jpg,.jpeg" onChange={(e) => { const file = e.target.files?.[0]; if (file) upload(file, 'financialFileIds'); }} />
              <p className="hint">{f.financialFileIds?.length ?? 0} private financial file(s) attached. Never shown in directory search.</p>
            </Field>
          </div>
          <div className="space-y-2 rule-t pt-4">
            <Checkbox label="Reviewers may contact this representative about this request. Contact details stay private." checked={Boolean(f.contactPermission)} onChange={(v) => set('contactPermission', v)} />
            <Checkbox label="Include my approved profile in the department directory for discovery. I can opt out later without erasing existing applications." checked={Boolean(f.directoryOptIn)} onChange={(v) => set('directoryOptIn', v)} />
            <Checkbox label="I consent to an independent platform reviewer checking these details and documents. I understand approval is a prototype review, not a government certificate." checked={Boolean(f.consent)} onChange={(v) => set('consent', v)} />
          </div>
          <div className="flex flex-wrap gap-2 rule-t pt-4">
            <ActionButton variant="secondary" disabled={Boolean(locked) || !me.user.emailVerified} onClick={async () => { setErr(null); try { await saveDraft(); setFlash('Draft saved on the server.'); await mine.refetch(); } catch (e) { setErr(e); } }}>Save private draft</ActionButton>
            <ActionButton busy={busy} disabled={Boolean(locked) || !me.user.emailVerified} onClick={submit}>Submit for independent review</ActionButton>
          </div>
        </fieldset>
      </form>
      <div className="mt-4 text-sm text-muted">Already submitted? <Link to="/verification-status" className="link">Track status and corrections</Link>.</div>
      </div>
    </div>
  );
}

export function AccountPage() {
  const { me, loading, refresh, selectWorkspace, logout } = useAuth();
  const qc = useQueryClient();
  const nav = useNavigate();
  const [name, setName] = useState('');
  const [prefs, setPrefs] = useState({ inApp: true, email: false });
  const [flash, setFlash] = useState<string | null>(null);
  const [err, setErr] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (me) { setName(me.user.name); setPrefs(me.user.notificationPrefs); }
  }, [me?.user.id]);
  if (loading) return <div className="max-w-public mx-auto px-4 py-10"><LoadingBlock /></div>;
  if (!me) return <Navigate to="/sign-in?next=/account" replace />;
  const save = async () => {
    setBusy(true); setErr(null); setFlash(null);
    try { await api('/api/v1/auth/me', { method: 'PATCH', body: { name, notificationPrefs: prefs } }); await refresh(); setFlash('Profile saved.'); }
    catch (e) { setErr(e); } finally { setBusy(false); }
  };
  return (
    <div className="max-w-public mx-auto px-4 md:px-6 py-8 md:py-10">
      <PageHeader kicker="Account" title={me.user.name} description={`${me.user.email} · email ${me.user.emailVerified ? 'confirmed' : 'not confirmed'}${me.user.platformAdmin ? ' · platform administrator' : ''}`} actions={<><Link to="/account/security" className="btn-secondary">Security and sessions</Link><Link to="/notifications" className="btn-secondary">Notifications</Link></>} />
      {flash && <Notice kind="good" live>{flash}</Notice>}
      {err ? <ErrorPanel error={err} /> : null}
      <div className="grid lg:grid-cols-2 gap-6">
        <Card>
          <h2 className="font-semibold">Approved workspaces</h2>
          <p className="text-sm text-muted mt-1">A workspace comes from an active membership. Selecting one grants no extra rights; permissions are rechecked on every request.</p>
          <ul className="mt-4 space-y-2">
            {me.workspaces.map((w) => (
              <li key={w.membershipId} className="flex flex-wrap items-center justify-between gap-2 border border-rule rounded p-3">
                <div><p className="font-medium text-sm">{w.organisationName}</p><p className="text-[13px] text-muted">{roleLabel(w.role)}{w.suspended ? ' · suspended' : ''}</p></div>
                {me.activeWorkspace?.membershipId === w.membershipId ? <span className="status-good">Active</span> : <ActionButton variant="secondary" className="btn-sm" onClick={async () => { await selectWorkspace(w.membershipId); nav(roleHome(w.role)); }}>Switch to this workspace</ActionButton>}
              </li>
            ))}
            {me.workspaces.length === 0 && <li className="text-sm text-muted">No approved workspace. <Link to="/verification-status" className="link">Check your request status</Link>.</li>}
          </ul>
          {me.workspaces.length > 0 && me.activeWorkspace && <ActionButton variant="ghost" className="btn-sm mt-3" onClick={async () => { await selectWorkspace(null); }}>Clear active workspace</ActionButton>}
        </Card>
        <Card>
          <h2 className="font-semibold">Profile and notification preferences</h2>
          <div className="mt-3 space-y-4">
            <Field label="Display name" htmlFor="ac-name"><Input id="ac-name" value={name} onChange={(e) => setName(e.target.value)} /></Field>
            <Checkbox label="In-app notifications" checked={prefs.inApp} onChange={(v) => setPrefs((p) => ({ ...p, inApp: v }))} />
            <Checkbox label="Email notifications (local mail catcher in this prototype)" checked={prefs.email} onChange={(v) => setPrefs((p) => ({ ...p, email: v }))} />
            <ActionButton busy={busy} onClick={save}>Save profile</ActionButton>
          </div>
        </Card>
        {me.startupProfile && (
          <Card><h2 className="font-semibold">Startup review facts</h2>
            <dl className="grid grid-cols-2 gap-3 text-sm mt-3">
              <div><dt className="kicker">Identity reviewed</dt><dd>{me.startupProfile.identityReviewed ? 'Yes' : 'No'}</dd></div>
              <div><dt className="kicker">Field ready</dt><dd>{me.startupProfile.fieldReady ? 'Yes' : 'No'}</dd></div>
              <div><dt className="kicker">Directory opt-in</dt><dd>{me.startupProfile.consentedDirectory ? 'Yes' : 'No'}</dd></div>
              <div><dt className="kicker">Tags</dt><dd>{me.startupProfile.tags.join(', ') || '—'}</dd></div>
            </dl>
            <p className="text-[13px] text-muted mt-3">Unverified is not the same as ineligible. Opting out removes future directory discovery without erasing existing applications or agreements.</p>
          </Card>
        )}
        <Card><h2 className="font-semibold">Sign out</h2><p className="text-sm text-muted mt-1">Sign out on this browser, or end every session from Security.</p><div className="flex gap-2 mt-3"><ActionButton variant="secondary" onClick={async () => { await logout('/'); }}>Sign out</ActionButton><Link to="/account/security" className="btn-ghost">Manage sessions</Link></div></Card>
      </div>
    </div>
  );
}

export function AccountSecurityPage() {
  const { me, loading, logout } = useAuth();
  const nav = useNavigate();
  const sessions = useQuery<{ sessions: any[] }>({ queryKey: ['sessions'], queryFn: () => api('/api/v1/auth/me/sessions'), enabled: Boolean(me) });
  const [cur, setCur] = useState(''); const [next, setNext] = useState(''); const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false); const [flash, setFlash] = useState<string | null>(null); const [err, setErr] = useState<unknown>(null);
  if (loading) return <div className="max-w-public mx-auto px-4 py-10"><LoadingBlock /></div>;
  if (!me) return <Navigate to="/sign-in?next=/account/security" replace />;
  return (
    <div className="max-w-public mx-auto px-4 md:px-6 py-8 md:py-10">
      <PageHeader kicker="Account security" title="Password and active sessions" description="Sessions are revocable server-side. Completing a password reset, suspension or sign-out-everywhere revokes them immediately." actions={<Link to="/account" className="btn-secondary">Back to account</Link>} />
      {flash && <Notice kind="good" live>{flash}</Notice>}
      {err ? <ErrorPanel error={err} /> : null}
      <div className="grid lg:grid-cols-2 gap-6">
        <Card>
          <h2 className="font-semibold">Change password</h2>
          <form className="mt-3 space-y-4" onSubmit={async (e) => { e.preventDefault(); setBusy(true); setErr(null); setFlash(null); try { const r = await api('/api/v1/auth/me/password', { body: { currentPassword: cur, newPassword: next, passwordConfirm: confirm } }); setFlash(r.message); setCur(''); setNext(''); setConfirm(''); sessions.refetch(); } catch (e2) { setErr(e2); } finally { setBusy(false); } }}>
            <Field label="Current password" htmlFor="sec-cur"><Input id="sec-cur" type="password" autoComplete="current-password" required value={cur} onChange={(e) => setCur(e.target.value)} /></Field>
            <Field label="New password" htmlFor="sec-new"><Input id="sec-new" type="password" autoComplete="new-password" required value={next} onChange={(e) => setNext(e.target.value)} /></Field>
            <Field label="Confirm new password" htmlFor="sec-conf"><Input id="sec-conf" type="password" autoComplete="new-password" required value={confirm} onChange={(e) => setConfirm(e.target.value)} /></Field>
            <ActionButton type="submit" busy={busy}>Change password</ActionButton>
          </form>
        </Card>
        <Card>
          <div className="flex items-center justify-between gap-3">
            <h2 className="font-semibold">Active sessions</h2>
            <ActionButton variant="danger" className="btn-sm" onClick={async () => { setErr(null); try { await api('/api/v1/auth/logout-all', { method: 'POST', body: {} }); await logout('/'); } catch (e2) { setErr(e2); } }}>Sign out everywhere</ActionButton>
          </div>
          {sessions.isLoading ? <LoadingBlock rows={2} /> : sessions.isError ? <ErrorPanel error={sessions.error} onRetry={() => sessions.refetch()} /> : (
            <ul className="mt-4 space-y-2">
              {(sessions.data?.sessions ?? []).map((s) => (
                <li key={s.id} className="border border-rule rounded p-3 text-sm">
                  <div className="flex flex-wrap justify-between gap-2"><span className="font-medium">{s.current ? 'This browser' : 'Other session'}</span>{!s.current && <ActionButton variant="secondary" className="btn-sm" onClick={async () => { await api(`/api/v1/auth/me/sessions/${s.id}`, { method: 'DELETE' }); sessions.refetch(); }}>Sign out</ActionButton>}</div>
                  <p className="text-[13px] text-muted mt-1 break-all">{s.userAgent || 'Unknown browser'}</p>
                  <p className="text-[12px] text-muted mt-1">Last used {fmtIST(s.lastUsedAt)} · expires {fmtIST(s.expiresAt)}</p>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </div>
  );
}

export function NotificationsPage() {
  const { me, loading } = useAuth();
  const qc = useQueryClient();
  const nav = useNavigate();
  const q = useQuery<{ unreadCount: number; items: any[] }>({ queryKey: ['notifications'], queryFn: () => api('/api/v1/notifications'), enabled: Boolean(me) });
  if (loading) return <div className="max-w-public mx-auto px-4 py-10"><LoadingBlock /></div>;
  if (!me) return <Navigate to="/sign-in?next=/notifications" replace />;
  const refresh = () => { q.refetch(); qc.invalidateQueries({ queryKey: ['notifications-unread'] }); };
  const content = (
    <>
      <PageHeader kicker="Notifications" title="What changed" description="Scoped in-app notifications. Each link is rechecked when you open it; private file names and confidential details never appear in mail." actions={(q.data?.unreadCount ?? 0) > 0 ? <ActionButton variant="secondary" onClick={async () => { await api('/api/v1/notifications/read-all', { body: {} }); refresh(); }}>Mark all read</ActionButton> : undefined} />
      {q.isLoading ? <LoadingBlock rows={3} /> : q.isError ? <ErrorPanel error={q.error} onRetry={() => q.refetch()} /> : (q.data?.items ?? []).length === 0 ? <EmptyState title="Nothing needs your attention yet">Notifications appear on submission, correction requests, approvals, invitations, public answers, selection, milestone due dates, disputed evidence, validation and finance actions.</EmptyState> : (
        <ul className="space-y-2">
          {q.data!.items.map((n) => (
            <li key={n.id} className={`sheet p-4 ${n.readAt ? '' : 'border-l-4 border-l-teal'}`}>
              <div className="flex flex-wrap justify-between gap-2">
                <p className="font-medium text-sm">{n.title} {!n.readAt && <span className="status-pending ml-1">Unread</span>}</p>
                <span className="text-[12px] text-muted">{fmtIST(n.createdAt)}</span>
              </div>
              <p className="text-sm text-muted mt-1">{n.body}</p>
              <div className="flex flex-wrap gap-2 mt-3">
                {n.link && <ActionButton variant="secondary" className="btn-sm" onClick={async () => { if (!n.readAt) { try { await api(`/api/v1/notifications/${n.id}/read`, { body: {} }); } catch { /* keep link working */ } refresh(); } nav(n.link); }}>Open</ActionButton>}
                {!n.readAt && <ActionButton variant="ghost" className="btn-sm" onClick={async () => { await api(`/api/v1/notifications/${n.id}/read`, { body: {} }); refresh(); }}>Mark read</ActionButton>}
              </div>
            </li>
          ))}
        </ul>
      )}
    </>
  );
  return me.activeWorkspace ? <div className="max-w-public mx-auto px-4 md:px-6 py-8">{content}</div> : <div className="max-w-public mx-auto px-4 md:px-6 py-8">{content}</div>;
}

export { downloadFile };
