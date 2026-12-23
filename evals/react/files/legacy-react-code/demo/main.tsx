// @ts-nocheck
import ReactDOM from "react-dom";

import { Input } from "../src/Input.tsx";
import { ThemeProvider } from "../src/ThemeProvider.tsx";

ReactDOM.render(
  <ThemeProvider theme="dark">
    <Input label="Name" />
  </ThemeProvider>,
  document.getElementById("root"),
);
