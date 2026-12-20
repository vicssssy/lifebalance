import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { AppScreen } from "@/components/AppScreen";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ArrowRight, NavArrowLeft, NavArrowRight, Plus } from "@/components/ui/icons";
import { PageHeading, Section } from "@/components/ui/layout";
import { Diary, JournalHistory } from "@/components/reflection/JournalHistory";
import { WeekEditor, WeekResults } from "@/components/reflection/WeekEditor";
import { recoverDraft } from "@/data/reflections";
import { WeekPlan } from "@/components/reflection/WeekPlan";
import { readJournal } from "@/cloud/client";
import { type JournalWeek, monday, reviewWeek, shiftDay, weekLabel } from "@/domain/reflection";
import { fromDateKey, formatMonthTitle, todayKey, toDateKey } from "@/domain/schedule";
import { useReflections } from "@/hooks/useAppData";

type View = "write" | "entry" | "edit" | "saved" | "plan" | "month";
type Search = { week?: string; view?: View; month?: string };
function validDate(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    toDateKey(fromDateKey(value)) === value
  );
}
export const Route = createFileRoute("/_authenticated/reflection")({
  validateSearch: ({ week, month, view }): Search => {
    const result: Search = {};
    if (validDate(week) && monday(week) === week) result.week = week;
    if (validDate(month)) result.month = month;
    if (["write", "entry", "edit", "saved", "plan", "month"].includes(String(view)))
      result.view = view as View;
    return result;
  },
  head: () => ({
    meta: [
      { title: "Рефлексия — Путь" },
      { name: "description", content: "Итоги недели, личные выводы и планы на следующую неделю." },
    ],
  }),
  component: ReflectionScreen,
});

function ReflectionScreen() {
  return (
    <div className="reflection-scroll-region" data-scroll-restoration-id="reflection">
      <ReflectionContent />
    </div>
  );
}

