import { useEffect, useState } from "react";

type Scenario = {
  id: string;
  title: string;
  description: string;
  defaultRequests: number;
  defaultConcurrency: number;
};

type BenchmarkSummary = {
  totalRequests: number;
  ok: number;
  errors: number;
  errorRate: number;
  p50Ms: number;
  p95Ms: number;
  maxMs: number;
  totalCostUsd: number;
  totalTokens: number;
  modelCalls: number;
  cacheHits: number;
  routeCounts: Record<string, number>;
  statusCounts: Record<string, number>;
  models: string[];
};

type ReportRow = {
  scenarioId: string;
  title: string;
  description: string;
  latest: {
    id: string;
    createdAt: string;
    params: { requests: number; concurrency: number };
    summary: BenchmarkSummary;
  } | null;
  baseline: {
    title: string;
    summary: Partial<BenchmarkSummary>;
  } | null;
  costDeltaPct: number | null;
};

type BenchmarkReport = {
  generatedAt: string;
  baselineSource: string | null;
  limits: { perMinute: number; perDay: number };
  rows: ReportRow[];
  totals: {
    requests: number;
    ok: number;
    errors: number;
    errorRate: number;
    totalCostUsd: number;
    totalTokens: number;
    modelCalls: number;
    cacheHits: number;
    baselineCostUsd: number;
    comparableD34CostUsd: number;
    baselineSavingsPct: number | null;
    baselineComparableScenarios: number;
    rateLimitPassed: number;
    rateLimitRejected: number;
  };
};

async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init);
  const data = (await response.json().catch(() => ({}))) as T & { error?: string };
  if (!response.ok) throw new Error(data.error ?? `HTTP ${response.status}`);
  return data;
}

function formatCostChange(value: number | null): string {
  if (value === null) return "—";
  if (Math.abs(value) < 0.05) return "без изменений";
  return value < 0 ? `дешевле на ${Math.abs(value).toFixed(1)}%` : `дороже на ${value.toFixed(1)}%`;
}

function formatSavings(value: number | null): string {
  if (value === null) return "—";
  if (Math.abs(value) < 0.05) return "без изменений";
  return value > 0 ? `дешевле на ${value.toFixed(1)}%` : `дороже на ${Math.abs(value).toFixed(1)}%`;
}

function formatRecord(record: Record<string, number> | undefined): string {
  const entries = Object.entries(record ?? {});
  return entries.length ? entries.map(([key, value]) => `${key}=${value}`).join(", ") : "—";
}

function formatThreads(count: number): string {
  const mod10 = count % 10;
  const mod100 = count % 100;
  if (mod10 === 1 && mod100 !== 11) return `${count} поток`;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return `${count} потока`;
  return `${count} потоков`;
}

