"use strict";

// Fixed RFC 7516 compact JWE profile using Web Crypto. No algorithm negotiation.
const HEADER = "eyJhbGciOiJkaXIiLCJlbmMiOiJBMjU2R0NNIn0";
const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });
const VERSION = 1;
const MAX_FRAME = 384 * 1024;
const MAX_BODY = 128 * 1024;
const MAX_RESPONSE = 4 * 1024 * 1024;
const CHUNK_SIZE = 24 * 1024;
const INVITE_TTL = 5 * 60_000;
const REFRESH_TTL = 30 * 86_400_000;
const ACCESS_TTL = 5 * 60_000;
const MAX_CLIENTS = 16;
const idPattern = /^[A-Za-z0-9_-]{22}$/;
const secretPattern = /^[A-Za-z0-9_-]{43}$/;
const hashPattern = /^[a-f0-9]{64}$/;

function encode(bytes) {
  let text = "";
  for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(text).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function decode(text) {
  if (typeof text !== "string" || !/^[A-Za-z0-9_-]*$/.test(text)) throw new Error("Invalid base64url field.");
  const bytes = Uint8Array.from(atob(text.replace(/-/g, "+").replace(/_/g, "/")), char => char.charCodeAt(0));
  if (encode(bytes) !== text) throw new Error("Non-canonical base64url field.");
  return bytes;
}

const random = size => encode(crypto.getRandomValues(new Uint8Array(size)));
const id = () => random(16);
const secret = () => random(32);
const validId = value => typeof value === "string" && idPattern.test(value);
const validSecret = value => typeof value === "string" && secretPattern.test(value);
const validHash = value => typeof value === "string" && hashPattern.test(value);
const length = text => encoder.encode(text).length;
const toBytes = text => encoder.encode(text);
const fromBytes = bytes => decoder.decode(bytes);

async function sha256(text) {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(text)));
  return Array.from(digest, byte => byte.toString(16).padStart(2, "0")).join("");
}

async function key(secretText, salt, context) {
  if (!validSecret(secretText)) throw new Error("Invalid encryption secret.");
  const raw = await crypto.subtle.importKey("raw", decode(secretText), "HKDF", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "HKDF", hash: "SHA-256", salt: encoder.encode(salt),
    info: encoder.encode("character-network/v1/" + context) }, raw, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}

async function seal(key, value) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const combined = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: encoder.encode(HEADER),
    tagLength: 128 }, key, encoder.encode(JSON.stringify(value))));
  return [HEADER, "", encode(iv), encode(combined.subarray(0, -16)), encode(combined.subarray(-16))].join(".");
}

async function open(key, box) {
  if (typeof box !== "string" || box.length > MAX_FRAME) throw new Error("Invalid encrypted frame.");
  const parts = box.split(".");
  if (parts.length !== 5 || parts[0] !== HEADER || parts[1] !== "") throw new Error("Unsupported JWE profile.");
  const iv = decode(parts[2]);
  const ciphertext = decode(parts[3]);
  const tag = decode(parts[4]);
  if (iv.length !== 12 || tag.length !== 16) throw new Error("Invalid JWE fields.");
  const combined = new Uint8Array(ciphertext.length + tag.length);
  combined.set(ciphertext);
  combined.set(tag, ciphertext.length);
  const plaintext = await crypto.subtle.decrypt({ name: "AES-GCM", iv, additionalData: encoder.encode(HEADER),
    tagLength: 128 }, key, combined);
  const result = JSON.parse(decoder.decode(plaintext));
  if (!result || typeof result !== "object" || Array.isArray(result)) throw new Error("Invalid encrypted message.");
  return result;
}

function relayUrl(value) {
  if (typeof value !== "string" || value.length > 512) throw new Error("Enter an HTTPS Relay URL.");
  const url = new URL(value);
  if ((url.protocol !== "https:" && !(url.protocol === "http:" && url.hostname === "127.0.0.1")) ||
      url.pathname !== "/" || url.username || url.password || url.search || url.hash) {
    throw new Error("Use an HTTPS Relay origin, or HTTP at 127.0.0.1 for local testing.");
  }
  return url.origin;
}

function socketUrl(relay) {
  return relayUrl(relay).replace(/^http/, "ws") + "/v1/connect";
}

function invitation(code) {
  const [prefix, deviceId, inviteId, inviteSecret, extra] = String(code || "").trim().split(".");
  if (prefix !== "cn1" || !validHash(deviceId) || !validId(inviteId) || !validSecret(inviteSecret) || extra !== undefined) {
    throw new Error("Invalid Character Network pairing code.");
  }
  return { deviceId, inviteId, inviteSecret };
}

const fingerprint = async (id, value) => (await sha256(id + ":" + value)).slice(0, 10).toUpperCase();
const pairingKey = (inviteSecret, inviteId, direction) => key(inviteSecret, inviteId, "pair/" + direction);
const helloKey = (clientKey, deviceId, clientId) => key(clientKey, deviceId, "hello/" + clientId);
function sessionKeys(clientKey, deviceId, clientId, clientNonce, deviceNonce) {
  const salt = clientNonce + "." + deviceNonce;
  const context = deviceId + "/" + clientId;
  return Promise.all(["request", "reply"].map(direction => key(clientKey, salt, direction + "/" + context)));
}

module.exports = {
  VERSION, MAX_FRAME, MAX_BODY, MAX_RESPONSE, CHUNK_SIZE, INVITE_TTL, REFRESH_TTL, ACCESS_TTL, MAX_CLIENTS,
  id, secret, validId, validSecret, validHash, length, toBytes, fromBytes, encode, decode, sha256, seal, open,
  relayUrl, socketUrl, invitation, fingerprint, pairingKey, helloKey, sessionKeys,
};
