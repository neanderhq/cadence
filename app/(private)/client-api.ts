"use client";

import { boardReturn } from "../../lib/board-return";

export async function apiRequest<T>(
  path: string,
  { retryBoardBusy = false, ...options }: RequestInit & { retryBoardBusy?: boolean } = {},
): Promise<T> {
  const request = () => fetch(path, {
    ...options,
    credentials: "same-origin",
    cache: "no-store",
    headers: options.body ? { "content-type": "application/json", ...options.headers } : options.headers,
  });
  let response: Response;
  try {
    response = await request();
    // The board transaction exited at lock acquisition, so resending this edit is safe.
    if (retryBoardBusy && response.status === 503 && response.headers.get("X-Cadence-Board-Busy") === "1") {
      await response.text();
      await new Promise(resolve => setTimeout(resolve, 1000));
      response = await request();
    }
  } catch {
    throw new Error("Couldn’t reach the server. Check your connection and try again.");
  }

  if (response.status === 401) {
    const target = boardReturn(window.location.pathname + window.location.search);
    window.location.assign("/login?expired=1" + (target === "/" ? "" : "&returnTo=" + encodeURIComponent(target)));
    throw new Error("Your session expired. Please sign in again.");
  }

  if (response.status === 204) return undefined as T;
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }
  if (!response.ok) {
    const message = payload && typeof payload === "object" && "error" in payload && typeof payload.error === "string"
      ? payload.error
      : "We couldn’t save that change. Please try again.";
    throw new Error(message);
  }
  return payload as T;
}
