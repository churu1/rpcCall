import assert from "node:assert/strict";
import test from "node:test";
import { matchesHistory, noFilters } from "../src/lib/history-filter.ts";

const target = {projectId:"alpha",serviceName:"lab.Service",methodName:"Run"};
const sample = {...target,statusCode:"OK",elapsedMs:100};
test("history filters combine project, exact method, status and inclusive latency", () => {
  const matches = (patch, filter) => matchesHistory({...sample,...patch},{...noFilters,...filter},target);
  assert.ok(matches({}, {currentMethod:true, status:"ok", minMs:"100"}));
  assert.ok(!matches({projectId:"other"}, {currentMethod:true}));
  assert.ok(!matches({serviceName:"new.Service"}, {currentMethod:true}));
  assert.ok(!matches({methodName:"RunLater"}, {currentMethod:true}));
  assert.ok(!matches({}, {project:"other"}));
  assert.ok(matches({projectId:""}, {project:""}));
  assert.ok(!matches({error:"failed"}, {status:"ok"}));
  assert.ok(matches({error:"failed"}, {status:"error"}));
  assert.ok(matches({statusCode:"Unavailable"}, {status:"code:Unavailable"}));
  assert.ok(!matches({elapsedMs:99}, {minMs:"100"}));
  assert.ok(!matchesHistory(sample,{...noFilters,currentMethod:true},null));
});
