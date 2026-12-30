import { useEffect, useState } from 'react';

/** Below this width (px) the left side closes and the column on the right covers the diagram. */
export const NARROW_PX = 1100;
const narrow = () => window.innerWidth < NARROW_PX;

export function useNarrow(): boolean {
  const [is, setIs] = useState(narrow);
  useEffect(() => {
    const on = () => setIs(narrow());
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);
  return is;
}
