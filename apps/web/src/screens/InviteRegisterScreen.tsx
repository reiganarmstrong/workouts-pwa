import { useNavigate } from '@tanstack/react-router';
import type { InviteValidationResponse } from '@workouts/shared';
import { useEffect, useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { InsetGroup, InsetGroupFooter, InsetGroupHeader, InsetRow } from '@/components/ui/grouped-list';
import { Input } from '@/components/ui/input';
import { api, ApiClientError } from '@/lib/api';
import { useAuth } from '@/lib/auth';

export function InviteRegisterScreen({ token }: { token: string }) {
  const { register } = useAuth();
  const navigate = useNavigate();

  const [validation, setValidation] = useState<InviteValidationResponse | null>(null);
  const [checking, setChecking] = useState(true);
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setChecking(true);
    api
      .validateInvite(token)
      .then((res) => {
        if (active) setValidation(res);
      })
      .catch(() => {
        if (active) {
          setValidation({ valid: false, status: 'not_found', expiresAt: null });
        }
      })
      .finally(() => {
        if (active) setChecking(false);
      });
    return () => {
      active = false;
    };
  }, [token]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await register({
        inviteToken: token,
        username,
        password,
        ...(displayName.trim() ? { displayName: displayName.trim() } : {}),
      });
      await navigate({ to: '/' });
    } catch (err) {
      if (err instanceof ApiClientError) {
        setError(err.message);
      } else {
        setError('Unable to create account. Please try again.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const invalidMessage =
    validation?.status === 'used'
      ? 'This invite link has already been used.'
      : validation?.status === 'revoked'
        ? 'This invite link was revoked by an admin.'
        : validation?.status === 'expired'
          ? 'This invite link has expired. Ask an admin for a new one.'
          : 'This invite link is not valid.';

  return (
    <div
      className="flex min-h-[100dvh] flex-col justify-center bg-grouped text-label"
      style={{
        paddingTop: 'calc(var(--safe-top) + 24px)',
        paddingBottom: 'calc(var(--safe-bottom) + 24px)',
      }}
    >
      <div className="mx-auto w-full max-w-[440px]">
        <div className="flex flex-col items-center px-6 pb-6 text-center">
          <img
            src="/icons/icon.svg"
            alt="Workouts"
            className="mb-4 h-[72px] w-[72px] rounded-[16px] shadow-sm"
          />
          <h1 className="text-title1 text-label">Join Workouts</h1>
          {checking ? (
            <p className="mt-2 text-callout text-label-secondary">Checking invite link…</p>
          ) : validation?.valid ? (
            <p className="mt-2 text-callout text-label-secondary">
              Create your account using this single-use invite link.
            </p>
          ) : (
            <p className="mt-2 text-callout text-ios-red">{invalidMessage}</p>
          )}
        </div>

        {!checking && validation?.valid ? (
          <form onSubmit={handleSubmit}>
            <InsetGroupHeader>Your account</InsetGroupHeader>
            <InsetGroup>
              <InsetRow>
                <label className="sr-only" htmlFor="register-username">
                  Username
                </label>
                <Input
                  id="register-username"
                  name="username"
                  type="text"
                  autoCapitalize="none"
                  autoCorrect="off"
                  autoComplete="username"
                  placeholder="Username"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  required
                />
              </InsetRow>
              <InsetRow>
                <label className="sr-only" htmlFor="register-display-name">
                  Display name
                </label>
                <Input
                  id="register-display-name"
                  name="displayName"
                  type="text"
                  autoComplete="name"
                  placeholder="Display name (optional)"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                />
              </InsetRow>
              <InsetRow>
                <label className="sr-only" htmlFor="register-password">
                  Password
                </label>
                <Input
                  id="register-password"
                  name="password"
                  type="password"
                  autoComplete="new-password"
                  placeholder="Password (at least 8 characters)"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  minLength={8}
                />
              </InsetRow>
            </InsetGroup>
            {validation.expiresAt ? (
              <InsetGroupFooter>
                Expires {new Date(validation.expiresAt).toLocaleString()}.
              </InsetGroupFooter>
            ) : null}

            {error ? (
              <p role="alert" className="px-6 pt-4 text-center text-footnote text-ios-red">
                {error}
              </p>
            ) : null}

            <div className="px-4 pt-6">
              <Button type="submit" fullWidth disabled={submitting}>
                {submitting ? 'Creating account…' : 'Create account'}
              </Button>
            </div>
          </form>
        ) : !checking ? (
          <div className="px-4 pt-2">
            <Button variant="secondary" fullWidth onClick={() => void navigate({ to: '/' })}>
              Back to sign in
            </Button>
          </div>
        ) : null}
      </div>
    </div>
  );
}
