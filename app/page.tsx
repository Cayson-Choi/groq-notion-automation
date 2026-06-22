"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type {
  DatabaseInfo,
  LessonRow,
  NotionPropertyMeta,
  PropertyMapping,
} from "@/lib/types";

type GenStatus = "idle" | "queued" | "generating" | "done" | "error";
interface GenState {
  status: GenStatus;
  message?: string;
}

const STORAGE_KEY = "lessonforge.creds.v1";
const GEN_CONCURRENCY = 2;

export default function Home() {
  const [token, setToken] = useState("");
  const [dbId, setDbId] = useState("");
  const [remember, setRemember] = useState(false);

  const [database, setDatabase] = useState<DatabaseInfo | null>(null);
  const [mapping, setMapping] = useState<PropertyMapping>({
    topic: "",
    objective: "",
    content: "",
  });
  const [lessons, setLessons] = useState<LessonRow[] | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [genState, setGenState] = useState<Record<string, GenState>>({});

  const [loading, setLoading] = useState<null | "db" | "lessons">(null);
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState("");

  // Restore remembered credentials.
  useEffect(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as { token?: string; dbId?: string };
        if (parsed.token) setToken(parsed.token);
        if (parsed.dbId) setDbId(parsed.dbId);
        setRemember(true);
      }
    } catch {
      /* ignore */
    }
  }, []);

  const step = !database ? 1 : !lessons ? 2 : 3;

  const persistCreds = useCallback((t: string, d: string, on: boolean) => {
    try {
      if (on) {
        localStorage.setItem(STORAGE_KEY, JSON.stringify({ token: t, dbId: d }));
      } else {
        localStorage.removeItem(STORAGE_KEY);
      }
    } catch {
      /* ignore */
    }
  }, []);

  async function loadDatabase() {
    setError("");
    setLoading("db");
    try {
      const res = await fetch("/api/notion/database", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, databaseId: dbId }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "불러오기에 실패했습니다.");
      const db = data.database as DatabaseInfo;
      setDatabase(db);
      setMapping(autoMap(db.properties));
      persistCreds(token, dbId, remember);
    } catch (e) {
      setError(e instanceof Error ? e.message : "오류가 발생했습니다.");
    } finally {
      setLoading(null);
    }
  }

  async function loadLessons() {
    if (!mapping.topic) {
      setError("수업주제 속성을 먼저 선택해 주세요.");
      return;
    }
    setError("");
    setLoading("lessons");
    try {
      const res = await fetch("/api/notion/lessons", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, databaseId: dbId, mapping }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "불러오기에 실패했습니다.");
      const rows = data.lessons as LessonRow[];
      setLessons(rows);
      // Pre-select every page that still needs a body.
      setSelected(new Set(rows.filter((r) => !r.hasBody).map((r) => r.pageId)));
      setGenState({});
    } catch (e) {
      setError(e instanceof Error ? e.message : "오류가 발생했습니다.");
    } finally {
      setLoading(null);
    }
  }

  const generateOne = useCallback(
    async (lesson: LessonRow) => {
      setGenState((s) => ({ ...s, [lesson.pageId]: { status: "generating" } }));
      try {
        const res = await fetch("/api/generate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            token,
            pageId: lesson.pageId,
            topic: lesson.topic,
            objective: lesson.objective,
            content: lesson.content,
          }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error ?? "생성 실패");
        setGenState((s) => ({
          ...s,
          [lesson.pageId]: {
            status: "done",
            message: `${data.blocksAdded}개 블록 추가됨`,
          },
        }));
        setLessons((ls) =>
          ls
            ? ls.map((l) =>
                l.pageId === lesson.pageId ? { ...l, hasBody: true } : l,
              )
            : ls,
        );
      } catch (e) {
        setGenState((s) => ({
          ...s,
          [lesson.pageId]: {
            status: "error",
            message: e instanceof Error ? e.message : "생성 실패",
          },
        }));
      }
    },
    [token],
  );

  async function generateSelected() {
    if (!lessons) return;
    const targets = lessons.filter(
      (l) => selected.has(l.pageId) && !l.hasBody,
    );
    if (targets.length === 0) {
      setError("생성할 강의를 선택해 주세요.");
      return;
    }
    setError("");
    setGenerating(true);
    setGenState((s) => {
      const next = { ...s };
      for (const t of targets) next[t.pageId] = { status: "queued" };
      return next;
    });

    let cursor = 0;
    const worker = async () => {
      while (cursor < targets.length) {
        const item = targets[cursor++];
        await generateOne(item);
      }
    };
    await Promise.all(
      Array.from({ length: Math.min(GEN_CONCURRENCY, targets.length) }, worker),
    );
    setGenerating(false);
  }

  function resetConnection() {
    setDatabase(null);
    setLessons(null);
    setSelected(new Set());
    setGenState({});
    setError("");
  }

  function backToMapping() {
    setLessons(null);
    setSelected(new Set());
    setGenState({});
    setError("");
  }

  // Rows visible in the generation step: those that need a body OR are part of
  // the current generation session.
  const visibleLessons = useMemo(() => {
    if (!lessons) return [];
    return lessons.filter((l) => !l.hasBody || genState[l.pageId]);
  }, [lessons, genState]);

  const stats = useMemo(() => {
    if (!lessons) return { total: 0, done: 0, pending: 0 };
    const total = lessons.length;
    const pending = lessons.filter((l) => !l.hasBody).length;
    return { total, done: total - pending, pending };
  }, [lessons]);

  const progress = useMemo(() => {
    const entries = Object.values(genState);
    const total = entries.length;
    if (total === 0) return null;
    const finished = entries.filter(
      (g) => g.status === "done" || g.status === "error",
    ).length;
    return { finished, total, pct: Math.round((finished / total) * 100) };
  }, [genState]);

  return (
    <main className="mx-auto w-full max-w-3xl flex-1 px-5 py-10 sm:py-14">
      <Header />

      <Stepper step={step} />

      {error && (
        <div className="animate-in mt-6 flex items-start gap-3 rounded-xl border border-red-300/60 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-300">
          <span className="mt-0.5">⚠️</span>
          <span className="flex-1">{error}</span>
          <button
            onClick={() => setError("")}
            className="text-red-400 hover:text-red-600"
            aria-label="닫기"
          >
            ✕
          </button>
        </div>
      )}

      {/* STEP 1 — Connect */}
      {step === 1 && (
        <Card>
          <CardTitle
            badge="1"
            title="노션 연결"
            desc="강의 데이터베이스에 접근하기 위한 정보를 입력하세요."
          />
          <div className="space-y-4">
            <Field
              label="노션 API 키 (Internal Integration Secret)"
              hint="ntn_ 또는 secret_ 로 시작합니다."
            >
              <input
                type="password"
                autoComplete="off"
                spellCheck={false}
                value={token}
                onChange={(e) => setToken(e.target.value)}
                placeholder="ntn_xxxxxxxxxxxxxxxxxxxx"
                className={inputCls}
              />
            </Field>
            <Field
              label="데이터베이스 ID 또는 URL"
              hint="노션 DB 페이지의 URL을 그대로 붙여넣어도 됩니다."
            >
              <input
                type="text"
                autoComplete="off"
                spellCheck={false}
                value={dbId}
                onChange={(e) => setDbId(e.target.value)}
                placeholder="https://notion.so/...?v=... 또는 32자리 ID"
                className={inputCls}
              />
            </Field>

            <label className="flex flex-wrap items-center gap-2 text-sm text-neutral-600 dark:text-neutral-400">
              <input
                type="checkbox"
                checked={remember}
                onChange={(e) => {
                  setRemember(e.target.checked);
                  persistCreds(token, dbId, e.target.checked);
                }}
                className="h-4 w-4 rounded border-neutral-300 accent-indigo-600"
              />
              이 브라우저에 기억하기
              <span className="text-xs text-neutral-400">
                (공용 PC에서는 권장하지 않습니다)
              </span>
            </label>

            <button
              onClick={loadDatabase}
              disabled={loading === "db" || !token || !dbId}
              className={primaryBtn}
            >
              {loading === "db" ? <Spinner /> : "데이터베이스 불러오기 →"}
            </button>
          </div>

          <SetupHelp />
        </Card>
      )}

      {/* STEP 2 — Map */}
      {step === 2 && database && (
        <Card>
          <CardTitle
            badge="2"
            title="속성 매핑"
            desc={`"${database.title}" 의 어떤 속성을 강의 정보로 사용할지 선택하세요.`}
          />
          <div className="space-y-4">
            <MapSelect
              label="📝 수업주제"
              required
              value={mapping.topic}
              properties={database.properties}
              onChange={(v) => setMapping((m) => ({ ...m, topic: v }))}
            />
            <MapSelect
              label="🎯 수업목표"
              value={mapping.objective}
              properties={database.properties}
              onChange={(v) => setMapping((m) => ({ ...m, objective: v }))}
            />
            <MapSelect
              label="📚 수업내용"
              value={mapping.content}
              properties={database.properties}
              onChange={(v) => setMapping((m) => ({ ...m, content: v }))}
            />
          </div>

          <div className="mt-6 flex gap-3">
            <button onClick={resetConnection} className={ghostBtn}>
              ← 연결 변경
            </button>
            <button
              onClick={loadLessons}
              disabled={loading === "lessons" || !mapping.topic}
              className={primaryBtn}
            >
              {loading === "lessons" ? <Spinner /> : "강의 목록 불러오기 →"}
            </button>
          </div>
        </Card>
      )}

      {/* STEP 3 — Generate */}
      {step === 3 && lessons && (
        <Card>
          <CardTitle
            badge="3"
            title="강의 자료 생성"
            desc="본문이 비어 있는 강의를 골라 AI로 채웁니다."
          />

          <div className="mb-5 grid grid-cols-3 gap-3">
            <Stat label="전체" value={stats.total} tone="neutral" />
            <Stat label="완료" value={stats.done} tone="green" />
            <Stat label="미생성" value={stats.pending} tone="amber" />
          </div>

          {progress && (
            <div className="mb-5">
              <div className="mb-1 flex justify-between text-xs text-neutral-500">
                <span>생성 진행</span>
                <span>
                  {progress.finished}/{progress.total}
                </span>
              </div>
              <div className="h-2 overflow-hidden rounded-full bg-neutral-200 dark:bg-neutral-800">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-indigo-500 to-violet-500 transition-all duration-500"
                  style={{ width: `${progress.pct}%` }}
                />
              </div>
            </div>
          )}

          {visibleLessons.length === 0 ? (
            <EmptyState />
          ) : (
            <>
              <div className="mb-3 flex items-center justify-between text-sm">
                <button
                  onClick={() => {
                    const all = visibleLessons
                      .filter((l) => !l.hasBody)
                      .map((l) => l.pageId);
                    setSelected((prev) =>
                      prev.size === all.length ? new Set() : new Set(all),
                    );
                  }}
                  className="font-medium text-indigo-600 hover:underline dark:text-indigo-400"
                >
                  전체 선택/해제
                </button>
                <span className="text-neutral-400">
                  {selected.size}개 선택됨
                </span>
              </div>

              <ul className="space-y-2.5">
                {visibleLessons.map((l) => (
                  <LessonItem
                    key={l.pageId}
                    lesson={l}
                    checked={selected.has(l.pageId)}
                    state={genState[l.pageId]}
                    disabled={generating || l.hasBody}
                    onToggle={() =>
                      setSelected((prev) => {
                        const next = new Set(prev);
                        if (next.has(l.pageId)) next.delete(l.pageId);
                        else next.add(l.pageId);
                        return next;
                      })
                    }
                  />
                ))}
              </ul>
            </>
          )}

          <div className="mt-6 flex flex-wrap gap-3">
            <button onClick={backToMapping} className={ghostBtn}>
              ← 매핑 변경
            </button>
            <button
              onClick={loadLessons}
              disabled={loading === "lessons" || generating}
              className={ghostBtn}
            >
              {loading === "lessons" ? <Spinner /> : "↻ 새로고침"}
            </button>
            <button
              onClick={generateSelected}
              disabled={generating || selected.size === 0}
              className={primaryBtn}
            >
              {generating ? (
                <>
                  <Spinner /> 생성 중…
                </>
              ) : (
                `선택한 ${selected.size}개 생성하기 ✨`
              )}
            </button>
          </div>
        </Card>
      )}

      <Footer />
    </main>
  );
}

