import { ListFilter } from 'lucide-react';
import { LargeTitleScreen } from '@/components/layout/AppShell';
import { InsetGroup, InsetRow } from '@/components/ui/grouped-list';

export function ExercisesScreen() {
  return (
    <LargeTitleScreen title="Exercises">
      <div className="pt-3">
        <InsetGroup>
          <InsetRow
            leading={
              <div className="flex h-10 w-10 items-center justify-center rounded-[10px] bg-fill-tertiary text-label-secondary">
                <ListFilter className="h-5 w-5" />
              </div>
            }
          >
            <div className="text-headline text-label">Exercise library</div>
            <div className="text-subhead text-label-secondary">
              Built-in and custom exercises will be searchable here.
            </div>
          </InsetRow>
        </InsetGroup>
      </div>
    </LargeTitleScreen>
  );
}
