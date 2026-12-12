import type { ReactNode } from 'react';
import type { UseApiResult } from '../../api/client';
import { Banner } from '../Banner';
import { Button } from '../Button';
import './app-pages.css';

interface QueryStateProps<T> {
  query: UseApiResult<T>;
  /** What is being loaded, for the loading and error messages: "residents". */
  what: string;
  children: (data: T) => ReactNode;
}

/** Shows a loading line, an error banner with a retry button, or the page body once data has arrived. */
export function QueryState<T>({ query, what, children }: QueryStateProps<T>) {
  const { data, error, loading, reload } = query;
  if (data !== undefined) return <>{children(data)}</>;
  if (error !== undefined) {
    return (
      <div className="ap-state" style={{ display: 'flex', flexDirection: 'column', gap: 12, alignItems: 'flex-start' }}>
        <Banner tone="danger">Could not load {what}. {error.message}</Banner>
        <Button
          onClick={() => {
            reload();
          }}
        >
          Try again
        </Button>
      </div>
    );
  }
  return (
    <p className="ap-state ap-muted" role="status" aria-busy={loading}>
      Loading {what}…
    </p>
  );
}
