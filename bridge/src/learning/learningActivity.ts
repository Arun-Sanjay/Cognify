// How much the student worked, day by day, for Today's streak and heat map
// and Progress's minutes per week (decision 10).
//
// Time on task is the union of two kinds of interval, so nothing is counted
// twice: each learner-store session (placement sittings, tutor sessions,
// practice and review sessions; one never ended counts up to its last answer)
// and each answer (its time taken before it was recorded, a minute when the
// app didn't say). A session is capped at four hours, so one left open by a
// crash can't fill a day.
//
// Days are the student's own calendar days: the Mac's time zone, which is
// where the bridge runs (the app's LearningController.calendarDayString
// counts the same way). A day is active with any answer, or a minute of
// session time. The streak counts back from today, or from yesterday while
// today is still empty, so it isn't lost before the day is out.

import type { SessionRecord } from "../learner/learnerStore.js";
import type { EvidenceRecord } from "../learner/learnerTypes.js";
import type { ActivityDay, StreakSummary, WeeklyMinutes } from "./learningProtocol.js";

/** The heat map's days (12 weeks). */
export const streakDayCount = 84;
export const weeklyMinutesWeekCount = 8;

const minuteMilliseconds = 60_000;
const longestSessionMilliseconds = 4 * 60 * minuteMilliseconds;
const longestAnswerMilliseconds = 15 * minuteMilliseconds;
const unknownAnswerMilliseconds = minuteMilliseconds;

// MARK: Local calendar days

export function localDayKey(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

export function startOfLocalDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

/** Calendar days, not 24-hour steps, so a daylight-saving change can't skip or repeat a day. */
export function addLocalDays(date: Date, days: number): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
}

/** The Monday that starts the local week holding `date`. */
export function startOfLocalWeek(date: Date): Date {
  const daysSinceMonday = (date.getDay() + 6) % 7;
  return addLocalDays(date, -daysSinceMonday);
}

// MARK: Time on task

type Interval = { start: number; end: number };

function sessionInterval(session: SessionRecord, lastAnswerAt: number | undefined, now: number): Interval | null {
  const start = Date.parse(session.startedAt);
  const recordedEnd = session.endedAt ? Date.parse(session.endedAt) : (lastAnswerAt ?? start);
  const end = Math.min(recordedEnd, start + longestSessionMilliseconds, now);
  return end > start ? { start, end } : null;
}

function answerInterval(evidence: EvidenceRecord): Interval {
  const end = Date.parse(evidence.recordedAt);
  const taken = evidence.timeTakenMs === null ? unknownAnswerMilliseconds : Math.min(Math.max(evidence.timeTakenMs, 0), longestAnswerMilliseconds);
  return { start: end - taken, end };
}

function mergedIntervals(intervals: Interval[]): Interval[] {
  const sorted = [...intervals].sort((first, second) => first.start - second.start);
  const merged: Interval[] = [];
  for (const interval of sorted) {
    const last = merged.at(-1);
    if (last && interval.start <= last.end) last.end = Math.max(last.end, interval.end);
    else merged.push({ ...interval });
  }
  return merged;
}

export type DailyActivity = {
  /** Minutes on task per local day (YYYY-MM-DD), unrounded. */
  minutesByDay: Map<string, number>;
  /** Days with any answer or at least a minute of session time. */
  activeDays: Set<string>;
};

export function dailyActivity(sessions: readonly SessionRecord[], evidence: readonly EvidenceRecord[], now: Date): DailyActivity {
  const lastAnswerBySession = new Map<string, number>();
  for (const row of evidence) {
    if (!row.sessionId) continue;
    const at = Date.parse(row.recordedAt);
    lastAnswerBySession.set(row.sessionId, Math.max(at, lastAnswerBySession.get(row.sessionId) ?? at));
  }
  const intervals: Interval[] = [];
  for (const session of sessions) {
    const interval = sessionInterval(session, lastAnswerBySession.get(session.sessionId), now.getTime());
    if (interval) intervals.push(interval);
  }
  for (const row of evidence) intervals.push(answerInterval(row));

  const minutesByDay = new Map<string, number>();
  for (const interval of mergedIntervals(intervals)) {
    let start = interval.start;
    while (start < interval.end) {
      const day = new Date(start);
      const nextMidnight = addLocalDays(day, 1).getTime();
      const end = Math.min(interval.end, nextMidnight);
      const key = localDayKey(day);
      minutesByDay.set(key, (minutesByDay.get(key) ?? 0) + (end - start) / minuteMilliseconds);
      start = end;
    }
  }
  const activeDays = new Set<string>(evidence.map((row) => localDayKey(new Date(row.recordedAt))));
  for (const [day, minutes] of minutesByDay) if (minutes >= 1) activeDays.add(day);
  return { minutesByDay, activeDays };
}

// MARK: Streaks and weeks

function dateFromKey(key: string): Date {
  const [year, month, day] = key.split("-").map(Number);
  return new Date(year, month - 1, day);
}

export function streakSummary(activity: DailyActivity, now: Date): StreakSummary {
  const today = startOfLocalDay(now);
  const todayKey = localDayKey(today);
  const activeToday = activity.activeDays.has(todayKey);
  let current = 0;
  for (let day = activeToday ? today : addLocalDays(today, -1); activity.activeDays.has(localDayKey(day)); day = addLocalDays(day, -1)) current += 1;

  let longest = 0;
  let run = 0;
  let previous: Date | null = null;
  for (const key of [...activity.activeDays].filter((key) => key <= todayKey).sort()) {
    const day = dateFromKey(key);
    run = previous && localDayKey(addLocalDays(previous, 1)) === key ? run + 1 : 1;
    longest = Math.max(longest, run);
    previous = day;
  }

  const days: ActivityDay[] = [];
  for (let offset = streakDayCount - 1; offset >= 0; offset -= 1) {
    const key = localDayKey(addLocalDays(today, -offset));
    days.push({ date: key, minutes: Math.round(activity.minutesByDay.get(key) ?? 0), active: activity.activeDays.has(key) });
  }
  return { current, longest: Math.max(longest, current), activeToday, days };
}

/** The last eight weeks, Mondays, oldest first, this week last. */
export function weeklyMinutes(activity: DailyActivity, now: Date): WeeklyMinutes[] {
  const thisWeek = startOfLocalWeek(now);
  const weeks: WeeklyMinutes[] = [];
  for (let weeksBack = weeklyMinutesWeekCount - 1; weeksBack >= 0; weeksBack -= 1) {
    const monday = addLocalDays(thisWeek, -7 * weeksBack);
    let minutes = 0;
    for (let day = 0; day < 7; day += 1) minutes += activity.minutesByDay.get(localDayKey(addLocalDays(monday, day))) ?? 0;
    weeks.push({ weekStart: localDayKey(monday), minutes: Math.round(minutes) });
  }
  return weeks;
}
