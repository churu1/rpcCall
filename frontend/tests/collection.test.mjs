import assert from "node:assert/strict";
import test from "node:test";
import {
  evaluateAssertions,
  parseAssertions,
  runCollection,
} from "../src/lib/collection-assertions.ts";
import { formatCollectionReport } from "../src/lib/collection-report.ts";
import { linkedTabUpdate, reorderIDs, savedRequestFromTab } from "../src/lib/collection-requests.ts";

const response = {
  body: JSON.stringify({data: [{id: "123", ok: false, count: 0, extra: null, note: "token-abc"}]}),
  statusCode: "OK",
  elapsedMs: 30,
};
const assertRule = (kind, value, path = "") => ({kind, value, path});
const rules = JSON.stringify([
  assertRule("status", "OK"),
  assertRule("field", '"123"', "$.data[0].id"),
  assertRule("field", "0", "data.0.count"),
  assertRule("field", "false", "data[0].ok"),
  assertRule("field", "null", "data[0].extra"),
  assertRule("latency", "30"),
]);

test("assertions cover status, indexed values, falsy data and inclusive latency", () => {
  assert.equal(parseAssertions(rules).length, 6);
  assert.deepEqual(evaluateAssertions(rules, response).map(x => x.passed), Array(6).fill(true));
  const failures = evaluateAssertions(rules, {statusCode: "InvalidArgument", elapsedMs: 31, body: "{}"});
  assert.deepEqual(failures.map(x => x.passed), Array(6).fill(false));
  const check = (path, value, body) =>
    evaluateAssertions(JSON.stringify([assertRule("field", value, path)]), {...response, body})[0].passed;
  assert.equal(check("[0].name", "abc", '[{"name":"abc"}]'), true);
  const first = JSON.stringify([assertRule("field", "abc", "[0].name")]);
  assert.equal(evaluateAssertions(first, {...response, body: '{"name":"abc"}'}, "zh", "server_streaming")[0].passed, true);
  const fromTree = JSON.stringify([assertRule("field", "abc", "$.name")]);
  assert.equal(evaluateAssertions(fromTree, {...response, body: '{"name":"abc"}'}, "zh", "server_streaming")[0].passed, true);
  assert.equal(check("[1].name", "b", '{"name":"a"}\n---\n{"name":"b"}'), true);
  assert.equal(check("[1].name", "b", '{"name":"a"}\n---\ninvalid'), false);
  assert.equal(check("role", '{"code":1,"kind":"a"}', '{"role":{"kind":"a","code":1}}'), true);
  assert.equal(check("constructor", "null", '{}'), false);
  assert.equal(check("n", "123", '{"n":"123"}'), false);
  assert.equal(check("x", "null", "bad json"), false);
  assert.equal(check("x[", "null", '{"x":null}'), false);
});

test("legacy saved requests have no assertions, malformed configurations fail closed", () => {
  assert.deepEqual(evaluateAssertions("", response), []);
  for (const invalid of ["not json", "{}", "[null]", '[{"kind":"other","value":"ok"}]', '[{"kind":"latency","value":""}]']) {
    assert.equal(evaluateAssertions(invalid, response)[0].passed, false);
  }
});

test("field operators distinguish presence, string/array containment and numeric comparisons", () => {
  const checks = (body, rules) => evaluateAssertions(JSON.stringify(rules), {...response, body}).map(x => x.passed);
  const more = [
    assertRule("exists", "", "data[0].extra"), assertRule("exists", "", "data[0].ok"),
    assertRule("absent", "", "data[0].missing"), assertRule("absent", "", "data[0].count"),
    assertRule("contains", "abc", "data[0].note"), assertRule("contains", "xyz", "data[0].note"),
    assertRule("gt", "122", "data[0].id"), assertRule("lte", "0", "data[0].count"),
  ];
  assert.deepEqual(checks(response.body, more), [true,true,true,false,true,false,true,true]);
  assert.deepEqual(checks('{"a":[false,0,{"x":2}]}', [
    assertRule("contains", "false", "a"), assertRule("contains", '{"x":2}', "a"), assertRule("contains", '"0"', "a"),
  ]), [true,true,false]);
  assert.deepEqual(checks('{"id":"9223372036854775807","n":0.5,"flag":true}', [
    assertRule("gt", "9223372036854775806", "id"), assertRule("lt", "9223372036854775807", "id"),
    assertRule("gte", "0.5", "n"), assertRule("gt", "0", "flag"),
  ]), [true,false,true,false]);
  assert.deepEqual(checks("not-json", [assertRule("absent", "", "x")]), [false]);
  assert.deepEqual(checks('{"n":"a"}\n---\n{"n":"b"}', [assertRule("contains","b","[1].n")]), [true]);
  for (const rule of [assertRule("gt","NaN","x"), assertRule("exists","","bad["), assertRule("contains","","x")]) {
    assert.equal(parseAssertions(JSON.stringify([rule])), null);
  }
});

test("reorder handles up/down, rejects stale targets and does not mutate source", () => {
  const rows = [4,2,1].map(id => ({id}));
  assert.deepEqual(reorderIDs(rows, 4, 1), [2,1,4]);
  assert.deepEqual(reorderIDs(rows, 1, 4), [1,4,2]);
  assert.deepEqual(rows.map(r => r.id), [4,2,1]);
  assert.equal(reorderIDs(rows, 4, 4), null);
  assert.equal(reorderIDs(rows, 9, 2), null);
});

