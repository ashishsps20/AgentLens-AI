import { useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import { AlertCircle, ChevronLeft, ChevronRight, Inbox, LoaderCircle, X } from 'lucide-react';
import { Button } from './ui/button';

export { Button };
export const pretty = (value) => JSON.stringify(value, null, 2);
export const date = (value) => (value ? new Date(value).toLocaleString() : 'Unavailable');
export const metric = (value, suffix = '') =>
  Number.isFinite(value) ? value.toLocaleString() + suffix : 'Unavailable';
export function Header({ title, description, children }) {
  return (
    <header className="page-head">
      <div>
        <h1>{title}</h1>
        {description && <p>{description}</p>}
      </div>
      <div className="actions">{children}</div>
    </header>
  );
}
export function LinkButton({ to, children, primary = false, ...props }) {
  return (
    <Link to={to} className={'btn ' + (primary ? 'primary' : 'secondary')} {...props}>
      {children}
    </Link>
  );
}
export function Alert({ message }) {
  return message ? (
    <div className="alert" role="alert">
      <AlertCircle size={17} />
      <span>{message}</span>
    </div>
  ) : null;
}
export function Load({ resource, children }) {
  if (resource.loading)
    return (
      <div role="status" className="loading">
        <LoaderCircle size={18} /> Loading workspace data…
      </div>
    );
  if (resource.error)
    return (
      <>
        <Alert message={resource.error} />
        <Button onClick={resource.refresh}>Retry load</Button>
      </>
    );
  return children(resource.data);
}
export function Empty({ children }) {
  return (
    <div className="empty">
      <Inbox size={20} />
      <span>{children}</span>
    </div>
  );
}
export function Badge({ value }) {
  return (
    <span className={'badge badge-' + value}>
      <i />
      {String(value ?? 'unavailable').replaceAll('_', ' ')}
    </span>
  );
}
export function Json({ title, value, open = false }) {
  return (
    <details open={open || undefined}>
      <summary>{title}</summary>
      <pre>{pretty(value) ?? 'Unavailable'}</pre>
    </details>
  );
}
export function Pagination({ pagination, change }) {
  if (!pagination || pagination.totalPages < 2) return null;
  return (
    <div className="pagination">
      <Button disabled={pagination.page <= 1} onClick={() => change(pagination.page - 1)}>
        <ChevronLeft /> Previous
      </Button>
      <span>
        Page {pagination.page} of {pagination.totalPages}
      </span>
      <Button disabled={pagination.page >= pagination.totalPages} onClick={() => change(pagination.page + 1)}>
        Next <ChevronRight />
      </Button>
    </div>
  );
}
export function Dialog({ title, close, children }) {
  const ref = useRef(null);
  useEffect(() => {
    const node = ref.current;
    node.showModal();
    return () => node.close();
  }, []);
  return (
    <dialog
      aria-label={title}
      ref={ref}
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
    >
      <div className="dialog-head">
        <h2>{title}</h2>
        <Button aria-label="Close dialog" onClick={close}>
          <X />
        </Button>
      </div>
      {children}
    </dialog>
  );
}
export function VersionSelect({
  items,
  value,
  onChange,
  label = 'Prompt version',
  exclude,
  disabled,
  required = true,
}) {
  return (
    <label>
      {label}
      <select
        required={required}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
      >
        <option value="">Select a version</option>
        {items
          .filter((v) => v._id !== exclude)
          .map((v) => (
            <option key={v._id} value={v._id}>
              v{v.version}
              {v.changeNote ? ' · ' + v.changeNote : ''}
            </option>
          ))}
      </select>
    </label>
  );
}
