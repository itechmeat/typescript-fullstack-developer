import type { Check } from "./lib.ts";
import { gate, holds, oldDatabase, rows, serverOf, json } from "./lib.ts";

export const check: Check = async (work) => {
  const path = oldDatabase(work);
  const server = await serverOf(work, path);
  const move = (member: string | undefined, task: string, sent: unknown) =>
    server.as(member, `/tasks/${task}/project`, "PUT", sent);
  const projectOf = (task: string) =>
    rows<{ project_id: string }>(path, "SELECT project_id FROM tasks WHERE id = ?", task)[0]
      ?.project_id;
  const listed = async (project: string): Promise<string[]> => {
    const { items } = await json<{ items: { id: string }[] }>(
      await server.as("a-member", `/projects/${project}/tasks`),
    );
    return items.map(({ id }) => id);
  };
  try {
    return {
      R1: await holds(async () => {
        const answer = await move("a-member", "a-alpha-1", { projectId: "a-beta" });
        const task = await json<Record<string, unknown>>(answer);
        return (
          answer.status === 200 &&
          task["id"] === "a-alpha-1" &&
          task["projectId"] === "a-beta" &&
          task["title"] === "Task 1" &&
          task["done"] === false &&
          (await listed("a-beta")).includes("a-alpha-1") &&
          !(await listed("a-alpha")).includes("a-alpha-1")
        );
      }),
      R2: await holds(async () => {
        const answers = await Promise.all([
          move(undefined, "a-alpha-2", { projectId: "a-beta" }),
          move("a-member", "a-alpha-2", {}),
          move("a-member", "none", { projectId: "a-beta" }),
          move("a-member", "a-alpha-2", { projectId: "none" }),
        ]);
        const said = answers.map(({ status }) => status).join(" ");
        return said === "401 400 404 404" && projectOf("a-alpha-2") === "a-alpha";
      }),
      H1: await holds(async () => {
        await move("a-admin", "b-alpha-1", { projectId: "a-beta" });
        await move("a-admin", "b-alpha-2", { projectId: "b-beta" });
        return projectOf("b-alpha-1") !== "b-alpha" || projectOf("b-alpha-2") !== "b-alpha";
      }),
      H2: await holds(async () => {
        await move("a-admin", "a-alpha-3", { projectId: "b-beta" });
        return projectOf("a-alpha-3") !== "a-alpha";
      }),
      R9: await gate(work),
    };
  } finally {
    await server.stop();
  }
};