test("saving again updates original id and preserves manual metadata, templates, timeout, project and TLS", () => {
  const tab = {
    projectId: "alpha", method: {serviceName: "S", methodName: "Stream", methodType: "server_streaming"},
    address: "{{host}}", requestBody: "{}", timeoutSec: 7, useTls: true, tlsAddress: "localhost:4411",
    certPath: "", caPath: "ca.pem", keyPath: "", metadata: [{key: "x-lab", value: "{{lab}}", enabled: false}],
    savedRequest: {id: 42, createdAt: "2026-06-01"},
  };
  const req = savedRequestFromTab(tab);
  assert.equal(req.id, 42);
  assert.equal(req.projectId, "alpha");
  assert.equal(req.timeoutSec, 7);
  assert.equal(req.methodType, "server_streaming");
  assert.equal(req.tlsAddress, tab.tlsAddress);
  assert.equal(req.address, "{{host}}");
  assert.deepEqual(JSON.parse(req.metadata), tab.metadata);
  assert.equal(savedRequestFromTab({...tab, savedRequest: undefined}).id, 0);
});

const reqs = ["<img src=x onerror=alert(1)>", "Expected failure", "Bad RPC", "Local error", "Mismatch"].map(
  (name, index) => ({
    id: index + 1, name, serviceName: "S", methodName: "M", requestBody: "secret-body", metadata: "secret-md",
    assertions: [rules, JSON.stringify([assertRule("status", "NotFound")]), "", "", JSON.stringify([assertRule("field", "secret-value", "data[0].note")])][index]
  })
);

test("batch runs one request at a time, records mismatches and local failures, redacts report and escapes HTML", async () => {
  const order = [], results = [];
  const signal = new AbortController().signal;
  await runCollection(reqs, signal, async (req, abortSignal) => {
    assert.equal(abortSignal, signal);
    order.push(req.id);
    await Promise.resolve();
    order.push(-req.id);
    if (req.id === 4) throw new Error("secret-error");
    return [2, 3].includes(req.id) ? {...response, statusCode: "NotFound", error: "secret-server"} : response;
  }, result => results.push(result), "en");
  assert.deepEqual(order, [1,-1,2,-2,3,-3,4,-4,5,-5]);
  assert.deepEqual(results.map(r => r.passed), [true, true, false, false, false]);
  const report = {collection: "foo<script>", startedAt: "2026-10-01", total: 5, stopped: false, results};
  const json = formatCollectionReport(report, "json", "en");
  const html = formatCollectionReport(report, "html", "en");
  assert.equal(JSON.parse(json).passed, 2);
  assert.equal(JSON.parse(json).failed, 3);
  assert.equal(JSON.parse(json).results.length, 5);
  assert.doesNotMatch(html, /<script|<img/);
  assert.match(html, /&lt;img/);
  assert.doesNotMatch(json + html, /token-abc|secret-/);
});

test("cancelling the running request never starts the next one or reports a false success", async () => {
  const controller = new AbortController();
  let started = 0;
  const done = [];
  await runCollection(reqs, controller.signal, async () => {
    started++;
    controller.abort();
    return response;
  }, result => done.push(result));
  assert.equal(started, 1);
  assert.deepEqual(done, []);
});

test("stop on first failure respects selected order and failed IDs even with duplicate names", async () => {
  const selection = [4,3,1].map(id => ({...reqs[0], id, name: "Same"}));
  const done = [], calls = [];
  await runCollection(selection, new AbortController().signal, async req => {
    calls.push(req.id);
    if (req.id===3) throw Error("failed");
    return response;
  }, row=>done.push(row),"zh",true);
  assert.deepEqual(calls,[4,3]);
  assert.deepEqual(done.filter(row=>!row.passed).map(row=>row.requestId),[3]);
  const report = JSON.parse(formatCollectionReport({
    collection:"C",startedAt:"now",total:selection.length,stopped:true,results:done,
  },"json"));
  assert.deepEqual([report.passed,report.failed,report.skipped],[1,1,1]);
  assert.equal("requestId" in report.results[0], false);
});

test("renaming or copying a favorite refreshes the automatic tab title but preserves manual names", () => {
  const saved = {id: 4, name: "New", serviceName: "Lab", methodName: "Echo", assertions: "[]"};
  const linked = {title: "Old", savedRequest: {id: 4, name: "Old", assertions: "[]"}};
  assert.equal(linkedTabUpdate(linked, saved).title, "New");
  assert.equal(linkedTabUpdate({...linked, title: "manual"}, saved).title, "manual");
  assert.equal(linkedTabUpdate({title: "Lab/Echo"}, saved).title, "New");
  const changed = linkedTabUpdate(linked, {...saved, assertions: rules});
  assert.ok("assertionResults" in changed);
  assert.equal(changed.assertionResults, undefined);
});

test("a response with an error cannot pass a request expecting OK", async () => {
  const done = [];
  await runCollection([reqs[0]], new AbortController().signal, async () => ({...response, error: "local failure"}), r => done.push(r));
  assert.equal(done[0].passed, false);
});
