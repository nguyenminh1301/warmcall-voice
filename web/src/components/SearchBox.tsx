import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useNavigate } from 'react-router';
import type { CallSummary, PersonListItem } from '@shared/api-types';
import { directionLabel, formatWhen, photoFor, wellbeingLabel, formatTime } from '../pages/app/shared/format';
import { Icon } from './Icon';

export interface SearchPage {
  label: string;
  to: string;
}

interface SearchBoxProps {
  people: PersonListItem[];
  calls: CallSummary[];
  pages: SearchPage[];
  /** Fill the parent's width instead of the 340px top-bar size, and open the results across it. */
  fullWidth?: boolean;
  /** Focus the input on mount. */
  autoFocus?: boolean;
  /** Called after a result is chosen or Escape is pressed, so a host panel can close. */
  onDone?: () => void;
}

type Group = 'People' | 'Calls' | 'Pages';

interface Result {
  key: string;
  group: Group;
  title: string;
  sub: string;
  to: string;
  photo: string | null;
}

const GROUPS: Group[] = ['People', 'Calls', 'Pages'];

function personContext(person: PersonListItem): string {
  if (person.type === 'guest') return 'Guest';
  const parts: string[] = [];
  if (person.latestStatus !== null) parts.push(wellbeingLabel(person.latestStatus).label);
  if (person.nextCallAt !== null) parts.push(`next call ${formatTime(person.nextCallAt)}`);
  return parts.length === 0 ? 'Resident' : parts.join(' · ');
}

function buildResults({ people, calls, pages }: SearchBoxProps): Result[] {
  const peopleRows = people.map<Result>((person) => ({
    key: `person-${String(person.id)}`,
    group: 'People',
    title: person.fullName === '' ? person.preferredName : person.fullName,
    sub: personContext(person),
    to: person.type === 'resident' ? `/app/residents/${String(person.id)}` : '/app/calls',
    photo: person.photo ?? photoFor(person),
  }));
  const callRows = [...calls]
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt))
    .map<Result>((call) => ({
      key: `call-${String(call.id)}`,
      group: 'Calls',
      title: `${call.personName} · ${formatWhen(call.startedAt)}`,
      sub: call.summary ?? `${directionLabel(call)} call`,
      to: `/app/calls/${String(call.id)}`,
      photo: null,
    }));
  const pageRows = pages.map<Result>((page) => ({
    key: `page-${page.to}`,
    group: 'Pages',
    title: page.label,
    sub: '',
    to: page.to,
    photo: null,
  }));
  return [...peopleRows, ...callRows, ...pageRows];
}