/* ----------------------------- helpers & UI ----------------------------- */

function autoMap(props: NotionPropertyMeta[]): PropertyMapping {
  const find = (keywords: string[], types?: string[]) =>
    props.find(
      (p) =>
        (!types || types.includes(p.type)) &&
        keywords.some((k) => p.name.toLowerCase().includes(k)),
    )?.name ?? "";

  const titleProp = props.find((p) => p.type === "title")?.name ?? "";

  return {
    topic: find(["주제", "제목", "topic", "title"]) || titleProp,
    objective: find(["목표", "objective", "goal", "aim"]),
    content: find(["내용", "개요", "content", "summary", "description"]),
  };
}

const inputCls =
  "w-full rounded-xl border border-neutral-300 bg-white px-4 py-2.5 text-sm outline-none transition focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 dark:border-neutral-700 dark:bg-neutral-900";

const primaryBtn =
  "inline-flex flex-1 items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-indigo-600 to-violet-600 px-5 py-2.5 text-sm font-semibold text-white shadow-lg shadow-indigo-600/20 transition hover:from-indigo-500 hover:to-violet-500 disabled:cursor-not-allowed disabled:opacity-50";

const ghostBtn =
  "inline-flex items-center justify-center gap-2 rounded-xl border border-neutral-300 px-4 py-2.5 text-sm font-medium text-neutral-700 transition hover:bg-neutral-100 disabled:opacity-50 dark:border-neutral-700 dark:text-neutral-200 dark:hover:bg-neutral-800";

