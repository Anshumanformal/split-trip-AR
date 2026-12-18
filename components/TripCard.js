import Link from "next/link";
import { money, prettyDate } from "@/lib/format";
import Icon from "./ui/Icon";
import { TripStatus } from "./ui/Primitives";

export default function TripCard({ trip: t, onToggleFavorite }) {
  const range = t.from ? (t.from === t.to ? prettyDate(t.from) : `${prettyDate(t.from)} – ${prettyDate(t.to)}`) : "No expenses yet";
  const card = (
    <Link href={`/trip/?id=${t.id}`} className="card card-link trip-card" aria-label={`${t.name}, ${t.isLocked ? "locked" : "open"}, ${money(t.total, t.currency)} spent`}>
      <div className="trip-card-head">
        <div style={{ minWidth: 0 }}>
          <div className="trip-card-title truncate">{t.name}</div>
          <div className="xs muted" style={{ marginTop: 2 }}><Icon name="calendar" size={12} /> {range}</div>
          {t.description && <div className="xs muted trip-card-desc" title={t.description}>{t.description}</div>}
        </div>
        <TripStatus locked={t.isLocked} />
      </div>
      <div>
        <div className="xs muted">Total spent</div>
        <div className="trip-card-amount">{money(t.total, t.currency)}</div>
      </div>
      <div className="trip-card-meta">
        <span><Icon name="users" size={14} /> {t.people.length} {t.people.length === 1 ? "person" : "people"}</span>
        <span><Icon name="receipt" size={14} /> {t.spend.length} expense{t.spend.length === 1 ? "" : "s"}</span>
        <span><Icon name="link" size={14} /> {t.links} link{t.links === 1 ? "" : "s"}</span>
      </div>
      <div className="trip-card-foot">
        {t.outstanding > 0
          ? <span className="badge badge-warning">{money(t.outstanding, t.currency)} to settle</span>
          : <span className="badge badge-success"><Icon name="check" size={11} /> Settled</span>}
        <span className="row" style={{ color: "var(--primary-text)", fontWeight: 600, gap: 4 }}>Open <Icon name="arrowRight" size={14} /></span>
      </div>
    </Link>
  );
  if (!onToggleFavorite) return card;
  // The star sits beside the link, not inside it (a button inside a link is invalid HTML).
  return (
    <div className={`trip-card-wrap${t.isFavorite ? " is-favorite" : ""}`}>
      {card}
      <button
        type="button" className="icon-btn trip-fav" aria-pressed={t.isFavorite}
        aria-label={t.isFavorite ? `Unstar ${t.name}` : `Star ${t.name}`} title={t.isFavorite ? "Starred: pinned to the top. Click to unstar." : "Star to pin to the top"}
        onClick={() => onToggleFavorite(t)}
      >
        <Icon name="star" size={18} fill={t.isFavorite ? "currentColor" : "none"} />
      </button>
    </div>
  );
}