/** The top-bar search: residents, recent calls and pages in one listbox. Press "/" anywhere to focus it. */
export function SearchBox(props: SearchBoxProps) {
  const navigate = useNavigate();
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const id = useId();
  const listId = `${id}-list`;

  const needle = query.trim().toLowerCase();
  const { people, calls, pages, fullWidth = false, autoFocus = false, onDone } = props;
  const rows = useMemo(() => {
    const all = buildResults({ people, calls, pages });
    const limit = needle === '' ? 3 : 6;
    return GROUPS.flatMap((group) =>
      all.filter((row) => row.group === group && (needle === '' || `${row.title} ${row.sub}`.toLowerCase().includes(needle))).slice(0, limit),
    );
  }, [people, calls, pages, needle]);

  useEffect(() => {
    if (autoFocus) input.current?.focus();
  }, [autoFocus]);

  useEffect(() => {
    setActive(0);
  }, [needle]);

  // The "/" shortcut focuses the box unless the visitor is already typing somewhere.
  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key !== '/' || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = document.activeElement;
      if (target instanceof HTMLElement && (/^(input|textarea|select)$/i.test(target.tagName) || target.isContentEditable)) return;
      event.preventDefault();
      input.current?.focus();
    };
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('keydown', onKey); };
  }, []);

  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent) => {
      if (event.target instanceof Node && root.current?.contains(event.target) !== true) setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => { document.removeEventListener('mousedown', onDown); };
  }, [open]);

  const choose = (row: Result) => {
    setOpen(false);
    setQuery('');
    input.current?.blur();
    void navigate(row.to);
    onDone?.();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape') {
      setOpen(false);
      input.current?.blur();
      onDone?.();
    } else if (event.key === 'ArrowDown') {
      event.preventDefault();
      setOpen(true);
      setActive((value) => (rows.length === 0 ? 0 : (value + 1) % rows.length));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setOpen(true);
      setActive((value) => (rows.length === 0 ? 0 : (value - 1 + rows.length) % rows.length));
    } else if (event.key === 'Enter') {
      const row = rows[active] ?? rows[0];
      if (open && row !== undefined) {
        event.preventDefault();
        choose(row);
      }
    }
  };

  const optionId = (index: number) => `${id}-option-${String(index)}`;
  const showEmpty = open && needle !== '' && rows.length === 0;
  const showList = open && rows.length > 0;

  return (
    <div ref={root} className={`relative max-w-full ${fullWidth ? 'w-full' : 'w-[340px]'}`}>
      <label className="flex h-9 items-center gap-2 rounded-full border border-line bg-white pl-3.5 pr-2 text-muted focus-within:border-ink">
        <Icon name="search" size={16} />
        <span className="sr-only">Search people, calls and pages</span>
        <input
          ref={input}
          type="search"
          role="combobox"
          aria-expanded={showList}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={showList ? optionId(active) : undefined}
          placeholder="Search people, calls, pages"
          value={query}
          autoComplete="off"
          onChange={(event) => { setQuery(event.target.value); setOpen(true); }}
          onFocus={() => { setOpen(true); }}
          onKeyDown={onKeyDown}
          className="min-w-0 flex-1 border-0 bg-transparent text-sm text-ink outline-none placeholder:text-muted"
        />
        <kbd aria-hidden="true" className="rounded-md border border-line px-1.5 text-[11px] leading-[18px] text-muted">/</kbd>
      </label>
      {(showList || showEmpty) && (
        <div
          className={`absolute top-11 z-50 max-h-[420px] overflow-y-auto rounded-[18px] border border-line bg-white p-2 shadow-[0_18px_48px_rgba(43,36,32,0.14)] ${fullWidth ? 'inset-x-0' : 'right-0 w-[380px] max-w-[90vw]'}`}
        >
          {showEmpty ? (
            <p role="status" className="m-0 px-3 py-[18px] text-sm text-muted">
              No matches for "{query.trim()}". Try a first name or a page.
            </p>
          ) : (
            <div id={listId} role="listbox" aria-label="Search results">
              {GROUPS.map((group) => {
                const groupRows = rows.filter((row) => row.group === group);
                if (groupRows.length === 0) return null;
                return (
                  <div key={group} role="group" aria-label={group}>
                    <p aria-hidden="true" className="mx-2.5 mb-1 mt-2 text-xs text-faint">{group}</p>
                    {groupRows.map((row) => {
                      const index = rows.indexOf(row);
                      return (
                        <div
                          key={row.key}
                          id={optionId(index)}
                          role="option"
                          aria-selected={index === active}
                          onMouseDown={(event) => { event.preventDefault(); }}
                          onClick={() => { choose(row); }}
                          onMouseEnter={() => { setActive(index); }}
                          className={`flex min-h-10 cursor-pointer items-center gap-2.5 rounded-xl px-2.5 py-1.5 text-sm text-ink ${index === active ? 'bg-sand' : ''}`}
                        >
                          {row.photo !== null && <img src={row.photo} alt="" className="size-7 rounded-full object-cover" />}
                          <span className="flex min-w-0 flex-col">
                            <span className="truncate">{row.title}</span>
                            {row.sub !== '' && <span className="truncate text-xs text-muted">{row.sub}</span>}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
