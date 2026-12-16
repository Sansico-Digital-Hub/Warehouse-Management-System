import { PrintecLogo } from '../../components/PrintecLogo'

export function ConfigNoticePage() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-surface-subtle p-4 select-none">
      <div className="w-full max-w-md rounded-3xl bg-white p-6 shadow-card border border-border flex flex-col items-center text-center">
        <PrintecLogo className="w-16 h-16 mb-4" />

        <div className="inline-flex items-center gap-1.5 rounded-full bg-warning-light px-3 py-1 text-xs font-bold text-warning mb-3">
          <span className="material-symbols-rounded text-base">settings_alert</span>
          <span>API Configuration Required</span>
        </div>

        <h1 className="text-xl font-bold text-ink">Check your API URL</h1>
        <p className="mt-2 text-xs text-ink-secondary text-left leading-relaxed">
          The frontend talks to the WMS API at <code className="font-mono font-bold text-ink">/api</code>{' '}
          by default (same origin, proxied by Vite in development). If you use a separate API
          host, set it in{' '}
          <code className="rounded bg-surface-muted px-1.5 py-0.5 font-mono text-[11px] font-bold text-ink">
            .env
          </code>
          :
        </p>

        <div className="mt-4 w-full rounded-2xl bg-slate-900 p-4 text-left font-mono text-[11px] text-slate-100 overflow-x-auto shadow-inner">
          <p className="text-slate-400"># d:\Magang\WE 21 11\.env</p>
          <p className="mt-1">
            <span className="text-sky-300">VITE_API_URL</span>=
            <span className="text-emerald-300">https://wms.example.com</span>
          </p>
        </div>

        <div className="mt-4 w-full text-left space-y-2 text-xs text-ink-secondary border-t border-border pt-4">
          <p className="font-semibold text-ink">Quick Steps:</p>
          <ol className="list-decimal list-inside space-y-1 text-[11px]">
            <li>Run the API server: <code className="font-mono">cd server &amp;&amp; npm run dev</code>.</li>
            <li>Set <strong>DATABASE_URL</strong> and <strong>AUTH_JWT_SECRET</strong> in <strong>server/.env</strong>.</li>
            <li>Apply <strong>000_main_query.sql</strong> to PostgreSQL (includes auth API setup).</li>
            <li>Keep <strong>VITE_API_URL</strong> empty for same-origin or set it to your API host.</li>
            <li>Restart <code>npm run dev</code> after editing .env.</li>
          </ol>
        </div>

        <div className="mt-5 w-full pt-3 border-t border-border flex items-center justify-end text-[11px] text-ink-muted">
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="flex items-center gap-1 font-semibold text-primary-600 hover:text-primary-700 active:scale-95"
          >
            <span className="material-symbols-rounded text-sm">refresh</span>
            Recheck
          </button>
        </div>
      </div>
    </div>
  )
}
