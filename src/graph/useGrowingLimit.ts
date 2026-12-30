import {useEffect, useState} from 'react';

const FIRST_BATCH = 140;
const BATCH = 160;

/**
 * How many of `count` views to put up by now. The first are there at once and the others follow, a
 * batch with every frame, as thousands in one go would hold up the phone.
 */
export function useGrowingLimit(count: number): number {
  const [limit, setLimit] = useState(FIRST_BATCH);
  useEffect(() => {
    if (limit >= count) return undefined;
    const frame = requestAnimationFrame(() => setLimit(limit + BATCH));
    return () => cancelAnimationFrame(frame);
  }, [count, limit]);
  return limit;
}
