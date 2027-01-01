export function busiestWindow<Event extends { at: Date }>(
  events: readonly Event[],
  around: Date,
  windowMs: number,
  measure: (events: readonly Event[]) => number
): Event[] {
  const moment = around.getTime();
  const ends = [...new Set([moment, ...events.map(event => event.at.getTime()).filter(at => at > moment && at < moment + windowMs)])];
  return ends
    .map(end => events.filter(event => event.at.getTime() <= end && event.at.getTime() > end - windowMs))
    .reduce((busiest, candidate) => measure(candidate) > measure(busiest) ? candidate : busiest);
}
