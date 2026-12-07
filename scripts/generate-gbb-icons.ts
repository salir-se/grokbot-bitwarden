import { join, resolve } from "node:path";

const directory = resolve(import.meta.dir, "../packages/mcp-plugin/assets/brand");
const mark = (await Bun.file(join(directory, "gbb.svg")).text()).trim();
const inner = mark.slice(mark.indexOf("</title>") + 8, mark.lastIndexOf("</svg>"));
// The app treatment joins the rim and reverses the shield against its blue tile.
const appMark = inner
  .replace('<path fill="#ffffff"', '<path fill="#2563ff"')
  .replace('stroke="#2563ff"', 'stroke="#ffffff"')
  .replace("v73h-22", "v81h-22")
  .replace("v58H24", "v66H24")
  .replace('id="shield-upper" fill="#0f2140"', 'id="shield-upper" fill="#ffffff"')
  .replace('id="shield-lower" fill="#2563ff"', 'id="shield-lower" fill="#ffffff"');
const app = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256" data-brand="gbb" role="img" aria-labelledby="title"><title id="title">Grok Bot Bitwarden</title><rect width="256" height="256" rx="54" fill="#2563ff"/><g transform="translate(23 17) scale(.82)">${appMark}</g></svg>`;
await Bun.write(join(directory, "gbb-app.svg"), app + "\n");

const png: Record<string, string> = {};
for (const size of [16, 32, 48, 128, 192, 512]) {
  const converted = Bun.spawnSync(
    [
      "convert",
      "-background",
      "none",
      "-density",
      "384",
      join(directory, "gbb-app.svg"),
      "-resize",
      `${size}x${size}`,
      "-strip",
      "png32:-",
    ],
    { stdout: "pipe", stderr: "pipe" },
  );
  if (converted.exitCode !== 0)
    throw new Error("GBB icon rasterization failed (ImageMagick required)");
  const bytes = Buffer.from(converted.stdout);
  if (bytes.readUInt32BE(16) !== size || bytes.readUInt32BE(20) !== size)
    throw new Error("GBB icon dimensions differ from requested size");
  png[size] = bytes.toString("base64");
}
await Bun.write(
  join(directory, "gbb-icons.json"),
  JSON.stringify({ mark, app, png }, null, 2) + "\n",
);