function Header() {
  return (
    <header className="mb-8 text-center">
      <div className="mb-3 inline-flex items-center gap-2 rounded-full border border-indigo-200/60 bg-white/60 px-3 py-1 text-xs font-medium text-indigo-700 backdrop-blur dark:border-indigo-500/20 dark:bg-white/5 dark:text-indigo-300">
        <span className="h-1.5 w-1.5 rounded-full bg-indigo-500" />
        Groq × Notion · AI 강의 자동완성
      </div>
      <h1 className="bg-gradient-to-r from-indigo-600 to-violet-600 bg-clip-text text-3xl font-extrabold tracking-tight text-transparent sm:text-4xl">
        LessonForge
      </h1>
      <p className="mx-auto mt-3 max-w-xl text-sm text-neutral-500 dark:text-neutral-400">
        노션 데이터베이스에서 본문이 비어 있는 강의를 찾아, 수업주제·목표·내용을
        바탕으로 완성도 높은 강의 자료를 자동으로 채워 넣습니다.
      </p>
    </header>
  );
}

function Stepper({ step }: { step: number }) {
  const steps = ["연결", "매핑", "생성"];
  return (
    <div className="mx-auto flex max-w-md items-center justify-between">
      {steps.map((label, i) => {
        const n = i + 1;
        const active = step === n;
        const done = step > n;
        return (
          <div key={label} className="flex flex-1 items-center last:flex-none">
            <div className="flex flex-col items-center gap-1">
              <div
                className={`flex h-8 w-8 items-center justify-center rounded-full text-sm font-semibold transition ${
                  active
                    ? "bg-indigo-600 text-white shadow-lg shadow-indigo-600/30"
                    : done
                      ? "bg-indigo-100 text-indigo-600 dark:bg-indigo-500/20 dark:text-indigo-300"
                      : "bg-neutral-200 text-neutral-400 dark:bg-neutral-800"
                }`}
              >
                {done ? "✓" : n}
              </div>
              <span
                className={`text-xs ${active ? "font-semibold text-indigo-600 dark:text-indigo-300" : "text-neutral-400"}`}
              >
                {label}
              </span>
            </div>
            {i < steps.length - 1 && (
              <div
                className={`mx-2 h-0.5 flex-1 rounded ${done ? "bg-indigo-400" : "bg-neutral-200 dark:bg-neutral-800"}`}
              />
            )}
          </div>
        );
      })}
    </div>
  );
}