export function BenchmarksPanel({ onDataCleared }: { onDataCleared: () => Promise<void> | void }) {
  const [scenarios, setScenarios] = useState<Scenario[]>([]);
  const [report, setReport] = useState<BenchmarkReport | null>(null);
  const [selectedId, setSelectedId] = useState("");
  const [requests, setRequests] = useState(4);
  const [concurrency, setConcurrency] = useState(1);
  const [loading, setLoading] = useState(false);
  const [runningAll, setRunningAll] = useState(false);
  const [progress, setProgress] = useState("");
  const [clearing, setClearing] = useState<"all" | "bench" | null>(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  async function loadReport() {
    const reportData = await fetchJson<BenchmarkReport>("/api/benchmarks/report");
    setReport(reportData);
  }

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const [scenarioData, reportData] = await Promise.all([
          fetchJson<{ scenarios: Scenario[] }>("/api/benchmarks/scenarios"),
          fetchJson<BenchmarkReport>("/api/benchmarks/report"),
        ]);
        if (cancelled) return;
        setScenarios(scenarioData.scenarios);
        setReport(reportData);
        const first = scenarioData.scenarios[0];
        if (first) {
          setSelectedId(first.id);
          setRequests(first.defaultRequests);
          setConcurrency(first.defaultConcurrency);
        }
      } catch (reason) {
        if (!cancelled) setError(reason instanceof Error ? reason.message : "Ошибка загрузки сценариев");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const selected = scenarios.find((item) => item.id === selectedId) ?? null;
  const busy = loading || runningAll || clearing !== null;

  function chooseScenario(scenario: Scenario) {
    setSelectedId(scenario.id);
    setRequests(scenario.defaultRequests);
    setConcurrency(scenario.defaultConcurrency);
    setMessage("");
  }

  async function runSingle(scenario: Scenario, requestCount: number, parallel: number) {
    await fetchJson<{ run: unknown }>("/api/benchmarks/run", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ scenarioId: scenario.id, requests: requestCount, concurrency: parallel }),
    });
  }

  async function runSelected() {
    if (!selected || busy) return;
    setLoading(true);
    setError("");
    setMessage("");
    setProgress(`Сценарий: ${selected.title}`);
    try {
      await runSingle(selected, requests, concurrency);
      await loadReport();
      setMessage(`Сценарий «${selected.title}» выполнен.`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Ошибка запуска сценария");
    } finally {
      setLoading(false);
      setProgress("");
    }
  }

  async function runAll() {
    if (busy || scenarios.length === 0) return;
    setRunningAll(true);
    setError("");
    setMessage("");
    try {
      for (let index = 0; index < scenarios.length; index += 1) {
        const scenario = scenarios[index];
        if (!scenario) continue;
        setProgress(`${index + 1}/${scenarios.length} — ${scenario.title}`);
        await runSingle(scenario, scenario.defaultRequests, scenario.defaultConcurrency);
        await loadReport();
      }
      setMessage(`Все замеры выполнены: ${scenarios.length} сценариев. Итоговая таблица обновлена.`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Ошибка запуска всех замеров");
    } finally {
      setRunningAll(false);
      setProgress("");
    }
  }

  async function clearAll() {
    if (!window.confirm("Очистить пользовательские данные? Тренировки вернутся к 2 предустановленным, история чатов, pending-подтверждения, кэш, лимиты и сводки замеров будут очищены. Телеметрия, индексы, мониторинг и дневной бюджет сохранятся.")) return;
    setClearing("all");
    setError("");
    setMessage("");
    try {
      await fetchJson<{ ok: boolean }>("/api/admin/clear", { method: "POST" });
      await loadReport();
      setMessage("Пользовательские данные очищены; телеметрия и индексы сохранены.");
      await onDataCleared();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Ошибка очистки");
    } finally {
      setClearing(null);
    }
  }

  async function clearBenchmarkSummaries() {
    if (!window.confirm("Очистить только таблицы и сводки замеров? Телеметрия, тренировки и история чатов останутся.")) return;
    setClearing("bench");
    setError("");
    setMessage("");
    try {
      await fetchJson<{ ok: boolean }>("/api/benchmarks/results", { method: "DELETE" });
      await loadReport();
      setMessage("Сводки и таблицы замеров очищены; телеметрия сохранена.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Ошибка очистки сводок замеров");
    } finally {
      setClearing(null);
    }
  }

  const totals = report?.totals;

  return (
    <div className="bench-panel">
      <div className="bench-head">
        <div>
          <p className="eyebrow">Замеры и сценарии</p>
          <h2>Day 34: стоимость, лимиты и отказы</h2>
        </div>
        <div className="bench-actions">
          <button className="secondary small danger" disabled={busy} onClick={() => void clearAll()}>
            {clearing === "all" ? "Очищаю…" : "Очистить"}
          </button>
          <button className="secondary small" disabled={busy} onClick={() => void clearBenchmarkSummaries()}>
            {clearing === "bench" ? "Очищаю…" : "Очистить сводки замеров"}
          </button>
        </div>
      </div>

      <p className="hint">
        «Очистить» возвращает 2 предустановленные тренировки и чистит историю чатов, pending, кэш, лимиты, circuit breaker и сводки замеров.
        Телеметрия, индексы, мониторинг и дневной бюджет не затрагиваются.
      </p>

      <div className="bench-run-row">
        <button className="primary" disabled={busy || scenarios.length === 0} onClick={() => void runAll()}>
          {runningAll ? "Выполняю все замеры…" : "Запустить все замеры"}
        </button>
        {runningAll ? <span className="bench-progress">{progress}</span> : null}
      </div>
      <p className="hint">
        Одна кнопка последовательно запускает все {scenarios.length || 7} сценариев с демонстрационными параметрами (они совпадают с базовым замером Day 33 там, где он есть) и обновляет итоговую таблицу.
      </p>

      {totals ? (
        <div className="bench-summary-grid">
          <div className="bench-stat"><span>Запросов</span><b>{totals.requests}</b><small>ok {totals.ok} · ошибок {totals.errors}</small></div>
          <div className="bench-stat"><span>Доля ошибок</span><b>{(totals.errorRate * 100).toFixed(1)}%</b><small>по всем сценариям</small></div>
          <div className="bench-stat"><span>Стоимость Day 34</span><b>${totals.totalCostUsd.toFixed(5)}</b><small>токенов {totals.totalTokens}</small></div>
          <div className="bench-stat"><span>Изменение стоимости к Day 33</span><b>{formatSavings(totals.baselineSavingsPct)}</b><small>${totals.comparableD34CostUsd.toFixed(5)} против ${totals.baselineCostUsd.toFixed(5)} (сопоставимые сценарии)</small></div>
          <div className="bench-stat"><span>LLM-вызовы / кэш</span><b>{totals.modelCalls} / {totals.cacheHits}</b><small>кэш-хитов</small></div>
          <div className="bench-stat">
            <span>Лимит запросов пользователя</span>
            <b>{report ? `${report.limits.perMinute}/мин · ${report.limits.perDay}/день` : "—"}</b>
            <small>прошло по лимиту {totals.rateLimitPassed}, отклонено {totals.rateLimitRejected}</small>
          </div>
        </div>
      ) : null}

      <h3>Итоговая таблица замеров</h3>
      {report?.baselineSource ? (
        <p className="hint">
          База сравнения: {report.baselineSource}. Сравнение стоимости — по сценариям, для которых есть базовый замер ({totals?.baselineComparableScenarios ?? 0}).
        </p>
      ) : null}
      <div className="bench-table-wrap">
        <table className="bench-table bench-final-table">
          <thead>
            <tr>
              <th rowSpan={2}>Сценарий</th>
              <th colSpan={5} className="bench-group bench-group-base">Day 33 — базовый замер</th>
              <th colSpan={11} className="bench-group bench-group-after">Day 34 — после оптимизации</th>
            </tr>
            <tr>
              <th>Запросы / ошибки</th>
              <th>Ошибки</th>
              <th>p50 / p95</th>
              <th>Стоимость</th>
              <th>Токены</th>
              <th>Запросы / ошибки</th>
              <th>Ошибки</th>
              <th>p50 / p95</th>
              <th>Стоимость</th>
              <th>Изменение стоимости</th>
              <th>Токены</th>
              <th>LLM-вызовы</th>
              <th>Кэш-хиты</th>
              <th>Модели</th>
              <th>Статусы</th>
              <th>Маршруты</th>
            </tr>
          </thead>
          <tbody>
            {(report?.rows ?? []).map((row) => {
              const latest = row.latest?.summary;
              const base = row.baseline?.summary;
              return (
                <tr key={row.scenarioId} title={row.description}>
                  <td>
                    <b>{row.title}</b>
                    {row.latest ? (
                      <small className="bench-row-params">
                        {row.latest.params.requests} запросов / {formatThreads(row.latest.params.concurrency)}
                      </small>
                    ) : null}
                  </td>
                  <td>{typeof base?.totalRequests === "number" ? `${base.ok ?? 0}/${base.totalRequests} (${base.errors ?? 0} ош.)` : "—"}</td>
                  <td>{typeof base?.errorRate === "number" ? `${(base.errorRate * 100).toFixed(1)}%` : "—"}</td>
                  <td>{typeof base?.p50Ms === "number" && typeof base?.p95Ms === "number" ? `${base.p50Ms} / ${base.p95Ms} мс` : "—"}</td>
                  <td>{typeof base?.totalCostUsd === "number" ? `$${base.totalCostUsd.toFixed(5)}` : "—"}</td>
                  <td>{typeof base?.totalTokens === "number" ? base.totalTokens : "—"}</td>
                  <td>{latest ? `${latest.ok}/${latest.totalRequests} (${latest.errors} ош.)` : "не запускался"}</td>
                  <td>{latest ? `${(latest.errorRate * 100).toFixed(1)}%` : "—"}</td>
                  <td>{latest ? `${latest.p50Ms} / ${latest.p95Ms} мс` : "—"}</td>
                  <td>{latest ? `$${latest.totalCostUsd.toFixed(5)}` : "—"}</td>
                  <td className={row.costDeltaPct === null ? "" : row.costDeltaPct < 0 ? "bench-delta good" : row.costDeltaPct > 0 ? "bench-delta bad" : "bench-delta"}>{formatCostChange(row.costDeltaPct)}</td>
                  <td>{latest ? latest.totalTokens : "—"}</td>
                  <td>{latest ? latest.modelCalls : "—"}</td>
                  <td>{latest ? latest.cacheHits : "—"}</td>
                  <td>{latest ? latest.models.join(", ") || "—" : "—"}</td>
                  <td>{latest ? formatRecord(latest.statusCounts) : "—"}</td>
                  <td>{latest ? formatRecord(latest.routeCounts) : "—"}</td>
                </tr>
              );
            })}
            {totals ? (
              <tr className="bench-total-row">
                <td><b>ИТОГО</b></td>
                <td>—</td>
                <td>—</td>
                <td>—</td>
                <td>{totals.baselineComparableScenarios ? `$${totals.baselineCostUsd.toFixed(5)}` : "—"}</td>
                <td>—</td>
                <td>{totals.ok}/{totals.requests} ({totals.errors} ош.)</td>
                <td>{(totals.errorRate * 100).toFixed(1)}%</td>
                <td>—</td>
                <td>${totals.totalCostUsd.toFixed(5)}</td>
                <td className={totals.baselineSavingsPct === null ? "" : totals.baselineSavingsPct > 0 ? "bench-delta good" : totals.baselineSavingsPct < 0 ? "bench-delta bad" : "bench-delta"}>
                  {formatSavings(totals.baselineSavingsPct)}
                </td>
                <td>{totals.totalTokens}</td>
                <td>{totals.modelCalls}</td>
                <td>{totals.cacheHits}</td>
                <td>flash + pro</td>
                <td />
                <td />
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>

      <h3>Отдельный сценарий</h3>
      <div className="scenario-grid">
        {scenarios.map((scenario) => (
          <button
            key={scenario.id}
            className={`scenario-card ${scenario.id === selectedId ? "active" : ""}`}
            disabled={busy}
            onClick={() => chooseScenario(scenario)}
          >
            <b>{scenario.title}</b>
            <span>{scenario.description}</span>
            <small>
              по умолчанию: {scenario.defaultRequests} запросов, параллельно {scenario.defaultConcurrency}
            </small>
          </button>
        ))}
      </div>

      <div className="bench-run-row">
        <label>
          Запросов
          <input type="number" min={1} max={60} value={requests} disabled={busy} onChange={(event) => setRequests(Math.max(1, Math.min(60, Number(event.target.value) || 1)))} />
        </label>
        <label>
          Параллельно
          <input type="number" min={1} max={10} value={concurrency} disabled={busy} onChange={(event) => setConcurrency(Math.max(1, Math.min(10, Number(event.target.value) || 1)))} />
        </label>
        <button className="primary" disabled={!selected || busy} onClick={() => void runSelected()}>
          {loading ? "Выполняю…" : "Запустить выбранный сценарий"}
        </button>
      </div>
      {selected ? <p className="hint">Выбрано: {selected.title}. {selected.description}</p> : null}
      {error ? <div className="alert">{error}</div> : null}
      {message ? <div className="bench-success">{message}</div> : null}
    </div>
  );
}
