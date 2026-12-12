"use strict";

const fs = require("node:fs/promises");
const path = require("node:path");
const { createHash } = require("node:crypto");
const esbuild = require("esbuild");
const { relayUrl } = require("../src/network/character/protocol");

async function main() {
  const root = path.resolve(__dirname, "..");
  const source = path.join(root, "mobile");
  const out = path.resolve(process.argv[2] || path.join(root, "dist", "character-mobile"));
  const relay = relayUrl(process.env.CHARACTER_MOBILE_RELAY || "https://relay.junyuchen.ai");
  const [jsBuild, cssBuild] = await Promise.all([
    esbuild.build({
      absWorkingDir: root, entryPoints: ["mobile/app.js"], bundle: true, platform: "browser",
      format: "iife", target: ["safari17", "chrome120"], minify: true, write: false,
      define: { __RELAY__: JSON.stringify(relay) },
    }),
    esbuild.build({
      absWorkingDir: root, entryPoints: ["mobile/style.css"], bundle: true,
      target: ["safari17", "chrome120"], minify: true, write: false,
    }),
  ]);
  const digest = body => createHash("sha256").update(body).digest("hex").slice(0, 16);
  const script = jsBuild.outputFiles[0].contents;
  const sheet = cssBuild.outputFiles[0].contents;
  const js = "app-" + digest(script) + ".js";
  const css = "style-" + digest(sheet) + ".css";
  const assets = ["/", "/" + js, "/" + css, "/manifest.webmanifest", "/icon-192.png", "/icon-512.png"];
  const copy = await Promise.all(assets.slice(3).map(name => fs.readFile(path.join(source, name.slice(1)))));
  const html = (await fs.readFile(path.join(source, "index.html"), "utf8")).replace("__SCRIPT__", "/" + js).replace("__STYLE__", "/" + css);
  const worker = await fs.readFile(path.join(source, "sw.js"), "utf8");
  const version = digest(Buffer.concat([Buffer.from(html + worker), ...copy]));
  await fs.mkdir(out, { recursive: true });
  await Promise.all([
    fs.writeFile(path.join(out, js), script), fs.writeFile(path.join(out, css), sheet),
    fs.writeFile(path.join(out, "index.html"), html),
    fs.writeFile(path.join(out, "sw.js"), worker.replace(/^\/\* global .* \*\/\n/, "")
      .replace("__CACHE__", JSON.stringify("character-shell-" + version)).replace("__ASSETS__", JSON.stringify(assets))),
    ...assets.slice(3).map((name, index) => fs.writeFile(path.join(out, name.slice(1)), copy[index])),
  ]);
  console.log(out);
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
