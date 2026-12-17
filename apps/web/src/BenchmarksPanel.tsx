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

type BenchmarkResult = {
  index: number;
  status: number;
  ok: boolean;
  durationMs: number;
  answerPreview?: string;
  error?: string;
};

type BenchmarkRun = {
  id: string;
  scenarioId: string;
  title: string;
  createdAt: string;
  params: { requests: number; concurrency: number };
  summary: BenchmarkSummary;
  results: BenchmarkResult[];
};

type BaselineRun = {
  scenarioId: string;
  title?: string;
  requests?: number;
  concurrency?: number;
  summary: Partial<BenchmarkSummary>;
};

type Baseline = {
  source?: string;
  createdAt?: string;
  runs?: BaselineRun[];
};

async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init);
  const data = (await response.json().catch(() => ({}))) as T & { error?: string };
  if (!response.ok) throw new Error(data.error ?? `HTTP ${response.status}`);
  return data;
}

export function BenchmarksPanel({ onDataCleared }: { onDataCleared: () => Promise<void> | void }) {
  const [scenarios, setScenarios] = useState<Scenario[]>([]);
  const [runs, setRuns] = useState<BenchmarkRun[]>([]);
  const [baseline, setBaseline] = useState<Baseline | null>(null);
  const [selectedId, setSelectedId] = useState("");
  const [requests, setRequests] = useState(10);
  const [concurrency, setConcurrency] = useState(1);
  const [loading, setLoading] = useState(false);
  const [clearing, setClearing] = useState<"all" | "bench" | null>(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const [scenarioData, runData, baselineData] = await Promise.all([
          fetchJson<{ scenarios: Scenario[] }>("/api/benchmarks/scenarios"),
          fetchJson<{ runs: BenchmarkRun[] }>("/api/benchmarks/results"),
          fetchJson<{ baseline: Baseline | null }>("/api/benchmarks/baseline"),
        ]);
        if (cancelled) return;
        setScenarios(scenarioData.scenarios);
        setRuns(runData.runs);
        setBaseline(baselineData.baseline);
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

  function chooseScenario(scenario: Scenario) {
    setSelectedId(scenario.id);
    setRequests(scenario.defaultRequests);
    setConcurrency(scenario.defaultConcurrency);
    setMessage("");
  }

  async function runScenario() {
    if (!selected || loading) return;
    setLoading(true);
    setError("");
    setMessage("");
    try {
      const data = await fetchJson<{ run: BenchmarkRun }>("/api/benchmarks/run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scenarioId: selected.id, requests, concurrency }),
      });
      setRuns((current) => [data.run, ...current].slice(0, 30));
      setMessage(`Сценарий «${selected.title}» выполнен: ${data.run.summary.ok}/${data.run.summary.totalRequests} успешно.`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Ошибка запуска сценария");
    } finally {
      setLoading(false);
    }
  }

  async function clearAll() {
    if (!window.confirm("Очистить пользовательские данные? Тренировки вернутся к 2 предустановленным, история чатов, pending-подтверждения, кэш, лимиты и сводки замеров будут очищены. Телеметрия и индексы сохранятся.")) return;
    setClearing("all");
    setError("");
    setMessage("");
    try {
      await fetchJson<{ ok: boolean }>("/api/admin/clear", { method: "POST" });
      setRuns([]);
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
      setRuns([]);
      setMessage("Сводки и таблицы замеров очищены; телеметрия сохранена.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Ошибка очистки сводок замеров");
    } finally {
      setClearing(null);
    }
  }

  return (
    <div className="bench-panel">
      <div className="bench-head">
        <div>
          <p className="eyebrow">Замеры и сценарии</p>
          <h2>Day 34: стоимость, лимиты и отказы</h2>
        </div>
        <div className="bench-actions">
          <button className="secondary small danger" disabled={clearing !== null || loading} onClick={() => void clearAll()}>
            {clearing === "all" ? "Очищаю…" : "Очистить"}
          </button>
          <button className="secondary small" disabled={clearing !== null || loading} onClick={() => void clearBenchmarkSummaries()}>
            {clearing === "bench" ? "Очищаю…" : "Очистить сводки замеров"}
          </button>
        </div>
      </div>

      <p className="hint">
        «Очистить» возвращает 2 предустановленные тренировки и чистит историю чатов, pending, кэш, лимиты и сводки замеров.
        Телеметрия и индексы не затрагиваются.
      </p>

      {baseline?.runs?.length ? (
        <details className="bench-baseline" open>
          <summary>Базовый замер: {baseline.source ?? "Day 33"} {baseline.createdAt ? `(${baseline.createdAt})` : ""}</summary>
          <table className="bench-table">
            <thead>
              <tr>
                <th>Сценарий</th>
                <th>Запросы</th>
                <th>Ошибки</th>
                <th>p50 / p95</th>
                <th>Стоимость</th>
                <th>Токены</th>
                <th>LLM</th>
                <th>Кэш</th>
              </tr>
            </thead>
            <tbody>
              {baseline.runs.map((item) => (
                <tr key={item.scenarioId}>
                  <td>{item.title ?? item.scenarioId}</td>
                  <td>{item.summary.totalRequests ?? 0}</td>
                  <td>{item.summary.errors ?? 0}</td>
                  <td>{item.summary.p50Ms ?? 0} / {item.summary.p95Ms ?? 0} мс</td>
                  <td>${(item.summary.totalCostUsd ?? 0).toFixed(5)}</td>
                  <td>{item.summary.totalTokens ?? 0}</td>
                  <td>{item.summary.modelCalls ?? 0}</td>
                  <td>{item.summary.cacheHits ?? 0}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      ) : null}

      <div className="scenario-grid">
        {scenarios.map((scenario) => (
          <button
            key={scenario.id}
            className={`scenario-card ${scenario.id === selectedId ? "active" : ""}`}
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
          <input type="number" min={1} max={60} value={requests} onChange={(event) => setRequests(Math.max(1, Math.min(60, Number(event.target.value) || 1)))} />
        </label>
        <label>
          Параллельно
          <input type="number" min={1} max={10} value={concurrency} onChange={(event) => setConcurrency(Math.max(1, Math.min(10, Number(event.target.value) || 1)))} />
        </label>
        <button className="primary" disabled={!selected || loading} onClick={() => void runScenario()}>
          {loading ? "Выполняю…" : "Запустить сценарий"}
        </button>
      </div>
      {selected ? <p className="hint">Выбрано: {selected.title}. {selected.description}</p> : null}
      {error ? <div className="alert">{error}</div> : null}
      {message ? <div className="bench-success">{message}</div> : null}

      <h3>Результаты замеров</h3>
      {runs.length === 0 ? (
        <p className="hint">Замеров пока нет. Выбери сценарий и нажми «Запустить сценарий».</p>
      ) : (
        <div className="bench-results">
          {runs.map((run) => (
            <details className="bench-run" key={run.id}>
              <summary>
                <b>{run.title}</b> · {new Date(run.createdAt).toLocaleString("ru-RU")} · {run.params.requests} запросов / {run.params.concurrency} параллельно · ok {run.summary.ok}/{run.summary.totalRequests} · ошибки {run.summary.errors} · p95 {run.summary.p95Ms} мс · ${run.summary.totalCostUsd.toFixed(5)} · кэш {run.summary.cacheHits}
              </summary>
              <div className="bench-summary-line">
                <span>Модели: {run.summary.models.join(", ") || "—"}</span>
                <span>Токены: {run.summary.totalTokens}</span>
                <span>LLM-вызовы: {run.summary.modelCalls}</span>
                <span>Статусы: {Object.entries(run.summary.statusCounts).map(([key, value]) => `${key}=${value}`).join(", ")}</span>
                <span>Маршруты: {Object.entries(run.summary.routeCounts).map(([key, value]) => `${key}=${value}`).join(", ")}</span>
              </div>
              <table className="bench-table">
                <thead>
                  <tr>
                    <th>#</th>
                    <th>Статус</th>
                    <th>Время</th>
                    <th>Ответ / ошибка</th>
                  </tr>
                </thead>
                <tbody>
                  {run.results.slice(0, 20).map((result) => (
                    <tr key={`${run.id}-${result.index}`}>
                      <td>{result.index + 1}</td>
                      <td>{result.status === 0 ? "network" : result.status}</td>
                      <td>{result.durationMs} мс</td>
                      <td>{(result.error ?? result.answerPreview ?? "").slice(0, 140)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </details>
          ))}
        </div>
      )}
    </div>
  );
}
