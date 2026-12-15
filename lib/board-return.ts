// Only preserve Cadence board state, never arbitrary redirect destinations.
export function boardReturn(value: string | null) {
  if (!value) return "/";
  const [path, query] = value.split("?", 2);
  if (!/^\/boards\/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(path)) return "/";
  const source = new URLSearchParams(query);
  const result = new URLSearchParams();
  const card = source.get("card");
  if (card && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(card)) result.set("card", card);
  for (const key of ["view", "month", "page", "labels", "due", "labelPage"]) {
    const field = source.get(key);
    if (field && /^[a-z0-9,-]+$/i.test(field)) result.set(key, field);
  }
  return path + (result.size ? "?" + result : "");
}
