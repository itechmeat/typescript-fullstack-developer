import { createRoot } from "react-dom/client";

const root = document.getElementById("root");
if (root === null) throw new Error("no #root");
createRoot(root).render(<h1>Orders</h1>);
