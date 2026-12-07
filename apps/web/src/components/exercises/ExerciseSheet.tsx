import {
  EQUIPMENT_CATEGORIES,
  EQUIPMENT_LABELS,
  EXERCISE_TRACKING_TYPES,
  MUSCLE_GROUPS,
  MUSCLE_GROUP_LABELS,
  TRACKING_TYPE_LABELS,
  type EquipmentCategory,
  type Exercise,
  type ExerciseTrackingType,
  type MuscleGroup,
  type WeightUnit,
} from '@workouts/shared';
import { Trash2 } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import {
  InsetGroup,
  InsetGroupFooter,
  InsetGroupHeader,
  InsetRow,
} from '@/components/ui/grouped-list';
import { Input } from '@/components/ui/input';
import { SegmentedControl } from '@/components/ui/segmented-control';
import { Sheet } from '@/components/ui/sheet';
import {
  createCustomExercise,
  deleteCustomExercise,
  updateCustomExercise,
} from '@/sync/exercise-repo';

type UnitChoice = 'default' | WeightUnit;

export interface ExerciseSheetProps {
  open: boolean;
  userId: string;
  exercise: Exercise | null; // null = create new custom exercise
  onClose: () => void;
}

export function ExerciseSheet({ open, userId, exercise, onClose }: ExerciseSheetProps) {
  const isReadOnly = Boolean(exercise?.isBuiltIn);
  const isEditing = Boolean(exercise && !exercise.isBuiltIn);

  const [name, setName] = useState('');
  const [muscleGroup, setMuscleGroup] = useState<MuscleGroup>('chest');
  const [equipment, setEquipment] = useState<EquipmentCategory>('barbell');
  const [trackingType, setTrackingType] = useState<ExerciseTrackingType>('weight_reps');
  const [unitChoice, setUnitChoice] = useState<UnitChoice>('default');
  const [notes, setNotes] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setConfirmDelete(false);
    setSaving(false);

    if (exercise) {
      setName(exercise.name);
      setMuscleGroup(exercise.muscleGroup);
      setEquipment(exercise.equipment);
      setTrackingType(exercise.trackingType);
      setUnitChoice(exercise.unitOverride ?? 'default');
      setNotes(exercise.notes ?? '');
    } else {
      setName('');
      setMuscleGroup('chest');
      setEquipment('barbell');
      setTrackingType('weight_reps');
      setUnitChoice('default');
      setNotes('');
    }
  }, [open, exercise]);

  const handleSubmit = async (e?: FormEvent) => {
    e?.preventDefault();
    if (isReadOnly || saving) return;

    const trimmedName = name.trim();
    if (!trimmedName) {
      setError('Enter an exercise name.');
      return;
    }

    setSaving(true);
    setError(null);
    try {
      const payload = {
        name: trimmedName,
        muscleGroup,
        equipment,
        trackingType,
        unitOverride: unitChoice === 'default' ? null : unitChoice,
        notes: notes.trim() ? notes.trim() : null,
      };

      if (isEditing && exercise) {
        await updateCustomExercise(userId, exercise.id, payload);
      } else {
        await createCustomExercise(userId, payload);
      }
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save exercise');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!exercise || exercise.isBuiltIn || saving) return;
    setSaving(true);
    try {
      await deleteCustomExercise(userId, exercise.id);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete exercise');
      setSaving(false);
    }
  };

  const sheetTitle = isReadOnly
    ? exercise?.name ?? 'Exercise'
    : isEditing
      ? 'Edit exercise'
      : 'New exercise';

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={sheetTitle}
      leading={
        <Button variant="plain" onClick={onClose} className="-ml-2">
          {isReadOnly ? 'Close' : 'Cancel'}
        </Button>
      }
      trailing={
        isReadOnly ? null : (
          <Button
            variant="plain"
            onClick={() => void handleSubmit()}
            disabled={saving || !name.trim()}
            className="-mr-2 font-semibold"
          >
            Save
          </Button>
        )
      }
    >
      {isReadOnly && exercise ? (
        <div className="pt-2">
          <InsetGroupHeader>Details</InsetGroupHeader>
          <InsetGroup>
            <InsetRow trailing={<span className="text-body text-label-secondary">{MUSCLE_GROUP_LABELS[exercise.muscleGroup]}</span>}>
              <span className="text-body text-label">Muscle group</span>
            </InsetRow>
            <InsetRow trailing={<span className="text-body text-label-secondary">{EQUIPMENT_LABELS[exercise.equipment]}</span>}>
              <span className="text-body text-label">Equipment</span>
            </InsetRow>
            <InsetRow trailing={<span className="text-body text-label-secondary">{TRACKING_TYPE_LABELS[exercise.trackingType]}</span>}>
              <span className="text-body text-label">Tracking</span>
            </InsetRow>
          </InsetGroup>
          <InsetGroupFooter>
            Built-in Strong-compatible exercise. Create a custom exercise to customize tracking or weight units.
          </InsetGroupFooter>
        </div>
      ) : (
        <form onSubmit={(e) => void handleSubmit(e)} className="pt-2">
          {error ? (
            <div className="mx-4 mb-2 rounded-[10px] bg-ios-red/15 px-4 py-3 text-subhead text-ios-red">
              {error}
            </div>
          ) : null}

          <InsetGroupHeader>Name</InsetGroupHeader>
          <InsetGroup>
            <InsetRow className="py-1">
              <Input
                aria-label="Exercise name"
                placeholder="e.g. Zercher Squat (Barbell)"
                value={name}
                onChange={(e) => setName(e.target.value)}
                maxLength={120}
                autoFocus
                required
              />
            </InsetRow>
          </InsetGroup>

          <InsetGroupHeader>Category</InsetGroupHeader>
          <InsetGroup>
            <InsetRow
              trailing={
                <select
                  aria-label="Muscle group"
                  value={muscleGroup}
                  onChange={(e) => setMuscleGroup(e.target.value as MuscleGroup)}
                  className="bg-transparent text-right text-body text-tint focus:outline-none cursor-pointer min-h-[44px]"
                >
                  {MUSCLE_GROUPS.map((mg) => (
                    <option key={mg} value={mg}>
                      {MUSCLE_GROUP_LABELS[mg]}
                    </option>
                  ))}
                </select>
              }
            >
              <span className="text-body text-label">Muscle group</span>
            </InsetRow>

            <InsetRow
              trailing={
                <select
                  aria-label="Equipment"
                  value={equipment}
                  onChange={(e) => setEquipment(e.target.value as EquipmentCategory)}
                  className="bg-transparent text-right text-body text-tint focus:outline-none cursor-pointer min-h-[44px]"
                >
                  {EQUIPMENT_CATEGORIES.map((eq) => (
                    <option key={eq} value={eq}>
                      {EQUIPMENT_LABELS[eq]}
                    </option>
                  ))}
                </select>
              }
            >
              <span className="text-body text-label">Equipment</span>
            </InsetRow>

            <InsetRow
              trailing={
                <select
                  aria-label="Tracking type"
                  value={trackingType}
                  onChange={(e) => setTrackingType(e.target.value as ExerciseTrackingType)}
                  className="bg-transparent text-right text-body text-tint focus:outline-none cursor-pointer min-h-[44px]"
                >
                  {EXERCISE_TRACKING_TYPES.map((tt) => (
                    <option key={tt} value={tt}>
                      {TRACKING_TYPE_LABELS[tt]}
                    </option>
                  ))}
                </select>
              }
            >
              <span className="text-body text-label">Tracking</span>
            </InsetRow>
          </InsetGroup>

          <InsetGroupHeader>Weight unit override</InsetGroupHeader>
          <div className="mx-4">
            <SegmentedControl<UnitChoice>
              ariaLabel="Weight unit override"
              value={unitChoice}
              onChange={setUnitChoice}
              options={[
                { value: 'default', label: 'Default' },
                { value: 'lb', label: 'lb' },
                { value: 'kg', label: 'kg' },
              ]}
            />
          </div>
          <InsetGroupFooter>
            Use Default to follow your profile preference, or override per exercise.
          </InsetGroupFooter>

          <InsetGroupHeader>Notes</InsetGroupHeader>
          <InsetGroup>
            <InsetRow className="py-2">
              <textarea
                aria-label="Notes"
                placeholder="Cues, seat height, grip width…"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                rows={3}
                maxLength={1000}
                className="w-full resize-none bg-transparent text-body text-label placeholder:text-label-tertiary focus:outline-none"
              />
            </InsetRow>
          </InsetGroup>

          <div className="mx-4 mt-5">
            <Button type="submit" fullWidth disabled={saving || !name.trim()}>
              {isEditing ? 'Save changes' : 'Create exercise'}
            </Button>
          </div>

          {isEditing ? (
            <div className="mx-4 mt-4">
              {confirmDelete ? (
                <div className="rounded-[12px] bg-grouped-cell p-4">
                  <p className="text-subhead text-label-secondary mb-3 text-center">
                    Delete “{exercise?.name}”? It will be removed across all your devices.
                  </p>
                  <div className="flex gap-2">
                    <Button
                      variant="secondary"
                      fullWidth
                      onClick={() => setConfirmDelete(false)}
                      disabled={saving}
                    >
                      Keep
                    </Button>
                    <Button
                      variant="destructive"
                      fullWidth
                      onClick={() => void handleDelete()}
                      disabled={saving}
                    >
                      Delete
                    </Button>
                  </div>
                </div>
              ) : (
                <Button
                  variant="plainDestructive"
                  fullWidth
                  onClick={() => setConfirmDelete(true)}
                  className="min-h-[48px] rounded-[12px] bg-grouped-cell font-semibold"
                >
                  <Trash2 className="h-4 w-4" />
                  Delete exercise
                </Button>
              )}
            </div>
          ) : null}
        </form>
      )}
    </Sheet>
  );
}
