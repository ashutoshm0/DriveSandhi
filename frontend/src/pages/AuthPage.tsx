import { useState, type FormEvent } from 'react';
import { ArrowRight, Check, Lock, Settings2 } from 'lucide-react';
import { api } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { BrandLogo } from '../components/BrandLogo';
import { RecaptchaWidget } from '../components/RecaptchaWidget';

function GoogleMark() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.52 12.27c0-.85-.08-1.68-.22-2.48H12v4.69h6.46a5.52 5.52 0 0 1-2.4 3.62v3h3.88c2.27-2.09 3.58-5.17 3.58-8.83Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.07 7.94-2.9l-3.88-3c-1.07.72-2.45 1.15-4.06 1.15-3.12 0-5.77-2.11-6.71-4.95H1.28v3.1A12 12 0 0 0 12 24Z"
      />
      <path
        fill="#FBBC05"
        d="M5.29 14.3a7.2 7.2 0 0 1 0-4.6V6.6H1.28a12 12 0 0 0 0 10.8l4.01-3.1Z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.76 0 3.34.6 4.58 1.79l3.44-3.44C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.28 6.6l4.01 3.1c.94-2.84 3.59-4.95 6.71-4.95Z"
      />
    </svg>
  );
}

export function AuthPage({
  authError,
  onOpenSetup,
}: {
  authError: string | null;
  onOpenSetup: () => void;
}) {
  const { authConfig, setUser } = useAuth();
  const { pushToast } = useToast();
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [recaptchaToken, setRecaptchaToken] = useState<string | null>(null);
  const [recaptchaReset, setRecaptchaReset] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(authError);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      if (mode === 'register') {
        const res = await api.auth.register({
          name,
          email,
          password,
          recaptchaToken: recaptchaToken ?? undefined,
        });
        setUser(res.user);
        pushToast('Account created. Connect a Google Drive to start uploading.', 'success');
      } else {
        const res = await api.auth.login({
          email,
          password,
          recaptchaToken: recaptchaToken ?? undefined,
        });
        setUser(res.user);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not sign in.');
      if (authConfig?.recaptchaEnabled) {
        setRecaptchaReset((v) => v + 1);
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#f6f8f7]">
      <div className="mx-auto grid min-h-screen max-w-6xl grid-cols-1 items-center gap-10 px-6 py-10 lg:grid-cols-12 lg:gap-16">
        {/* Left: visual story of joining Drives into one space */}
        <div className="lg:col-span-6">
          <BrandLogo />
          <h1 className="mt-8 text-[clamp(2rem,4vw,3.1rem)] font-bold leading-[1.08] tracking-[-0.03em] text-[#16211f]">
            All your Google Drives, joined into one simple space.
          </h1>
          <p className="mt-4 max-w-[50ch] text-base leading-relaxed text-[#5c6f6c]">
            Connect as many Gmail accounts as you already have. Upload files straight into your{' '}
            <span className="font-semibold text-[#16211f]">
              {authConfig?.driveFolderName ?? 'DriveSandhi'}
            </span>{' '}
            folder and browse everything from a single dashboard.
          </p>

          {/* Signature Sandhi visual diagram */}
          <div className="mt-9 max-w-md rounded-2xl border border-[#dde4e1] bg-white p-5">
            <div className="grid grid-cols-3 gap-2.5">
              {[
                { label: 'Personal', size: '15 GB', color: '#0e6f64', used: '62%' },
                { label: 'Work', size: '15 GB', color: '#2f6fb3', used: '28%' },
                { label: 'Archive', size: '15 GB', color: '#c77a1c', used: '14%' },
              ].map((d) => (
                <div
                  key={d.label}
                  className="rounded-xl border border-[#eef2f0] bg-[#f9fbfa] px-3 py-2.5"
                >
                  <div className="flex items-center gap-1.5">
                    <span
                      className="h-2 w-2 rounded-full"
                      style={{ backgroundColor: d.color }}
                      aria-hidden="true"
                    />
                    <span className="text-xs font-semibold text-[#16211f]">{d.label}</span>
                  </div>
                  <p className="tabular-nums mt-1 text-xs text-[#5c6f6c]">{d.size}</p>
                  <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[#e4ebe8]">
                    <div
                      className="h-full rounded-full"
                      style={{ width: d.used, backgroundColor: d.color }}
                    />
                  </div>
                </div>
              ))}
            </div>

            <div className="my-3.5 flex items-center justify-center text-xs font-medium text-[#5c6f6c]">
              <ArrowRight className="mr-1.5 h-3.5 w-3.5 rotate-90 text-[#0e6f64]" />
              Merged automatically
            </div>

            <div className="rounded-xl bg-[#f4f8f7] px-3.5 py-3">
              <div className="flex items-baseline justify-between text-xs">
                <span className="font-semibold text-[#16211f]">Unified DriveSandhi space</span>
                <span className="tabular-nums font-semibold text-[#0e6f64]">29.4 GB free</span>
              </div>
              <div className="mt-2 flex h-2.5 w-full overflow-hidden rounded-full bg-[#dde4e1]">
                <div className="h-full w-[21%] border-r border-white bg-[#0e6f64]" />
                <div className="h-full w-[9%] border-r border-white bg-[#2f6fb3]" />
                <div className="h-full w-[5%] bg-[#c77a1c]" />
              </div>
            </div>

            <ul className="mt-4 space-y-2 text-sm text-[#3f504d]">
              {[
                'Uploads go directly from your browser to Google Drive',
                'Picks the Drive with the most free space automatically',
                'Syncs back anytime with one click',
              ].map((line) => (
                <li key={line} className="flex items-start gap-2">
                  <Check className="mt-0.5 h-4 w-4 shrink-0 text-[#0e6f64]" />
                  <span>{line}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>

        {/* Right: simple auth card */}
        <div className="lg:col-span-5 lg:col-start-8">
          <div className="rounded-2xl border border-[#dde4e1] bg-white p-6 shadow-[0_8px_28px_rgba(22,33,31,0.06)] sm:p-8">
            <h2 className="text-xl font-bold tracking-[-0.02em] text-[#16211f]">
              {mode === 'login' ? 'Sign in' : 'Create your account'}
            </h2>
            <p className="mt-1 text-sm text-[#5c6f6c]">
              {authConfig?.googleConfigured
                ? 'Google sign-in automatically connects your first Drive.'
                : 'Start with email now, or add Google OAuth credentials in setup.'}
            </p>

            {authConfig?.googleConfigured ? (
              <a
                href={api.auth.googleLoginUrl()}
                className="mt-6 flex w-full items-center justify-center gap-2.5 rounded-xl border border-[#c5d0cc] bg-white px-4 py-3 text-sm font-semibold text-[#16211f] transition hover:bg-[#f6f8f7]"
              >
                <GoogleMark />
                Continue with Google
              </a>
            ) : (
              <div className="mt-6 rounded-xl border border-[#e7d4b3] bg-[#fdf7ec] p-4">
                <p className="text-sm font-semibold text-[#6b4209]">
                  Google sign-in needs one-time setup
                </p>
                <p className="mt-1 text-xs leading-relaxed text-[#7c561d]">
                  Paste your Google OAuth Client ID and Secret once to turn on one-click Drive
                  connections.
                </p>
                <button
                  type="button"
                  onClick={onOpenSetup}
                  className="mt-3 inline-flex items-center gap-1.5 rounded-lg bg-[#16211f] px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-[#293936]"
                >
                  <Settings2 className="h-3.5 w-3.5" />
                  Open Google OAuth setup
                </button>
              </div>
            )}

            <div className="my-6 flex items-center gap-3 text-xs text-[#5c6f6c]">
              <div className="h-px flex-1 bg-[#e4ebe8]" />
              <span>or use email</span>
              <div className="h-px flex-1 bg-[#e4ebe8]" />
            </div>

            <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
              {mode === 'register' && (
                <div>
                  <label htmlFor="auth-name" className="mb-1.5 block text-sm font-medium text-[#3f504d]">
                    Your name
                  </label>
                  <input
                    id="auth-name"
                    type="text"
                    required
                    autoComplete="name"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Ashutosh Mishra"
                    className="w-full rounded-xl border border-[#c5d0cc] px-3.5 py-2.5 text-sm text-[#16211f] outline-none transition focus:border-[#0e6f64]"
                  />
                </div>
              )}

              <div>
                <label htmlFor="auth-email" className="mb-1.5 block text-sm font-medium text-[#3f504d]">
                  Email address
                </label>
                <input
                  id="auth-email"
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  className="w-full rounded-xl border border-[#c5d0cc] px-3.5 py-2.5 text-sm text-[#16211f] outline-none transition focus:border-[#0e6f64]"
                />
              </div>

              <div>
                <label htmlFor="auth-password" className="mb-1.5 block text-sm font-medium text-[#3f504d]">
                  Password
                </label>
                <input
                  id="auth-password"
                  type="password"
                  required
                  minLength={mode === 'register' ? 8 : 1}
                  autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={mode === 'register' ? 'At least 8 characters' : 'Your password'}
                  className="w-full rounded-xl border border-[#c5d0cc] px-3.5 py-2.5 text-sm text-[#16211f] outline-none transition focus:border-[#0e6f64]"
                />
              </div>

              {authConfig?.recaptchaEnabled && authConfig.recaptchaSiteKey && (
                <RecaptchaWidget
                  siteKey={authConfig.recaptchaSiteKey}
                  onChange={setRecaptchaToken}
                  resetSignal={recaptchaReset}
                />
              )}

              {error && (
                <div
                  role="alert"
                  className="rounded-xl border border-[#ecc8cc] bg-[#fff5f6] px-3.5 py-2.5 text-xs font-medium text-[#922731]"
                >
                  {error}
                </div>
              )}

              <button
                type="submit"
                disabled={busy}
                className="w-full rounded-xl bg-[#0e6f64] px-4 py-3 text-sm font-semibold text-white transition hover:bg-[#0a584f] disabled:opacity-60"
              >
                {busy
                  ? 'Please wait...'
                  : mode === 'login'
                    ? 'Sign in'
                    : 'Create account'}
              </button>
            </form>

            <div className="mt-5 flex items-center justify-between text-xs text-[#5c6f6c]">
              <button
                type="button"
                onClick={() => {
                  setMode(mode === 'login' ? 'register' : 'login');
                  setError(null);
                }}
                className="font-semibold text-[#0e6f64] hover:underline"
              >
                {mode === 'login' ? 'Need an account? Create one' : 'Already have an account? Sign in'}
              </button>
              <span className="inline-flex items-center gap-1">
                <Lock className="h-3 w-3" />
                Encrypted
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
