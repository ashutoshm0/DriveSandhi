import { useState, type FormEvent } from 'react';
import { api } from '../api/client';
import { BrandLogo } from '../components/BrandLogo';
import { useAuth } from '../context/AuthContext';

export function SetupCodePage() {
  const { refreshConfig } = useAuth();
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await api.auth.submitSetupCode(code);
      await refreshConfig();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not check the setup code.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-[#f6f8f7] px-6 py-10">
      <div className="w-full max-w-md">
        <BrandLogo />
        <form
          onSubmit={(e) => void handleSubmit(e)}
          className="mt-6 space-y-4 rounded-2xl border border-[#dde4e1] bg-white p-7"
        >
          <div>
            <h1 className="text-xl font-bold tracking-[-0.02em] text-[#16211f]">Set up this site</h1>
            <p className="mt-1 text-sm leading-relaxed text-[#5c6f6c]">
              There are no accounts yet, and the first one becomes the admin. Enter the setup code from the
              server log to continue. With Docker, run{' '}
              <code className="font-mono text-xs text-[#16211f]">docker compose logs backend</code>.
            </p>
          </div>
          <div>
            <label htmlFor="setup-code" className="mb-1.5 block text-sm font-medium text-[#3f504d]">
              Setup code
            </label>
            <input
              id="setup-code"
              type="text"
              required
              autoFocus
              autoComplete="off"
              spellCheck={false}
              value={code}
              onChange={(e) => setCode(e.target.value)}
              className="w-full rounded-xl border border-[#c5d0cc] px-3.5 py-2.5 font-mono text-sm text-[#16211f] outline-none transition focus:border-[#0e6f64]"
            />
          </div>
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
            {busy ? 'Checking...' : 'Continue'}
          </button>
        </form>
      </div>
    </div>
  );
}
