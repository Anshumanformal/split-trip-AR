export default function ConfigMissing() {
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
