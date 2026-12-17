import { setInterval, clearInterval } from 'node:timers';

export function rankingMetrics(write) {
  let inFlight = 0;
  const samples = new Map();
  function flush() {
    if (!samples.size) return;
    write({
      event: 'ranking_metrics',
      projection_in_flight: inFlight,
      series: [...samples.values()],
    });
    samples.clear();
  }
  const timer = setInterval(flush, 30_000).unref();
  return {
    observe(metric, labels, milliseconds = 0) {
      if (metric === 'projection_in_flight') {
        inFlight += labels.cambio === 'acquire' ? 1 : -1;
        return;
      }
      const name = JSON.stringify([metric, labels]);
      const series = samples.get(name) ?? {
        metric,
        labels,
        count: 0,
        total_ms: 0,
        max_ms: 0,
      };
      series.count++;
      series.total_ms += milliseconds;
      series.max_ms = Math.max(series.max_ms, milliseconds);
      samples.set(name, series);
    },
    stop() {
      clearInterval(timer);
      flush();
    },
  };
}
