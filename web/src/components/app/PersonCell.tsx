import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { Avatar } from '../Avatar';
import './app-pages.css';

interface PersonCellProps {
  name: string;
  /** Photo URL, or null for initials. */
  photo: string | null;
  /** Route to the resident page. Guests have none for visitors, so the name stays plain text. */
  to?: string;
  /** Small line under the name. */
  detail?: ReactNode;
  size?: 'sm' | 'md' | 'lg';
}

export function PersonCell({ name, photo, to, detail, size = 'md' }: PersonCellProps) {
  return (
    <div className="ap-person">
      <Avatar name={name} src={photo} size={size} tone={3} />
      <div style={{ minWidth: 0 }}>
        {to === undefined ? (
          <span className="ap-person-name" style={{ textDecoration: 'none' }}>{name}</span>
        ) : (
          <Link to={to} className="ap-person-name">
            {name}
          </Link>
        )}
        {detail !== undefined && <div className="ap-small">{detail}</div>}
      </div>
    </div>
  );
}
