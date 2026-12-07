import {
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  useRouterState,
} from '@tanstack/react-router';
import { AppShell } from '@/components/layout/AppShell';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/lib/auth';
import { BootstrapScreen } from '@/screens/BootstrapScreen';
import { ExercisesScreen } from '@/screens/ExercisesScreen';
import { HistoryScreen } from '@/screens/HistoryScreen';
import { InviteRegisterScreen } from '@/screens/InviteRegisterScreen';
import { LoginScreen } from '@/screens/LoginScreen';
import { SettingsScreen } from '@/screens/SettingsScreen';
import { WorkoutScreen } from '@/screens/WorkoutScreen';

function RootComponent() {
  const { user, needsBootstrap, loading, error, refresh } = useAuth();
  const pathname = useRouterState({ select: (s) => s.location.pathname });

  if (pathname.startsWith('/invite/')) {
    return <Outlet />;
  }

  if (loading) {
    return (
      <div className="flex min-h-[100dvh] items-center justify-center bg-grouped text-subhead text-label-secondary">
        Loading Workouts…
      </div>
    );
  }

  if (error && !user) {
    return (
      <div className="flex min-h-[100dvh] flex-col items-center justify-center gap-4 bg-grouped px-6 text-center">
        <p className="text-headline text-label">Unable to reach server</p>
        <p className="text-subhead text-label-secondary">{error}</p>
        <Button onClick={() => void refresh()}>Try again</Button>
      </div>
    );
  }

  if (needsBootstrap) {
    return <BootstrapScreen />;
  }

  if (!user) {
    return <LoginScreen />;
  }

  return (
    <AppShell>
      <Outlet />
    </AppShell>
  );
}

const rootRoute = createRootRoute({
  component: RootComponent,
});

const workoutRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/',
  component: WorkoutScreen,
});

const historyRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/history',
  component: HistoryScreen,
});

const exercisesRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/exercises',
  component: ExercisesScreen,
});

const settingsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/settings',
  component: SettingsScreen,
});

const inviteRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/invite/$token',
  component: function InviteRouteComponent() {
    const { token } = inviteRoute.useParams();
    return <InviteRegisterScreen token={token} />;
  },
});

const routeTree = rootRoute.addChildren([
  workoutRoute,
  historyRoute,
  exercisesRoute,
  settingsRoute,
  inviteRoute,
]);

export const router = createRouter({
  routeTree,
  defaultPreload: 'intent',
});

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}