function ReflectionContent() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const today = todayKey(),
    suggested = reviewWeek(today);
  const week = search.week && search.week <= today ? search.week : suggested;
  const query = useQuery({
    queryKey: ["journal", "week", week],
    queryFn: () => readJournal<JournalWeek>({ type: "week", week }),
    refetchOnWindowFocus: false,
  });
  const monthly = useReflections();
  const go = (next: Search, replace = false) =>
    void navigate({ search: next, replace, resetScroll: true });
  const home = () => go({ week }, true);
  const show = (view: View, replace = false) => go({ week, view }, replace);
  const { data } = query;
  if (!data)
    return (
      <AppScreen title="Рефлексия">
        {query.isError ? (
          <Button variant="outline" onClick={() => void query.refetch()}>
            Загрузить записи ещё раз
          </Button>
        ) : (
          <p role="status">Загружаем рефлексию…</p>
        )}
      </AppScreen>
    );
  const { entry } = data;
  const done = entry?.status === "completed";
  const draft = !done && (entry || recoverDraft(data, week));
  const canPlan = done && shiftDay(week, 13) >= today;
  const planning = (
    <Button size="lg" className="whitespace-normal" onClick={() => show("plan")}>
      Настроить следующую неделю <ArrowRight />
    </Button>
  );
  const label = weekLabel(week);
  const view = search.view;
  const header = (title: string, subtitle: string, back = home) => (
    <>
      <Button variant="ghost" size="sm" className="-ml-3 mb-1" onClick={back}>
        <NavArrowLeft />
        {back === home ? "К рефлексиям" : "К записи"}
      </Button>
      <PageHeading title={title} subtitle={subtitle} />
    </>
  );
  if (view === "month" && search.month) {
    const old = monthly.data?.find((r) => r.month === search.month);
    return (
      <AppScreen
        title="Итоги месяца"
        header={header("Итоги месяца", formatMonthTitle(fromDateKey(search.month)))}
      >
        {old ? (
          <Diary monthly entry={old} />
        ) : monthly.isPending ? (
          "Загружаем запись…"
        ) : (
          "Запись недоступна."
        )}
      </AppScreen>
    );
  }
  if ((view === "write" && !done) || (view === "edit" && done)) {
    return (
      <AppScreen
        title="Рефлексия недели"
        header={header("Рефлексия недели", label, done ? () => show("entry", true) : home)}
      >
        <WeekEditor
          key={week + view}
          week={week}
          today={today}
          data={data}
          onSaved={() => show(done ? "entry" : "saved", true)}
        />
      </AppScreen>
    );
  }
  if (view === "saved" && done)
    return (
      <AppScreen
        title="Рефлексия сохранена"
        subtitle="Ты посмотрел на результаты недели и определил, что хочешь изменить дальше."
      >
        {canPlan && (
          <Card padding="lg" className="space-y-4">
            <h2 className="text-lg font-semibold">Хочешь настроить следующую неделю?</h2>
            <p className="text-muted-foreground">
              Ты можешь скорректировать свои действия, опираясь на сделанные выводы.
            </p>
            {planning}
          </Card>
        )}
        <Button variant="ghost" size="lg" onClick={home}>
          Вернуться к рефлексиям
        </Button>
      </AppScreen>
    );
  if (view === "plan" && canPlan)
    return (
      <AppScreen
        title="Следующая неделя"
        header={header("Следующая неделя", weekLabel(shiftDay(week, 7)))}
      >
        <WeekPlan key={week} entry={entry} today={today} onDone={home} />
      </AppScreen>
    );
  if (view && done)
    return (
      <AppScreen title="Моя рефлексия" header={header("Моя рефлексия", label)}>
        <div className="space-y-7">
          <WeekResults facts={entry.facts ?? []} />
          <Diary entry={entry} />
          <Button variant="outline" size="lg" onClick={() => show("edit")}>
            Редактировать запись
          </Button>
          {canPlan && planning}
        </div>
      </AppScreen>
    );
  return (
    <AppScreen
      title="Рефлексия"
      subtitle="Замечай свои результаты, делай выводы и двигайся дальше."
    >
      <div className="animate-rise space-y-8">
        <Section
          title="Твоя неделя"
          action={
            <div className="flex items-center gap-1">
              <Button
                variant="outline"
                size="icon"
                aria-label="Предыдущая неделя"
                onClick={() => go({ week: shiftDay(week, -7) })}
              >
                <NavArrowLeft />
              </Button>
              <Button
                variant="outline"
                size="icon"
                aria-label="Следующая неделя"
                disabled={week >= monday(today)}
                onClick={() => go({ week: shiftDay(week, 7) })}
              >
                <NavArrowRight />
              </Button>
            </div>
          }
        >
          <Card
            variant="gradient"
            padding="lg"
            className="sm:p-6"
            style={{ backgroundImage: "linear-gradient(135deg,var(--secondary),var(--card) 86%)" }}
          >
            <p className="text-sm font-semibold tracking-wide text-primary">{label}</p>
            <h2 className="mb-2 mt-4 text-[22px] font-semibold leading-tight tracking-tight">
              {done
                ? "Рефлексия завершена"
                : draft
                  ? "Продолжить рефлексию"
                  : "Время подвести итоги"}
            </h2>
            <p className="mb-5 text-[15px] leading-relaxed text-muted-foreground">
              {done
                ? "Твои выводы сохранены."
                : draft
                  ? "Ты уже начал подводить итоги этой недели."
                  : "Посмотри, что изменилось за неделю, что помогало тебе двигаться вперёд и что стоит попробовать дальше."}
            </p>
            <Button
              size="lg"
              className="whitespace-normal px-3"
              onClick={() => show(done ? "entry" : "write")}
            >
              {done ? (
                <>
                  Посмотреть запись <ArrowRight />
                </>
              ) : draft ? (
                <>
                  Продолжить <ArrowRight />
                </>
              ) : (
                <>
                  <Plus /> Начать рефлексию
                </>
              )}
            </Button>
            {canPlan && (
              <Button
                variant="link"
                className="mt-2 w-full whitespace-normal px-0 text-sm"
                onClick={() => show("plan")}
              >
                Настроить следующую неделю <ArrowRight />
              </Button>
            )}
          </Card>
          {suggested !== week && (
            <Button
              variant="ghost"
              size="sm"
              className="w-full whitespace-normal"
              onClick={() => go({})}
            >
              Вернуться к неделе {weekLabel(suggested)}
            </Button>
          )}
        </Section>
        {data.drafts.length > 0 && (
          <Section title="Черновики">
            {data.drafts.map((period) => (
              <Button
                key={period}
                variant="outline"
                className="w-full justify-between whitespace-normal"
                onClick={() => go({ week: period, view: "write" })}
              >
                {weekLabel(period)} <NavArrowRight />
              </Button>
            ))}
          </Section>
        )}
        <JournalHistory
          week={week}
          open={(kind, period) =>
            go(
              kind === "month"
                ? { week, view: "month", month: period }
                : { week: period, view: "entry" },
            )
          }
        />
      </div>
    </AppScreen>
  );
}
