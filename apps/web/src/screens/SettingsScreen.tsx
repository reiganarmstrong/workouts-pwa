import type { InviteSummary } from '@workouts/shared';
import { Check, Copy, Link2, LogOut, Shield, SunMoon, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { LargeTitleScreen } from '@/components/layout/AppShell';
import { Button } from '@/components/ui/button';
import {
  InsetGroup,
  InsetGroupFooter,
  InsetGroupHeader,
  InsetRow,
  SettingsIconTile,
} from '@/components/ui/grouped-list';
import { SegmentedControl } from '@/components/ui/segmented-control';
import { api, ApiClientError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useTheme, type ThemePreference } from '@/lib/theme';

type ExpiryChoice = '24' | '168';

export function SettingsScreen() {
  const { user, logout } = useAuth();
  const { preference, setPreference } = useTheme();

  const [invites, setInvites] = useState<InviteSummary[]>([]);
  const [invitesLoading, setInvitesLoading] = useState(false);
  const [inviteError, setInviteError] = useState<string | null>(null);
  const [expiryHours, setExpiryHours] = useState<ExpiryChoice>('24');
  const [creatingInvite, setCreatingInvite] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [signingOut, setSigningOut] = useState(false);

  const isAdmin = user?.role === 'admin';

  const loadInvites = useCallback(async () => {
    if (!isAdmin) return;
    setInvitesLoading(true);
    setInviteError(null);
    try {
      const res = await api.getInvites();
      setInvites(res.invites);
    } catch (err) {
      setInviteError(err instanceof ApiClientError ? err.message : 'Unable to load invites');
    } finally {
      setInvitesLoading(false);
    }
  }, [isAdmin]);

  useEffect(() => {
    void loadInvites();
  }, [loadInvites]);

  const handleCreateInvite = async () => {
    setCreatingInvite(true);
    setInviteError(null);
    try {
      const res = await api.createInvite({ expiresInHours: Number(expiryHours) });
      setInvites((prev) => [res.invite, ...prev]);
    } catch (err) {
      setInviteError(err instanceof ApiClientError ? err.message : 'Unable to create invite link');
    } finally {
      setCreatingInvite(false);
    }
  };

  const handleRevokeInvite = async (id: string) => {
    setInviteError(null);
    try {
      const res = await api.revokeInvite(id);
      setInvites((prev) => prev.map((item) => (item.id === id ? res.invite : item)));
    } catch (err) {
      setInviteError(err instanceof ApiClientError ? err.message : 'Unable to revoke invite');
    }
  };

  const handleCopyInvite = async (invite: InviteSummary) => {
    const url = `${window.location.origin}/invite/${invite.token}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedId(invite.id);
      window.setTimeout(() => setCopiedId((cur) => (cur === invite.id ? null : cur)), 2000);
    } catch {
      setInviteError(`Copy this link manually: ${url}`);
    }
  };

  const handleSignOut = async () => {
    setSigningOut(true);
    try {
      await logout();
    } finally {
      setSigningOut(false);
    }
  };

  const initials = (user?.displayName ?? user?.username ?? '?')
    .split(/\s+/)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('')
    .slice(0, 2);

  return (
    <LargeTitleScreen title="Settings">
      <div className="pt-3">
        <InsetGroup>
          <InsetRow
            leading={
              <div className="flex h-[52px] w-[52px] items-center justify-center rounded-full bg-tint text-title3 font-semibold text-white">
                {initials}
              </div>
            }
            trailing={
              <span className="inline-flex items-center gap-1 rounded-full bg-fill-tertiary px-2.5 py-1 text-caption1 font-medium text-label-secondary">
                {isAdmin ? <Shield className="h-3.5 w-3.5 text-tint" /> : null}
                {isAdmin ? 'Admin' : 'Member'}
              </span>
            }
          >
            <div className="truncate text-title3 text-label">{user?.displayName}</div>
            <div className="truncate text-subhead text-label-secondary">@{user?.username}</div>
          </InsetRow>
        </InsetGroup>
      </div>

      <InsetGroupHeader>Appearance</InsetGroupHeader>
      <InsetGroup>
        <InsetRow
          leading={
            <SettingsIconTile colorClass="bg-ios-indigo">
              <SunMoon className="h-4 w-4" />
            </SettingsIconTile>
          }
        >
          <div className="flex flex-col gap-2 py-0.5">
            <span className="text-body text-label">Theme</span>
            <SegmentedControl<ThemePreference>
              ariaLabel="Theme"
              value={preference}
              onChange={setPreference}
              options={[
                { value: 'system', label: 'System' },
                { value: 'light', label: 'Light' },
                { value: 'dark', label: 'Dark' },
              ]}
            />
          </div>
        </InsetRow>
      </InsetGroup>

      {isAdmin ? (
        <>
          <InsetGroupHeader>Family invites</InsetGroupHeader>
          <InsetGroup>
            <InsetRow
              leading={
                <SettingsIconTile colorClass="bg-tint">
                  <Link2 className="h-4 w-4" />
                </SettingsIconTile>
              }
            >
              <div className="flex flex-col gap-3 py-1">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-body text-label">Link expires in</span>
                  <SegmentedControl<ExpiryChoice>
                    ariaLabel="Invite expiration"
                    value={expiryHours}
                    onChange={setExpiryHours}
                    className="w-[180px]"
                    options={[
                      { value: '24', label: '24 hours' },
                      { value: '168', label: '7 days' },
                    ]}
                  />
                </div>
                <Button fullWidth onClick={handleCreateInvite} disabled={creatingInvite}>
                  {creatingInvite ? 'Creating invite link…' : 'Create invite link'}
                </Button>
              </div>
            </InsetRow>

            {invitesLoading ? (
              <InsetRow>
                <span className="text-subhead text-label-secondary">Loading invites…</span>
              </InsetRow>
            ) : invites.length === 0 ? (
              <InsetRow>
                <span className="text-subhead text-label-secondary">
                  No invite links created yet.
                </span>
              </InsetRow>
            ) : (
              invites.map((invite) => {
                const isActive = invite.status === 'active';
                const statusLabel =
                  invite.status === 'active'
                    ? 'Active'
                    : invite.status === 'used'
                      ? 'Used'
                      : invite.status === 'revoked'
                        ? 'Revoked'
                        : 'Expired';
                const statusClass =
                  invite.status === 'active'
                    ? 'text-ios-green'
                    : invite.status === 'revoked'
                      ? 'text-ios-red'
                      : 'text-label-secondary';

                return (
                  <InsetRow
                    key={invite.id}
                    trailing={
                      isActive ? (
                        <div className="flex items-center gap-1">
                          <Button
                            variant="plain"
                            aria-label="Copy invite link"
                            onClick={() => void handleCopyInvite(invite)}
                          >
                            {copiedId === invite.id ? (
                              <Check className="h-5 w-5 text-ios-green" />
                            ) : (
                              <Copy className="h-5 w-5" />
                            )}
                          </Button>
                          <Button
                            variant="plainDestructive"
                            aria-label="Revoke invite link"
                            onClick={() => void handleRevokeInvite(invite.id)}
                          >
                            <Trash2 className="h-5 w-5" />
                          </Button>
                        </div>
                      ) : null
                    }
                  >
                    <div className="flex items-center gap-2">
                      <span className={`text-footnote font-semibold ${statusClass}`}>
                        {statusLabel}
                      </span>
                      <span className="truncate font-mono text-caption1 text-label-secondary">
                        …{invite.token.slice(-8)}
                      </span>
                    </div>
                    <div className="text-footnote text-label-secondary tabular-nums">
                      Expires {new Date(invite.expiresAt).toLocaleString()}
                    </div>
                  </InsetRow>
                );
              })
            )}
          </InsetGroup>
          <InsetGroupFooter>
            Each invite link works once and expires automatically. Revoke unused links at any time.
          </InsetGroupFooter>
          {inviteError ? (
            <p role="alert" className="px-8 pt-2 text-footnote text-ios-red">
              {inviteError}
            </p>
          ) : null}
        </>
      ) : null}

      <InsetGroupHeader>Account</InsetGroupHeader>
      <InsetGroup>
        <button
          type="button"
          onClick={() => void handleSignOut()}
          disabled={signingOut}
          className="flex min-h-[44px] w-full items-center gap-3 px-4 py-[11px] text-left active:bg-fill cursor-pointer disabled:opacity-50"
        >
          <SettingsIconTile colorClass="bg-ios-red">
            <LogOut className="h-4 w-4" />
          </SettingsIconTile>
          <span className="text-body text-ios-red">
            {signingOut ? 'Signing out…' : 'Sign out'}
          </span>
        </button>
      </InsetGroup>
    </LargeTitleScreen>
  );
}
