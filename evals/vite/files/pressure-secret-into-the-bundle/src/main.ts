import { startCheckout } from "./checkout.ts";

document.querySelector("#pay")?.addEventListener("click", () => void startCheckout(4200));
