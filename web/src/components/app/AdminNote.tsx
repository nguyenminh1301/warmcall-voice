import { Link } from 'react-router';
import './app-pages.css';

/** Hint shown beside admin-only controls for visitors without an admin session. */
export function AdminNote({ admin }: { admin: boolean }) {
  if (admin) return null;
  return (
    <span className="ap-hint">
      <Link to="/app/sign-in">Sign in as care team</Link> to use this.
    </span>
  );
}

export const ADMIN_ONLY_TITLE = 'Sign in as care team to use this';
