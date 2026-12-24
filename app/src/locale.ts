/** The day that weeks start with where the user lives, 0 for Sunday. */
export function firstDayOfWeek(): number {
  const locale = new Intl.Locale(navigator.language) as Intl.Locale & { getWeekInfo?: () => { firstDay: number }; weekInfo?: { firstDay: number } };
  return (locale.getWeekInfo?.() ?? locale.weekInfo ?? { firstDay: 7 }).firstDay % 7;
}

/** Whether "5/1" is in January there, and not in May. */
export function isDayFirst(): boolean {
  const order = new Intl.DateTimeFormat(navigator.language).formatToParts().map((p) => p.type);
  return order.indexOf('day') < order.indexOf('month');
}
