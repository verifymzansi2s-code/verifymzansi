"use client";

import { useCallback, useEffect, useState } from "react";
import { CalendarPlus, Timer } from "lucide-react";
import { getEventState, type EventState } from "@/lib/presentation/event-facts";
import { cn } from "@/lib/utils";

interface EventClockProps {
  start: string | null;
  end: string | null;
  /**
   * When the page was made. The server and the browser both draw the first
   * page from it, so they match; the browser's own clock takes over after.
   * Without it, nothing shows until the browser has read its clock.
   */
  renderedAt: number | null;
  /** Off for a slide that is not on screen. */
  active?: boolean;
}

function eventTimes(start: string | null, end: string | null) {
  return [start, end]
    .map((date) => (date ? new Date(date).getTime() : NaN))
    .filter((time) => Number.isFinite(time));
}

/** Runs now and every second, and stops once the event's last date has passed. */
function useEventTick(
  start: string | null,
  end: string | null,
  active: boolean,
  onTick: (nowMs: number) => void
) {
  useEffect(() => {
    if (!active) return;
    const last = Math.max(...eventTimes(start, end));
    const tick = () => {
      const nowMs = Date.now();
      onTick(nowMs);
      if (!(last >= nowMs)) window.clearInterval(timer);
    };
    const timer = window.setInterval(tick, 1000);
    tick();
    return () => window.clearInterval(timer);
  }, [start, end, active, onTick]);
}

/** The event's stage; re-renders only when the stage changes, not each second. */
export function useEventState({
  start,
  end,
  renderedAt,
  active = true,
}: EventClockProps): EventState | null {
  const [state, setState] = useState(() =>
    renderedAt == null ? null : getEventState(start, end, renderedAt)
  );
  const onTick = useCallback(
    (nowMs: number) => setState(getEventState(start, end, nowMs)),
    [start, end]
  );
  useEventTick(start, end, active, onTick);
  return state;
}

/**
 * The countdown to the event's start, then to its end. It ticks on its own, so
 * the page around it does not re-render. When the last date passes while
 * someone is looking, the panel stays, so nothing below it moves.
 */
export function EventCountdown({
  start,
  end,
  renderedAt,
  active = true,
  calendarUrl,
}: EventClockProps & { calendarUrl: string | null }) {
  const [clock, setClock] = useState(
    renderedAt == null ? null : { first: renderedAt, now: renderedAt }
  );
  const onTick = useCallback(
    (nowMs: number) => setClock((previous) => ({ first: previous?.first ?? nowMs, now: nowMs })),
    []
  );
  useEventTick(start, end, active, onTick);

  if (!clock) return null;
  const phase = getEventState(start, end, clock.now);
  const target = phase === "upcoming" ? start : phase === "ongoing" ? end : null;
  const remaining = target ? new Date(target).getTime() - clock.now : 0;
  const passedWhileOpen = eventTimes(start, end).some(
    (time) => time > clock.first && time <= clock.now
  );
  return (
    <EventCountdownPanel
      remaining={remaining}
      phase={phase}
      calendarUrl={calendarUrl}
      keepAtZero={passedWhileOpen}
    />
  );
}

/**
 * The time left before an event starts (or ends), on the post page and in the
 * desktop viewer. The numbers are the largest thing on the panel and scale with
 * its width; the heading says what they count down to.
 */
export function EventCountdownPanel({
  remaining,
  phase,
  calendarUrl,
  keepAtZero = false,
}: {
  /** Milliseconds left; nothing shows at zero unless `keepAtZero` is set. */
  remaining: number;
  phase: EventState;
  calendarUrl: string | null;
  keepAtZero?: boolean;
}) {
  // Also covers a date that cannot be read (NaN).
  const counting = remaining > 0;
  if (!counting && !keepAtZero) return null;
  const left = counting ? remaining : 0;
  const label = counting
    ? phase === "upcoming"
      ? "Event starts in"
      : "Event ends in"
    : phase === "ended"
      ? "Event ended"
      : "Happening now";
  const units = [
    { value: Math.floor(left / 86_400_000), label: "days" },
    { value: Math.floor((left % 86_400_000) / 3_600_000), label: "hours" },
    { value: Math.floor((left % 3_600_000) / 60_000), label: "min" },
    { value: Math.floor((left % 60_000) / 1000), label: "sec" },
  ];
  return (
    <div
      data-event-countdown
      className="rounded-3xl bg-gradient-to-br from-brand-green-900 to-brand-green-950 p-4 text-white ring-1 ring-inset ring-white/10 [container-type:inline-size]"
    >
      <p className="flex items-center gap-2 text-base font-semibold text-brand-gold-300">
        <Timer className="h-5 w-5 shrink-0" aria-hidden="true" />
        {label}
      </p>
      {/* Read once as a sentence, not digit by digit every second. */}
      {counting ? (
        <p role="timer" className="sr-only">
          {units[0].value} days {units[1].value} hours {units[2].value} minutes
        </p>
      ) : null}
      <div className="mt-3 grid grid-cols-4 gap-1.5" aria-hidden="true">
        {units.map((unit) => (
          <span
            key={unit.label}
            className="rounded-2xl bg-white/[0.08] px-0.5 py-3 text-center ring-1 ring-inset ring-white/10"
          >
            <span
              className={cn(
                "block font-display font-bold leading-none tabular-nums",
                // Three-digit days need a little more room.
                units[0].value > 99
                  ? "text-[clamp(1.5rem,12.5cqw,3.25rem)]"
                  : "text-[clamp(1.75rem,16cqw,3.5rem)]"
              )}
            >
              {String(unit.value).padStart(2, "0")}
            </span>
            <span className="mt-1.5 block text-[13px] font-medium text-white/80">{unit.label}</span>
          </span>
        ))}
      </div>
      {calendarUrl ? (
        <a
          href={calendarUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="mt-3 flex min-h-11 items-center justify-center gap-2 rounded-full border border-white/25 px-4 text-sm font-semibold transition-colors hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-gold-300"
        >
          <CalendarPlus className="h-4 w-4 shrink-0" aria-hidden="true" />
          Add to calendar
        </a>
      ) : null}
    </div>
  );
}
