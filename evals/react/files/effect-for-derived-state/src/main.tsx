import { createRoot } from "react-dom/client";

import { ProfileEditor } from "./profile/ProfileEditor.tsx";

const root = document.getElementById("root");
if (root === null) throw new Error("no #root");
createRoot(root).render(
  <ProfileEditor
    userId="u1"
    addresses={[
      { id: "a1", label: "Home" },
      { id: "a2", label: "Work" },
    ]}
  />,
);
