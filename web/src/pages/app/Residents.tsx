import { useState } from 'react';
import { Link } from 'react-router';
import { useApi } from '../../api/client';
import type { PersonListItem } from '@shared/api-types';
import { EmptyState, FilterChip, Icon, StatusPill, Table, type TableColumn } from '../../components';
import { PageHeader, Panel, PersonCell, QueryState } from '../../components/app';
import { ListSkeleton } from '../../components/app/QueryState';
import { formatWhen, needsAPerson, photoFor, wellbeingLabel } from './shared/format';

type Filter = 'everyone' | 'attention' | 'guests';

function List({ people }: { people: PersonListItem[] }) {
  const [filter, setFilter] = useState<Filter>('everyone');
  const [search, setSearch] = useState('');
  const hasGuests = people.some((person) => person.type === 'guest');
  const query = search.trim().toLowerCase();
  const rows = people.filter((person) => {
    if (filter === 'attention' && !needsAPerson(person.latestStatus)) return false;
    if (filter === 'guests' && person.type !== 'guest') return false;
    return query === '' || person.fullName.toLowerCase().includes(query) || person.preferredName.toLowerCase().includes(query);
  });
  const residents = people.filter((person) => person.type === 'resident').length;

  const columns: TableColumn<PersonListItem>[] = [
    {
      key: 'person',
      header: 'Resident',
      render: (person) => (
        <PersonCell
          name={person.fullName}
          photo={photoFor(person)}
          to={`/app/residents/${String(person.id)}`}
          detail={person.type === 'guest' ? 'Guest' : 'Resident'}
        />
      ),
    },
    {
      key: 'status',
      header: 'Status',
      render: (person) => {
        const status = wellbeingLabel(person.latestStatus);
        return <StatusPill tone={status.tone}>{status.label}</StatusPill>;
      },
    },
    { key: 'next', header: 'Next call', render: (person) => (person.nextCallAt === null ? 'None scheduled' : formatWhen(person.nextCallAt)) },
    {
      key: 'open',
      header: '',
      align: 'right',
      render: (person) => (
        <Link to={`/app/residents/${String(person.id)}`} aria-label={`Open ${person.fullName}`} style={{ color: 'var(--ink-muted)' }}>
          <Icon name="chevronRight" />
        </Link>
      ),
    },
  ];

  return (
    <>
      <PageHeader title="Residents" subtitle={`${String(residents)} ${residents === 1 ? 'person' : 'people'} · Sunrise Care · all data is fictional`} />
      <div className="ap-toolbar">
        <div className="ap-filters">
          <FilterChip pressed={filter === 'everyone'} onClick={() => { setFilter('everyone'); }}>Everyone</FilterChip>
          <FilterChip pressed={filter === 'attention'} onClick={() => { setFilter('attention'); }}>Needs a person</FilterChip>
          {hasGuests && <FilterChip pressed={filter === 'guests'} onClick={() => { setFilter('guests'); }}>Guests</FilterChip>}
        </div>
        <label className="ap-search">
          <Icon name="search" size={16} />
          <span className="sr-only">Search residents</span>
          <input type="search" placeholder="Search residents" value={search} onChange={(event) => { setSearch(event.target.value); }} />
        </label>
      </div>
      <Panel title="All residents" count={`${String(rows.length)} shown`}>
        {rows.length === 0 ? (
          <div style={{ padding: '0 16px 16px' }}>
            <EmptyState title="No one matches">Try another filter or clear the search.</EmptyState>
          </div>
        ) : (
          <Table caption="Residents" columns={columns} rows={rows} rowKey={(person) => person.id} />
        )}
      </Panel>
    </>
  );
}

export function ResidentsPage() {
  const query = useApi<PersonListItem[]>('/api/people');
  return (
    <QueryState query={query} what="residents" skeleton={<ListSkeleton />}>
      {(people) =>
        people.length === 0 ? (
          <>
            <PageHeader title="Residents" subtitle="Sunrise Care · all data is fictional" />
            <EmptyState title="No residents yet">Residents appear here once the demo data is loaded.</EmptyState>
          </>
        ) : (
          <List people={people} />
        )
      }
    </QueryState>
  );
}