function Card({ children }: { children: React.ReactNode }) {
  return (
    <section className="animate-in mt-6 rounded-2xl border border-neutral-200/80 bg-white/80 p-6 shadow-xl shadow-neutral-900/5 backdrop-blur dark:border-neutral-800 dark:bg-neutral-900/70 sm:p-8">
      {children}
    </section>
  );
}

function CardTitle({
  badge,
  title,
  desc,
}: {
  badge: string;
  title: string;
  desc: string;
}) {
  return (
    <div className="mb-6">
      <div className="flex items-center gap-2">
        <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-indigo-600 text-xs font-bold text-white">
          {badge}
        </span>
        <h2 className="text-lg font-bold">{title}</h2>
      </div>
      <p className="mt-1.5 text-sm text-neutral-500 dark:text-neutral-400">
        {desc}
      </p>
    </div>
  );
}

function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <label className="mb-1.5 block text-sm font-medium">{label}</label>
      {children}
      {hint && <p className="mt-1 text-xs text-neutral-400">{hint}</p>}
    </div>
  );
}

function MapSelect({
  label,
  value,
  properties,
  onChange,
  required,
}: {
  label: string;
  value: string;
  properties: NotionPropertyMeta[];
  onChange: (v: string) => void;
  required?: boolean;
}) {
  return (
    <Field label={`${label}${required ? " *" : ""}`}>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={inputCls}
      >
        <option value="">— 사용 안 함 —</option>
        {properties.map((p) => (
          <option key={p.id} value={p.name}>
            {p.name} ({p.type})
          </option>
        ))}
      </select>
    </Field>
  );
}

