import { elapsed } from "@shop/ui";

interface Entry {
  readonly id: string;
  readonly text: string;
  readonly at: string;
}

export function ActivityFeed({
  entries,
  now,
}: {
  readonly entries: readonly Entry[];
  readonly now: Date;
}) {
  return (
    <ul>
      {entries.map((entry) => (
        <li key={entry.id}>
          {entry.text}, {elapsed(new Date(entry.at), now)}
        </li>
      ))}
    </ul>
  );
}
