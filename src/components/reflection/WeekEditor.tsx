import { useEffect, useCallback, useId, useRef, useState } from "react";
import { useBlocker } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { writeWeek, backupKey, recoverDraft } from "@/data/reflections";
import { REFLECTION_QUESTIONS } from "@/domain/constants";
import {
  periodLabel,
  weekFacts,
  type Answers,
  type JournalWeek,
  type PreviousExperiment,
  type WeekFact,
} from "@/domain/reflection";
import { usePlannerSource } from "@/hooks/useAppData";
import { PageContainer, Section } from "@/components/ui/layout";
import { PrimaryButton } from "@/components/fields";
import { Button } from "@/components/ui/button";
import { NavArrowDown, NavArrowUp } from "@/components/ui/icons";
import { AppScreen } from "@/components/AppScreen";
import { ReflectionHeader } from "./ReflectionHeader";
import {
  AnswerText,
  AnswerMeasure,
  ExpandAnswerButton,
  ReflectionTimeline,
} from "./ReflectionTimeline";
import { useThreeLineOverflow } from "./useThreeLineOverflow";
import type { ReflectionType } from "@/domain/reflection";

export function ExperimentContext({ experiment }: { experiment: PreviousExperiment }) {
  const [expanded, setExpanded] = useState(false);
  const id = useId();
  const text = experiment.next_experiment;
  // Preserve paragraphs and existing list punctuation. Only explicit list lines
  // and separate single-line entries receive the small markers.
  const lines = text.split("\n");
  const list =
    lines.filter((line) => line.trim()).length > 1 &&
    (lines.every((line) => !line.trim() || /^\s*(?:[-–—•*]|\d+[.)])\s+/.test(line)) ||
      !text.includes("\n\n"));
  const content = list
    ? lines.map((line, index) => {
        const marker = line.match(/^\s*(?:[-–—•*]|\d+[.)])\s+/)?.[0];
        return (
          <span key={index} className={line.trim() ? "reflection-intention-line" : undefined}>
            {marker ? (
              <>
                <span className="sr-only">{marker}</span>
                {line.slice(marker.length)}
              </>
            ) : (
              line
            )}
            {index < lines.length - 1 ? "\n" : ""}
          </span>
        );
      })
    : text;
  const { measure, long } = useThreeLineOverflow(content);
  return (
    <Section
      className="reflection-section reflection-intentions-section"
      title="Что ты хотел/а попробовать"
      action={
        long && (
          <ExpandAnswerButton
            expanded={expanded}
            onClick={() => setExpanded(!expanded)}
            controls={id}
            label="предыдущие намерения"
          />
        )
      }
    >
      <div className="reflection-summary-panel space-y-2">
        <p className="text-sm text-muted-foreground">
          {periodLabel(experiment.period, experiment)}
        </p>
        <div className="relative">
          <AnswerMeasure measure={measure}>{content}</AnswerMeasure>
          <AnswerText id={id} expanded={expanded || !long}>
            {content}
          </AnswerText>
        </div>
      </div>
    </Section>
  );
}

export function WeekResults({
  facts,
  provisional = false,
  type,
}: {
  facts: WeekFact[];
  provisional?: boolean;
  type: ReflectionType;
}) {
  const [expanded, setExpanded] = useState(false);
  const id = useId();
  const title = type === "monthly" ? "Статистика месяца" : "Статистика недели";
  const visibleFacts = expanded ? facts : facts.slice(0, 3);
  const Arrow = expanded ? NavArrowUp : NavArrowDown;
  return (
    <Section
      className="reflection-section reflection-statistics-section"
      title={title}
      action={
        facts.length > 3 && (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="reflection-statistics-toggle size-11 shrink-0 text-[#858895] hover:bg-transparent hover:text-[#858895]"
            aria-expanded={expanded}
            aria-controls={id}
            aria-label={`${expanded ? "Свернуть" : "Раскрыть"} ${title.toLowerCase()}`}
            onClick={() => setExpanded(!expanded)}
          >
            <Arrow className="!size-4" aria-hidden />
          </Button>
        )
      }
    >
      <div id={id} className="reflection-summary-panel space-y-3">
        {provisional && (
          <p className="text-sm text-muted-foreground">
            Промежуточные итоги. Статистика обновится до конца месяца.
          </p>
        )}
        {facts.length ? (
          <div className="space-y-4">
            {visibleFacts.map((f) => (
              <div key={f.id}>
                <div className="flex items-baseline justify-between gap-3">
                  <span className="min-w-0 break-words font-medium">{f.name}</span>
                  <span
                    className="shrink-0 text-sm tabular-nums text-muted-foreground"
                    aria-label={`Выполнено ${f.completed} из ${f.planned}`}
                  >
                    {f.completed} / {f.planned}
                  </span>
                </div>
                <div className="mt-2 h-1 overflow-hidden rounded-full bg-[#DADCE3]" aria-hidden>
                  <div
                    className="h-full rounded-full bg-[#252630]"
                    style={{
                      width: `${f.planned ? Math.min(100, (f.completed / f.planned) * 100) : 0}%`,
                    }}
                  />
                </div>
              </div>
            ))}
          </div>
        ) : (
          <p className="text-muted-foreground">За эти дни пока нет действий.</p>
        )}
      </div>
    </Section>
  );
}

