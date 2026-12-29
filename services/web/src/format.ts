const dateTime = new Intl.DateTimeFormat("es", { dateStyle: "medium", timeStyle: "short" });
const percent = new Intl.NumberFormat("es", { style: "percent", maximumFractionDigits: 1 });

export const formatDate = (iso: string): string => dateTime.format(new Date(iso));

export const formatRate = (rate: number | null): string =>
  rate === null ? "Sin datos" : percent.format(rate);

export function formatDuration(seconds: number | null): string {
  if (seconds === null) return "Sin datos";
  if (seconds < 60) return `${Math.round(seconds)} s`;
  const minutes = Math.round(seconds / 60);
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  const parts = [
    [days, "d"],
    [hours, "h"],
    [minutes % 60, "min"],
  ] as const;
  return parts
    .filter(([value]) => value > 0)
    .slice(0, 2)
    .map(([value, unit]) => `${value} ${unit}`)
    .join(" ");
}