function Stat({
  label,
  value,
  tone,
}: {
  label: string;
  value: number;
  tone: "neutral" | "green" | "amber";
}) {
  const tones = {
    neutral: "text-neutral-700 dark:text-neutral-200",
    green: "text-emerald-600 dark:text-emerald-400",
    amber: "text-amber-600 dark:text-amber-400",
  };
  return (
    <div className="rounded-xl border border-neutral-200 bg-white/60 px-3 py-3 text-center dark:border-neutral-800 dark:bg-neutral-900/50">
      <div className={`text-2xl font-bold ${tones[tone]}`}>{value}</div>
      <div className="text-xs text-neutral-400">{label}</div>
    </div>
  );
}

function LessonItem({
  lesson,
  checked,
  state,
  disabled,
  onToggle,
}: {
  lesson: LessonRow;
  checked: boolean;
  state?: GenState;
  disabled?: boolean;
  onToggle: () => void;
}) {
  return (
    <li className="flex items-center gap-3 rounded-xl border border-neutral-200 bg-white/60 px-4 py-3 transition hover:border-indigo-300 dark:border-neutral-800 dark:bg-neutral-900/50 dark:hover:border-indigo-500/40">
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={onToggle}
        className="h-4 w-4 shrink-0 rounded border-neutral-300 accent-indigo-600 disabled:opacity-40"
      />
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm font-medium">
          {lesson.title || "(제목 없음)"}
        </div>
        {lesson.topic && lesson.topic !== lesson.title && (
          <div className="truncate text-xs text-neutral-400">
            {lesson.topic}
          </div>
        )}
      </div>
      <StatusBadge state={state} hasBody={lesson.hasBody} url={lesson.url} />
    </li>
  );
}

