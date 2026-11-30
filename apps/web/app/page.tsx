export default function HomePage() {
  return (
    <main>
      <p className="muted">TailEdge Terminal · Sprint 01</p>
      <h1>Research foundation</h1>
      <p>
        This screen is the Phase 1 shell. It does not display market statistics, forecasts, or portfolio results.
        Those figures will appear only after they are read from validated data.
      </p>
      <ul>
        <li>Mode: research and paper trading only.</li>
        <li>Live order entry, wallet signing, and trading credentials are not implemented.</li>
        <li>Health: <a href="/api/health">/api/health</a></li>
      </ul>
    </main>
  );
}
