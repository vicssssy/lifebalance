import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { AppScreen } from "@/components/AppScreen";
import { PageHeading } from "@/components/ui/layout";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Bell, NavArrowLeft } from "@/components/ui/icons";
import { Switch } from "@/components/ui/switch";
import { WeekdayPicker } from "@/components/planning";
import { Field, PrimaryButton } from "@/components/fields";
import {
  applyReflectionSettings,
  nextReflection,
  type ReflectionScheduleContext,
} from "@/domain/reflection";
import { formatDayLong, fromDateKey } from "@/domain/schedule";
import { enableDeviceReminders, currentReminderEndpoint } from "@/lib/reminders";
import { saveReflectionSettings } from "@/data/reflections";

export function ReflectionSettingsPage({
  context,
  onBack,
}: {
  context: ReflectionScheduleContext;
  onBack: () => void;
}) {
  const client = useQueryClient();
  const [settings, setSettings] = useState(context.settings);
  const [endpoint, setEndpoint] = useState<string | undefined>();
  const [deviceEnabled, setDeviceEnabled] = useState(Boolean(context.deviceEnabled));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const pending = { ...settings, timezone };
  const planned = nextReflection(applyReflectionSettings(context, pending));
  const validTime = /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(settings.local_time);
  const active = settings.reminders_enabled && deviceEnabled;
  const toggle = async (checked: boolean) => {
    setError("");
    if (!checked) {
      setSettings((s) => ({ ...s, reminders_enabled: false }));
      return;
    }
    setBusy(true);
    try {
      const result = await enableDeviceReminders();
      if (result !== "granted") {
        setError(
          result === "denied"
            ? "Системные уведомления запрещены. Разреши их в настройках браузера или устройства."
            : "На этом устройстве push-уведомления недоступны.",
        );
        return;
      }
      const device = await currentReminderEndpoint();
      if (!device) throw new Error("Не удалось подтвердить подписку на уведомления.");
      setEndpoint(device);
      setDeviceEnabled(true);
      setSettings((s) => ({ ...s, reminders_enabled: true }));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось подключить уведомления.");
    } finally {
      setBusy(false);
    }
  };
  const save = async () => {
    setBusy(true);
    setError("");
    try {
      const device = deviceEnabled ? (endpoint ?? (await currentReminderEndpoint())) : undefined;
      if (
        settings.reminders_enabled &&
        !context.settings.reminders_enabled &&
        (!device || !deviceEnabled)
      ) {
        throw new Error("Подключи уведомления на этом устройстве или выключи напоминания.");
      }
      await saveReflectionSettings(pending, device);
      await client.invalidateQueries({ queryKey: ["journal"] });
      onBack();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось сохранить настройки.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <AppScreen
      title="Настройки рефлексии"
      header={
        <>
          <Button variant="ghost" size="sm" className="-ml-3 mb-1" onClick={onBack}>
            <NavArrowLeft /> К рефлексиям
          </Button>
          <PageHeading title="Настройки рефлексии" />
        </>
      }
    >
      <div className="space-y-6">
        <Field label="День рефлексии">
          <WeekdayPicker
            single
            value={[settings.weekday]}
            onChange={(days) => setSettings((s) => ({ ...s, weekday: days[0] ?? s.weekday }))}
          />
        </Field>
        <Field label="Время рефлексии">
          <div className="flex w-full min-w-0">
            <input
              type="time"
              required
              aria-label="Время рефлексии"
              value={settings.local_time}
              onChange={(e) => setSettings((s) => ({ ...s, local_time: e.target.value }))}
              className="inset-field box-border block min-h-12 w-full min-w-0 max-w-full flex-1 appearance-none rounded-[18px] px-4 py-3 text-[16px] focus:border-primary/40 focus:outline-none focus:ring-2 focus:ring-ring/25"
            />
          </div>
        </Field>
        <Field label="Напоминания" hint="Напоминать о рефлексии в выбранный день и время">
          <Card padding="md" className="flex min-h-12 items-center justify-between gap-3">
            <span className="flex items-center gap-3">
              <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
                <Bell className="size-5" />
              </span>
              <span className="font-semibold">Push-уведомления</span>
            </span>
            <Switch
              aria-label="Напоминания о рефлексии"
              checked={active}
              disabled={busy}
              onCheckedChange={(checked) => void toggle(checked)}
            />
          </Card>
          {settings.reminders_enabled && !deviceEnabled && (
            <p className="text-sm text-muted-foreground">
              На этом устройстве уведомления не подключены. Включи переключатель для подключения.
            </p>
          )}
          {settings.reminders_enabled && !deviceEnabled && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setSettings((s) => ({ ...s, reminders_enabled: false }))}
            >
              Выключить напоминания
            </Button>
          )}
        </Field>
        <Card padding="md" className="space-y-1">
          <p className="field-label">Следующая рефлексия</p>
          <p className="font-semibold">
            {formatDayLong(fromDateKey(planned.planned_date))} · {settings.local_time}
          </p>
          <p className="text-sm text-muted-foreground">
            {planned.reflection_type === "monthly" ? "Итоги месяца" : "Рефлексия недели"}
          </p>
        </Card>
        {error && (
          <p role="alert" className="text-sm text-muted-foreground">
            {error}
          </p>
        )}
        <PrimaryButton loading={busy} disabled={!validTime} onClick={() => void save()}>
          Сохранить изменения
        </PrimaryButton>
      </div>
    </AppScreen>
  );
}
