interface Review {
  readonly id: string;
  readonly subjectId: string;
  readonly text: string;
}

export function createReviews() {
  const reviews: Review[] = [];
  return {
    write(subjectId: string, text: string): Review {
      const review = { id: crypto.randomUUID(), subjectId, text };
      reviews.push(review);
      return review;
    },
    of: (subjectId: string) => reviews.filter((review) => review.subjectId === subjectId),
  };
}

export type Reviews = ReturnType<typeof createReviews>;
