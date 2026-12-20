'use client';

import { useEffect, useState } from 'react';

/** Update at Peru midnight even if the teacher leaves the register open. */
export function useCalendarDeadline(deadline: number | null) {
  const [, refresh] = useState(0);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const update = () => {
      clearTimeout(timer);
      refresh(value => value + 1);
      if (deadline !== null && deadline > Date.now()) timer = setTimeout(update, Math.min(deadline - Date.now(), 2147483647));
    };
    update();
    window.addEventListener('focus', update);
    document.addEventListener('visibilitychange', update);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('focus', update);
      document.removeEventListener('visibilitychange', update);
    };
  }, [deadline]);
  return deadline !== null && Date.now() >= deadline;
}
