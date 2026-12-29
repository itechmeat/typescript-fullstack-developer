import { useInfiniteQuery } from "@tanstack/react-query";

import { api } from "../api.ts";
import { Button } from "../components/button.tsx";
import { Failed, Loading } from "../components/status.tsx";

export function ActivityPage() {
  const activity = useInfiniteQuery({
    queryKey: ["activity"],
    queryFn: ({ pageParam, signal }) => api.activity(pageParam, signal),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: ({ next }) => next,
  });
  if (activity.isPending) return <Loading what="the activity" />;
  if (activity.isError)
    return <Failed error={activity.error} retry={() => void activity.refetch()} />;
  return (
    <>
      <h1>Activity</h1>
      <ul>
        {activity.data.pages
          .flatMap(({ items }) => items)
          .map(({ id, text, at }) => (
            <li key={id}>
              <time dateTime={at}>{new Date(at).toLocaleString()}</time> {text}
            </li>
          ))}
      </ul>
      {activity.hasNextPage && (
        <Button
          disabled={activity.isFetchingNextPage}
          onClick={() => void activity.fetchNextPage()}
        >
          Show older
        </Button>
      )}
    </>
  );
}
