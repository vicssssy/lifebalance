import { useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { useThreeLineOverflow } from "./useThreeLineOverflow";
import { Button } from "@/components/ui/button";
import { Section } from "@/components/ui/layout";
import { NavArrowDown, NavArrowUp } from "@/components/ui/icons";
import { cn } from "@/lib/utils";
import { reflectionQuestions, type Answers, type ReflectionType } from "@/domain/reflection";

export function ExpandAnswerButton({
  expanded,
  onClick,
  controls,
  label,
}: {
  expanded: boolean;
  onClick: () => void;
  controls: string;
  label: string;
}) {
  const Arrow = expanded ? NavArrowUp : NavArrowDown;
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      className="-mr-2 -mt-2 shrink-0"
      aria-expanded={expanded}
      aria-controls={controls}
      aria-label={`${expanded ? "Свернуть" : "Раскрыть"} ${label}`}
      onClick={onClick}
    >
      <span className="flex size-7 items-center justify-center rounded-full bg-muted text-primary">
        <Arrow className="!size-3.5" aria-hidden />
      </span>
    </Button>
  );
}

const textClass =
  "whitespace-pre-wrap break-words [overflow-wrap:anywhere] text-[16px] font-normal leading-6";
export function AnswerText({
  children,
  expanded,
  id,
}: {
  children: ReactNode;
  expanded: boolean;
  id?: string;
}) {
  return (
    <div id={id} className={cn(textClass, !expanded && "line-clamp-3")}>
      {children}
    </div>
  );
}
export function AnswerMeasure({
  children,
  measure,
}: {
  children: ReactNode;
  measure: React.RefObject<HTMLDivElement | null>;
}) {
  return (
    <div
      aria-hidden
      className="pointer-events-none invisible absolute inset-x-0 top-0 h-0 overflow-hidden"
    >
      <div ref={measure} className={textClass}>
        {children}
      </div>
    </div>
  );
}

type Question = ReturnType<typeof reflectionQuestions>[number];
function TimelineQuestion({
  question,
  index,
  value,
  onChange,
}: {
  question: Question;
  index: number;
  value: string;
  onChange?: (value: string) => void;
}) {
  const id = useId();
  const [expanded, setExpanded] = useState(false);
  const [active, setActive] = useState(false);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const filled = Boolean(value.trim());
  const placeholder =
    active && index === 4 && !value
      ? "Опиши, что именно ты попробуешь и как поймёшь, что это сработало…"
      : "Твой ответ…";
  const measuredText = value || (active && index === 4 ? placeholder : "");
  const { measure, long } = useThreeLineOverflow(measuredText);
  const editable = !!onChange;
  const showInput = editable && (active || !filled);
  const focusAnswer = () => {
    flushSync(() => setActive(true));
    textarea.current?.focus();
  };
  useLayoutEffect(() => {
    if (!showInput) return;
    const node = textarea.current;
    if (!node) return;
    const resize = () => {
      node.style.height = "auto";
      node.style.height = `${Math.max(node.scrollHeight, measure.current?.scrollHeight ?? 0)}px`;
    };
    resize();
    // Observe the width of the measurement element, not the textarea height.
    const observer = new ResizeObserver(resize);
    if (measure.current) observer.observe(measure.current);
    return () => observer.disconnect();
  }, [showInput, value, placeholder, measure]);
  return (
    <li className="reflection-timeline-row">
      <div className="reflection-timeline-rail" aria-hidden="true">
        <span
          className={cn(
            "reflection-timeline-marker",
            active
              ? "bg-primary text-primary-foreground"
              : filled
                ? "bg-[#D0F36C] text-foreground"
                : "bg-muted text-muted-foreground",
          )}
        >
          {index + 1}
        </span>
      </div>
      <div
        className={cn(
          "min-w-0 rounded-[16px] border bg-card p-4",
          active
            ? "border-primary/60"
            : filled
              ? "border-transparent"
              : "border-dashed border-border",
        )}
      >
        <div className="flex items-start justify-between gap-1">
          {editable && !showInput ? (
            <button
              type="button"
              id={`${id}-question`}
              onClick={focusAnswer}
              className="focus-ring min-w-0 text-left text-[15px] font-semibold leading-snug"
            >
              {question.question}
            </button>
          ) : (
            <label
              id={`${id}-question`}
              htmlFor={showInput ? id : undefined}
              className="min-w-0 text-[15px] font-semibold leading-snug"
            >
              {question.question}
            </label>
          )}
          {long && filled && !active && (
            <ExpandAnswerButton
              expanded={expanded}
              onClick={() => setExpanded((v) => !v)}
              controls={`${id}-answer`}
              label={`ответ ${index + 1}`}
            />
          )}
        </div>
        <div className="relative mt-2 min-w-0">
          <AnswerMeasure measure={measure}>{measuredText}</AnswerMeasure>
          {showInput ? (
            <textarea
              ref={textarea}
              id={id}
              aria-labelledby={`${id}-question`}
              rows={1}
              maxLength={20000}
              placeholder={placeholder}
              value={value}
              onChange={(e) => onChange?.(e.target.value)}
              onFocus={() => setActive(true)}
              onBlur={() => setActive(false)}
              className={cn(
                textClass,
                "reflection-answer-input block min-h-11 w-full resize-none border-0 bg-transparent p-0 outline-none placeholder:text-hint",
              )}
            />
          ) : editable ? (
            <button
              type="button"
              className="focus-ring block min-h-11 w-full rounded-lg text-left"
              aria-label={`Редактировать ответ ${index + 1}`}
              onClick={focusAnswer}
            >
              <AnswerText expanded={expanded || !long} id={`${id}-answer`}>
                {value}
              </AnswerText>
            </button>
          ) : (
            <AnswerText expanded={expanded || !long} id={`${id}-answer`}>
              {filled ? value : <span className="text-hint">Твой ответ…</span>}
            </AnswerText>
          )}
        </div>
      </div>
    </li>
  );
}

export function ReflectionTimeline({
  answers,
  type,
  legacyQuestions,
  onChange,
}: {
  answers: Answers;
  type: ReflectionType;
  legacyQuestions?: Record<keyof Answers, string>;
  onChange?: (field: keyof Answers, text: string) => void;
}) {
  return (
    <Section
      className="reflection-section"
      title={type === "monthly" ? "Итоги месяца" : "Итоги недели"}
    >
      <ol
        className="reflection-timeline"
        aria-label={type === "monthly" ? "Вопросы месяца" : "Вопросы недели"}
      >
        {reflectionQuestions(type).map((question, index) => (
          <TimelineQuestion
            key={question.field}
            index={index}
            question={
              legacyQuestions
                ? { ...question, question: legacyQuestions[question.field], hint: undefined }
                : question
            }
            value={answers[question.field] ?? ""}
            {...(onChange ? { onChange: (text: string) => onChange(question.field, text) } : {})}
          />
        ))}
      </ol>
    </Section>
  );
}
