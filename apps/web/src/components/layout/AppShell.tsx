import { Link, useRouterState } from '@tanstack/react-router';
import { Clock, Dumbbell, ListFilter, Settings } from 'lucide-react';
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import {
  ActiveWorkoutProvider,
  useActiveWorkout,
} from '@/components/workout/ActiveWorkoutContext';
import { ActiveWorkoutSheet } from '@/components/workout/ActiveWorkoutSheet';
import { MinimizedWorkoutBar } from '@/components/workout/MinimizedWorkoutBar';
import { RestTimerBar } from '@/components/workout/RestTimerBar';
import { cn } from '@/lib/cn';

interface TabItem {
  to: '/' | '/history' | '/exercises' | '/settings';
  label: string;
  icon: typeof Dumbbell;
}

const TABS: TabItem[] = [
  { to: '/', label: 'Workout', icon: Dumbbell },
  { to: '/history', label: 'History', icon: Clock },
  { to: '/exercises', label: 'Exercises', icon: ListFilter },
  { to: '/settings', label: 'Settings', icon: Settings },
];

function AppShellInner({ children }: { children: ReactNode }) {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const { activeWorkout, isExpanded, restTimer, restCompleteNotice } = useActiveWorkout();
  const hasRestTimerAccessory = Boolean(!isExpanded && (restTimer || restCompleteNotice));
  const hasMinimizedBar = Boolean(activeWorkout && !isExpanded);
  const accessoryHeight = hasRestTimerAccessory ? '72px' : hasMinimizedBar ? '64px' : '0px';

  return (
    <div
      className="relative flex h-full w-full flex-col bg-grouped text-label"
      style={
        {
          '--accessory-h': accessoryHeight,
        } as CSSProperties
      }
    >
      <div className="flex-1 overflow-hidden">{children}</div>

      <MinimizedWorkoutBar />
      {!isExpanded ? <RestTimerBar placement="tab" /> : null}
      <ActiveWorkoutSheet />

      <nav
        aria-label="Primary"
        className="ios-bar-material ios-hairline-t fixed inset-x-0 bottom-0 z-30 flex items-start justify-around"
        style={{
          height: 'calc(var(--tab-h) + var(--safe-bottom))',
          paddingBottom: 'var(--safe-bottom)',
          paddingLeft: 'var(--safe-left)',
          paddingRight: 'var(--safe-right)',
        }}
      >
        {TABS.map((tab) => {
          const Icon = tab.icon;
          const active =
            tab.to === '/' ? pathname === '/' : pathname.startsWith(tab.to);
          return (
            <Link
              key={tab.to}
              to={tab.to}
              className={cn(
                'flex h-[49px] flex-1 flex-col items-center justify-start pt-[7px] gap-[2px] transition-colors',
                active ? 'text-tint' : 'text-ios-gray',
              )}
              aria-current={active ? 'page' : undefined}
            >
              <Icon className="h-[24px] w-[24px]" strokeWidth={active ? 2.2 : 1.8} />
              <span className="text-[10px] leading-[12px] font-medium tracking-[0.1px]">
                {tab.label}
              </span>
            </Link>
          );
        })}
      </nav>
    </div>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  return (
    <ActiveWorkoutProvider>
      <AppShellInner>{children}</AppShellInner>
    </ActiveWorkoutProvider>
  );
}

export function LargeTitleScreen({
  title,
  trailing,
  children,
}: {
  title: string;
  trailing?: ReactNode;
  children: ReactNode;
}) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const onScroll = () => {
      setScrolled(el.scrollTop > 38);
    };
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => el.removeEventListener('scroll', onScroll);
  }, []);

  return (
    <div className="relative flex h-full w-full flex-col bg-grouped">
      <header
        className={cn(
          'fixed inset-x-0 top-0 z-20 flex items-end transition-colors duration-150',
          scrolled ? 'ios-hairline-b' : null,
        )}
        style={{
          // Always opaque (page colour at rest, bar colour once scrolled), never
          // transparent or backdrop-filtered: iOS 26 Home Screen apps otherwise
          // draw the system edge blur over this bar.
          backgroundColor: scrolled
            ? 'var(--bar-opaque)'
            : 'var(--system-grouped-background)',
          height: 'calc(var(--safe-top) + var(--nav-h))',
          paddingTop: 'var(--safe-top)',
          paddingLeft: 'calc(16px + var(--safe-left))',
          paddingRight: 'calc(16px + var(--safe-right))',
        }}
      >
        <div className="grid h-[44px] w-full grid-cols-[1fr_auto_1fr] items-center">
          <div />
          <span
            className={cn(
              'text-headline text-label transition-opacity duration-150',
              scrolled ? 'opacity-100' : 'opacity-0 pointer-events-none',
            )}
          >
            {title}
          </span>
          <div className="flex items-center justify-end">{trailing}</div>
        </div>
      </header>

      <main
        ref={scrollRef}
        className="flex-1 overflow-y-auto overscroll-y-contain"
        style={{
          paddingTop: 'calc(var(--safe-top) + var(--nav-h))',
          paddingBottom: 'calc(var(--tab-h) + var(--safe-bottom) + var(--accessory-h) + 24px)',
          paddingLeft: 'var(--safe-left)',
          paddingRight: 'var(--safe-right)',
        }}
      >
        <div className="mx-auto w-full max-w-[560px]">
          <h1 className="px-4 pb-2 pt-1 text-large-title text-label">{title}</h1>
          {children}
        </div>
      </main>
    </div>
  );
}
