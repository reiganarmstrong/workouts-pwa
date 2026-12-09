# Workouts

A self-hosted, multi-user, offline-first Progressive Web App (PWA) for strength training, designed to feel native when installed to an iPhone Home Screen.

## Features

- **Offline-first logging**: Every tap writes immediately to IndexedDB (Dexie) and syncs incrementally to PostgreSQL when online. Reloading or iOS suspending the app mid-workout restores your exact active session and rest timer.
- **Strong-style workflow**: Unlimited routines and folders, ~170 built-in exercises plus custom exercises, supersets, set types (`warmup`, `normal`, `failure`, `drop`), RPE, previous performance lookup, and per-exercise notes.
- **Rest timers & lock-screen alerts**: Timestamp-based countdowns with auto-start on set completion, `-15s` / `+15s` / `Skip`, in-app Web Audio chime, optional Screen Wake Lock, and server-scheduled iOS Home Screen Web Push notifications (VAPID).
- **History, PRs & charts**: Full workout history with editing, automatic PR detection (heaviest weight, estimated 1RM, best set volume, best session volume), and per-exercise progress charts.
- **Plate calculator & preferences**: Per-side barbell plate breakdown with customizable bar weight and plate inventory, plus `lb`/`kg` default and per-exercise unit overrides.
- **Data portability**: Strong CSV import with exercise matching preview and duplicate protection, plus full CSV and JSON exports.
- **Multi-user private access**: Passkey (Face ID / Touch ID) sign-in with Argon2id password fallback, first-user Admin bootstrap, and single-use expiring invite links for family members.

## Architecture

Single container running Node 22 serving both the Hono REST/sync API and the compiled React + Vite PWA:

- `packages/shared` — Shared Zod schemas, domain types, 1RM/PR formulas, plate calculator, and Strong CSV parser/exporter
- `apps/web` — React 19 + Vite + TanStack Router + Tailwind CSS + Dexie + Recharts + `vite-plugin-pwa`
- `apps/server` — Hono + Drizzle ORM + PostgreSQL + `@simplewebauthn/server` + `web-push` (runs Drizzle migrations and built-in exercise seeding automatically on startup)

## Local development

### Prerequisites

- Node.js 22+
- `pnpm` 11+ (`corepack enable`)
- PostgreSQL 16 (local or Docker)

### Setup

1. Copy `.env.example` to `.env`:

   ```bash
   cp .env.example .env
   ```

