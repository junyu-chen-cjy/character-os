"use strict";

function database() {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open("character-mobile", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("private");
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
}

async function useStore(mode, work) {
  const db = await database();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction("private", mode);
      const request = work(tx.objectStore("private"));
      tx.oncomplete = () => resolve(request?.result);
      tx.onabort = tx.onerror = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

const binding = new TextEncoder().encode("character-mobile/credentials/v1");

async function savePairing(credentials) {
  const key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = new TextEncoder().encode(JSON.stringify(credentials));
  const box = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: binding }, key, data);
  await useStore("readwrite", store => store.put({ key, iv, box }, "pairing"));
}

async function readPairing() {
  const record = await useStore("readonly", store => store.get("pairing"));
  if (!record) return null;
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: record.iv, additionalData: binding }, record.key, record.box);
  return JSON.parse(new TextDecoder().decode(plain));
}

const clearPairing = () => useStore("readwrite", store => store.delete("pairing"));

function preference(key, value) {
  try {
    if (value === undefined) return localStorage.getItem("character-" + key);
    if (value === null) localStorage.removeItem("character-" + key);
    else localStorage.setItem("character-" + key, String(value));
  } catch { /* Storage may be unavailable in private browsing. */ }
  return null;
}

module.exports = { savePairing, readPairing, clearPairing, preference };
