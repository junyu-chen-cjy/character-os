"use strict";

const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");

const { createChatService } = require("../src/chat-service");
const { readSettingsModelsBundle } = require("../src/settings-models-bundle");
const { ELECTRON_MOCK_KEYCHAIN_FLAG } = require("./helpers/electron-mock-keychain");

const ROOT = path.resolve(__dirname, "..");

function makeIsolatedUserData(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "character-settings-models-test-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function collectSourceFiles(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) collectSourceFiles(full, out);
    else if (/\.(?:js|cjs|mjs)$/.test(entry.name)) out.push(full);
  }
  return out;
}

test("readSettingsModelsBundle reads models via coreModels() and activeProfile() with real-structured non-empty chat history and zero safeStorage calls", (t) => {
  const userData = makeIsolatedUserData(t);
  const chatDir = path.join(userData, "chat");
  fs.mkdirSync(chatDir, { recursive: true });

  const defaultProfileId = "11111111-1111-4111-8111-111111111111";
  const sessionProfileId = "22222222-2222-4222-8222-222222222222";
  fs.writeFileSync(path.join(chatDir, "model.json"), JSON.stringify({
    version: 2,
    selectedId: defaultProfileId,
    defaultId: defaultProfileId,
    profiles: [
      {
        id: defaultProfileId,
        name: "Synthetic Primary",
        baseUrl: "https://api.deepseek.com/v1",
        model: "deepseek-chat",
        systemPrompt: "",
        encryptedKey: Buffer.from("synthetic-ciphertext-primary").toString("base64"),
        effort: "",
      },
      {
        id: sessionProfileId,
        name: "Synthetic Secondary",
        baseUrl: "https://api.deepseek.com/v1",
        model: "deepseek-reasoner",
        systemPrompt: "Be concise.",
        encryptedKey: Buffer.from("synthetic-ciphertext-secondary").toString("base64"),
        effort: "medium",
      },
    ],
  }, null, 2));

  // Real-structured v1 chat history containing user & assistant turns, tool steps,
  // and a session-specific modelSelection (isolated synthetic data only).
  fs.writeFileSync(path.join(chatDir, "history.json"), JSON.stringify({
    version: 1,
    selectedId: "sess-active",
    sessions: [
      {
        id: "sess-active",
        title: "Isolated regression thread",
        createdAt: 1766000000000,
        updatedAt: 1766000005000,
        modelSelection: { id: sessionProfileId, effort: "medium" },
        messages: [
          {
            id: "msg-user-1",
            role: "user",
            text: "Summarize build health.",
            createdAt: 1766000001000,
          },
          {
            id: "msg-assistant-1",
            role: "assistant",
            text: "All isolated checks passed.",
            createdAt: 1766000004000,
            status: "done",
            steps: [
              { id: "step-1", tool: "text_digest", status: "done" },
            ],
          },
        ],
      },
      {
        id: "sess-older",
        title: "Archived context",
        createdAt: 1765990000000,
        updatedAt: 1765990009000,
        archived: true,
        messages: [
          { id: "msg-user-0", role: "user", text: "Hello", createdAt: 1765990001000 },
          { id: "msg-assistant-0", role: "assistant", text: "Hi there.", createdAt: 1765990002000, status: "done" },
        ],
      },
    ],
  }, null, 2));

  let safeStorageCalls = 0;
  const throwingSafeStorage = {
    isEncryptionAvailable() {
      safeStorageCalls += 1;
      throw new Error("safeStorage.isEncryptionAvailable must not be called when reading settings models");
    },
    encryptString() {
      safeStorageCalls += 1;
      throw new Error("safeStorage.encryptString must not be called when reading settings models");
    },
    decryptString() {
      safeStorageCalls += 1;
      throw new Error("safeStorage.decryptString must not be called when reading settings models");
    },
  };

  const chatService = createChatService({
    app: { getPath: () => userData },
    safeStorage: throwingSafeStorage,
    getLang: () => "zh",
  });

  // Prove the old buildCompanionSnapshot({}) call would fail on this non-empty assistant history.
  assert.throws(() => chatService.buildCompanionSnapshot({}), TypeError);

  const bundle = readSettingsModelsBundle({ chatService, safeStorage: throwingSafeStorage });
  assert.equal(safeStorageCalls, 0);
  assert.equal(bundle.keyStorageAvailable, true);
  assert.equal(bundle.defaultId, defaultProfileId);
  assert.equal(bundle.selectedId, sessionProfileId);
  assert.equal(bundle.list.length, 2);
  assert.deepEqual(bundle.list.map((m) => m.id), [defaultProfileId, sessionProfileId]);
  assert.equal(bundle.list.every((m) => m.hasKey === true), true);
  for (const model of bundle.list) {
    assert.equal("encryptedKey" in model, false, "settings models bundle must never expose encryptedKey");
  }
});

