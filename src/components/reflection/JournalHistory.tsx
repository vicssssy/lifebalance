import { useInfiniteQuery } from "@tanstack/react-query";
import { readJournal } from "@/cloud/client";
import {
  type JournalPage,
  weekLabel,
  shiftDay,
  type Answers,
  monthReviewTitle,
  reflectionQuestions,
  type ReflectionType,
} from "@/domain/reflection";
import { fromDateKey, addMonths, addDays, formatMonthTitle } from "@/domain/schedule";
import { Button } from "@/components/ui/button";
import { Card, cardVariants } from "@/components/ui/card";
import { Section } from "@/components/ui/layout";
import { NavArrowRight } from "@/components/ui/icons";
import { cn } from "@/lib/utils";

export function JournalHistory({
  open,
}: {
  open: (kind: JournalPage["entries"][number]["kind"], period: string) => void;
}) {
  const history = useInfiniteQuery({
    queryKey: ["journal", "history"],
    initialPageParam: 0,
    queryFn: ({ pageParam }) => readJournal<JournalPage>({ type: "history", offset: pageParam }),
    getNextPageParam: (page, _pages, offset) =>
      page.more ? offset + page.entries.length : undefined,
  });
  const entries = history.data?.pages.flatMap((p) => p.entries) ?? [];
  return (
    <Section title="История рефлексий">
      {entries.map(({ kind, period, preview, month_start }) => {
        const monthly = kind !== "week";
        const end =
          kind === "month"
            ? addDays(addMonths(fromDateKey(period), 1), -1)
            : fromDateKey(shiftDay(period, 6));
        return (
          <button
            type="button"
            key={kind + period}
            onClick={() => open(kind, period)}
            className={cn(
              cardVariants({ interactive: true, padding: "md" }),
              "focus-ring flex w-full items-center gap-3 text-left sm:gap-4",
            )}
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
          <p className="font-medium">Здесь появится история твоих изменений.</p>
          <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
            Каждая завершённая рефлексия будет сохраняться, чтобы ты мог возвращаться к своим
            выводам.
          </p>
        </Card>
      ) : null}
      {history.hasNextPage && (
        <Button
          variant="secondary"
          size="lg"
          loading={history.isFetchingNextPage}
          onClick={() => void history.fetchNextPage()}
        >
          Показать ещё
        </Button>
      )}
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
