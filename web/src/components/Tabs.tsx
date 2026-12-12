import { NavLink } from 'react-router';

export interface TabItem {
  to: string;
  label: string;
  end?: boolean;
}

interface TabsProps {
  label: string;
  items: TabItem[];
}

/** Route-based tabs: the active tab is the one whose link matches the current location. */
export function Tabs({ label, items }: TabsProps) {
  return (
    <nav className="wc-tabs" aria-label={label}>
      {items.map((item) => (
        <NavLink key={item.to} to={item.to} end={item.end ?? false}>
          {item.label}
        </NavLink>
      ))}
    </nav>
  );
}
