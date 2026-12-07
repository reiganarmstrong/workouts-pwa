import { Clock } from 'lucide-react';
import { LargeTitleScreen } from '@/components/layout/AppShell';
import { InsetGroup, InsetRow } from '@/components/ui/grouped-list';

export function HistoryScreen() {
  return (
    <LargeTitleScreen title="History">
      <div className="pt-3">
        <InsetGroup>
          <InsetRow
            leading={
              <div className="flex h-10 w-10 items-center justify-center rounded-[10px] bg-fill-tertiary text-label-secondary">
                <Clock className="h-5 w-5" />
              </div>
            }
          >
            <div className="text-headline text-label">No workouts logged</div>
            <div className="text-subhead text-label-secondary">
              Completed sessions and personal records will appear here.
            </div>
          </InsetRow>
        </InsetGroup>
      </div>
    </LargeTitleScreen>
  );
}
