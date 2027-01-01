// MIT, Apache-2.0 and the Open Font License require their notices in every copy of the built site.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const notices = read("public/third-party-licenses.txt");
const [list] = notices.split("=".repeat(80));
const listed = new Set(list.split(/[\s,]+/));

// Reach the browser without being a direct dependency, see docs/third-party.md.
const indirect = [
  "@tensorflow/tfjs-backend-cpu", "@vitejs/plugin-rsc", "long", "react-server-dom-webpack", "rolldown", "scheduler",
  "tailwindcss", "vinext", "vite",
];
for (const name of [...Object.keys(JSON.parse(read("package.json")).dependencies), ...indirect]) {
  assert.ok(listed.has(name), `public/third-party-licenses.txt must list ${name}`);
}

const fontImport = read("app/layout.tsx").match(/import \{([^}]+)\} from ['"]next\/font\/google['"]/);
assert.ok(fontImport, "app/layout.tsx must import its fonts from next/font/google");
const listedFonts = list.split("SIL Open Font License 1.1")[1]?.split("Copyright")[0].split(/[\n,]/).map((font) => font.trim());
for (const font of fontImport[1].split(",").map((name) => name.trim().replaceAll("_", " ")).filter(Boolean)) {
  assert.ok(listedFonts?.includes(font), `public/third-party-licenses.txt must list the font ${font}`);
}

for (const text of ["Permission is hereby granted, free of charge", "TERMS AND CONDITIONS FOR USE, REPRODUCTION, AND DISTRIBUTION", "PERMISSION AND CONDITIONS"]) {
  assert.ok(notices.includes(text), `public/third-party-licenses.txt must contain the licence text with "${text}"`);
}

console.log("third-party licences smoke passed");
