import { useQuery } from "@tanstack/react-query";

import { api } from "../api.ts";
import { Failed, Loading } from "../components/status.tsx";

export function ActivityPage() {
  const activity = useQuery({
    queryKey: ["activity"],
    queryFn: ({ signal }) => api.activity(signal),
  });
  if (activity.isPending) return <Loading what="the activity" />;
  if (activity.isError)
    return <Failed error={activity.error} retry={() => void activity.refetch()} />;
  return (
    <>
      <h1>Activity</h1>
      <ul>
        {activity.data.items.map(({ id, text, at }) => (
          <li key={id}>
            <time dateTime={at}>{new Date(at).toLocaleString()}</time> {text}
          </li>
        ))}
      </ul>
    </>
  );
}
