import { useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { InsetGroup, InsetGroupFooter, InsetGroupHeader, InsetRow } from '@/components/ui/grouped-list';
import { Input } from '@/components/ui/input';
import { ApiClientError } from '@/lib/api';
import { useAuth } from '@/lib/auth';

export function BootstrapScreen() {
  const { bootstrap, bootstrapSecretRequired } = useAuth();
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [bootstrapSecret, setBootstrapSecret] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await bootstrap({
        username,
        password,
        ...(displayName.trim() ? { displayName: displayName.trim() } : {}),
        ...(bootstrapSecretRequired ? { bootstrapSecret } : {}),
      });
    } catch (err) {
      if (err instanceof ApiClientError) {
        setError(err.message);
      } else {
        setError('Unable to create admin account. Please try again.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="flex min-h-[100dvh] flex-col bg-grouped text-label"
      style={{
        paddingTop: 'calc(var(--safe-top) + 32px)',
        paddingBottom: 'calc(var(--safe-bottom) + 32px)',
      }}
    >
      <div className="mx-auto w-full max-w-[440px]">
        <div className="flex flex-col items-center px-6 pb-6 text-center">
          <img
            src="/icons/icon.svg"
            alt="Workouts"
            className="mb-4 h-[72px] w-[72px] rounded-[16px] shadow-sm"
          />
          <h1 className="text-title1 text-label">Set up Workouts</h1>
          <p className="mt-2 text-callout text-label-secondary">
            Create the first admin account for this server. Open signup stays closed until you share an invite link.
          </p>
        </div>

        <form onSubmit={handleSubmit}>
          <InsetGroupHeader>Admin account</InsetGroupHeader>
          <InsetGroup>
            <InsetRow>
              <label className="sr-only" htmlFor="bootstrap-username">
                Username
              </label>
              <Input
                id="bootstrap-username"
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
              <label className="sr-only" htmlFor="bootstrap-display-name">
                Display name
              </label>
              <Input
                id="bootstrap-display-name"
                name="displayName"
                type="text"
                autoComplete="name"
                placeholder="Display name (optional)"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
              />
            </InsetRow>
            <InsetRow>
              <label className="sr-only" htmlFor="bootstrap-password">
                Password
              </label>
              <Input
                id="bootstrap-password"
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
            {bootstrapSecretRequired ? (
              <InsetRow>
                <label className="sr-only" htmlFor="bootstrap-secret">
                  Bootstrap secret
                </label>
                <Input
                  id="bootstrap-secret"
                  name="bootstrapSecret"
                  type="password"
                  placeholder="Bootstrap secret"
                  value={bootstrapSecret}
                  onChange={(e) => setBootstrapSecret(e.target.value)}
                  required
                />
              </InsetRow>
            ) : null}
          </InsetGroup>
          <InsetGroupFooter>
            Usernames use lowercase letters, numbers, dots, underscores, or hyphens.
          </InsetGroupFooter>

          {error ? (
            <p role="alert" className="px-6 pt-4 text-center text-footnote text-ios-red">
              {error}
            </p>
          ) : null}

          <div className="px-4 pt-6">
            <Button type="submit" fullWidth disabled={submitting}>
              {submitting ? 'Creating admin account…' : 'Create admin account'}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}
