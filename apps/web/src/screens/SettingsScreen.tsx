import {
  startRegistration,
  type PublicKeyCredentialCreationOptionsJSON,
} from '@simplewebauthn/browser';
import type { InviteSummary, PasskeySummary } from '@workouts/shared';
import {
  Bell,
  Check,
  Copy,
  KeyRound,
  Link2,
  LogOut,
  Shield,
  Sun,
  SunMoon,
  Trash2,
} from 'lucide-react';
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
import { Input } from '@/components/ui/input';
import { SegmentedControl } from '@/components/ui/segmented-control';
import { Switch } from '@/components/ui/switch';
import { api, ApiClientError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import {
  disablePushNotifications,
  enablePushNotifications,
  getCurrentPushSubscription,
  getPushEnvironmentStatus,
  isPushEnabledLocally,
  setPushEnabledLocally,
} from '@/lib/push-notifications';
import { useTheme, type ThemePreference } from '@/lib/theme';
import { isWakeLockSupported, useWakeLockPreference } from '@/lib/use-wake-lock';
import {
  formatWebAuthnError,
  isWebAuthnSupported,
  suggestPasskeyLabel,
} from '@/lib/webauthn';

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

  const [passkeys, setPasskeys] = useState<PasskeySummary[]>([]);
  const [passkeysLoading, setPasskeysLoading] = useState(false);
  const [passkeyLabel, setPasskeyLabel] = useState(() => suggestPasskeyLabel());
  const [enrollingPasskey, setEnrollingPasskey] = useState(false);
  const [deletingPasskeyId, setDeletingPasskeyId] = useState<string | null>(null);
  const [passkeyError, setPasskeyError] = useState<string | null>(null);
  const [passkeyNotice, setPasskeyNotice] = useState<string | null>(null);
  const webAuthnSupported = isWebAuthnSupported();

  const [wakeLockDefault, setWakeLockDefault] = useWakeLockPreference();
  const wakeLockSupported = isWakeLockSupported();

  const pushEnv = getPushEnvironmentStatus();
  const [vapidConfigured, setVapidConfigured] = useState<boolean | null>(null);
  const [vapidPublicKey, setVapidPublicKey] = useState<string | null>(null);
  const [pushEnabled, setPushEnabled] = useState<boolean>(() => isPushEnabledLocally());
  const [pushBusy, setPushBusy] = useState(false);
  const [pushError, setPushError] = useState<string | null>(null);
  const [pushNotice, setPushNotice] = useState<string | null>(null);

  const isAdmin = user?.role === 'admin';

  const loadPasskeys = useCallback(async () => {
    setPasskeysLoading(true);
    setPasskeyError(null);
    try {
      const res = await api.getPasskeys();
      setPasskeys(res.passkeys);
    } catch (err) {
      setPasskeyError(err instanceof ApiClientError ? err.message : 'Unable to load passkeys');
    } finally {
      setPasskeysLoading(false);
    }
  }, []);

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
    void loadPasskeys();
    void loadInvites();
  }, [loadPasskeys, loadInvites]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const res = await api.getVapidPublicKey();
        if (!cancelled) {
          setVapidConfigured(res.configured);
          setVapidPublicKey(res.publicKey);
        }
      } catch {
        if (!cancelled) {
          setVapidConfigured(false);
          setVapidPublicKey(null);
        }
      }

      if (pushEnv.supported) {
        const existing = await getCurrentPushSubscription();
        if (!cancelled) {
          const active = Boolean(existing && Notification.permission === 'granted');
          setPushEnabled(active);
          setPushEnabledLocally(active);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [pushEnv.supported]);

  const handleTogglePush = async (next: boolean) => {
    setPushBusy(true);
    setPushError(null);
    setPushNotice(null);
    try {
      if (next) {
        if (!vapidConfigured || !vapidPublicKey) {
          setPushError('Web Push is not configured on this server.');
          return;
        }
        await enablePushNotifications(vapidPublicKey);
        setPushEnabled(true);
        setPushNotice('Lock-screen rest alerts enabled for this device.');
      } else {
        await disablePushNotifications();
        setPushEnabled(false);
        setPushNotice('Lock-screen rest alerts disabled for this device.');
      }
    } catch (err) {
      setPushError(
        err instanceof Error ? err.message : 'Unable to update notification settings.',
      );
    } finally {
      setPushBusy(false);
    }
  };

  const handleEnrollPasskey = async () => {
    setEnrollingPasskey(true);
    setPasskeyError(null);
    setPasskeyNotice(null);
    try {
      const { challengeId, options } = await api.getPasskeyRegisterOptions();
      const attestation = await startRegistration({
        optionsJSON: options as unknown as PublicKeyCredentialCreationOptionsJSON,
      });
      const trimmedLabel = passkeyLabel.trim() || suggestPasskeyLabel();
      const res = await api.verifyPasskeyRegister({
        challengeId,
        label: trimmedLabel,
        response: attestation as unknown as Record<string, unknown>,
      });
      setPasskeys((prev) => [res.passkey, ...prev]);
      setPasskeyLabel(suggestPasskeyLabel());
      setPasskeyNotice(`Added passkey “${res.passkey.label}”.`);
    } catch (err) {
      setPasskeyError(formatWebAuthnError(err, 'register'));
    } finally {
      setEnrollingPasskey(false);
    }
  };

  const handleDeletePasskey = async (id: string) => {
    setDeletingPasskeyId(id);
    setPasskeyError(null);
    setPasskeyNotice(null);
    try {
      await api.deletePasskey(id);
      setPasskeys((prev) => prev.filter((item) => item.id !== id));
    } catch (err) {
      setPasskeyError(err instanceof ApiClientError ? err.message : 'Unable to remove passkey');
    } finally {
      setDeletingPasskeyId(null);
    }
  };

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

      <InsetGroupHeader>Rest Timer Notifications</InsetGroupHeader>
      <InsetGroup>
        <InsetRow
          leading={
            <SettingsIconTile colorClass="bg-ios-teal">
              <Bell className="h-4 w-4" />
            </SettingsIconTile>
          }
          trailing={
            <Switch
              ariaLabel="Lock-screen rest alerts"
              checked={pushEnabled}
              disabled={
                pushBusy ||
                !pushEnv.supported ||
                vapidConfigured !== true ||
                pushEnv.permission === 'denied'
              }
              onCheckedChange={(checked) => void handleTogglePush(checked)}
            />
          }
        >
          <div className="text-body text-label">Lock-screen rest alerts</div>
          <div className="text-footnote text-label-secondary">
            {vapidConfigured === false
              ? 'Server push notifications are not configured (VAPID keys unset).'
              : !pushEnv.supported
                ? pushEnv.reason
                : pushEnv.permission === 'denied'
                  ? 'Notifications are blocked. Enable them in device Settings.'
                  : pushEnabled
                    ? 'Active on this device when online.'
                    : 'Notify when your rest timer finishes while locked.'}
          </div>
        </InsetRow>

        <InsetRow
          leading={
            <SettingsIconTile colorClass="bg-ios-orange">
              <Sun className="h-4 w-4" />
            </SettingsIconTile>
          }
          trailing={
            <Switch
              ariaLabel="Keep screen awake during workouts"
              checked={wakeLockDefault}
              disabled={!wakeLockSupported}
              onCheckedChange={setWakeLockDefault}
            />
          }
        >
          <div className="text-body text-label">Keep screen awake</div>
          <div className="text-footnote text-label-secondary">
            {wakeLockSupported
              ? 'Prevent screen auto-lock during active workouts.'
              : 'Screen Wake Lock is not supported in this browser.'}
          </div>
        </InsetRow>
      </InsetGroup>
      <InsetGroupFooter>
        Lock-screen rest alerts require adding Workouts to your Home Screen (iOS 16.4+) over HTTPS.
        Foreground chime alerts always work offline.
      </InsetGroupFooter>
      {pushNotice ? (
        <p role="status" className="px-8 pt-2 text-footnote text-ios-green">
          {pushNotice}
        </p>
      ) : null}
      {pushError ? (
        <p role="alert" className="px-8 pt-2 text-footnote text-ios-red">
          {pushError}
        </p>
      ) : null}

      <InsetGroupHeader>Passkeys</InsetGroupHeader>
      <InsetGroup>
        <InsetRow
          leading={
            <SettingsIconTile colorClass="bg-ios-green">
              <KeyRound className="h-4 w-4" />
            </SettingsIconTile>
          }
        >
          <div className="flex flex-col gap-3 py-1">
            <div className="flex flex-col gap-1">
              <label htmlFor="passkey-label" className="text-footnote text-label-secondary">
                Device label
              </label>
              <Input
                id="passkey-label"
                type="text"
                maxLength={64}
                placeholder="e.g. iPhone 15 Pro"
                value={passkeyLabel}
                onChange={(e) => setPasskeyLabel(e.target.value)}
                disabled={!webAuthnSupported || enrollingPasskey}
                className="rounded-[8px] bg-fill-tertiary px-3 py-2 text-body"
              />
            </div>
            <Button
              fullWidth
              onClick={() => void handleEnrollPasskey()}
              disabled={!webAuthnSupported || enrollingPasskey}
            >
              {enrollingPasskey ? 'Waiting for passkey…' : 'Add passkey'}
            </Button>
            {!webAuthnSupported ? (
              <p className="text-footnote text-label-secondary">
                Passkeys are not supported in this browser.
              </p>
            ) : null}
          </div>
        </InsetRow>

        {passkeysLoading ? (
          <InsetRow>
            <span className="text-subhead text-label-secondary">Loading passkeys…</span>
          </InsetRow>
        ) : passkeys.length === 0 ? (
          <InsetRow>
            <span className="text-subhead text-label-secondary">
              No passkeys enrolled yet.
            </span>
          </InsetRow>
        ) : (
          passkeys.map((pk) => (
            <InsetRow
              key={pk.id}
              trailing={
                <Button
                  variant="plainDestructive"
                  aria-label={`Remove passkey ${pk.label}`}
                  disabled={deletingPasskeyId === pk.id}
                  onClick={() => void handleDeletePasskey(pk.id)}
                >
                  <Trash2 className="h-5 w-5" />
                </Button>
              }
            >
              <div className="flex items-center gap-2">
                <span className="truncate text-body text-label">{pk.label}</span>
                {pk.backedUp ? (
                  <span className="shrink-0 rounded-full bg-fill-tertiary px-2 py-0.5 text-caption2 font-medium text-label-secondary">
                    Synced
                  </span>
                ) : null}
              </div>
              <div className="text-footnote text-label-secondary tabular-nums">
                Added {new Date(pk.createdAt).toLocaleDateString()} ·{' '}
                {pk.lastUsedAt
                  ? `Last used ${new Date(pk.lastUsedAt).toLocaleDateString()}`
                  : 'Never used'}
              </div>
            </InsetRow>
          ))
        )}
      </InsetGroup>
      <InsetGroupFooter>
        Use Face ID, Touch ID, or a security key to sign in without typing your password.
      </InsetGroupFooter>
      {passkeyNotice ? (
        <p role="status" className="px-8 pt-2 text-footnote text-ios-green">
          {passkeyNotice}
        </p>
      ) : null}
      {passkeyError ? (
        <p role="alert" className="px-8 pt-2 text-footnote text-ios-red">
          {passkeyError}
        </p>
      ) : null}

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
