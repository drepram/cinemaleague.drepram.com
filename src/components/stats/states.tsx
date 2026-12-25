import type { ApiState } from "@/lib/api";

export function LoadingState({ label = "Loading…" }: { label?: string }) {
  return <div className="st-state" role="status"><span className="st-spinner" aria-hidden="true" /><p>{label}</p></div>;
}

export function ErrorState({ message = "Something went wrong. Try again.", onRetry }: { message?: string; onRetry?: () => void }) {
  return (
    <div className="st-state" role="status">
      <p>{message}</p>
      {onRetry && <button type="button" className="button" onClick={onRetry}>Try again</button>}
    </div>
  );
}

export function EmptyState({ title, children }: { title: string; children?: React.ReactNode }) {
  return <div className="st-state" role="status"><p className="st-state-title">{title}</p>{children && <div className="st-state-body">{children}</div>}</div>;
}

/**
 * Renders loading, error and not-found states for a useApi result, then `children(data)`.
 * While new data loads the previous render stays, dimmed.
 */
export function ApiView<T>({ state, notFound, loadingLabel, children }: { state: ApiState<T>; notFound?: React.ReactNode; loadingLabel?: string; children: (data: T) => React.ReactNode }) {
  if (state.status === "not-found") return <>{notFound ?? <EmptyState title="Not found">There is nothing at this address.</EmptyState>}</>;
  if (state.data === null) {
    return state.status === "error" ? <ErrorState message={state.error?.message} onRetry={state.retry} /> : <LoadingState label={loadingLabel} />;
  }
  return (
    <>
      {state.status === "error" && <ErrorState message={state.error?.message} onRetry={state.retry} />}
      <div className={state.status === "loading" ? "st-stale" : undefined} aria-busy={state.status === "loading"}>{children(state.data)}</div>
    </>
  );
}
