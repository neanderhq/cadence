import { labelsPerPage } from "./board-filters";

export const cardLabelLimit = 50;

export type LabelPage<T> = { labels: T[]; hasNext: boolean };

export function labelPage<T>(rows: T[]): LabelPage<T> {
  return { labels: rows.slice(0, labelsPerPage), hasNext: rows.length > labelsPerPage };
}
