// The dashboard shows 24-hour times whatever the browser locale prefers. Date formatting calls that
// don't choose an hour cycle themselves get h23; dates without a time part are unaffected.
type Format = (locales?: Intl.LocalesArgument, options?: Intl.DateTimeFormatOptions) => string;
export function use24HourClock(target: Pick<Date, 'toLocaleString' | 'toLocaleTimeString'> = Date.prototype) {
  for (const method of ['toLocaleString', 'toLocaleTimeString'] as const) {
    const original = target[method] as Format;
    const formats = new Map<string, Intl.DateTimeFormat>();
    (target as Record<typeof method, Format>)[method] = function (this: Date, locales, options) {
      const chosen = options?.hour12 !== undefined || options?.hourCycle ? options : { ...options, hourCycle: 'h23' as const };
      // Each call builds a locale formatter, which is slow in long lists: keep one per locale and options.
      if (typeof Intl === 'undefined' || !(this instanceof Date) || Number.isNaN(this.getTime()) || target !== Date.prototype) return original.call(this, locales, chosen);
      const key = JSON.stringify([locales ?? null, chosen]);
      let format = formats.get(key);
      if (!format) {
        const fields = chosen && ['weekday', 'era', 'year', 'month', 'day', 'hour', 'minute', 'second', 'dateStyle', 'timeStyle', 'dayPeriod', 'fractionalSecondDigits'].some(field => field in chosen);
        const defaults: Intl.DateTimeFormatOptions = method === 'toLocaleTimeString' ? { hour: 'numeric', minute: 'numeric', second: 'numeric' } : { year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' };
        format = new Intl.DateTimeFormat(locales, fields ? chosen : { ...defaults, ...chosen });
        if (formats.size > 200) formats.clear();
        formats.set(key, format);
      }
      return format.format(this);
    };
  }
}
