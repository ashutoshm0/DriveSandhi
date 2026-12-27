import { useEffect, useState, type FormEvent } from 'react';
import { ArrowLeft, Copy, Check, ShieldCheck } from 'lucide-react';
import { api } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import type { AdminSettings } from '../lib/types';

export function SettingsPage({
  isFirstRunSetup = false,
  onBack,
}: {
  isFirstRunSetup?: boolean;
  onBack?: () => void;
}) {
  const { refreshConfig } = useAuth();
  const { pushToast } = useToast();

  const [settings, setSettings] = useState<AdminSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [googleClientId, setGoogleClientId] = useState('');
  const [googleClientSecret, setGoogleClientSecret] = useState('');
  const [googleRedirectUri, setGoogleRedirectUri] = useState('');
  const [recaptchaEnabled, setRecaptchaEnabled] = useState(false);
  const [recaptchaSiteKey, setRecaptchaSiteKey] = useState('');
  const [recaptchaSecretKey, setRecaptchaSecretKey] = useState('');
  const [saving, setSaving] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let active = true;
    api.settings
      .get()
      .then((data) => {
        if (!active) return;
        setSettings(data);
        setGoogleRedirectUri(data.googleRedirectUri);
        setRecaptchaEnabled(data.recaptchaEnabled);
        setRecaptchaSiteKey(data.recaptchaSiteKey);
      })
      .catch((err) => {
        if (active) setLoadError(err instanceof Error ? err.message : 'Could not load settings.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const updated = await api.settings.save({
        googleClientId: googleClientId.trim() || undefined,
        googleClientSecret: googleClientSecret.trim() || undefined,
        googleRedirectUri: googleRedirectUri.trim() || undefined,
        recaptchaEnabled,
        recaptchaSiteKey,
        recaptchaSecretKey: recaptchaSecretKey.trim() || undefined,
      });
      setSettings(updated);
      setGoogleClientId('');
      setGoogleClientSecret('');
      setRecaptchaSecretKey('');
      await refreshConfig();
      pushToast('Settings encrypted and saved.', 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Could not save settings.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleCopyRedirect = () => {
    if (!googleRedirectUri) return;
    void navigator.clipboard.writeText(googleRedirectUri);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  };

  if (loading) {
    return (
      <div className="mx-auto max-w-2xl py-8 text-sm text-[#5c6f6c]">Loading settings...</div>
    );
  }

  if (loadError) {
    return (
      <div className="mx-auto max-w-2xl space-y-4">
        {onBack && (
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 text-sm font-medium text-[#0e6f64] hover:underline"
          >
            <ArrowLeft className="h-4 w-4" />
            Back
          </button>
        )}
        <div className="rounded-2xl border border-[#ecc8cc] bg-[#fff5f6] p-5 text-sm text-[#922731]">
          {loadError}
        </div>
      </div>
    );
  }

  return (
    <div className={`mx-auto max-w-2xl space-y-6 ${isFirstRunSetup ? 'px-6 py-10' : ''}`}>
      {onBack && (
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 text-sm font-medium text-[#0e6f64] hover:underline"
        >
          <ArrowLeft className="h-4 w-4" />
          Back
        </button>
      )}

      <div>
        <h1 className="text-2xl font-bold tracking-[-0.02em] text-[#16211f]">
          {isFirstRunSetup ? 'Connect Google OAuth once' : 'Settings & OAuth'}
        </h1>
        <p className="mt-1 text-sm text-[#5c6f6c]">
          All secrets are encrypted with AES-256-GCM before being saved in MySQL. Environment
          variables remain supported as a fallback.
        </p>
      </div>

      <form onSubmit={(e) => void handleSave(e)} className="space-y-6">
        <section className="rounded-2xl border border-[#dde4e1] bg-white p-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-semibold text-[#16211f]">Google OAuth 2.0</h2>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[#eef4f3] px-2.5 py-0.5 text-xs font-medium text-[#0c564d]">
              <ShieldCheck className="h-3.5 w-3.5" />
              {settings?.googleConfigured
                ? `Configured (${settings.googleSource})`
                : 'Not configured'}
            </span>
          </div>

          <div className="mt-4 rounded-xl bg-[#f6f8f7] p-3.5 text-xs leading-relaxed text-[#3f504d]">
            <p className="font-semibold text-[#16211f]">Quick Google Cloud setup:</p>
            <ol className="mt-1.5 list-decimal space-y-1 pl-4">
              <li>Enable the <strong>Google Drive API</strong> in Google Cloud Console.</li>
              <li>Create an <strong>OAuth 2.0 Web Client ID</strong> and add this Authorized redirect URI:</li>
            </ol>
            <div className="mt-2 flex items-center gap-2 rounded-lg border border-[#dde4e1] bg-white px-3 py-2">
              <code className="min-w-0 flex-1 truncate font-mono text-[11px] text-[#16211f]">
                {googleRedirectUri}
              </code>
              <button
                type="button"
                onClick={handleCopyRedirect}
                className="inline-flex shrink-0 items-center gap-1 text-[11px] font-semibold text-[#0e6f64]"
              >
                {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                {copied ? 'Copied' : 'Copy'}
              </button>
            </div>
            <p className="mt-2 text-[#5c6f6c]">
              Tip: Switch your OAuth consent screen publishing status from <strong>Testing</strong>{' '}
              to <strong>In Production</strong> so Google refresh tokens do not expire every 7 days.
            </p>
          </div>

          <div className="mt-5 space-y-4">
            <div>
              <label className="mb-1.5 block text-sm font-medium text-[#3f504d]">
                Google Client ID
                {settings?.googleClientIdPreview && (
                  <span className="ml-2 text-xs font-normal text-[#5c6f6c]">
                    Current: {settings.googleClientIdPreview}
                  </span>
                )}
              </label>
              <input
                type="text"
                value={googleClientId}
                onChange={(e) => setGoogleClientId(e.target.value)}
                placeholder="Leave blank to keep existing Client ID"
                className="w-full rounded-xl border border-[#c5d0cc] px-3.5 py-2.5 text-sm text-[#16211f] outline-none focus:border-[#0e6f64]"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-sm font-medium text-[#3f504d]">
                Google Client Secret
              </label>
              <input
                type="password"
                value={googleClientSecret}
                onChange={(e) => setGoogleClientSecret(e.target.value)}
                placeholder="Leave blank to keep existing Client Secret"
                className="w-full rounded-xl border border-[#c5d0cc] px-3.5 py-2.5 text-sm text-[#16211f] outline-none focus:border-[#0e6f64]"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-sm font-medium text-[#3f504d]">
                Redirect URI
              </label>
              <input
                type="url"
                value={googleRedirectUri}
                onChange={(e) => setGoogleRedirectUri(e.target.value)}
                className="w-full rounded-xl border border-[#c5d0cc] px-3.5 py-2.5 text-sm text-[#16211f] outline-none focus:border-[#0e6f64]"
              />
            </div>
          </div>
        </section>

        <section className="rounded-2xl border border-[#dde4e1] bg-white p-6">
          <div className="flex items-center justify-between gap-4">
            <div>
              <h2 className="text-base font-semibold text-[#16211f]">Optional reCAPTCHA v2</h2>
              <p className="mt-0.5 text-xs text-[#5c6f6c]">
                Protects email login and sign-up forms. Leave off for local or private use.
              </p>
            </div>
            <label className="inline-flex cursor-pointer items-center gap-2 text-sm font-medium text-[#16211f]">
              <input
                type="checkbox"
                checked={recaptchaEnabled}
                onChange={(e) => setRecaptchaEnabled(e.target.checked)}
                className="h-4 w-4 accent-[#0e6f64]"
              />
              Enable
            </label>
          </div>

          <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-sm font-medium text-[#3f504d]">Site key</label>
              <input
                type="text"
                value={recaptchaSiteKey}
                onChange={(e) => setRecaptchaSiteKey(e.target.value)}
                placeholder="reCAPTCHA v2 checkbox site key"
                className="w-full rounded-xl border border-[#c5d0cc] px-3.5 py-2.5 text-sm text-[#16211f] outline-none focus:border-[#0e6f64]"
              />
            </div>
            <div>
              <label className="mb-1.5 block text-sm font-medium text-[#3f504d]">
                Secret key
                {settings?.recaptchaSecretSet && (
                  <span className="ml-1.5 text-xs font-normal text-[#0e6f64]">(saved)</span>
                )}
              </label>
              <input
                type="password"
                value={recaptchaSecretKey}
                onChange={(e) => setRecaptchaSecretKey(e.target.value)}
                placeholder="Leave blank to keep existing"
                className="w-full rounded-xl border border-[#c5d0cc] px-3.5 py-2.5 text-sm text-[#16211f] outline-none focus:border-[#0e6f64]"
              />
            </div>
          </div>
        </section>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={saving}
            className="rounded-xl bg-[#0e6f64] px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-[#0a584f] disabled:opacity-60"
          >
            {saving ? 'Saving...' : 'Save encrypted settings'}
          </button>
        </div>
      </form>
    </div>
  );
}
