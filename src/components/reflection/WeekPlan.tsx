import { useRef, useState } from "react";
import { useBlocker } from "@tanstack/react-router";
import { WeekdayPicker, TimeField } from "@/components/planning";
import { DurationPicker } from "@/components/DurationPicker";
import { Card } from "@/components/ui/card";
import { Section } from "@/components/ui/layout";
import { Button } from "@/components/ui/button";
import { PrimaryButton, Field } from "@/components/fields";
import { planWeek } from "@/data/reflections";
import { WEEKDAYS } from "@/domain/constants";
import {
  type PlanChange,
  type WeeklyReflection,
  planRange,
  defaultPlanDate,
  shiftDay,
  upcomingSchedules,
} from "@/domain/reflection";
import { formatDuration, formatTime, formatDayShort, fromDateKey } from "@/domain/schedule";
import { usePlannerMutation, usePlannerSource } from "@/hooks/useAppData";

export function WeekPlan({
  entry,
  today,
  onDone,
}: {
  entry: WeeklyReflection;
  today: string;
  onDone: () => void;
}) {
  const { source, isLoading } = usePlannerSource();
  const monthly = entry.reflection_type === "monthly";
  const [effectiveFrom, setEffectiveFrom] = useState(defaultPlanDate(entry, today));
  const { from, end } = planRange(entry.week_start, today, effectiveFrom);
  const validFrom = from >= today && from <= end;
  const [changes, setChanges] = useState<Record<string, PlanChange>>({});
  const [open, setOpen] = useState<string | null>(null);
  const finished = useRef(false);
  const save = usePlannerMutation((updates: PlanChange[]) =>
    planWeek(entry.week_start, updates, effectiveFrom),
  );
  const dirty = Object.values(changes);
  useBlocker({
    enableBeforeUnload: () => dirty.length > 0 && !finished.current,
    shouldBlockFn: () =>
      !finished.current &&
      dirty.length > 0 &&
      !window.confirm("Выйти без сохранения изменений расписания?"),
  });
  const items = upcomingSchedules(source, from, end);
  const invalid = dirty.some(
    (c) =>
      !items.has(c.scheduleId) ||
      (c.date ? !c.target || c.target < from || c.target > end : !c.weekdays.length),
  );
  return (
    <div className="space-y-6">
      <p className="leading-relaxed text-muted-foreground">
        Посмотри на свои действия и измени только то, что действительно необходимо.
      </p>
      {entry.next_experiment?.trim() && (
        <Card padding="lg" className="bg-secondary/60">
          <h2 className="mb-2 font-semibold">Мои выводы</h2>
          <p className="whitespace-pre-wrap break-words leading-relaxed">{entry.next_experiment}</p>
        </Card>
      )}
      <label className="block space-y-2">
        <span className="field-label">Изменения вступают в силу</span>
        <input
          type="date"
          min={today}
          required
          className="inset-field block min-h-11 w-full rounded-xl px-3"
          value={from}
          disabled={save.isPending}
          onChange={(event) => {
            const date = event.target.value;
            if (!date || date < today) return;
            if (
              dirty.length &&
              !window.confirm("Изменить дату и сбросить несохранённые настройки действий?")
            )
              return;
            setEffectiveFrom(date);
            setChanges({});
            setOpen(null);
          }}
        />
      </label>
      {!monthly && !effectiveFrom && from !== shiftDay(entry.week_start, 7) && (
        <p className="text-sm text-muted-foreground">
          Неделя уже началась. Изменения действуют с сегодняшнего дня.
        </p>
      )}
      <Section title="Мои действия">
        {isLoading ? (
          <p role="status">Загружаем действия…</p>
        ) : !items.size ? (
          <p className="text-muted-foreground">На выбранный период нет действий для настройки.</p>
        ) : null}
        {Array.from(items, ([id, item]) => {
          const s = item.schedule;
          const weekly = s.repeat_type === "weekly";
          const initial: PlanChange = {
            scheduleId: id,
            weekdays: s.weekdays,
            startTime: weekly ? s.start_time : item.startTime,
            durationSeconds: weekly ? s.duration_seconds : item.durationSeconds,
            onlyWeek: false,
            date: weekly ? null : item.date,
            target: weekly ? null : item.date,
          };
          const current = changes[id] ?? initial;
          const modify = (patch: Partial<PlanChange>) => {
            const next = { ...current, ...patch };
            const updated = { ...changes };
            if (JSON.stringify(next) === JSON.stringify(initial)) delete updated[id];
            else updated[id] = next;
            setChanges(updated);
          };
          const days = weekly
            ? current.weekdays.length === 7
              ? "Каждый день"
              : WEEKDAYS.filter((d) => current.weekdays.includes(d.value))
                  .map((d) => d.short)
                  .join(", ")
            : current.target && formatDayShort(fromDateKey(current.target));
          const min = item.action.start_date > from ? item.action.start_date : from;
          const max =
            item.action.end_date && item.action.end_date < end ? item.action.end_date : end;
          return (
            <Card key={id} padding="md">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0 flex-1 basis-36">
                  <h3 className="break-words font-semibold">{item.action.name}</h3>
                  <p className="mt-1 text-sm text-muted-foreground">
                    {[days, formatTime(current.startTime), formatDuration(current.durationSeconds)]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                </div>
                <Button
                  size="sm"
                  variant="secondary"
                  aria-expanded={open === id}
                  onClick={() => setOpen(open === id ? null : id)}
                >
                  {open === id ? "Свернуть" : "Изменить"}
                </Button>
              </div>
              {open === id && (
                <fieldset disabled={save.isPending} className="mt-4 min-w-0 space-y-4">
                  {weekly ? (
                    <Field label="Дни недели">
                      <WeekdayPicker
                        value={current.weekdays}
                        onChange={(weekdays) => modify({ weekdays })}
                      />
                      {!current.weekdays.length && <p>Выбери хотя бы один день.</p>}
                    </Field>
                  ) : (
                    <label className="block">
                      Дата выполнения
                      <input
                        className="inset-field block min-h-11 w-full rounded-xl px-3"
                        type="date"
                        min={min}
                        max={max}
                        required
                        value={current.target ?? ""}
                        onChange={(e) => modify({ target: e.target.value })}
                      />
                    </label>
                  )}
                  <Field label="Время начала">
                    <TimeField
                      value={current.startTime}
                      onChange={(startTime) => modify({ startTime })}
                    />
                  </Field>
                  <Field label="Продолжительность">
                    <DurationPicker
                      seconds={current.durationSeconds}
                      onChange={(durationSeconds) => modify({ durationSeconds })}
                    />
                  </Field>
                  {weekly && (
                    <fieldset>
                      <legend className="field-label">Срок изменений</legend>
                      {[false, true].map((onlyWeek) => (
                        <label
                          className="flex min-h-11 items-center gap-2 text-sm"
                          key={String(onlyWeek)}
                        >
                          <input
                            type="radio"
                            className="size-4 accent-primary"
                            name={id}
                            checked={current.onlyWeek === onlyWeek}
                            onChange={() => modify({ onlyWeek })}
                          />
                          {effectiveFrom
                            ? onlyWeek
                              ? "Только на выбранные 7 дней"
                              : "Начиная с выбранной даты"
                            : onlyWeek
                              ? "Только на следующую неделю"
                              : "Начиная со следующей недели"}
                        </label>
                      ))}
                      {source.occurrenceOverrides?.some(
                        (o) => o.schedule_id === id && o.target_date >= from,
                      ) && (
                        <p className="text-sm text-muted-foreground">
                          Уже перенесённые выполнения сохранят свои даты и время.
                        </p>
                      )}
                    </fieldset>
                  )}
                  {changes[id] && (
                    <Button variant="ghost" size="sm" onClick={() => modify(initial)}>
                      Отменить изменения
                    </Button>
                  )}
                </fieldset>
              )}
            </Card>
          );
        })}
      </Section>
      {invalid && <p role="alert">Проверь выбранные даты и дни недели.</p>}
      {save.error && (
        <p role="alert">
          {save.error instanceof TypeError
            ? "Проверь подключение и попробуй сохранить ещё раз."
            : save.error.message}
        </p>
      )}
      <PrimaryButton
        disabled={invalid || isLoading || !validFrom}
        loading={save.isPending}
        onClick={() => {
          const updates = dirty.filter((c) => {
            const s = items.get(c.scheduleId)?.schedule;
            return (
              !s ||
              s.repeat_type !== "weekly" ||
              s.start_time !== c.startTime ||
              s.duration_seconds !== c.durationSeconds ||
              JSON.stringify(s.weekdays) !== JSON.stringify(c.weekdays)
            );
          });
          if (!updates.length) {
            finished.current = true;
            return onDone();
          }
          save.mutate(updates, {
            onSuccess: () => {
              finished.current = true;
              onDone();
            },
          });
        }}
      >
        Готово
      </PrimaryButton>
    </div>
  );
}
