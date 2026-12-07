import type { RoutineFolder } from '@workouts/shared';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { InsetGroup, InsetGroupHeader, InsetRow } from '@/components/ui/grouped-list';
import { Sheet } from '@/components/ui/sheet';
import { createRoutineFolder, renameRoutineFolder } from '@/sync/routine-repo';

export interface FolderSheetProps {
  open: boolean;
  onClose: () => void;
  userId: string;
  folder: RoutineFolder | null;
}

export function FolderSheet({ open, onClose, userId, folder }: FolderSheetProps) {
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const isEditing = folder !== null;

  useEffect(() => {
    if (!open) return;
    setName(folder?.name ?? '');
    setError(null);
    setSaving(false);
  }, [open, folder]);

  const handleSave = async () => {
    const trimmed = name.trim();
    if (!trimmed) {
      setError('Enter a folder name.');
      return;
    }

    setSaving(true);
    setError(null);
    try {
      if (folder) {
        await renameRoutineFolder(userId, folder.id, trimmed);
      } else {
        await createRoutineFolder(userId, trimmed);
      }
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save folder');
      setSaving(false);
    }
  };

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={isEditing ? 'Rename folder' : 'New folder'}
      leading={
        <Button variant="plain" onClick={onClose} className="-ml-2">
          Cancel
        </Button>
      }
      trailing={
        <Button
          variant="plain"
          onClick={() => void handleSave()}
          disabled={saving || !name.trim()}
          className="-mr-2 font-semibold"
        >
          {isEditing ? 'Save' : 'Create'}
        </Button>
      }
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void handleSave();
        }}
      >
        <InsetGroupHeader>Folder name</InsetGroupHeader>
        <InsetGroup>
          <InsetRow>
            <input
              type="text"
              aria-label="Folder name"
              placeholder="e.g. Push / Pull / Legs"
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={120}
              autoFocus
              className="w-full bg-transparent text-body text-label placeholder:text-label-tertiary focus:outline-none"
            />
          </InsetRow>
        </InsetGroup>

        {error ? (
          <p role="alert" className="px-4 pt-3 text-footnote text-ios-red">
            {error}
          </p>
        ) : null}

        <div className="px-4 pt-5">
          <Button type="submit" fullWidth disabled={saving || !name.trim()}>
            {saving ? 'Saving…' : isEditing ? 'Save folder' : 'Create folder'}
          </Button>
        </div>
      </form>
    </Sheet>
  );
}