test("readSettingsModelsBundle falls back safely when no models are saved or session has no override", (t) => {
  const userData = makeIsolatedUserData(t);
  const chatService = createChatService({
    app: { getPath: () => userData },
    safeStorage: { isEncryptionAvailable: () => { throw new Error("must not call"); } },
    getLang: () => "en",
  });

  const empty = readSettingsModelsBundle({
    chatService,
    safeStorage: { isEncryptionAvailable: () => { throw new Error("must not call"); } },
  });
  assert.deepEqual(empty, {
    list: [],
    defaultId: null,
    selectedId: null,
    keyStorageAvailable: true,
  });

  const missingStorage = readSettingsModelsBundle({ chatService: null, safeStorage: null });
  assert.deepEqual(missingStorage, {
    list: [],
    defaultId: null,
    selectedId: null,
    keyStorageAvailable: false,
  });
});

test("mock keychain switch never leaks into production source directories", () => {
  const prodDirs = ["src", "hooks", "agents", "extensions"]
    .map((rel) => path.join(ROOT, rel))
    .filter((dir) => fs.existsSync(dir));
  const violations = [];
  for (const dir of prodDirs) {
    for (const file of collectSourceFiles(dir)) {
      const text = fs.readFileSync(file, "utf8");
      if (/use-mock-keychain|electron-mock-keychain/i.test(text)) {
        violations.push(path.relative(ROOT, file));
      }
    }
  }
  assert.deepEqual(violations, [], `Production files must never enable mock keychain: ${violations.join(", ")}`);
});

test("all isolated Electron test entrypoints and spawners enable mock keychain", () => {
  const entryScripts = [
    "scripts/verify-product-electron.cjs",
    "scripts/verify-workbench-electron.cjs",
    "scripts/verify-planner-electron.cjs",
    "scripts/verify-role-library.cjs",
    "scripts/export-agent-icons.js",
    "test/dev/chat-studio/model-capabilities.cjs",
  ];
  for (const rel of entryScripts) {
    const text = fs.readFileSync(path.join(ROOT, rel), "utf8");
    assert.match(
      text,
      /enableTestMockKeychain|use-mock-keychain/,
      `${rel} must enable test-only mock keychain isolation`,
    );
  }

  const testSpawners = fs.readdirSync(path.join(ROOT, "test"))
    .filter((name) => name.endsWith("-electron.test.js"))
    .map((name) => path.join("test", name));
  assert.ok(testSpawners.length >= 15, "expected Electron test spawners in test/");
  for (const rel of testSpawners) {
    const text = fs.readFileSync(path.join(ROOT, rel), "utf8");
    assert.match(
      text,
      /ELECTRON_MOCK_KEYCHAIN_FLAG|use-mock-keychain/,
      `${rel} must pass ${ELECTRON_MOCK_KEYCHAIN_FLAG} when spawning Electron`,
    );
  }
});

