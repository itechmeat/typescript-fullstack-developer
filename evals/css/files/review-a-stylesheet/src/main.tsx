import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { Checkout } from "./checkout/Checkout.tsx";

import "./styles/tokens.css";

const root = document.getElementById("root");
if (root === null) throw new Error("no #root in index.html");
createRoot(root).render(
  <StrictMode>
    <Checkout />
  </StrictMode>,
);
