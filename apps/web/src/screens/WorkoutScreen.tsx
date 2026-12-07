import { Dumbbell, Plus } from 'lucide-react';
import { LargeTitleScreen } from '@/components/layout/AppShell';
import { Button } from '@/components/ui/button';
import { InsetGroup, InsetGroupHeader, InsetRow } from '@/components/ui/grouped-list';

export function WorkoutScreen() {
  return (
    <LargeTitleScreen title="Workout">
      <div className="px-4 pt-3">
        <Button fullWidth disabled>
          <Plus className="h-5 w-5" />
          Start empty workout
        </Button>
      </div>

      <InsetGroupHeader>Routines</InsetGroupHeader>
      <InsetGroup>
        <InsetRow
          leading={
            <div className="flex h-10 w-10 items-center justify-center rounded-[10px] bg-fill-tertiary text-tint">
              <Dumbbell className="h-5 w-5" />
            </div>
          }
        >
          <div className="text-headline text-label">No routines yet</div>
          <div className="text-subhead text-label-secondary">
            Create routines and folders once the workout logger is enabled.
          </div>
        </InsetRow>
      </InsetGroup>
    </LargeTitleScreen>
  );
}
