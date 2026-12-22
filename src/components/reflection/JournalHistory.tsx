import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { readJournal } from "@/cloud/client";
import {
  type JournalMonth,
  weekLabel,
  type Answers,
  monthReviewTitle,
  reflectionQuestions,
  type ReflectionType,
} from "@/domain/reflection";
import { addMonths, fromDateKey, formatMonthTitle, monthStartKey } from "@/domain/schedule";
import { Button } from "@/components/ui/button";
import { Card, cardVariants } from "@/components/ui/card";
import { Section } from "@/components/ui/layout";
import { NavArrowLeft, NavArrowRight } from "@/components/ui/icons";
import { cn } from "@/lib/utils";

export const reflectionGradient = "linear-gradient(135deg,var(--secondary),var(--card) 86%)";

export function JournalHistory({
  month,
  currentMonth,
  onMonthChange,
  open,
}: {
  month: string;
  currentMonth: string;
  onMonthChange: (month: string) => void;
  open: (kind: JournalMonth["entries"][number]["kind"], period: string) => void;
}) {
  const history = useQuery({
    queryKey: ["journal", "history", month],
    queryFn: () => readJournal<JournalMonth>({ type: "history", month }),
  });
  const first = history.data?.earliest_month;
  const earliest = first && first < currentMonth ? first : currentMonth;
  useEffect(() => {
    if (history.data && month < earliest) onMonthChange(earliest);
  }, [history.data, month, earliest, onMonthChange]);
  const entries = history.data?.entries ?? [];
  const move = (delta: number) =>
    onMonthChange(monthStartKey(addMonths(fromDateKey(month), delta)));
  return (
    <Section
      title="История рефлексий"
      action={
        <div className="flex shrink-0 items-center gap-1">
          <Button
            variant="outline"
            size="icon"
            aria-label="Предыдущий месяц"
            disabled={!history.data || month <= earliest}
            onClick={() => move(-1)}
          >
            <NavArrowLeft />
          </Button>
          <Button
            variant="outline"
            size="icon"
            aria-label="Следующий месяц"
            disabled={month >= currentMonth}
            onClick={() => move(1)}
          >
            <NavArrowRight />
          </Button>
        </div>
      }
    >
      <p className="text-sm font-semibold text-muted-foreground" aria-live="polite">
        {formatMonthTitle(fromDateKey(month))}
      </p>
      {entries.map(({ kind, period, preview, month_start, ending }) => {
        const monthly = kind !== "week";
        const end = fromDateKey(ending);
        return (
          <button
            type="button"
            key={kind + period}
            onClick={() => open(kind, period)}
            className={cn(
              cardVariants({
                interactive: true,
                padding: "md",
                variant: monthly ? "gradient" : "default",
              }),
              "focus-ring flex w-full items-center gap-3 text-left sm:gap-4",
            )}
            style={monthly ? { backgroundImage: reflectionGradient } : undefined}
          >
            <span className="flex size-14 shrink-0 flex-col items-center justify-center rounded-[18px] bg-secondary text-xs font-semibold text-primary">
              <span className="text-2xl leading-6 tabular-nums">{end.getDate()}</span>
              {end.toLocaleString("ru-RU", { month: "short" }).replace(".", "")}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block font-semibold">
                {monthly && month_start ? monthReviewTitle(month_start) : weekLabel(period)}
              </span>
              <span className="text-xs font-medium text-primary">
                {monthly && month_start
                  ? formatMonthTitle(fromDateKey(month_start))
                  : "Итоги недели"}
              </span>
              <span className="mt-1 line-clamp-2 break-words text-sm leading-relaxed text-muted-foreground">
                {preview?.trim() ||
                  (monthly
                    ? "Посмотреть мои выводы за этот месяц"
                    : "Посмотреть мои выводы за эту неделю")}
              </span>
            </span>
            <NavArrowRight className="size-4 shrink-0 text-muted-foreground" />
          </button>
        );
      })}
      {history.isPending ? (
        <p role="status">Загружаем записи…</p>
      ) : history.isError ? (
        <Button variant="outline" onClick={() => void history.refetch()}>
          Загрузить историю ещё раз
        </Button>
      ) : !entries.length ? (
        <Card padding="lg">
          <p className="text-sm text-muted-foreground">В этом месяце пока нет рефлексий</p>
        </Card>
      ) : null}
    </Section>
  );
}

const monthQuestions: Record<keyof Answers, string> = {
  real_result: "Какой реальный результат ты получила?",
  effective_actions: "Какие действия реально привели тебя к этому результату?",
  obstacles: "Что помешало тебе сделать то, что ты планировала?",
  system_change: "Что тебе нужно изменить в своей системе?",
  next_experiment: "Какое одно изменение ты проверишь в следующем месяце?",
};
export function Diary({
  entry,
  monthly = false,
  type = "weekly",
}: {
  entry: Answers;
  monthly?: boolean;
  type?: ReflectionType;
}) {
  return (
    <article className="space-y-6">
      {reflectionQuestions(type).map(({ field, question }) => (
        <section key={field}>
          <h2 className="mb-2 text-sm font-semibold text-muted-foreground">
            {monthly ? monthQuestions[field] : question}
          </h2>
          <p className="whitespace-pre-wrap break-words leading-relaxed">
            {entry[field]?.trim() || "—"}
          </p>
        </section>
      ))}
    </article>
  );
}
