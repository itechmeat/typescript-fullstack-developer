/**
 * Template: the one place that sets how server data is cached and retried.
 *
 * Defaults of TanStack Query 5 that this file changes, and why:
 * 1. `staleTime` is 0 by default: every mount, window focus and reconnect
 *    refetches. 30 seconds removes the burst of identical requests when
 *    several components mount with the same key, and keeps data fresh enough
 *    for most screens. Set it per query where data changes faster or slower.
 * 2. `retry` is 3 by default for every error. A 4xx answer or a body that
 *    fails its schema will fail again; retrying only delays the error by
 *    seconds. Retry once, and only network failures and 5xx answers.
 *
 * Tests use `createTestQueryClient`: no retries (an expected failure shows
 * at once) and a fresh cache per test (no state leaks between tests).
 *
 * SUBJECT: the numbers. Reading: references/react/data-fetching.md
 * Checked against @tanstack/react-query 5.108.10.
 */

import { QueryClient } from "@tanstack/react-query";

import { HttpError } from "./fetch-json.ts";

// SUBJECT -------------------------------------------------------------------

const STALE_TIME_MS = 30_000;
const MAX_RETRIES = 1;

// ----------------------------------------------------------------------------

export function isRetryable(error: unknown): boolean {
  if (error instanceof HttpError) return error.status >= 500;
  // A failed fetch (DNS, CORS, a lost connection) rejects with a TypeError. While the
  // browser reports offline, TanStack Query pauses: nothing fails until it is online again.
  return error instanceof TypeError;
}

export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: STALE_TIME_MS,
        retry: (failureCount, error) => failureCount < MAX_RETRIES && isRetryable(error),
      },
    },
  });
}

export function createTestQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false, staleTime: 0 },
      mutations: { retry: false },
    },
  });
}
