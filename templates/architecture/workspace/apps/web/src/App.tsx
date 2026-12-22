/**
 * Template: the composition of the front end. It puts features on a page.
 * With the topic routing this file goes and `src/routes/` takes its layer: a
 * route file imports the door of a feature and passes it values of the address.
 *
 * Reading: references/architecture/slices.md
 */
import { SubjectsPanel } from "./features/subjects/index.ts";

export function App() {
  return (
    <main>
      <h1>Workspace</h1>
      {/* SUBJECT: the features of this page */}
      <SubjectsPanel />
    </main>
  );
}