test("isolated Electron with empty throwaway HOME and mock keychain runs safeStorage without touching Keychains", { timeout: 25_000 }, (t) => {
  let electronBin = null;
  try {
    const resolved = require("electron");
    if (typeof resolved === "string" && resolved) electronBin = resolved;
  } catch {}
  if (!electronBin) {
    t.skip("Electron binary not installed");
    return;
  }

  const root = fs.mkdtempSync(path.join(os.tmpdir(), "character-mock-keychain-e2e-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const home = path.join(root, "home");
  const profile = path.join(root, "profile");
  fs.mkdirSync(home, { recursive: true });
  fs.mkdirSync(profile, { recursive: true });

  const probe = path.join(root, "probe.cjs");
  fs.writeFileSync(probe, `
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { app, safeStorage } = require("electron");
const { enableTestMockKeychain } = require(${JSON.stringify(path.join(ROOT, "test", "helpers", "electron-mock-keychain.js"))});
const { createChatService } = require(${JSON.stringify(path.join(ROOT, "src", "chat-service.js"))});
const { readSettingsModelsBundle } = require(${JSON.stringify(path.join(ROOT, "src", "settings-models-bundle.js"))});

const home = ${JSON.stringify(home)};
const profile = ${JSON.stringify(profile)};
enableTestMockKeychain(app);
app.setPath("home", home);
app.setPath("userData", profile);

app.whenReady().then(() => {
  try {
    const avail = safeStorage.isEncryptionAvailable();
    const chatService = createChatService({ app, safeStorage, getLang: () => "zh" });
    chatService.saveModel({
      name: "Isolated Mock Keychain Model",
      baseUrl: "https://api.deepseek.com/v1",
      model: "deepseek-chat",
      effort: "",
      apiKey: "sk-synthetic-isolated-test-only",
      clearKey: false,
      systemPrompt: "",
    });
    const historyPath = path.join(profile, "chat", "history.json");
    fs.writeFileSync(historyPath, JSON.stringify({
      version: 1,
      selectedId: "s1",
      sessions: [{
        id: "s1",
        title: "Mock thread",
        createdAt: 1,
        updatedAt: 2,
        messages: [
          { id: "u1", role: "user", text: "Ping", createdAt: 1 },
          { id: "a1", role: "assistant", text: "Pong", createdAt: 2, status: "done" },
        ],
      }],
    }));
    const freshService = createChatService({ app, safeStorage, getLang: () => "zh" });
    const bundle = readSettingsModelsBundle({ chatService: freshService, safeStorage });
    const enc = safeStorage.encryptString("synthetic-check");
    const dec = safeStorage.decryptString(enc);
    console.log("MOCK_KC_RESULT:" + JSON.stringify({
      avail,
      roundTripOk: dec === "synthetic-check",
      modelCount: bundle.list.length,
      hasKey: bundle.list[0]?.hasKey === true,
      hasEncryptedKeyField: "encryptedKey" in (bundle.list[0] || {}),
      tempKeychainsCreated: fs.existsSync(path.join(home, "Library", "Keychains")),
    }));
    app.exit(0);
  } catch (err) {
    console.error(err);
    app.exit(1);
  }
});
`);

  const env = { ...process.env, HOME: home, USERPROFILE: home };
  delete env.ELECTRON_RUN_AS_NODE;
  const args = [ELECTRON_MOCK_KEYCHAIN_FLAG, "--disable-gpu", `--user-data-dir=${profile}`];
  if (process.platform === "linux") args.push("--no-sandbox");
  args.push(probe);

  const result = spawnSync(electronBin, args, {
    env,
    encoding: "utf8",
    timeout: 20_000,
    windowsHide: true,
  });
  assert.ifError(result.error);
  assert.equal(result.signal, null, result.stderr || result.stdout);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  const line = (result.stdout || "").split(/\r?\n/).find((l) => l.startsWith("MOCK_KC_RESULT:"));
  assert.ok(line, `missing MOCK_KC_RESULT in output: ${result.stdout}\n${result.stderr}`);
  const parsed = JSON.parse(line.slice("MOCK_KC_RESULT:".length));
  assert.deepEqual(parsed, {
    avail: true,
    roundTripOk: true,
    modelCount: 1,
    hasKey: true,
    hasEncryptedKeyField: false,
    tempKeychainsCreated: false,
  });
});

test("account references preserve existing encrypted credentials and session bindings without cross-account reuse",t=>{
  const userData=makeIsolatedUserData(t);
  const dir=path.join(userData,"chat"),modelFile=path.join(dir,"model.json");
  fs.mkdirSync(dir);
  const history=JSON.stringify({version:1,selectedId:"existing",sessions:[{id:"existing",createdAt:10,updatedAt:10,
    title:"Existing",modelSelection:{id:"a"},messages:[]}]});
  fs.writeFileSync(path.join(dir,"history.json"),history);
  const input={name:"Account A",baseUrl:"https://account.invalid/v1",model:"one",systemPrompt:"",effort:""};
  const saved={...input,id:"a",encryptedKey:Buffer.from("synthetic-A").toString("base64")};
  fs.writeFileSync(modelFile,JSON.stringify({version:2,selectedId:"a",defaultId:"a",profiles:[saved]}));
  let reads=0,writes=0;
  const open=()=>createChatService({app:{getPath:()=>userData},getLang:()=>"en",safeStorage:{
    isEncryptionAvailable:()=>true,encryptString:key=>{writes++;return Buffer.from(key);},
    decryptString:bytes=>{reads++;return bytes.toString();}
  }});
  const chat=open();
  const add={...input,model:"two",apiKey:"",clearKey:false,credentialRef:"a"};
  const second=chat.saveModel(add);
  assert.equal(second.hasKey,true);
  assert.equal(second.encryptedKey,undefined);
  assert.deepEqual([reads,writes],[0,0]);
  assert.throws(()=>chat.saveModel({...add,baseUrl:"https://unrelated.invalid/v1"}));
  assert.throws(()=>chat.saveModel({...add,credentialRef:second.id}));
  assert.throws(()=>chat.saveModel({...input,id:"a",clearKey:false,apiKey:"replace"}));
  const b=chat.saveModel({...input,name:"Account B",apiKey:"synthetic-B",clearKey:false});
  const disk=JSON.parse(fs.readFileSync(modelFile));
  assert.equal(disk.profiles[0].encryptedKey,saved.encryptedKey);
  assert.equal(disk.profiles[1].encryptedKey,"");
  const restored=open();
  assert.equal(restored.activeProfile().id,"a");
  assert.equal(restored.coreModels().profiles[1].credentialRef,"a");
  assert.deepEqual([reads,writes],[0,1]);
  assert.equal(fs.readFileSync(path.join(dir,"history.json"),"utf8"),history);
  restored.deleteModel({id:"a",confirmed:true});
  const after=JSON.parse(fs.readFileSync(modelFile)).profiles;
  assert.equal(after.find(x=>x.id===second.id).encryptedKey,saved.encryptedKey);
  assert.notEqual(after.find(x=>x.id===b.id).encryptedKey,saved.encryptedKey);
  assert.deepEqual([reads,writes],[0,1]);
});
