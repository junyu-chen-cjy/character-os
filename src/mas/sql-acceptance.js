"use strict";

// Test data and expected results belong to the operator, never to the writer.
// The query gets a fresh in-memory database per case and no filesystem access.
const {DatabaseSync,constants:sql} = require("node:sqlite");
const {fail} = require("./domain");
const {digest} = require("../agent-integration/dispatch-authorization");

const identifier = /^[A-Za-z][A-Za-z0-9_]{0,39}$/;
const row = (r,n) => Array.isArray(r) && r.length===n && r.every(x=>x===null ||
  Number.isSafeInteger(x) || typeof x==="string" && x.length<=100);

function manifest(text) {
  if (typeof DatabaseSync.prototype.setAuthorizer!=="function") fail("VERIFIER_UNAVAILABLE");
  let v;
  try { v=JSON.parse(text); } catch { fail("INVALID_CASES"); }
  const {table,columns,tests,resultColumns}=v || {};
  if (v?.version!==1 || typeof table!=="string" || !identifier.test(table) || /^sqlite_/i.test(table) ||
      !Array.isArray(columns) || !columns.length || columns.length>16 ||
      !columns.every(k=>typeof k==="string" && identifier.test(k)) ||
      new Set(columns.map(x=>x.toLowerCase())).size!==columns.length ||
      resultColumns!==undefined && (!Array.isArray(resultColumns) || !resultColumns.length || resultColumns.length>16 ||
        !resultColumns.every(k=>typeof k==="string" && identifier.test(k))) ||
      !Array.isArray(tests) || tests.length>32 || ![1,2].every(n=>tests.some(t=>t?.stage===n && t.rows?.length && t.expected?.length))) fail("INVALID_CASES");
  for (const t of tests) {
    if (![1,2].includes(t?.stage) || !Array.isArray(t.rows) || t.rows.length>128 || !t.rows.every(r=>row(r,columns.length)) ||
        !Array.isArray(t.expected) || t.expected.length>128 ||
        !t.expected.every(r=>r?.length>0 && r.length<=16 && row(r,t.expected[0].length))) fail("INVALID_CASES");
  }
  return {table,columns,tests,resultColumns};
}

function authorize(table) {
  const functions = new Set(["sum","total","abs","count","min","max","avg","coalesce","ifnull","nullif","round","lower","upper","length","trim"]);
  return (op,a,b,db) => op===sql.SQLITE_SELECT || op===sql.SQLITE_READ && db==="main" && a===table ||
    op===sql.SQLITE_FUNCTION && functions.has(b?.toLowerCase()) ? sql.SQLITE_OK : sql.SQLITE_DENY;
}

function verify(text,suite,stage) {
  if (![1,2].includes(stage)) fail("INVALID_STAGE");
  // A bounded single-table SELECT. No subqueries, joins, recursion or batches.
  const query=text.trim().replace(/;$/,"");
  if (Buffer.byteLength(text)>1400 || !/^select\b/i.test(query) || /;|--|\/\*|\|\||\b(join|with|union|intersect|except|pragma|attach|over)\b/i.test(query) ||
      query.match(/\bselect\b/ig)?.length!==1 || query.match(/\bfrom\b/ig)?.length!==1 ||
      !new RegExp("\\bfrom\\s+"+suite.table+"\\s*(?:$|(?:where|group|order|limit)\\b)","i").test(query)) fail("QUERY_SCOPE");
  const cases=[];
  for (const [index,t] of suite.tests.entries()) {
    if (t.stage>stage) continue;
    const db=new DatabaseSync(":memory:",{allowExtension:false});
    try {
      db.exec('CREATE TABLE "' + suite.table + '" ('+suite.columns.map(c=>'"'+c+'"').join(",")+')');
      const insert=db.prepare('INSERT INTO "' + suite.table + '" VALUES ('+suite.columns.map(()=>"?").join(",")+')');
      for (const r of t.rows) insert.run(...r);
      db.exec("PRAGMA query_only=ON");
      db.setAuthorizer(authorize(suite.table));
      const stmt=db.prepare(query);
      if (stmt.sourceSQL.trim()!==query) fail("QUERY_SCOPE");
      if (suite.resultColumns && digest(stmt.columns().map(c=>c.name))!==digest(suite.resultColumns)) fail("RESULT_COLUMNS");
      stmt.setReturnArrays(true);
      const actual=stmt.all();
      if (digest(actual)!==digest(t.expected)) fail("CASE_"+(index+1)+"_FAILED");
      cases.push({case:index+1,stage:t.stage,rows:actual.length,result:digest(actual)});
    } catch (e) {
      if (/^(CASE_\d+_FAILED|QUERY_SCOPE|RESULT_COLUMNS)$/.test(e.code)) throw e;
      fail("SQL_VERIFICATION_FAILED");
    } finally { db.close(); }
  }
  return {verifier:"sqlite-select.v1",passed:cases.length,cases};
}

module.exports={manifest,verify};
