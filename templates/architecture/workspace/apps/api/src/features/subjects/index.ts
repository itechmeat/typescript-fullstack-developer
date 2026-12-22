/**
 * Template: the door of the slice, the only file that code outside the folder
 * imports. The composition root needs the first three names. Another slice
 * needs at most the type of the use cases, and only in its own adapters.
 *
 * Reading: references/architecture/slices.md
 */
export { createMemorySubjectStore } from "./adapters/memory-subject-store.ts";
export { subjectRoutes } from "./adapters/subject-routes.ts";
export { createSubjectUseCases, type SubjectUseCases } from "./application/subject-use-cases.ts";
