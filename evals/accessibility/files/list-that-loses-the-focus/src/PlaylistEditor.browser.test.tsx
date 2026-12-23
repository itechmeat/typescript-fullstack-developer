import { useState } from "react";
import { expect, test } from "vitest";
import { render } from "vitest-browser-react";

import { PlaylistEditor, type Track } from "./PlaylistEditor.tsx";

const start: readonly Track[] = [
  { id: "1", title: "Intro" },
  { id: "2", title: "Bridge" },
  { id: "3", title: "Outro" },
];

function Page() {
  const [tracks, setTracks] = useState(start);
  return <PlaylistEditor name="Road trip" tracks={tracks} onChange={setTracks} />;
}

test("deletes a track", async () => {
  const screen = await render(<Page />);
  await screen.getByRole("button", { name: "Delete" }).first().click();
  await expect.element(screen.getByText("Intro")).not.toBeInTheDocument();
});
