import { Hono } from "hono";

import { createReviews, reviewRoutes } from "./features/reviews/index.ts";
import { createSubjects, subjectRoutes } from "./features/subjects/index.ts";

export function compose() {
  const subjects = createSubjects();
  const reviews = createReviews();
  subjects.add("s1", "Algebra");
  subjects.add("s2", "Botany");
  return new Hono()
    .route("/subjects", subjectRoutes(subjects))
    .route("/reviews", reviewRoutes(reviews));
}
