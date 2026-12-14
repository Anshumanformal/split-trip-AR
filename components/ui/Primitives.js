import Icon from "./Icon";

export function EmptyState({ icon = "info", title, children, actions }) {
  return (
    <div className="empty-state">
      <div className="empty-icon"><Icon name={icon} size={22} /></div>
      {title && <h3>{title}</h3>}
      {children && <p>{children}</p>}
      {actions && <div className="row wrap">{actions}</div>}
    </div>
  );
}

export function TripStatus({ locked }) {
  return locked ? (
    <span className="badge badge-warning status-badge"><Icon name="lock" size={12} /> Locked</span>
  ) : (
    <span className="badge badge-success status-badge"><span className="dot" /> Open</span>
  );
}

export function PermissionBadge({ permission }) {
  return permission === "editable" ? (
    <span className="badge badge-warning"><Icon name="edit" size={12} /> Editable</span>
  ) : (
    <span className="badge badge-info"><Icon name="eye" size={12} /> Readonly</span>
  );
}

export function Avatar({ name = "?", size = "", tone }) {
  const t = tone ?? [...name].reduce((s, c) => s + c.charCodeAt(0), 0) % 5;
  return <span className={`avatar ${size}`} data-tone={t} aria-hidden="true">{name.slice(0, 1).toUpperCase()}</span>;
}

export function StatCard({ label, value, sub, icon, tone }) {
  return (
    <div className="stat-card">
      <div className="stat-top">
        <span>{label}</span>
        {icon && <span className={`stat-icon ${tone || ""}`}><Icon name={icon} size={16} /></span>}
      </div>
      <div className="stat-value">{value}</div>
      {sub && <div className="stat-sub">{sub}</div>}
    </div>
  );
}

export function Skeleton({ height = 16, width = "100%", style }) {
  return <div className="skeleton" style={{ height, width, ...style }} aria-hidden="true" />;
}

export function Alert({ kind = "info", icon, children, role }) {
  const defaultIcon = { info: "info", error: "alert", ok: "checkCircle", warning: "alert", locked: "lock" }[kind];
  return (
    <div className={`alert alert-${kind}`} role={role}>
      <Icon name={icon || defaultIcon} />
      <div className="alert-body">{children}</div>
    </div>
  );
}

export function Field({ label, hint, error, children, className = "" }) {
  return (
    <label className={`field ${className}`}>
      <span>{label}{hint && <span className="field-hint"> {hint}</span>}</span>
      {children}
      {error && <span className="field-error"><Icon name="alert" size={12} />{error}</span>}
    </label>
  );
}
