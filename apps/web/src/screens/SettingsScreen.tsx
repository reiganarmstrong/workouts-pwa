import {
  startRegistration,
  type PublicKeyCredentialCreationOptionsJSON,
} from '@simplewebauthn/browser';
import {
  convertWeight,
  normalizePlateInventory,
  STANDARD_PLATES_KG,
  STANDARD_PLATES_LB,
  type InviteSummary,
  type PasskeySummary,
  type WeightUnit,
  formatWeight,
} from '@workouts/shared';
import {
  Bell,
  Check,
  ChevronRight,
  Copy,
  Disc3,
  Download,
  Dumbbell,
  ChevronsUpDown,
  FileJson,
  LayoutGrid,
  Gauge,
  KeyRound,
  Link2,
  LogOut,
  Plus,
  Scale,
  Shield,
  Sun,
  SunMoon,
  Timer,
  Trash2,
  Upload,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { LargeTitleScreen } from '@/components/layout/AppShell';
import { StrongImportSheet } from '@/components/settings/StrongImportSheet';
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
import { cn } from '@/lib/cn';
import {
  disablePushNotifications,
  enablePushNotifications,
  getCurrentPushSubscription,
  getPushEnvironmentStatus,
  isPushEnabledLocally,
  setPushEnabledLocally,
} from '@/lib/push-notifications';
import {
  ANIMATION_SPEEDS,
  getAnimationSpeed,
  setAnimationSpeed,
  type AnimationSpeed,
} from '@/lib/motion';
import { useTheme, type ThemePreference } from '@/lib/theme';
import {
  setRoutineButtonPlacement,
  useRoutineButtonPlacement,
  type RoutineButtonPlacement,
} from '@/lib/ui-preferences';
import { isWakeLockSupported, useWakeLockPreference } from '@/lib/use-wake-lock';
import {
  formatWebAuthnError,
  isWebAuthnSupported,
  suggestPasskeyLabel,
} from '@/lib/webauthn';
import { useUserPreferences } from '@/sync/preferences-repo';

type ExpiryChoice = '24' | '168';

const REST_DURATION_OPTIONS: Array<{ label: string; seconds: number }> = [
  { label: 'Off', seconds: 0 },
  { label: '0:30', seconds: 30 },
  { label: '0:45', seconds: 45 },
  { label: '1:00', seconds: 60 },
  { label: '1:30', seconds: 90 },
  { label: '2:00', seconds: 120 },
  { label: '2:30', seconds: 150 },
  { label: '3:00', seconds: 180 },
  { label: '4:00', seconds: 240 },
  { label: '5:00', seconds: 300 },
];

const PLATE_WEIGHT_FORMAT = { style: 'plain', decimals: 2 } as const;

const ROUTINE_BUTTON_OPTIONS: Array<{ value: RoutineButtonPlacement; label: string }> = [
  { value: 'side', label: 'Beside Start' },
  { value: 'stacked', label: 'Below Start' },
  { value: 'section', label: 'Routines header' },
  { value: 'title', label: 'Title +' },
];

export function SettingsScreen() {
  const { user, logout } = useAuth();
  const { preference, setPreference } = useTheme();
  const [animationSpeed, setAnimationSpeedState] = useState<AnimationSpeed>(getAnimationSpeed);
  const routineButtonPlacement = useRoutineButtonPlacement();
  const { preferences: workoutPrefs, updatePreferences } = useUserPreferences();

  const [barLbInput, setBarLbInput] = useState<string>(() =>
    formatWeight(workoutPrefs.barWeightLb, PLATE_WEIGHT_FORMAT),
  );
  const [barKgInput, setBarKgInput] = useState<string>(() =>
    formatWeight(workoutPrefs.barWeightKg, PLATE_WEIGHT_FORMAT),
  );
  const [plateUnitTab, setPlateUnitTab] = useState<WeightUnit>(workoutPrefs.defaultUnit);
  const [customPlateInput, setCustomPlateInput] = useState<string>('');

  useEffect(() => {
    setBarLbInput(formatWeight(workoutPrefs.barWeightLb, PLATE_WEIGHT_FORMAT));
  }, [workoutPrefs.barWeightLb]);

  useEffect(() => {
    setBarKgInput(formatWeight(workoutPrefs.barWeightKg, PLATE_WEIGHT_FORMAT));
  }, [workoutPrefs.barWeightKg]);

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

  const [importSheetOpen, setImportSheetOpen] = useState(false);
  const [exportingCsv, setExportingCsv] = useState(false);
  const [exportingJson, setExportingJson] = useState(false);
  const [dataNotice, setDataNotice] = useState<string | null>(null);
  const [dataError, setDataError] = useState<string | null>(null);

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
    if (!invite.token) return;
    const url = `${window.location.origin}/invite/${invite.token}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedId(invite.id);
      window.setTimeout(() => setCopiedId((cur) => (cur === invite.id ? null : cur)), 2000);
    } catch {
      setInviteError(`Copy this link manually: ${url}`);
    }
  };

  const triggerBlobDownload = (blob: Blob, filename: string) => {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleExportCsv = async () => {
    setExportingCsv(true);
    setDataError(null);
    setDataNotice(null);
    try {
      const { blob, filename } = await api.exportWorkoutsCsv();
      triggerBlobDownload(blob, filename);
      setDataNotice(`Downloaded ${filename}.`);
    } catch (err) {
      setDataError(err instanceof ApiClientError ? err.message : 'Unable to export CSV');
    } finally {
      setExportingCsv(false);
    }
  };

  const handleExportJson = async () => {
    setExportingJson(true);
    setDataError(null);
    setDataNotice(null);
    try {
      const { blob, filename } = await api.exportAccountJson();
      triggerBlobDownload(blob, filename);
      setDataNotice(`Downloaded ${filename}.`);
    } catch (err) {
      setDataError(err instanceof ApiClientError ? err.message : 'Unable to export JSON');
    } finally {
      setExportingJson(false);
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

  // There is one bar: its lb and kg weights are the same bar in two units, so
  // editing either one fills in the other.
  const parseBarWeight = (unit: WeightUnit, raw: string) => {
    const parsed = Number(raw.trim());
    if (raw.trim() === '' || !Number.isFinite(parsed) || parsed < 0) return null;
    const lb = Math.round((unit === 'lb' ? parsed : convertWeight(parsed, 'kg', 'lb')) * 100) / 100;
    const kg = Math.round((unit === 'kg' ? parsed : convertWeight(parsed, 'lb', 'kg')) * 100) / 100;
    // Both stored values must stay in range (lb ≤ 200, kg ≤ 100).
    if (lb > 200 || kg > 100) return null;
    return { lb, kg };
  };

  const handleBarWeightChange = (unit: WeightUnit, raw: string) => {
    if (unit === 'lb') setBarLbInput(raw);
    else setBarKgInput(raw);
    const weights = parseBarWeight(unit, raw);
    if (!weights) return;
    if (unit === 'lb') setBarKgInput(formatWeight(weights.kg, PLATE_WEIGHT_FORMAT));
    else setBarLbInput(formatWeight(weights.lb, PLATE_WEIGHT_FORMAT));
  };

  const handleBarWeightCommit = (unit: WeightUnit, raw: string) => {
    const weights = parseBarWeight(unit, raw);
    if (!weights) {
      // Invalid: put both fields back to the saved bar.
      setBarLbInput(formatWeight(workoutPrefs.barWeightLb, PLATE_WEIGHT_FORMAT));
      setBarKgInput(formatWeight(workoutPrefs.barWeightKg, PLATE_WEIGHT_FORMAT));
      return;
    }
    setBarLbInput(formatWeight(weights.lb, PLATE_WEIGHT_FORMAT));
    setBarKgInput(formatWeight(weights.kg, PLATE_WEIGHT_FORMAT));
    if (weights.lb !== workoutPrefs.barWeightLb || weights.kg !== workoutPrefs.barWeightKg) {
      void updatePreferences({ barWeightLb: weights.lb, barWeightKg: weights.kg });
    }
  };

  const activePlates = plateUnitTab === 'kg' ? workoutPrefs.platesKg : workoutPrefs.platesLb;
  const standardPlatesForTab = plateUnitTab === 'kg' ? STANDARD_PLATES_KG : STANDARD_PLATES_LB;
  const displayedPlateOptions = normalizePlateInventory([...standardPlatesForTab, ...activePlates]);

  const handleTogglePlate = (weight: number) => {
    const exists = activePlates.includes(weight);
    const next = exists
      ? activePlates.filter((w) => w !== weight)
      : normalizePlateInventory([...activePlates, weight]);
    void updatePreferences(plateUnitTab === 'kg' ? { platesKg: next } : { platesLb: next });
  };

  const handleAddCustomPlate = () => {
    const parsed = Number(customPlateInput.trim());
    const max = plateUnitTab === 'kg' ? 100 : 200;
    if (!Number.isFinite(parsed) || parsed <= 0 || parsed > max) return;
    const rounded = Math.round(parsed * 100) / 100;
    const next = normalizePlateInventory([...activePlates, rounded]);
    setCustomPlateInput('');
    void updatePreferences(plateUnitTab === 'kg' ? { platesKg: next } : { platesLb: next });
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

      <InsetGroupHeader>Workout preferences</InsetGroupHeader>
      <InsetGroup>
        <InsetRow
          leading={
            <SettingsIconTile colorClass="bg-tint">
              <Scale className="h-4 w-4" />
            </SettingsIconTile>
          }
          trailing={
            <SegmentedControl<WeightUnit>
              ariaLabel="Default weight unit"
              value={workoutPrefs.defaultUnit}
              onChange={(unit) => void updatePreferences({ defaultUnit: unit })}
              className="w-[120px]"
              options={[
                { value: 'lb', label: 'lb' },
                { value: 'kg', label: 'kg' },
              ]}
            />
          }
        >
          <span className="text-body text-label">Default unit</span>
        </InsetRow>

        <InsetRow
          leading={
            <SettingsIconTile colorClass="bg-[var(--system-teal)]">
              <Timer className="h-4 w-4" />
            </SettingsIconTile>
          }
          trailing={
            <select
              aria-label="Default rest timer"
              value={workoutPrefs.defaultRestTimerSeconds}
              onChange={(e) =>
                void updatePreferences({ defaultRestTimerSeconds: Number(e.target.value) })
              }
              className="min-h-[36px] rounded-[8px] bg-fill-tertiary px-2.5 text-subhead font-semibold text-tint tabular-nums focus:outline-none focus:ring-2 focus:ring-tint cursor-pointer"
            >
              {REST_DURATION_OPTIONS.map((opt) => (
                <option key={opt.seconds} value={opt.seconds}>
                  {opt.label}
                </option>
              ))}
            </select>
          }
        >
          <span className="text-body text-label">Default rest timer</span>
        </InsetRow>

        <InsetRow
          leading={
            <SettingsIconTile colorClass="bg-ios-orange">
              <Dumbbell className="h-4 w-4" />
            </SettingsIconTile>
          }
        >
          <div className="flex flex-col gap-2.5 py-0.5">
            <span className="text-body text-label">Bar weight</span>
            <div className="grid grid-cols-2 gap-3">
              <label className="flex items-center justify-between gap-2 rounded-[8px] bg-fill-tertiary px-3 py-1.5">
                <span className="text-footnote text-label-secondary">lb bar</span>
                <input
                  type="text"
                  inputMode="decimal"
                  aria-label="Default lb bar weight"
                  value={barLbInput}
                  onChange={(e) => handleBarWeightChange('lb', e.target.value)}
                  onBlur={() => handleBarWeightCommit('lb', barLbInput)}
                  className="w-16 bg-transparent text-right text-body font-semibold text-label tabular-nums focus:outline-none"
                />
              </label>
              <label className="flex items-center justify-between gap-2 rounded-[8px] bg-fill-tertiary px-3 py-1.5">
                <span className="text-footnote text-label-secondary">kg bar</span>
                <input
                  type="text"
                  inputMode="decimal"
                  aria-label="Default kg bar weight"
                  value={barKgInput}
                  onChange={(e) => handleBarWeightChange('kg', e.target.value)}
                  onBlur={() => handleBarWeightCommit('kg', barKgInput)}
                  className="w-16 bg-transparent text-right text-body font-semibold text-label tabular-nums focus:outline-none"
                />
              </label>
            </div>
          </div>
        </InsetRow>

        <InsetRow
          leading={
            <SettingsIconTile colorClass="bg-ios-purple">
              <Disc3 className="h-4 w-4" />
            </SettingsIconTile>
          }
        >
          <div className="flex flex-col gap-2.5 py-0.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-body text-label">Available plates</span>
              <SegmentedControl<WeightUnit>
                ariaLabel="Plate inventory unit"
                value={plateUnitTab}
                onChange={setPlateUnitTab}
                className="w-[108px]"
                options={[
                  { value: 'lb', label: 'lb' },
                  { value: 'kg', label: 'kg' },
                ]}
              />
            </div>

            <div className="flex flex-wrap gap-1.5">
              {displayedPlateOptions.map((weight) => {
                const enabled = activePlates.includes(weight);
                return (
                  <button
                    key={weight}
                    type="button"
                    aria-pressed={enabled}
                    onClick={() => handleTogglePlate(weight)}
                    className={cn(
                      'min-h-[34px] rounded-full px-3 text-footnote font-semibold tabular-nums transition-colors cursor-pointer',
                      enabled
                        ? 'bg-[color-mix(in_srgb,var(--system-blue)_15%,transparent)] text-tint'
                        : 'bg-fill-tertiary text-label-secondary line-through',
                    )}
                  >
                    {formatWeight(weight, PLATE_WEIGHT_FORMAT)} {plateUnitTab}
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-2 pt-0.5">
              <input
                type="text"
                inputMode="decimal"
                aria-label={`Add custom ${plateUnitTab} plate`}
                placeholder={`Add custom ${plateUnitTab} plate`}
                value={customPlateInput}
                onChange={(e) => setCustomPlateInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddCustomPlate();
                  }
                }}
                className="h-[36px] flex-1 rounded-[8px] bg-fill-tertiary px-3 text-subhead text-label tabular-nums placeholder:text-label-tertiary focus:outline-none focus:ring-2 focus:ring-tint"
              />
              <button
                type="button"
                aria-label="Add custom plate"
                onClick={handleAddCustomPlate}
                className="flex h-[36px] items-center gap-1 rounded-[8px] bg-fill-tertiary px-3 text-subhead font-semibold text-tint active:bg-fill cursor-pointer"
              >
                <Plus className="h-4 w-4" />
                Add
              </button>
            </div>
          </div>
        </InsetRow>
      </InsetGroup>
      <InsetGroupFooter>
        Your default unit, rest timer, bar weights, and plate inventory save offline and sync across your devices.
      </InsetGroupFooter>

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
        <InsetRow
          leading={
            <SettingsIconTile colorClass="bg-ios-teal">
              <Gauge className="h-4 w-4" />
            </SettingsIconTile>
          }
        >
          <div className="flex flex-col gap-2 py-0.5">
            <span className="text-body text-label">Animation speed</span>
            <SegmentedControl<string>
              ariaLabel="Animation speed"
              value={String(animationSpeed)}
              onChange={(next) => {
                const speed = ANIMATION_SPEEDS.find((option) => String(option) === next) ?? 1;
                setAnimationSpeed(speed);
                setAnimationSpeedState(speed);
              }}
              options={ANIMATION_SPEEDS.map((speed) => ({
                value: String(speed),
                label: speed === 0 ? 'Off' : `${speed}×`,
              }))}
            />
          </div>
        </InsetRow>
        <InsetRow
          leading={
            <SettingsIconTile colorClass="bg-ios-blue">
              <LayoutGrid className="h-4 w-4" />
            </SettingsIconTile>
          }
        >
          <label className="flex min-h-[44px] items-center justify-between gap-3">
            <span className="text-body text-label">New routine button</span>
            {/* A native picker: iOS shows its own menu, and long labels fit. */}
            <span className="relative flex min-w-0 items-center gap-1 text-body text-label-secondary">
              <select
                aria-label="New routine button"
                value={routineButtonPlacement}
                onChange={(event) =>
                  setRoutineButtonPlacement(event.target.value as RoutineButtonPlacement)
                }
                className="absolute inset-0 cursor-pointer opacity-0"
              >
                {ROUTINE_BUTTON_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
              <span className="truncate">
                {ROUTINE_BUTTON_OPTIONS.find((option) => option.value === routineButtonPlacement)
                  ?.label}
              </span>
              <ChevronsUpDown className="h-4 w-4 shrink-0" />
            </span>
          </label>
        </InsetRow>
      </InsetGroup>
      <InsetGroupFooter>
        Saved on this device. New routine button sets where the Workout tab shows it.
      </InsetGroupFooter>

      <InsetGroupHeader>Rest timer notifications</InsetGroupHeader>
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
                          {invite.token ? (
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
                          ) : null}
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
                        …{invite.tokenHint}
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
            Each invite link works once and expires automatically. Copy a link right after creating
            it; for security it can't be shown again later. Revoke unused links at any time.
          </InsetGroupFooter>
          {inviteError ? (
            <p role="alert" className="px-8 pt-2 text-footnote text-ios-red">
              {inviteError}
            </p>
          ) : null}
        </>
      ) : null}

      <InsetGroupHeader>Data &amp; portability</InsetGroupHeader>
      <InsetGroup>
        <button
          type="button"
          onClick={() => {
            setDataError(null);
            setDataNotice(null);
            setImportSheetOpen(true);
          }}
          className="flex min-h-[44px] w-full items-center gap-3 px-4 py-[11px] text-left active:bg-fill cursor-pointer"
        >
          <SettingsIconTile colorClass="bg-ios-orange">
            <Upload className="h-4 w-4" />
          </SettingsIconTile>
          <div className="min-w-0 flex-1">
            <div className="text-body text-label">Import from Strong (CSV)</div>
            <div className="text-footnote text-label-secondary">
              Preview workouts, match exercises, and skip duplicates
            </div>
          </div>
          <ChevronRight className="h-4 w-4 shrink-0 text-label-tertiary" />
        </button>

        <button
          type="button"
          onClick={() => void handleExportCsv()}
          disabled={exportingCsv}
          className="flex min-h-[44px] w-full items-center gap-3 px-4 py-[11px] text-left active:bg-fill cursor-pointer disabled:opacity-50"
        >
          <SettingsIconTile colorClass="bg-tint">
            <Download className="h-4 w-4" />
          </SettingsIconTile>
          <div className="min-w-0 flex-1">
            <div className="text-body text-label">
              {exportingCsv ? 'Exporting CSV…' : 'Export workouts (CSV)'}
            </div>
            <div className="text-footnote text-label-secondary">
              Strong-compatible workout history spreadsheet
            </div>
          </div>
        </button>

        <button
          type="button"
          onClick={() => void handleExportJson()}
          disabled={exportingJson}
          className="flex min-h-[44px] w-full items-center gap-3 px-4 py-[11px] text-left active:bg-fill cursor-pointer disabled:opacity-50"
        >
          <SettingsIconTile colorClass="bg-ios-purple">
            <FileJson className="h-4 w-4" />
          </SettingsIconTile>
          <div className="min-w-0 flex-1">
            <div className="text-body text-label">
              {exportingJson ? 'Exporting JSON…' : 'Export all data (JSON)'}
            </div>
            <div className="text-footnote text-label-secondary">
              Full backup of exercises, folders, routines, and workouts
            </div>
          </div>
        </button>
      </InsetGroup>
      <InsetGroupFooter>
        Your training data belongs to you. Export a CSV or full JSON backup at any time.
      </InsetGroupFooter>
      {dataNotice ? (
        <p role="status" className="px-8 pt-2 text-footnote text-ios-green">
          {dataNotice}
        </p>
      ) : null}
      {dataError ? (
        <p role="alert" className="px-8 pt-2 text-footnote text-ios-red">
          {dataError}
        </p>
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

      <StrongImportSheet
        open={importSheetOpen}
        onClose={() => setImportSheetOpen(false)}
        onImported={(res) => {
          setDataNotice(
            `Imported ${res.importedWorkouts} ${
              res.importedWorkouts === 1 ? 'workout' : 'workouts'
            }${
              res.createdExercises > 0
                ? ` and ${res.createdExercises} custom ${
                    res.createdExercises === 1 ? 'exercise' : 'exercises'
                  }`
                : ''
            }.`,
          );
        }}
      />
    </LargeTitleScreen>
  );
}
