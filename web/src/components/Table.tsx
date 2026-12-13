import type { ReactNode, TableHTMLAttributes } from 'react';
import { cx } from './cx';
import './app/app-pages.css';

export interface TableColumn<Row> {
  key: string;
  header: ReactNode;
  render: (row: Row) => ReactNode;
  align?: 'left' | 'right';
  /** Leads each card on phones. Defaults to the first column when no column sets it. */
  primary?: boolean;
}

interface TableProps<Row> extends Omit<TableHTMLAttributes<HTMLTableElement>, 'children'> {
  columns: TableColumn<Row>[];
  rows: Row[];
  rowKey: (row: Row) => string | number;
  /** Visible caption or accessible name for the table. */
  caption: string;
  /** Under 768px each row becomes a card: the primary cell on top, the rest as label and value pairs. On by default. */
  stackOnMobile?: boolean;
}

export function Table<Row>({ columns, rows, rowKey, caption, className, stackOnMobile = true, ...rest }: TableProps<Row>) {
  const primaryKey = (columns.find((column) => column.primary === true) ?? columns[0])?.key;
  return (
    <div className={cx('wc-table-wrap', stackOnMobile && 'wc-table-stack-wrap')}>
      <table className={cx('wc-table', stackOnMobile && 'wc-table-stack', className)} {...rest}>
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr>
            {columns.map((column) => (
              <th key={column.key} scope="col" style={column.align === 'right' ? { textAlign: 'right' } : undefined}>
                {column.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={rowKey(row)}>
              {columns.map((column) => (
                <td
                  key={column.key}
                  data-label={stackOnMobile && typeof column.header === 'string' && column.header !== '' ? column.header : undefined}
                  data-primary={stackOnMobile && column.key === primaryKey ? '' : undefined}
                  style={column.align === 'right' ? { textAlign: 'right' } : undefined}
                >
                  <span className="wc-table-cell">{column.render(row)}</span>
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
