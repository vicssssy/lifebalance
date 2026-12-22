import { useEffect, useCallback, useRef, useState } from "react";
import { useBlocker } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { writeWeek, backupKey, recoverDraft } from "@/data/reflections";
import { REFLECTION_QUESTIONS } from "@/domain/constants";
import {
  reflectionQuestions,
  periodLabel,
  weekFacts,
  type Answers,
  type JournalWeek,
  type PreviousExperiment,
  type WeekFact,
} from "@/domain/reflection";
import { usePlannerSource } from "@/hooks/useAppData";
import { Section } from "@/components/ui/layout";
import { PrimaryButton } from "@/components/fields";
import { Textarea } from "@/components/ui/input";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { reflectionGradient } from "./JournalHistory";

function ExperimentContext({ experiment }: { experiment: PreviousExperiment }) {
  const [expanded, setExpanded] = useState(false);
  const long =
    experiment.next_experiment.length > 240 || experiment.next_experiment.split("\n").length > 4;
  return (
    <Card
      padding="md"
      className="border border-border"
      style={{ backgroundImage: reflectionGradient }}
    >
      <h2 className="text-[17px] font-semibold tracking-[-0.02em]">Твой предыдущий эксперимент</h2>
      <p className="mt-1 text-sm text-muted-foreground">
        {periodLabel(experiment.period, experiment)}
      </p>
      <p
        className={`mt-3 whitespace-pre-wrap break-words font-medium leading-relaxed ${long && !expanded ? "line-clamp-4" : ""}`}
      >
        {experiment.next_experiment}
      </p>
      {long && (
        <Button
          variant="ghost"
          size="sm"
          className="-ml-3"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? "Свернуть" : "Показать полностью"}
        </Button>
      )}
      <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
        Вспомни, что получилось, отвечая на вопросы ниже.
      </p>
    </Card>
  );
}

export function WeekResults({
  facts,
  provisional = false,
}: {
  facts: WeekFact[];
  provisional?: boolean;
}) {
  return (
    <Section title="Твои результаты">
      {provisional && (
        <p className="text-sm text-muted-foreground">
          Промежуточные итоги. Статистика обновится до конца месяца.
        </p>
      )}
      {facts.length ? (
        <Card className="divide-y divide-border/60 px-4">
          {facts.map((f) => (
            <div key={f.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
              <span className="min-w-0 flex-1 basis-32 break-words font-medium">{f.name}</span>
              <span className="text-sm tabular-nums">
                Выполнено {f.completed} из {f.planned}
                <span className="block text-muted-foreground">Пропущено {f.skipped}</span>
              </span>
            </div>
          ))}
        </Card>
      ) : (
        <p className="text-muted-foreground">За эти дни пока нет действий.</p>
      )}
      <p className="text-sm text-muted-foreground">
        Это только факты, без оценок. Выводы делаешь ты.
      </p>
    </Section>
  );
}

export function WeekEditor({
  week,
  today,
  data,
  onSaved,
}: {
  week: string;
  today: string;
  data: JournalWeek;
  onSaved: () => void;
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
  const [message, setMessage] = useState("");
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

  return (
    <div className="space-y-8">
      {!editing && (
        <p className="leading-relaxed text-muted-foreground">
          {monthly
            ? "Посмотри на прошедший месяц, пойми, что действительно сработало, и определи, что хочешь изменить"
            : "Посмотри на прошедшую неделю, пойми, что действительно сработало, и определи, какие изменения стоит внести на следующей неделе."}
        </p>
      )}
      {isLoading && !editing && !monthly ? (
        <p role="status">Загружаем результаты…</p>
      ) : (
        <WeekResults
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
      <Section title={monthly ? "Вопросы месяца" : "Вопросы недели"}>
        <fieldset disabled={saving} className="min-w-0 space-y-6">
          {reflectionQuestions(data.period.reflection_type).map((q) => (
            <label key={q.field} className="block space-y-2">
              <span className="field-label block">{q.question}</span>
              <Textarea
                rows={4}
                maxLength={20000}
                placeholder="Твой ответ"
                value={answers[q.field] ?? ""}
                onChange={(event) => {
                  const next = { ...answers, [q.field]: event.target.value };
                  pending.current = next;
                  setError("");
                  if (!editing) {
                    protect(next);
                    setMessage("Сохраняем…");
                  }
                  setAnswers(next);
                }}
              />
              {q.hint && <span className="block text-sm text-muted-foreground">{q.hint}</span>}
            </label>
          ))}
        </fieldset>
        <p role="status" className="text-sm text-muted-foreground">
          {error || message}
        </p>
        <PrimaryButton
          loading={saving}
          onClick={() => {
            setSaving(true);
            void save(true);
          }}
        >
          {editing ? "Сохранить изменения" : "Сохранить рефлексию"}
        </PrimaryButton>
      </Section>
    </div>
  );
}
