import {
  TRACKING_TYPE_LABELS,
  type StrongImportConfirmResponse,
  type StrongImportPreviewResponse,
} from '@workouts/shared';
import { CheckCircle2, FileUp, Upload } from 'lucide-react';
import { useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  InsetGroup,
  InsetGroupFooter,
  InsetGroupHeader,
  InsetRow,
} from '@/components/ui/grouped-list';
import { Sheet } from '@/components/ui/sheet';
import { ApiClientError, api } from '@/lib/api';
import { syncEngine } from '@/sync/sync-engine';

export interface StrongImportSheetProps {
  open: boolean;
  onClose: () => void;
  onImported?: (result: StrongImportConfirmResponse) => void;
}

function formatDateRange(earliest: string | null, latest: string | null): string {
  if (!earliest || !latest) return '—';
  const fmt = new Intl.DateTimeFormat(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
  const start = fmt.format(new Date(earliest));
  const end = fmt.format(new Date(latest));
  return start === end ? start : `${start} – ${end}`;
}

export function StrongImportSheet({ open, onClose, onImported }: StrongImportSheetProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [fileName, setFileName] = useState<string | null>(null);
  const [csvText, setCsvText] = useState<string | null>(null);
  const [preview, setPreview] = useState<StrongImportPreviewResponse | null>(null);
  const [result, setResult] = useState<StrongImportConfirmResponse | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const resetState = () => {
    setFileName(null);
    setCsvText(null);
    setPreview(null);
    setResult(null);
    setLoadingPreview(false);
    setImporting(false);
    setError(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const handleClose = () => {
    resetState();
    onClose();
  };

  const handleFileSelected = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    setResult(null);
    setPreview(null);
    setFileName(file.name);
    setLoadingPreview(true);

    try {
      const text = await file.text();
      setCsvText(text);
      const previewRes = await api.previewStrongCsvImport(text);
      setPreview(previewRes);
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Could not read or preview that CSV file. Check that it is a Strong export.',
      );
    } finally {
      setLoadingPreview(false);
    }
  };

  const handleConfirmImport = async () => {
    if (!csvText || !preview || preview.workoutsCount === 0) return;
    setImporting(true);
    setError(null);

    try {
      const confirmRes = await api.confirmStrongCsvImport(csvText);
      await syncEngine.syncNow();
      setResult(confirmRes);
      onImported?.(confirmRes);
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Import failed. Check your connection and try again.',
      );
    } finally {
      setImporting(false);
    }
  };

  return (
    <Sheet
      open={open}
      onClose={handleClose}
      title="Import from Strong"
      leading={
        <Button variant="plain" onClick={handleClose}>
          {result ? 'Done' : 'Cancel'}
        </Button>
      }
      trailing={
        preview && !result ? (
          <Button
            variant="plain"
            onClick={() => fileInputRef.current?.click()}
            disabled={loadingPreview || importing}
          >
            Change
          </Button>
        ) : null
      }
    >
      <input
        ref={fileInputRef}
        type="file"
        accept=".csv,text/csv"
        className="hidden"
        onChange={(e) => void handleFileSelected(e.target.files?.[0])}
      />

      {result ? (
        <div className="px-4 pt-8 pb-4 text-center">
          <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-full bg-ios-green/15 text-ios-green">
            <CheckCircle2 className="h-8 w-8" />
          </div>
          <h3 className="text-title2 text-label">Import complete</h3>
          <p className="mt-1 text-subhead text-label-secondary tabular-nums">
            Imported {result.importedWorkouts}{' '}
            {result.importedWorkouts === 1 ? 'workout' : 'workouts'}
            {result.createdExercises > 0
              ? ` and created ${result.createdExercises} custom ${
                  result.createdExercises === 1 ? 'exercise' : 'exercises'
                }`
              : ''}
            .
            {result.skippedDuplicates > 0
              ? ` Skipped ${result.skippedDuplicates} duplicate ${
                  result.skippedDuplicates === 1 ? 'workout' : 'workouts'
                }.`
              : ''}
          </p>
          <div className="mt-6">
            <Button fullWidth onClick={handleClose}>
              Done
            </Button>
          </div>
        </div>
      ) : !preview ? (
        <div className="pt-4">
          <InsetGroup>
            <InsetRow>
              <div className="flex flex-col items-center gap-3 py-5 text-center">
                <div className="flex h-12 w-12 items-center justify-center rounded-full bg-tint/12 text-tint">
                  <FileUp className="h-6 w-6" />
                </div>
                <div>
                  <div className="text-headline text-label">Choose a Strong CSV export</div>
                  <p className="mt-1 text-footnote text-label-secondary">
                    In Strong on iPhone, go to Settings → Export Strong Data to save your CSV file.
                  </p>
                </div>
                <Button
                  fullWidth
                  onClick={() => fileInputRef.current?.click()}
                  disabled={loadingPreview}
                >
                  <Upload className="h-4 w-4" />
                  {loadingPreview ? 'Analyzing CSV…' : 'Choose CSV file'}
                </Button>
                {fileName ? (
                  <span className="text-footnote text-label-secondary truncate max-w-full">
                    {fileName}
                  </span>
                ) : null}
              </div>
            </InsetRow>
          </InsetGroup>
          <InsetGroupFooter>
            Exercises are matched automatically by name. Unmatched exercises are created as custom
            exercises, and previously imported workouts are skipped.
          </InsetGroupFooter>
        </div>
      ) : (
        <div className="pt-2">
          <InsetGroupHeader>Summary</InsetGroupHeader>
          <InsetGroup>
            {fileName ? (
              <InsetRow
                trailing={
                  <span className="max-w-[180px] truncate text-subhead text-label-secondary">
                    {fileName}
                  </span>
                }
              >
                <span className="text-body text-label">File</span>
              </InsetRow>
            ) : null}
            <InsetRow
              trailing={
                <span className="text-body font-semibold text-label tabular-nums">
                  {preview.workoutsCount.toLocaleString()}
                </span>
              }
            >
              <span className="text-body text-label">Workouts to import</span>
            </InsetRow>
            <InsetRow
              trailing={
                <span className="text-body text-label-secondary tabular-nums">
                  {preview.setsCount.toLocaleString()}
                </span>
              }
            >
              <span className="text-body text-label">Sets</span>
            </InsetRow>
            <InsetRow
              trailing={
                <span className="text-body text-label-secondary tabular-nums">
                  {preview.duplicateWorkoutsCount.toLocaleString()}
                </span>
              }
            >
              <span className="text-body text-label">Duplicates skipped</span>
            </InsetRow>
            <InsetRow
              trailing={
                <span className="text-subhead text-label-secondary tabular-nums">
                  {formatDateRange(preview.dateRange.earliest, preview.dateRange.latest)}
                </span>
              }
            >
              <span className="text-body text-label">Date range</span>
            </InsetRow>
            {preview.detectedWeightUnit ? (
              <InsetRow
                trailing={
                  <span className="text-subhead text-label-secondary">
                    {preview.detectedWeightUnit}
                  </span>
                }
              >
                <span className="text-body text-label">Detected weight unit</span>
              </InsetRow>
            ) : null}
          </InsetGroup>

          {preview.warnings.length > 0 ? (
            <>
              <InsetGroupHeader>Warnings</InsetGroupHeader>
              <InsetGroup>
                {preview.warnings.slice(0, 5).map((warning, idx) => (
                  <InsetRow key={idx}>
                    <span className="text-footnote text-ios-orange">{warning}</span>
                  </InsetRow>
                ))}
              </InsetGroup>
            </>
          ) : null}

          {preview.newExercisesToCreate.length > 0 ? (
            <>
              <InsetGroupHeader>
                New exercises to create ({preview.newExercisesToCreate.length})
              </InsetGroupHeader>
              <InsetGroup>
                {preview.newExercisesToCreate.map((ex) => (
                  <InsetRow
                    key={ex.name}
                    trailing={
                      <span className="shrink-0 rounded-full bg-ios-orange/15 px-2.5 py-0.5 text-caption1 font-medium text-ios-orange">
                        New exercise
                      </span>
                    }
                  >
                    <div className="truncate text-body text-label">{ex.name}</div>
                    <div className="text-footnote text-label-secondary">
                      {TRACKING_TYPE_LABELS[ex.trackingType]}
                    </div>
                  </InsetRow>
                ))}
              </InsetGroup>
            </>
          ) : null}

          {preview.matchedExercises.length > 0 ? (
            <>
              <InsetGroupHeader>
                Matched exercises ({preview.matchedExercises.length})
              </InsetGroupHeader>
              <InsetGroup>
                {preview.matchedExercises.map((ex) => (
                  <InsetRow
                    key={ex.exerciseId}
                    trailing={
                      <span className="shrink-0 rounded-full bg-ios-green/15 px-2.5 py-0.5 text-caption1 font-medium text-ios-green">
                        Matched
                      </span>
                    }
                  >
                    <div className="truncate text-body text-label">{ex.exerciseName}</div>
                    {ex.csvName !== ex.exerciseName ? (
                      <div className="truncate text-footnote text-label-secondary">
                        CSV: {ex.csvName}
                      </div>
                    ) : null}
                  </InsetRow>
                ))}
              </InsetGroup>
            </>
          ) : null}

          <div className="px-4 pt-5">
            {preview.workoutsCount === 0 ? (
              <p className="mb-3 text-center text-footnote text-label-secondary">
                {preview.duplicateWorkoutsCount > 0
                  ? 'All workouts in this file are already in your history.'
                  : 'No importable workouts were found in this file.'}
              </p>
            ) : null}
            <Button
              fullWidth
              disabled={preview.workoutsCount === 0 || importing}
              onClick={() => void handleConfirmImport()}
            >
              {importing
                ? 'Importing…'
                : `Import ${preview.workoutsCount.toLocaleString()} ${
                    preview.workoutsCount === 1 ? 'workout' : 'workouts'
                  }`}
            </Button>
          </div>
        </div>
      )}

      {error ? (
        <p role="alert" className="px-6 pt-3 text-footnote text-ios-red">
          {error}
        </p>
      ) : null}
    </Sheet>
  );
}
