import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { saveReflection } from "@/data/reflections";
import { REFLECTION_QUESTIONS, type ReflectionField } from "@/domain/constants";
import { reflectionFactsForMonth } from "@/domain/occurrences";
import { addMonths, formatMonthTitle, monthStartKey, todayKey } from "@/domain/schedule";
import { usePlannerMutation, usePlannerSource, useReflections } from "@/hooks/useAppData";
import { AppScreen } from "@/components/AppScreen";
import { Field, PrimaryButton, TextField } from "@/components/fields";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { SectionTitle } from "@/components/ui/surface";
import { NavArrowLeft as ChevronLeft, NavArrowRight as ChevronRight } from "@/components/ui/icons";

export const Route = createFileRoute("/_authenticated/reflection")({
  head: () => ({
    meta: [
      { title: "Рефлексия — Путь" },
      {
        name: "description",
        content: "Ежемесячный разбор: что получилось, что помешало и что изменить дальше.",
      },
      { property: "og:title", content: "Рефлексия — Путь" },
      { property: "og:description", content: "Факты месяца и пять вопросов для выводов." },
    ],
  }),
  component: ReflectionScreen,
});

function ReflectionScreen() {
  const { source } = usePlannerSource();
  const { data: reflections = [] } = useReflections();

  const [monthDate, setMonthDate] = useState(() => addMonths(new Date(), -1));
  const month = monthStartKey(monthDate);
  const saved = reflections.find((r) => r.month === month);

  const [answersByMonth, setAnswersByMonth] = useState<
    Record<string, Partial<Record<ReflectionField, string>>>
  >({});
  const answers = answersByMonth[month] ?? {};

  const today = todayKey();
  const facts = useMemo(
    () => reflectionFactsForMonth(source, month, today),
    [source, month, today],
  );
  const isFutureMonth = month > today;

  const save = usePlannerMutation(() => {
    const nextAnswers = REFLECTION_QUESTIONS.reduce(
      (acc, q) => ({ ...acc, [q.field]: answers[q.field] ?? saved?.[q.field] ?? null }),
      {},
    );
    return saveReflection({ month, answers: nextAnswers });
  });

  return (
    <AppScreen
      title="Рефлексия"
      subtitle={formatMonthTitle(monthDate)}
      right={
        <div className="mt-2 flex items-center gap-1">
          <Button
            variant="outline"
            size="icon"
            className="rounded-full"
            onClick={() => setMonthDate(addMonths(monthDate, -1))}
            aria-label="Предыдущий месяц"
          >
            <ChevronLeft strokeWidth={1.75} />
          </Button>
          <Button
            variant="outline"
            size="icon"
            className="rounded-full"
            onClick={() => setMonthDate(addMonths(monthDate, 1))}
            aria-label="Следующий месяц"
          >
            <ChevronRight strokeWidth={1.75} />
          </Button>
        </div>
      }
    >
      <div className="animate-rise space-y-8">
        <section>
          <SectionTitle className="mb-2.5 block">Факты месяца</SectionTitle>
          {facts.length ? (
            <Card className="divide-y divide-border/60 overflow-hidden">
              {facts.map((fact) => (
                <div
                  key={fact.action.id}
                  className="flex items-center justify-between gap-3 px-4 py-4"
                >
                  <span className="min-w-0 break-words text-base font-medium">
                    {fact.action.name}
                  </span>
                  <span
                    className="shrink-0 rounded-2xl bg-secondary px-2.5 py-1.5 text-right text-xs font-semibold tabular-nums text-primary"
                    aria-label={`Выполнено: ${fact.completed} из ${fact.planned}. Пропущено: ${fact.skipped}.`}
                  >
                    <span className="block">
                      Выполнено: {fact.completed} из {fact.planned}
                    </span>
                    <span className="mt-0.5 block text-muted-foreground">
                      Пропущено: {fact.skipped}
                    </span>
                  </span>
                </div>
              ))}
            </Card>
          ) : (
            <p className="content-surface rounded-[24px] px-4 py-4 text-sm text-muted-foreground">
              {isFutureMonth
                ? "Этот месяц ещё не начался — факты появятся, когда он начнётся."
                : "В этом периоде ещё не было действий."}
            </p>
          )}
          <p className="mt-2 text-sm text-muted-foreground">
            Это только факты, без оценок. Выводы делаешь ты.
          </p>
        </section>

        <section className="space-y-5">
          <div className="space-y-2">
            <SectionTitle>Вопросы недели</SectionTitle>
            <p className="text-sm text-muted-foreground">
              Посмотри на прошедшую неделю, пойми, что действительно сработало, и определи, какие
              изменения стоит внести на следующей неделе.
            </p>
          </div>
          {REFLECTION_QUESTIONS.map((q) => (
            <Field key={q.field} label={q.question} {...("hint" in q ? { hint: q.hint } : {})}>
              <TextField
                value={answers[q.field] ?? saved?.[q.field] ?? ""}
                onChange={(value) =>
                  setAnswersByMonth((previous) => ({
                    ...previous,
                    [month]: { ...previous[month], [q.field]: value },
                  }))
                }
                placeholder="Твой ответ"
                multiline
              />
            </Field>
          ))}
          <PrimaryButton
            onClick={() =>
              save.mutate(undefined as never, {
                onSuccess: () => toast.success("Рефлексия сохранена"),
                onError: () => toast.error("Не удалось сохранить"),
              })
            }
            loading={save.isPending}
          >
            Сохранить рефлексию
          </PrimaryButton>
        </section>
      </div>
    </AppScreen>
  );
}
