import { calendarDayEndExclusive, dateOnlyTimestamp } from "./appDateTime";

type Semester = { id?: number | null; inicio?: string | null; fin?: string | null };

/** Keep the register open through the break, until the following semester starts in Lima. */
export function registroAuxiliarClosesAt(
  semester: Semester,
  semesters: Semester[],
  currentSemesterId: number | null,
): number | null {
  const reference = dateOnlyTimestamp(semester.inicio) ?? dateOnlyTimestamp(semester.fin);
  let nextStart: number | null = null;
  if (reference !== null) {
    for (const candidate of semesters) {
      if (candidate.id === semester.id) continue;
      const start = dateOnlyTimestamp(candidate.inicio);
      if (start !== null && start > reference && (nextStart === null || start < nextStart)) nextStart = start;
    }
  }
  if (nextStart !== null) return nextStart;
  // Older records without a following start date retain their historical closure.
  return semester.id === currentSemesterId ? null : calendarDayEndExclusive(semester.fin);
}
