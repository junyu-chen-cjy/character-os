"use strict";
const {spawnSync}=require("node:child_process");
const {digest}=require("../agent-integration/dispatch-authorization");
const {fail}=require("./domain");

function manifest(text) {
  let tests;
  try {
    const data=JSON.parse(text);
    if (data.version===1) tests=data.tests;
  } catch {}
  if (!Array.isArray(tests) || tests.length>48 || ![1,2].every(i=>tests.some(t=>t?.stage===i)) ||
      !tests.every(t=>[1,2].includes(t?.stage) && Object.hasOwn(t,"input") && Object.hasOwn(t,"expected"))) fail("INVALID_CASES");
  return tests;
}

// The child receives only source strings and one JSON argument. No repository
// scripts, loader hooks, package resolution or host objects enter the context.
async function worker() {
  if (!process.permission || process.permission.has("fs.write") || process.permission.has("child")) throw Error();
  const vm=require("node:vm");
  let input="";
  for await (const chunk of process.stdin.setEncoding("utf8")) input+=chunk;
  const {sources,inputs}=JSON.parse(input);
  const results=[];
  for (const value of inputs) {
    const context=vm.createContext(Object.create(null),{codeGeneration:{strings:false,wasm:false}});
    const modules=new Map(Object.entries(sources).map(([name,body])=>
      ["./"+name.slice(4),new vm.SourceTextModule(body,{context,identifier:name})]));
    const link=name=>{
      if (!modules.has(name)) throw Error();
      return modules.get(name);
    };
    const root=new vm.SourceTextModule(
      'import {solve} from "./main.mjs";const data=JSON.parse('+JSON.stringify(JSON.stringify(value))+');'+
      'const before=JSON.stringify(data);globalThis.__answer=JSON.stringify(solve(data));'+
      'if(JSON.stringify(data)!==before) throw Error()',{context});
    await root.link(link);
    for (const m of modules.values()) if (m.status==="unlinked") await m.link(link);
    if (!results.length) process.stdout.write("linked\n");
    await root.evaluate({timeout:150});
    const result=vm.runInContext("__answer",context,{timeout:50});
    if (typeof result!=="string" || result.length>16384) throw Error();
    results.push(JSON.parse(result));
  }
  process.stdout.write(JSON.stringify(results));
}
function runSuite(sources,tests,stage) {
  const cases=tests.filter(t=>t.stage<=stage);
  if (![1,2].includes(stage) || !cases.length) fail("INVALID_STAGE");
  const args=["--permission","--no-addons","--disable-proto=throw","--experimental-vm-modules",
    "--max-old-space-size=64","-e","("+worker.toString()+")().catch(()=>process.exit(1))"];
  const result=spawnSync(process.execPath,args,{input:JSON.stringify({sources,inputs:cases.map(t=>t.input)}),
    cwd:require("node:os").tmpdir(),env:{ELECTRON_RUN_AS_NODE:"1",NODE_NO_WARNINGS:"1"},timeout:5000,
    killSignal:"SIGKILL",maxBuffer:1024*1024,encoding:"utf8",windowsHide:true});
  const linked=!!result.stdout?.startsWith("linked\n");
  if (!linked) return {cases,linked:false,status:result.status,actual:null,error:"BUILD_FAILED"};
  if (result.status!==0) return {cases,linked:true,status:result.status,actual:null,error:"TEST_EXECUTION_FAILED"};
  return {cases,linked:true,status:0,actual:JSON.parse(result.stdout.slice(7)),error:null};
}
function check(sources,tests,stage) {
  const {cases,linked,actual,error}=runSuite(sources,tests,stage);
  const base={verifier:"node-esm.v1",build:linked?"linked":"failed",modules:Object.keys(sources).length,
    sourceHash:digest(sources),stage,totalCases:cases.length};
  if (error) return {...base,passed:false,passedCount:0,error,failedCases:[{case:0,stage,error}]};
  const failedCases=[],evidence=[];
  for (let i=0;i<cases.length;i++) {
    const t=cases[i],got=actual[i],ok=digest(got)===digest(t.expected);
    if (ok) evidence.push({case:i+1,stage:t.stage,result:digest(got)});
    else failedCases.push({case:i+1,stage:t.stage,expectedHash:digest(t.expected),actualHash:digest(got),
      expectedPreview:JSON.stringify(t.expected).slice(0,220),actualPreview:JSON.stringify(got).slice(0,220)});
  }
  return {...base,passed:failedCases.length===0,passedCount:evidence.length,failedCases,cases:evidence};
}
function verify(sources,tests,stage) {
  const {cases,actual,error}=runSuite(sources,tests,stage);
  if (error) fail(error);
  const evidence=cases.map((t,i)=>{
    if (digest(actual[i])!==digest(t.expected)) fail("CASE_"+(i+1)+"_FAILED");
    return {case:i+1,stage:t.stage,result:digest(actual[i])};
  });
  return {verifier:"node-esm.v1",build:"linked",modules:Object.keys(sources).length,sourceHash:digest(sources),
    passed:cases.length,cases:evidence};
}
module.exports={manifest,verify,check};
