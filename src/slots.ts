const DAY = 86_400_000;
const formats = new Map<string, Intl.DateTimeFormat>();

/** The local time in that zone, written as if it were UTC, so it can be compared and counted with. */
function local(at: number, timeZone: string): number {
  let format = formats.get(timeZone);
  if (!format) formats.set(timeZone, format = new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', hourCycle: 'h23' }));
  const p = Object.fromEntries(format.formatToParts(at).map(x => [x.type, Number(x.value)]));
  return Date.UTC(p.year!, p.month! - 1, p.day!, p.hour!, p.minute!);
}

/** Undefined if the clocks skip that time on that day. */
function toInstant(wanted: number, timeZone: string): number | undefined {
  const first = wanted - (local(wanted, timeZone) - wanted);
  const second = wanted - (local(first, timeZone) - first);
  return [first, second].find(t => local(t, timeZone) === wanted);
}

/** The publishing times after `at`, in order, for one year. */
export function* slotsAfter(at: number, timeZone: string, times: string[]): Generator<number> {
  const today = Math.floor(local(at, timeZone) / DAY) * DAY;
  for (let day = 0; day < 366; day++) {
    for (const time of [...times].sort()) {
      const slot = toInstant(today + day * DAY + Date.parse(`1970-01-01T${time}Z`), timeZone);
      if (slot !== undefined && slot > at) yield slot;
    }
  }
}

export const show = (at: number, timeZone: string): string =>
  new Intl.DateTimeFormat('en-GB', { timeZone, weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(at);
