import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { AppScreen } from "@/components/AppScreen";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ArrowRight, NavArrowLeft, NavArrowRight, Plus, GearSix } from "@/components/ui/icons";
import { PageHeading, Section } from "@/components/ui/layout";
import { Diary, JournalHistory, reflectionGradient } from "@/components/reflection/JournalHistory";
import { ExperimentContext, WeekEditor, WeekResults } from "@/components/reflection/WeekEditor";
import { recoverDraft, hasWeeklyLocalDraft, fetchReflectionSettings } from "@/data/reflections";
import { ReflectionSettingsPage } from "@/components/reflection/ReflectionSettings";
import { ReflectionHeader } from "@/components/reflection/ReflectionHeader";
import { WeekPlan } from "@/components/reflection/WeekPlan";
import { readJournal } from "@/cloud/client";
import {
  type JournalWeek,
  monday,
  reviewWeek,
  shiftDay,
  weekLabel,
  periodLabel,
  currentReflectionWeek,
  reflectionLocalParts,
} from "@/domain/reflection";
import { fromDateKey, formatMonthTitle, todayKey, toDateKey } from "@/domain/schedule";
import { useReflections } from "@/hooks/useAppData";

type View = "write" | "entry" | "edit" | "saved" | "plan" | "month" | "settings";
type Search = {
  week?: string;
  view?: View;
  month?: string;
  historyMonth?: string;
  returnWeek?: string;
};
function validDate(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    toDateKey(fromDateKey(value)) === value
  );
}
export const Route = createFileRoute("/_authenticated/reflection")({
  validateSearch: ({ week, month, view, historyMonth, returnWeek }): Search => {
    const result: Search = {};
    if (validDate(week) && monday(week) === week) result.week = week;
    if (validDate(month)) result.month = month;
    if (validDate(historyMonth) && historyMonth.endsWith("-01")) result.historyMonth = historyMonth;
    if (validDate(returnWeek) && monday(returnWeek) === returnWeek) result.returnWeek = returnWeek;
    if (["write", "entry", "edit", "saved", "plan", "month", "settings"].includes(String(view)))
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
  const { view } = Route.useSearch();
  const focused = view === "write" || view === "edit";
  return (
    <div
      className={
        focused ? "reflection-scroll-region reflection-focus-region" : "reflection-scroll-region"
      }
      data-scroll-restoration-id="reflection"
    >
      <ReflectionContent />
    </div>
  );
}

function ReflectionContent() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const preferences = useQuery({
    queryKey: ["journal", "settings"],
    queryFn: fetchReflectionSettings,
  });
  const today = preferences.data
      ? reflectionLocalParts(preferences.data.settings.timezone).date
      : todayKey(),
    suggested = preferences.data
      ? currentReflectionWeek(preferences.data, today)
      : reviewWeek(today);
  const week = search.week && search.week <= today ? search.week : suggested;
  const currentMonth = `${today.slice(0, 7)}-01`;
  const historyMonth =
    search.historyMonth && search.historyMonth <= currentMonth ? search.historyMonth : currentMonth;
  const query = useQuery({
    queryKey: ["journal", "week", week],
    enabled: Boolean(preferences.data) && search.view !== "settings",
    queryFn: () =>
      readJournal<JournalWeek>({
        type: "week",
        week,
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      }),
    refetchInterval: (query) => (query.state.data?.provisional ? 60_000 : false),
  });
  const monthly = useReflections();
  const go = (next: Search, replace = false) =>
    void navigate({ search: { historyMonth, ...next }, replace, resetScroll: true });
  const home = () => go({ week: search.returnWeek ?? week }, true);
  const show = (view: View, replace = false) =>
    go({ week, view, ...(search.returnWeek ? { returnWeek: search.returnWeek } : {}) }, replace);
  const rawData = query.data;
  if (search.view === "settings" && preferences.data)
    return <ReflectionSettingsPage context={preferences.data} onBack={() => go({}, true)} />;
  const data =
    rawData && hasWeeklyLocalDraft(rawData, week)
      ? {
          ...rawData,
          period: { reflection_type: "weekly" as const, month_start: null },
          monthlyFacts: null,
          provisional: false,
          legacyMonth: null,
        }
      : rawData;
  if (!data)
    return (
      <AppScreen title="Рефлексия">
        {query.isError || preferences.isError ? (
          <Button
            variant="outline"
            onClick={() => void (preferences.isError ? preferences.refetch() : query.refetch())}
          >
            Загрузить записи ещё раз
          </Button>
        ) : (
          <p role="status">Загружаем рефлексию…</p>
        )}
      </AppScreen>
    );
  const { entry } = data;
  const isMonthly = data.period.reflection_type === "monthly";
  const done = entry?.status === "completed";
  const draft = !done && (entry || recoverDraft(data, week));
  const canPlan = done;
  const customPlan = isMonthly || shiftDay(week, 13) < today;
  const planningLabel = customPlan ? "Настроить действия" : "Настроить следующую неделю";
  const planning = (
    <Button size="lg" className="whitespace-normal" onClick={() => show("plan")}>
      {planningLabel} <ArrowRight />
    </Button>
  );
  const label = periodLabel(week, data.period);
  const reviewTitle = isMonthly ? "Итоги месяца" : "Рефлексия недели";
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
        header={
          <ReflectionHeader
            title="Итоги месяца"
            period={formatMonthTitle(fromDateKey(search.month))}
            back={home}
            status="Сохранено"
            saved
          />
        }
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
  if (data.legacyMonth && view) {
    const old = monthly.data?.find((r) => r.month === data.legacyMonth);
    return (
      <AppScreen
        title="Итоги месяца"
        header={
          <ReflectionHeader
            title="Итоги месяца"
            period={label}
            back={home}
            status="Сохранено"
            saved
          />
        }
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
      <WeekEditor
        key={week + view}
        week={week}
        today={today}
        data={data}
        onBack={done ? () => show("entry", true) : home}
        onSaved={() => show(done ? "entry" : "saved", true)}
      />
    );
  }
  if (view === "saved" && done)
    return (
      <AppScreen
        title="Рефлексия сохранена"
        subtitle={
          isMonthly
            ? "Ты посмотрел на результаты месяца и определил, что хочешь изменить дальше."
            : "Ты посмотрел на результаты недели и определил, что хочешь изменить дальше."
        }
      >
        {canPlan && (
          <Card padding="lg" className="space-y-4">
            <h2 className="text-lg font-semibold">
              {customPlan ? "Хочешь настроить действия?" : "Хочешь настроить следующую неделю?"}
            </h2>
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
        title={customPlan ? "Настройка действий" : "Следующая неделя"}
        header={header(
          customPlan ? "Настройка действий" : "Следующая неделя",
          customPlan ? label : weekLabel(shiftDay(week, 7)),
        )}
      >
        <WeekPlan key={week} entry={entry} today={today} onDone={home} />
      </AppScreen>
    );
  if (view && done)
    return (
      <AppScreen
        title={reviewTitle}
        header={
          <ReflectionHeader
            title={reviewTitle}
            period={label}
            back={home}
            status="Сохранено"
            saved
          />
        }
      >
        <div className="space-y-7">
          <WeekResults
            type={data.period.reflection_type}
            facts={data.monthlyFacts ?? entry.facts ?? []}
            provisional={data.provisional}
          />
          {data.previousExperiment && (
            <ExperimentContext
              key={data.previousExperiment.period}
              experiment={data.previousExperiment}
            />
          )}
          <Diary entry={entry} type={data.period.reflection_type} />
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
      right={
        <Button
          size="icon"
          variant="outline"
          aria-label="Настройки рефлексии"
          onClick={() => show("settings")}
        >
          <GearSix className="size-5" />
        </Button>
      }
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
            style={{ backgroundImage: reflectionGradient }}
          >
            <p className="text-sm font-semibold tracking-wide text-primary">{label}</p>
            <h2 className="mb-2 mt-4 text-[22px] font-semibold leading-tight tracking-tight">
              {isMonthly
                ? "Итоги месяца"
                : done
                  ? "Рефлексия завершена"
                  : draft
                    ? "Продолжить рефлексию"
                    : "Время подвести итоги"}
            </h2>
            <p className="mb-5 text-[15px] leading-relaxed text-muted-foreground">
              {done || data.legacyMonth
                ? "Твои выводы сохранены."
                : draft
                  ? isMonthly
                    ? "Ты уже начал подводить итоги этого месяца."
                    : "Ты уже начал подводить итоги этой недели."
                  : isMonthly
                    ? "Посмотри, что изменилось за месяц, что помогало тебе двигаться вперёд и что стоит попробовать дальше."
                    : "Посмотри, что изменилось за неделю, что помогало тебе двигаться вперёд и что стоит попробовать дальше."}
            </p>
            <Button
              size="lg"
              className="whitespace-normal px-3"
              onClick={() => show(done || data.legacyMonth ? "entry" : "write")}
            >
              {done || data.legacyMonth ? (
                <>
                  Посмотреть запись <ArrowRight />
                </>
              ) : draft ? (
                <>
                  Продолжить <ArrowRight />
                </>
              ) : (
                <>
                  <Plus /> {isMonthly ? "Подвести итоги месяца" : "Начать рефлексию"}
                </>
              )}
            </Button>
            {canPlan && (
              <Button
                variant="link"
                className="mt-2 w-full whitespace-normal px-0 text-sm"
                onClick={() => show("plan")}
              >
                {planningLabel} <ArrowRight />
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
        {data.draftPeriods.length > 0 && (
          <Section title="Черновики">
            {data.draftPeriods.map((draftPeriod) => (
              <Button
                key={draftPeriod.week_start}
                variant="outline"
                className="w-full justify-between whitespace-normal"
                onClick={() => go({ week: draftPeriod.week_start, view: "write" })}
              >
                {periodLabel(draftPeriod.week_start, draftPeriod)} <NavArrowRight />
              </Button>
            ))}
          </Section>
        )}
        <JournalHistory
          month={historyMonth}
          currentMonth={currentMonth}
          onMonthChange={(month) =>
            void navigate({
              search: { ...search, historyMonth: month },
              replace: true,
              resetScroll: false,
            })
          }
          open={(kind, period) =>
            go(
              kind === "month"
                ? { week, view: "month", month: period, returnWeek: week }
                : { week: period, view: "entry", returnWeek: week },
            )
          }
        />
      </div>
    </AppScreen>
  );
}
