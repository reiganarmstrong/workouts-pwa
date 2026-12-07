import { ScanFace } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { InsetGroup, InsetRow } from '@/components/ui/grouped-list';
import { Input } from '@/components/ui/input';
import { ApiClientError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { formatWebAuthnError, isWebAuthnSupported } from '@/lib/webauthn';

export function LoginScreen() {
  const { login, loginWithPasskey } = useAuth();
  const webAuthnSupported = isWebAuthnSupported();

  const [showPasswordForm, setShowPasswordForm] = useState(!webAuthnSupported);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [submittingPassword, setSubmittingPassword] = useState(false);
  const [submittingPasskey, setSubmittingPasskey] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const busy = submittingPassword || submittingPasskey;

  const handlePasskeySignIn = async () => {
    setError(null);
    setSubmittingPasskey(true);
    try {
      await loginWithPasskey(username.trim() || undefined);
    } catch (err) {
      setError(formatWebAuthnError(err, 'login'));
    } finally {
      setSubmittingPasskey(false);
    }
  };

  const handlePasswordSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmittingPassword(true);
    try {
      await login({ username, password });
    } catch (err) {
      if (err instanceof ApiClientError) {
        setError(err.message);
      } else {
        setError('Unable to sign in. Please check your connection and try again.');
      }
    } finally {
      setSubmittingPassword(false);
    }
  };

  return (
    <div
      className="flex min-h-[100dvh] flex-col justify-center bg-grouped text-label"
      style={{
        paddingTop: 'calc(var(--safe-top) + 24px)',
        paddingBottom: 'calc(var(--safe-bottom) + 24px)',
      }}
    >
      <div className="mx-auto w-full max-w-[440px]">
        <div className="flex flex-col items-center px-6 pb-8 text-center">
          <img
            src="/icons/icon.svg"
            alt="Workouts"
            className="mb-4 h-[72px] w-[72px] rounded-[16px] shadow-sm"
          />
          <h1 className="text-title1 text-label">Workouts</h1>
          <p className="mt-1.5 text-callout text-label-secondary">
            Sign in to sync your routines and training history.
          </p>
        </div>

        {webAuthnSupported ? (
          <div className="px-4 pb-4">
            <Button
              type="button"
              variant="primary"
              fullWidth
              disabled={busy}
              onClick={() => void handlePasskeySignIn()}
            >
              <ScanFace className="h-5 w-5" aria-hidden="true" />
              {submittingPasskey ? 'Waiting for passkey…' : 'Sign in with passkey'}
            </Button>
          </div>
        ) : null}

        {showPasswordForm ? (
          <form onSubmit={handlePasswordSubmit} className="pt-2">
            <InsetGroup>
              <InsetRow>
                <label className="sr-only" htmlFor="login-username">
                  Username
                </label>
                <Input
                  id="login-username"
                  name="username"
                  type="text"
                  autoCapitalize="none"
                  autoCorrect="off"
                  autoComplete="username webauthn"
                  placeholder="Username"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  required
                />
              </InsetRow>
              <InsetRow>
                <label className="sr-only" htmlFor="login-password">
                  Password
                </label>
                <Input
                  id="login-password"
                  name="password"
                  type="password"
                  autoComplete="current-password"
                  placeholder="Password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                />
              </InsetRow>
            </InsetGroup>

            {error ? (
              <p role="alert" className="px-6 pt-4 text-center text-footnote text-ios-red">
                {error}
              </p>
            ) : null}

            <div className="px-4 pt-5">
              <Button
                type="submit"
                variant={webAuthnSupported ? 'secondary' : 'primary'}
                fullWidth
                disabled={busy}
              >
                {submittingPassword ? 'Signing in…' : 'Sign in with password'}
              </Button>
            </div>
          </form>
        ) : (
          <>
            {error ? (
              <p role="alert" className="px-6 pt-2 text-center text-footnote text-ios-red">
                {error}
              </p>
            ) : null}
            <div className="flex justify-center pt-1">
              <Button
                type="button"
                variant="plain"
                disabled={busy}
                onClick={() => {
                  setError(null);
                  setShowPasswordForm(true);
                }}
              >
                Use password instead
              </Button>
            </div>
          </>
        )}

        <p className="px-8 pt-6 text-center text-footnote text-label-secondary">
          New accounts require a single-use invite link from an admin.
        </p>
      </div>
    </div>
  );
}
