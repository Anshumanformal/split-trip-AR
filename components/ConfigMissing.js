export default function ConfigMissing() {
  if (process.env.NODE_ENV === "production") {
    return (
      <div className="card narrow">
        <h2>Unavailable</h2>
        <p className="muted">The app isn&apos;t configured yet. Please check back later.</p>
      </div>
    );
  }
  return (
    <div className="card narrow">
      <h2>Setup needed</h2>
      <p className="muted">
        Supabase is not configured. Copy <code>.env.example</code> to <code>.env.local</code>, fill in your
        project URL and publishable key, and restart the dev server. See README.md.
      </p>
    </div>
  );
}
