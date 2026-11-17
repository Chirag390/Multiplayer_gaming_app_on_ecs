import type { ReactNode } from 'react';
import type { ApiError } from '../lib/api';

export function Loading({ label = 'Loading' }: { label?: string }) {
  return (
    <p role="status" className="flex items-center justify-center gap-3 px-4 py-12 text-mute">
      <span aria-hidden="true" className="size-4 animate-spin rounded-full border-2 border-seam border-t-ion" />
      {label}…
    </p>
  );
}

/** Says what went wrong and, when there is a way to recover, offers it. */
export function ErrorNote({ error, onRetry }: { error: ApiError | string; onRetry?: () => void }) {
  const message = typeof error === 'string' ? error : error.message;
  const requestId = typeof error === 'string' ? undefined : error.requestId;
  return (
    <div role="alert" className="rounded-sm border border-danger/60 bg-danger/10 px-4 py-3 text-sm">
      <p>{message}</p>
      {requestId && <p className="mt-1 text-mute">Reference: {requestId}</p>}
      {onRetry && (
        <button type="button" className="link mt-2" onClick={onRetry}>
          Try again
        </button>
      )}
    </div>
  );
}

export function EmptyState({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="rounded-sm border border-dashed border-seam px-6 py-12 text-center">
      <p className="text-lg font-semibold">{title}</p>
      {children && <div className="mt-3 text-mute">{children}</div>}
    </div>
  );
}
