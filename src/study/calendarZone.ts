import { createContext, useContext, useMemo } from 'react';
import { localClock, validZone } from './intervals';
import { getDeviceTimeZone } from '../utils/timezones';

// E supplies the persisted per-workspace preference when mounting the shell.
// Without a provider all legacy consumers share the device's civil time.
export const CalendarZoneContext = createContext<
  { zone: string; setZone: (zone: string) => void } | undefined
>(undefined);
export function useCalendarZone() {
  const preference = useContext(CalendarZoneContext);
  const zone = useMemo(
    () => (preference && validZone(preference.zone) ? preference.zone : getDeviceTimeZone()),
    [preference?.zone],
  );
  const clock = useMemo(() => localClock(zone), [zone]);
  return { zone, clock, setZone: preference?.setZone };
}
