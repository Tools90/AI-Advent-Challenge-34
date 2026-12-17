# AI Trainer — Day 34: надёжность и стоимость под нагрузкой

Day 33 (AI Trainer, история, RAG, подтверждения, observer, Prometheus/Grafana, Telegram) сохранён и расширен.

## Модели и маршрутизация

- основная сложная модель: `deepseek-v4-pro`;
- простая/дешёвая модель: `deepseek-flash`;
- fallback сложной модели при ошибке/таймауте: `deepseek-flash`;
- простые self-contained запросы каталога/методички идут на flash, сложные (создание/изменение/планы/сравнение/несколько шагов) — на pro;
- `DEEPSEEK_MODEL_COMPLEX`, `DEEPSEEK_MODEL_SIMPLE`, `DEEPSEEK_MODEL_FALLBACK` настраиваются через env;
- стоимость считается по отдельным ценам моделей: `DEEPSEEK_FLASH_INPUT_COST_PER_1M_USD`, `DEEPSEEK_FLASH_OUTPUT_COST_PER_1M_USD`, `DEEPSEEK_PRO_INPUT_COST_PER_1M_USD`, `DEEPSEEK_PRO_OUTPUT_COST_PER_1M_USD`.

## Снижение стоимости

- **Кэш ответов**: повторяющиеся простые self-contained запросы отдаются из кэша с нулевой стоимостью LLM (`CACHE_TTL_SECONDS`, `CACHE_MAX_ENTRIES`, `CACHE_VERSION`); записи/подтверждения/контекстные follow-up и запросы с pending не кэшируются. Любая запись/удаление очищает кэш.
- **Сокращение промпта**: для простых запросов используется компактный system prompt, RAG берётся 1 документ вместо 3 (для сложных — 2 вместо 3), self-contained простые запросы не получают историю и summary, `max_tokens` для flash — 400 вместо 900.
- **Дешёвая модель**: простые сценарии уходят в `deepseek-flash`.

## Лимиты и бюджет

- лимит на пользователя (`sessionId`, fallback IP): `USER_RATE_LIMIT_PER_MINUTE=50`, `USER_RATE_LIMIT_PER_DAY=500`; при превышении — `429`, `Retry-After`, JSON с `code: "RATE_LIMITED"`; сценарий `rate-limit` сам отправляет `лимит + 5` запросов, а в общей статистике показываются лимит, сколько прошло и сколько отклонено;
- дневной бюджет сервиса: `DAILY_BUDGET_USD=1.00`, резерв `BUDGET_RESERVATION_USD=0.01`; состояние в `/data/budget.json`;
- при исчерпании бюджета LLM-запросы получают `429` с `code: "DAILY_BUDGET_EXCEEDED"` и понятным текстом; кэшированные ответы продолжают работать.

## Отказы и нагрузка

- таймаут LLM: `LLM_TIMEOUT_MS=15000`, summary — `SUMMARY_TIMEOUT_MS=15000`;
- retry только для timeout/network/429/5xx, `LLM_MAX_RETRIES=2`, экспоненциальная задержка;
- circuit breaker на модель: 3 ошибки → открытие на 30 секунд (`CIRCUIT_BREAKER_FAILURE_THRESHOLD`, `CIRCUIT_BREAKER_RESET_MS`);
- очередь LLM-запросов: `LLM_MAX_CONCURRENCY=2`, `QUEUE_MAX_SIZE=20`, `QUEUE_TIMEOUT_MS=15000`; переполнение/таймаут — понятные `503` с кодом `QUEUE_FULL` / `QUEUE_TIMEOUT`;
- у чата пользователя и замеров **отдельные очереди и circuit breaker** (`LLM_MAX_CONCURRENCY` и `BENCHMARK_LLM_MAX_CONCURRENCY`): можно переключиться на вкладку чата и общаться, пока «Запустить все замеры» выполняется в фоне; отказной сценарий замеров не открывает breaker для пользовательских запросов; общий дневной бюджет и лимиты провайдера DeepSeek остаются общими;
- при недоступной модели простой/сложный запрос получает понятный JSON `503` (`MODEL_UNAVAILABLE` / `MODEL_TIMEOUT`), confirm-действие выполняется локально и возвращает fallback-ответ;
- симуляция отказа для замеров: заголовок `x-fault-model: error|timeout` (при `ALLOW_FAULT_INJECTION=true`) и `x-bypass-cache: 1`.

## Вкладка «Замеры» в web

Web: вкладки **AI-тренер / Наблюдатель / Замеры**.

- сценарии: повторяющиеся простые запросы (10), простые на flash (10), сложные на pro (5), смешанная параллельная нагрузка (18 запросов в 3 потока), отказ модели (6), лимит пользователя (`лимит + 5`), дневной бюджет (`budget-guard`, 3);
- кнопка **«Запустить все замеры»** последовательно запускает все 7 сценариев с демонстрационными параметрами и обновляет итоговую таблицу;
- итоговая таблица: под названием сценария указаны его параметры (`N запросов / M потоков`), далее группы колонок Day 33 (базовый замер) и Day 34 (после оптимизации): запросы/ошибки, ошибки, p50/p95, стоимость, изменение стоимости текстом, токены, LLM-вызовы, кэш-хиты, модели, статусы, маршруты; сводные карточки включают лимит пользователя, сколько запросов прошло по лимиту и сколько отклонено;
- можно запустить и отдельный сценарий с выбором количества запросов и параллельности;
- API: `GET /api/benchmarks/scenarios`, `POST /api/benchmarks/run`, `GET /api/benchmarks/results`, `DELETE /api/benchmarks/results`, `GET /api/benchmarks/baseline`, `GET /api/benchmarks/report`.

### Кнопки очистки

- **«Очистить»** (`POST /api/admin/clear`):
  - возвращает 2 предустановленные тренировки;
  - очищает историю чатов тренера и наблюдателя, pending-подтверждения, кэш, лимиты пользователя и таблицы/сводки замеров;
  - **не трогает** телеметрию, индексы, Prometheus/Grafana и бюджет;
- **«Очистить сводки замеров»** (`DELETE /api/benchmarks/results`):
  - очищает только таблицы/сводки замеров; телеметрия, тренировки и история чатов остаются.

## Метрики Day 34

Добавлены: `cache_requests_total`, `route_requests_total`, `llm_retries_total`, `llm_timeouts_total`, `user_rate_limit_rejections_total`, `daily_budget_rejections_total`, `daily_budget_spent_usd`, `daily_budget_limit_usd`, `queue_depth`, `queue_wait_seconds`, `queue_rejections_total`, `circuit_breaker_state`, `fallback_responses_total`.

В телеметрии запроса добавлены `route`, `cacheHit`, `benchmarkId`.

## Секреты и деплой

Те же секреты, что в Day 33: `VPS_HOST`, `VPS_PORT`, `VPS_USER`, `VPS_SSH_KEY`, `DEEPSEEK_API_KEY`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, `GRAFANA_ADMIN_PASSWORD`.

Compose-проект называется `ai-trainer-34`, каталог на VPS — `/opt/ai-trainer-34`. Deploy останавливает старые стеки `/opt/ai-trainer` и `/opt/ai-trainer-33`, обновляет Day 34 и поднимает стек с отдельными volumes.