2. Start a local PostgreSQL 16 instance (if you don't already have one):

   ```bash
   docker run -d --name workouts-pg \
     -e POSTGRES_USER=workouts \
     -e POSTGRES_PASSWORD=workouts \
     -e POSTGRES_DB=workouts \
     -p 5432:5432 \
     postgres:16-alpine
   ```

3. Install dependencies and start the dev servers:

   ```bash
   pnpm install
   pnpm dev
   ```

   - Web client: `http://localhost:5173`
   - API server: `http://localhost:3000` (migrations and built-in exercises run automatically on startup)

### Common commands

```bash
pnpm typecheck   # Type-check all workspace packages
pnpm build       # Build shared, web PWA, and server
pnpm test        # Run unit and PostgreSQL integration tests
pnpm test:e2e:local   # Build, then run Playwright E2E against a throwaway Postgres container
```

`pnpm test:e2e:local` needs Docker. It starts `postgres:16-alpine` on `127.0.0.1:55432` (override with `E2E_PG_PORT`), applies migrations, runs Playwright, and removes the container afterwards. Extra arguments go to Playwright (e.g. `pnpm test:e2e:local e2e/offline-routines.spec.ts`); set `SKIP_BUILD=1` to reuse the existing build output.

## Generating Web Push VAPID keys

Server-scheduled lock-screen rest timer notifications use standard Web Push (VAPID). Generate a keypair once and store it in your environment or Kubernetes Secret:

```bash
npx web-push generate-vapid-keys
```

Set `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, and `VAPID_SUBJECT` (e.g. `mailto:you@example.com`). If left unset, the app runs normally with foreground-only timer alerts.

## Docker

Build and run the production image locally:

```bash
docker build -t workouts-pwa:local .

docker run --rm -p 3000:3000 \
  -e DATABASE_URL="postgres://workouts:workouts@host.docker.internal:5432/workouts" \
  -e COOKIE_SECURE=false \
  workouts-pwa:local
```

Prebuilt images are published to GitHub Container Registry (`ghcr.io/<owner>/<repo>`) on pushes to `main` and `v*` tags.

## Kubernetes deployment (Kustomize)

Manifests live under `deploy/kustomize/`:

- `deploy/kustomize/base/` — Application `Deployment` (non-root, read-only root filesystem, `/api/health` probes), `Service`, `ConfigMap`, and `secret.example.yaml` for connecting to an existing PostgreSQL / CloudNativePG cluster via `DATABASE_URL`.
- `deploy/kustomize/overlays/with-postgres/` — Adds a PostgreSQL 16 `StatefulSet`, `Service`, and 10Gi `PersistentVolumeClaim`, and wires `DATABASE_URL` automatically.
- `deploy/kustomize/components/tailscale/` — Kustomize `Component` that adds a Tailscale Kubernetes Operator `Ingress` (`ingressClassName: tailscale`, `tls.hosts: [workouts]`) and the matching WebAuthn config for private `https://workouts.<your-tailnet>.ts.net` HTTPS. Add it under `components:` in any overlay.
- `deploy/kustomize/overlays/tailscale/` — Base (external PostgreSQL) + the Tailscale component.
- `deploy/kustomize/overlays/tailscale-with-postgres/` — Bundled PostgreSQL (`with-postgres`) + the Tailscale component.

### 1. Create secrets

Never commit real secrets. Create `workouts-secret` in your namespace (see `deploy/kustomize/base/secret.example.yaml`):

```bash
kubectl create secret generic workouts-secret \
  --from-literal=DATABASE_URL='postgres://workouts:CHANGE_ME@postgres:5432/workouts' \
  --from-literal=BOOTSTRAP_SECRET="$(openssl rand -hex 24)" \
  --from-literal=VAPID_PUBLIC_KEY='<your-vapid-public-key>' \
  --from-literal=VAPID_PRIVATE_KEY='<your-vapid-private-key>'
```

If using the `with-postgres` or `tailscale-with-postgres` overlay, also create `workouts-postgres-secret`:

```bash
kubectl create secret generic workouts-postgres-secret \
  --from-literal=POSTGRES_PASSWORD="$(openssl rand -hex 32)"
```

Use a hex (or otherwise URL-safe) password: the overlay interpolates it into `DATABASE_URL`, and base64 characters such as `/`, `+` and `=` break URL parsing.

### 2. Deploy

**Option A — External PostgreSQL (base):**

Update `WEBAUTHN_RP_ID`, `WEBAUTHN_ORIGIN`, and the container image in your own overlay referencing `deploy/kustomize/base`, then apply:

```bash
kubectl apply -k deploy/kustomize/base
```

**Option B — Bundled PostgreSQL StatefulSet:**

```bash
kubectl apply -k deploy/kustomize/overlays/with-postgres
```

**Option C — Private HTTPS via Tailscale Kubernetes Operator:**

1. Ensure the [Tailscale Kubernetes Operator](https://tailscale.com/kb/1236/kubernetes-operator) is installed and **MagicDNS** + **HTTPS Certificates** are enabled in your Tailscale Admin Console.
2. In your overlay (or by editing `deploy/kustomize/components/tailscale/kustomization.yaml`), replace `<your-tailnet>` with your tailnet MagicDNS suffix:
   - `WEBAUTHN_RP_ID`: `workouts.<your-tailnet>.ts.net`
   - `WEBAUTHN_ORIGIN`: `https://workouts.<your-tailnet>.ts.net`
3. Apply the overlay with external PostgreSQL, or the one that also bundles PostgreSQL:

   ```bash
   kubectl apply -k deploy/kustomize/overlays/tailscale
   # or
   kubectl apply -k deploy/kustomize/overlays/tailscale-with-postgres
   ```

## iPhone setup (Home Screen, Face ID passkeys and Web Push)

iOS Safari requires HTTPS for both WebAuthn Passkeys and Home Screen Web Push notifications, which Tailscale's automatic `*.ts.net` TLS certificates satisfy without exposing your server to the public internet.

1. **Connect to Tailscale** on your iPhone and open `https://workouts.<your-tailnet>.ts.net` in **Safari**.
2. **Add to Home Screen**: Tap the Safari **Share** button → **Add to Home Screen** → **Add**.
3. **Launch from the Home Screen icon** (required by iOS 16.4+ for Web Push notifications and full-screen standalone mode).
4. **Bootstrap your admin account**: On first launch, create the initial admin account (enter `BOOTSTRAP_SECRET` if configured).
5. **Enable Face ID / Touch ID passkeys**: Go to **Settings → Passkeys → Add passkey** to enroll your iPhone so future sign-ins use Face ID.
6. **Enable lock-screen rest timer push**: Go to **Settings → Rest timer notifications**, turn on **Lock-screen rest alerts**, and accept the iOS notification prompt.
7. **Invite family members**: Go to **Settings → Family invites → Create invite link** to generate a single-use, expiring registration link.

## License

MIT — see [LICENSE](LICENSE).
