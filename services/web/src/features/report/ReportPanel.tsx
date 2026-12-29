import { useState } from "react";
import type { ApiClient } from "../../api/client";
import type { TaskReport } from "../../api/types";
import { ErrorNotice } from "../../components/ErrorNotice";
import { formatDate, formatDuration, formatRate } from "../../format";
import { useAction } from "../../useAction";

export function ReportPanel({ api }: { api: ApiClient }) {
  const [report, setReport] = useState<TaskReport | null>(null);
  const { pending, error, run } = useAction();

  const load = () => run(async () => setReport(await api.getReport()));
  const download = () => run(async () => saveFile(await api.getReportCsv(), "task-report.csv"));

  return (
    <section aria-labelledby="report-title" className="card stack report">
      <h2 id="report-title">Reporte</h2>
      <div className="actions">
        <button type="button" className="primary" disabled={pending} onClick={() => void load()}>
          {report ? "Actualizar" : "Generar reporte"}
        </button>
        <button type="button" disabled={pending} onClick={() => void download()}>
          Descargar CSV
        </button>
      </div>
      {pending && <p role="status">Generando reporte…</p>}
      <ErrorNotice error={error} />
      {report && (
        <>
          <dl>
            <Metric label="Total" value={String(report.total)} />
            <Metric label="Pendientes" value={String(report.byStatus.pending)} />
            <Metric label="En curso" value={String(report.byStatus.inProgress)} />
            <Metric label="Completadas" value={String(report.byStatus.completed)} />
            <Metric label="Tasa de completado" value={formatRate(report.completionRate)} />
            <Metric
              label="Resolución promedio"
              value={formatDuration(report.averageResolutionSeconds)}
            />
          </dl>
          <p className="hint">
            Generado el {formatDate(report.generatedAt)}. Un cambio reciente puede tardar unos
            segundos en aparecer.
          </p>
        </>
      )}
    </section>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}

// A plain link cannot send the Authorization header, so the file is fetched and saved from memory.
function saveFile(content: Blob, name: string): void {
  const url = URL.createObjectURL(content);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
}
