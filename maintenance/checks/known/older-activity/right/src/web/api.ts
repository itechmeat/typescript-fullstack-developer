import type { Activity, Billing, Project } from "../shared/types.ts";

export class RequestError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

async function send(path: string, init?: RequestInit): Promise<Response> {
  const response = await fetch(`/api${path}`, {
    ...init,
    headers: init?.body === undefined ? undefined : { "content-type": "application/json" },
  });
  if (!response.ok)
    throw new RequestError(response.status, `The server answered ${response.status}`);
  return response;
}

const read = async <T>(path: string, signal: AbortSignal): Promise<T> =>
  (await send(path, { signal })).json();

export const api = {
  projects: (signal: AbortSignal) => read<{ items: Project[] }>("/projects", signal),
  activity: (cursor: string | undefined, signal: AbortSignal) =>
    read<{ items: Activity[]; next: string | null }>(
      cursor === undefined ? "/activity" : `/activity?cursor=${encodeURIComponent(cursor)}`,
      signal,
    ),
  billing: (signal: AbortSignal) => read<Billing>("/billing", signal),
  createProject: (name: string) =>
    send("/projects", { method: "POST", body: JSON.stringify({ name }) }),
  deleteProject: (id: string) => send(`/projects/${id}`, { method: "DELETE" }),
  starProject: (id: string, starred: boolean) =>
    send(`/projects/${id}/star`, { method: "PUT", body: JSON.stringify({ starred }) }),
};
