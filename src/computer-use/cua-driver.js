"use strict";

const path = require("node:path");
const { pathToFileURL } = require("node:url");

function loadEmbeddedSdk() {
  if (!__dirname.includes("app.asar")) return import("@trycua/cua-driver");
  const file = path.join(process.resourcesPath, "app.asar.unpacked", "node_modules", "@trycua", "cua-driver", "dist", "index.js");
  return import(pathToFileURL(file).href);
}

async function listInstalledApps(signal) {
  const { CuaDriver } = await loadEmbeddedSdk();
  signal?.throwIfAborted();
  const driver = CuaDriver.create({ embedded: true, claudeCodeCompatibility: false });
  try {
    const { apps } = await driver.listApps({}, { signal });
    return apps.filter((app) => app.bundleId && app.name).map(({ bundleId, name }) => ({ bundleId, name }));
  } finally {
    try { await driver.shutdown(); } finally { driver.uniffiDestroy(); }
  }
}

module.exports = { listInstalledApps };