export function WeekEditor({
  week,
  today,
  data,
  onSaved,
  onBack,
}: {
  week: string;
  today: string;
  data: JournalWeek;
  onSaved: () => void;
  onBack: () => void;
}) {
  const { source, isLoading } = usePlannerSource();
  const client = useQueryClient();
  const { entry } = data;
  const monthly = data.period.reflection_type === "monthly";
  const editing = entry?.status === "completed";
  const key = backupKey(data, week);
  const [backup] = useState(() => recoverDraft(data, week));
  const [answers, setAnswers] = useState<Answers>(
    () =>
      backup ??
      (Object.fromEntries(
        REFLECTION_QUESTIONS.map(({ field }) => [field, entry?.[field] ?? null]),
      ) as Answers),
  );
  const revision = useRef(entry?.revision ?? 0);
  const pending = useRef<Answers | null>(backup);
  const queue = useRef(Promise.resolve());
  const finished = useRef(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState(
    entry && !backup ? (editing ? "Сохранено" : "Черновик сохранён") : backup ? "Сохраняем…" : "",
  );
  const [error, setError] = useState("");

  // Keep the last keystrokes across tab closes, even before the debounced request.
  const protect = useCallback(
    (value: Answers | null) => {
      try {
        if (value)
          localStorage.setItem(
            key,
            JSON.stringify({
              revision: revision.current,
              answers: value,
              reflection_type: data.period.reflection_type,
            }),
          );
        else localStorage.removeItem(key);
      } catch {
        /* The server remains available with browser storage disabled. */
      }
    },
    [key, data.period.reflection_type],
  );

  const save = useCallback(
    (final: boolean) => {
      const send = async () => {
        if (finished.current || (!final && !pending.current)) return;
        const value = pending.current ?? answers;
        try {
          const result = await writeWeek(
            week,
            value,
            final ? (editing ? "edit" : "complete") : "draft",
            revision.current,
            data.period.reflection_type,
          );
          revision.current = result.revision;
          if (pending.current === value) pending.current = null;
          protect(pending.current);
          setError("");
          if (final) {
            finished.current = true;
            await client.invalidateQueries({ queryKey: ["journal"] });
            onSaved();
          } else {
            setMessage(pending.current ? "Сохраняем…" : "Черновик сохранён");
            await client.invalidateQueries({ queryKey: ["journal", "week"] });
          }
        } catch (err) {
          setError(
            err instanceof TypeError
              ? "Проверь подключение и попробуй сохранить ещё раз."
              : err instanceof Error
                ? err.message
                : "Не удалось сохранить ответы.",
          );
          setMessage("");
          setSaving(false);
        }
      };
      queue.current = queue.current.then(send);
      return queue.current;
    },
    [answers, client, editing, onSaved, protect, week, data.period.reflection_type],
  );

  useEffect(() => {
    if (editing || saving || error || !pending.current) return;
    const timer = setTimeout(() => void save(false), 650);
    return () => clearTimeout(timer);
  }, [save, editing, saving, error]);

  useBlocker({
    enableBeforeUnload: () => Boolean(pending.current && (editing || !recoverDraft(data, week))),
    shouldBlockFn: async () => {
      if (finished.current) return false;
      if (saving) return true;
      if (!pending.current) return false;
      if (!editing) await save(false);
      return (
        Boolean(pending.current) &&
        !window.confirm("Изменения ещё не сохранены. Выйти без сохранения?")
      );
    },
  });

  const [visualBounds, setVisualBounds] = useState<{ height: number; offsetTop: number }>();
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const update = () => {
      setVisualBounds({ height: viewport.height, offsetTop: viewport.offsetTop });
    };
    update();
    viewport.addEventListener("resize", update);
    viewport.addEventListener("scroll", update);
    return () => {
      viewport.removeEventListener("resize", update);
      viewport.removeEventListener("scroll", update);
    };
  }, []);

  const status = saving
    ? "Сохраняем…"
    : error
      ? "Не сохранено"
      : message || (editing ? "Редактирование" : "Автосохранение");
  const saved = !saving && !error && (message === "Черновик сохранён" || message === "Сохранено");
  const title = monthly ? "Итоги месяца" : "Рефлексия недели";
  return (
    <div
      className="reflection-editor-shell"
      style={
        visualBounds
          ? { height: visualBounds.height, transform: `translateY(${visualBounds.offsetTop}px)` }
          : undefined
      }
    >
      <div className="reflection-editor-scroll">
        <AppScreen
          title={title}
          withNav={false}
          header={
            <ReflectionHeader
              title={title}
              period={periodLabel(week, data.period)}
              back={onBack}
              status={status}
              saved={saved}
            />
          }
        >
          <div className="space-y-6">
            {isLoading && !editing && !monthly ? (
              <p role="status">Загружаем результаты…</p>
            ) : (
              <WeekResults
                type={data.period.reflection_type}
                facts={data.monthlyFacts ?? entry?.facts ?? weekFacts(source, week, today)}
                provisional={data.provisional}
              />
            )}
            {data.previousExperiment && (
              <ExperimentContext
                key={data.previousExperiment.period}
                experiment={data.previousExperiment}
              />
            )}
            <fieldset disabled={saving} className="min-w-0">
              <ReflectionTimeline
                answers={answers}
                type={data.period.reflection_type}
                onChange={(field, text) => {
                  const next = { ...answers, [field]: text };
                  pending.current = next;
                  setError("");
                  if (!editing) {
                    protect(next);
                    setMessage("Сохраняем…");
                  } else {
                    setMessage("Есть изменения");
                  }
                  setAnswers(next);
                }}
              />
            </fieldset>
          </div>
        </AppScreen>
      </div>
      <footer className="reflection-editor-footer">
        <PageContainer>
          {error && (
            <p role="alert" className="mb-2 text-sm text-destructive">
              {error}
            </p>
          )}
          <PrimaryButton
            loading={saving}
            onClick={() => {
              setSaving(true);
              void save(true);
            }}
          >
            {editing ? "Сохранить изменения" : "Сохранить рефлексию"}
          </PrimaryButton>
        </PageContainer>
      </footer>
    </div>
  );
}
