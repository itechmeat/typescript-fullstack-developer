import { limitFor, loadSettings } from "./settings.ts";

const settings = loadSettings();
console.log(`theme ${settings.theme}, ${limitFor(settings, "free").toFixed(0)} uploads a day`);