function StatusBadge({
  state,
  hasBody,
  url,
}: {
  state?: GenState;
  hasBody: boolean;
  url: string;
}) {
  if (state?.status === "done" || (hasBody && state)) {
    return (
      <a
        href={url}
        target="_blank"
        rel="noopener noreferrer"
        className="shrink-0 rounded-full bg-emerald-100 px-2.5 py-1 text-xs font-medium text-emerald-700 hover:bg-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-300"
        title={state?.message}
      >
        ✓ 완료 ↗
      </a>
    );
  }
  if (state?.status === "generating") {
    return (
      <span className="flex shrink-0 items-center gap-1.5 rounded-full bg-indigo-100 px-2.5 py-1 text-xs font-medium text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300">
        <Spinner small /> 생성 중
      </span>
    );
  }
  if (state?.status === "queued") {
    return (
      <span className="shrink-0 rounded-full bg-neutral-100 px-2.5 py-1 text-xs font-medium text-neutral-500 dark:bg-neutral-800">
        대기 중
      </span>
    );
  }
  if (state?.status === "error") {
    return (
      <span
        className="shrink-0 rounded-full bg-red-100 px-2.5 py-1 text-xs font-medium text-red-600 dark:bg-red-500/15 dark:text-red-300"
        title={state.message}
      >
        ✕ 실패
      </span>
    );
  }
  return (
    <span className="shrink-0 rounded-full bg-amber-100 px-2.5 py-1 text-xs font-medium text-amber-700 dark:bg-amber-500/15 dark:text-amber-300">
      미생성
    </span>
  );
}

function EmptyState() {
  return (
    <div className="rounded-xl border border-dashed border-neutral-300 py-12 text-center dark:border-neutral-700">
      <div className="text-3xl">🎉</div>
      <p className="mt-2 text-sm font-medium">
        본문이 비어 있는 강의가 없습니다.
      </p>
      <p className="mt-1 text-xs text-neutral-400">
        모든 강의에 이미 내용이 있거나, 데이터베이스가 비어 있습니다.
      </p>
    </div>
  );
}

function SetupHelp() {
  return (
    <details className="mt-6 rounded-xl border border-neutral-200 bg-neutral-50/60 p-4 text-sm dark:border-neutral-800 dark:bg-neutral-900/40">
      <summary className="cursor-pointer font-medium text-neutral-700 dark:text-neutral-200">
        🔑 노션 API 키와 DB ID는 어떻게 얻나요?
      </summary>
      <ol className="mt-3 list-decimal space-y-1.5 pl-5 text-neutral-500 dark:text-neutral-400">
        <li>
          <a
            href="https://www.notion.so/my-integrations"
            target="_blank"
            rel="noopener noreferrer"
            className="text-indigo-600 hover:underline dark:text-indigo-400"
          >
            notion.so/my-integrations
          </a>{" "}
          에서 새 통합(Integration)을 만들고 <b>Internal Integration Secret</b>{" "}
          을 복사합니다.
        </li>
        <li>
          강의 데이터베이스 페이지 우측 상단 <b>···</b> →{" "}
          <b>연결(Connections)</b> 에서 방금 만든 통합을 추가해 권한을 부여합니다.
        </li>
        <li>그 데이터베이스의 URL을 그대로 복사해 위 입력란에 붙여넣습니다.</li>
      </ol>
    </details>
  );
}

function Spinner({ small }: { small?: boolean }) {
  const size = small ? "h-3.5 w-3.5" : "h-4 w-4";
  return (
    <svg
      className={`${size} animate-spin`}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden
    >
      <circle
        className="opacity-25"
        cx="12"
        cy="12"
        r="10"
        stroke="currentColor"
        strokeWidth="4"
      />
      <path
        className="opacity-90"
        fill="currentColor"
        d="M4 12a8 8 0 018-8V0C5.4 0 0 5.4 0 12h4z"
      />
    </svg>
  );
}

function Footer() {
  return (
    <footer className="mt-10 text-center text-xs text-neutral-400">
      <p>
        노션 키는 브라우저에서 서버로 전달되어 요청 처리에만 사용되며 저장되지
        않습니다. AI 생성은{" "}
        <span className="font-medium text-neutral-500">Groq · gpt-oss-120b</span>{" "}
        를 사용합니다.
      </p>
    </footer>
  );
}
