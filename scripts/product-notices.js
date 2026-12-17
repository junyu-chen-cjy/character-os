"use strict";

// Collect license texts before Electron signing. Do not depend on the packager retaining npm docs.
const fs = require("node:fs");
const path = require("node:path");
const root = path.resolve(__dirname, "..");

function dependencyNotices() {
  const { packages } = require("../package-lock.json");
  const sections = [
    "Character OS | production dependency inventory (including optional platform packages)",
    "Versions and licenses from package-lock.json. See also NOTICE.md, THIRD_PARTY_QUOTA.md and src/computer-use/THIRD-PARTY-NOTICES*.md in app.asar.",
  ];
  for (const [dir, entry] of Object.entries(packages)) {
    if (!dir || entry.dev) continue;
    const name = dir.split("node_modules/").pop();
    const title = `${name}@${entry.version} — ${entry.license || "REVIEW REQUIRED"}`;
    const folder = path.join(root, dir);
    if (!fs.existsSync(folder)) {
      sections.push(title + " (not installed on build host)");
      continue;
    }
    const files = fs.readdirSync(folder, { withFileTypes:true })
      .filter(f => f.isFile() && /^(licen[cs]e|notice|copying)([.-]|$)/i.test(f.name))
      .map(f => f.name).sort();
    const texts = files.map(file => fs.readFileSync(path.join(folder, file), "utf8").trim());
    if (!texts.length && ["agent-base", "https-proxy-agent"].includes(name)) {
      const readme = fs.readFileSync(path.join(folder, "README.md"), "utf8");
      const start = readme.indexOf("(The MIT License)");
      if (start >= 0) texts.push(readme.slice(start).trim());
    }
    if (!texts.length) {
      if (/^@(trycua|ubjs)\//.test(name)) texts.push("See src/computer-use/THIRD-PARTY-NOTICES.md and LICENSE.cua.");
      else if (["isarray","multiplex","qrcode-generator","varint"].includes(name)) texts.push("See NOTICE.md.");
      else throw new Error("Missing dependency notice for " + title);
    }
    sections.push([title, ...texts].join("\n"));
  }
  return sections.join("\n\n") + "\n";
}
module.exports = { dependencyNotices };
