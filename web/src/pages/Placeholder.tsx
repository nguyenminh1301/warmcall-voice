import { EmptyState } from '../components';

/** Stand-in page body until the screen is built; shows the page title and the route it serves. */
export function Placeholder({ title, note }: { title: string; note?: string }) {
  return (
    <>
      <h1 className="app-page-title">{title}</h1>
      <EmptyState title={title}>{note ?? 'This screen is not built yet.'}</EmptyState>
    </>
  );
}
