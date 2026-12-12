import { test } from "node:test";
import assert from "node:assert/strict";
import {
  fetchDecodedProtobufFields, renderDecodedProtobufJson, replaceDecodedProtobufFields,
} from "../src/lib/decode-protobuf-fields.ts";
import { evaluateAssertions } from "../src/lib/collection-assertions.ts";
import {
  childPath, fieldText, variableUpdate, pageBounds, rawPageSize, treeSearchIndex,
  matchingChild, parseResponseTree, indexResponseMatches,
} from "../src/lib/response-tools.ts";

test("auto decode skips oversized bodies without invoking Go", async () => {
  let count = 0;
  globalThis.window = {
    go: {
      main: {
        App: {
          DecodeJSONProtobufFields: async () => { count++; return '{"bytes":{"id":1}}'; },
        }
      }
    }
  };
  const large = JSON.stringify({ raw: "a".repeat(512 * 1024) });
  assert.deepEqual(await fetchDecodedProtobufFields(large), {});
  assert.equal(count, 0);
  const small = '{"data":"bytes"}';
  const fields = await fetchDecodedProtobufFields(small);
  assert.equal(count, 1);
  assert.deepEqual(JSON.parse(renderDecodedProtobufJson(small, fields)), { data: { id: 1 } });
  assert.equal(renderDecodedProtobufJson(small, {}), small);
  assert.equal(renderDecodedProtobufJson(large, fields), large);
});

test("protobuf rendering never substitutes inherited keys or changes the original response", () => {
  const original = JSON.parse('{"__proto__":"safe","name":"constructor","content":"bytes"}');
  const result = replaceDecodedProtobufFields(original, { bytes: { field: 1 } });
  assert.deepEqual(JSON.parse(JSON.stringify(result)), JSON.parse('{"__proto__":"safe","name":"constructor","content":{"field":1}}'));
  assert.equal(original.content, "bytes");
});

test("copied paths round trip through field assertions for escaped map keys and array indices", () => {
  const key = 'a.b["quoted"]';
  const body = { rows: [{ [key]: { value: 42 } }] };
  const path = ["rows", 0, key, "value"].reduce(childPath, "$");
  assert.equal(path, '$.rows[0]["a.b[\\"quoted\\"]"].value');
  const results = evaluateAssertions(JSON.stringify([{ kind: "field", value: "42", path }]), { body: JSON.stringify(body) });
  assert.equal(results[0].passed, true);
  assert.equal(fieldText("string"), "string");
  assert.equal(fieldText(null), "null");
  assert.equal(fieldText({ id: 1 }), '{"id":1}');
});

test("saving a variable requires the current environment and explicit confirmation of the existing value", () => {
  const env = { id: 1, variables: { session: "abc", other: "keep" } };
  assert.equal(variableUpdate(null, 1, "session", "new").state, "noEnvironment");
  assert.equal(variableUpdate(env, 2, "session", "new").state, "environmentChanged");
  assert.equal(variableUpdate(env, 1, " {bad} ", "new").state, "invalidKey");
  const first = variableUpdate(env, 1, " session ", "new");
  assert.equal(first.state, "overwrite");
  const updated = variableUpdate(env, 1, "session", "new", first);
  assert.deepEqual(updated, { state: "ready", variables: { session: "new", other: "keep" } });
  assert.equal(env.variables.session, "abc");
  assert.equal(variableUpdate({ id: 1, variables: { session: "changed" } }, 1, "session", "new", first).state, "overwrite");
  assert.equal(variableUpdate(env, 1, "token", "value").state, "ready");
});

test("raw response pages preserve every code point and include the current search result across boundaries", () => {
  const body = "a".repeat(rawPageSize - 1) + "🚀target" + "b".repeat(rawPageSize);
  let joined = "";
  for (let page = 0; page < 3; page++) {
    const { start, end } = pageBounds(body, page);
    const part = body.slice(start, end);
    assert.equal(part.isWellFormed(), true);
    joined += part;
  }
  assert.equal(joined, body);
  const start = body.indexOf("🚀");
  const result = pageBounds(body, 0, { start, end: start + "🚀target".length });
  assert.ok(body.slice(result.start, result.end).includes("🚀target"));
});

test("tree search jumps directly to a nested result outside the mounted page", () => {
  const body = { items: Array.from({ length: 4000 }, (_, id) => ({ id, text: id === 3399 ? "last match" : "other" })) };
  const { text, children } = treeSearchIndex(body);
  const offset = text.indexOf("last match");
  assert.equal(matchingChild(children.get(body), offset), 0);
  assert.equal(matchingChild(children.get(body.items), offset), 3399);
  assert.equal(matchingChild(children.get(body.items[3399]), offset), 1);
  assert.equal(matchingChild(children.get(body.items[0]), offset), -1);
  assert.equal(matchingChild(children.get(body.items), text.indexOf("items")), -1);
});

test("complete streams are parsed on demand as an array and partial data stays available as text", () => {
  assert.deepEqual(parseResponseTree('{"id":1}\n---\n{"id":2}'), [{ id: 1 }, { id: 2 }]);
  assert.deepEqual(parseResponseTree('{"id":1}'), { id: 1 });
  assert.equal(parseResponseTree('{"id":1}\n---\n{'), undefined);
  assert.equal(parseResponseTree('null'), null);
});

test("sparse search index supports millions of overlapping hits, reverse jumps, and absent values", () => {
  const matches = indexResponseMatches("a".repeat(2_000_001), "AA");
  assert.equal(matches.length, 2_000_000);
  for (const i of [0, 5, 127, 128, 129, 1_999_999, 33]) {
    assert.deepEqual(matches.get(i), { start: i, end: i + 2 });
  }
  assert.equal(matches.get(-1), undefined);
  assert.equal(matches.get(2_000_000), undefined);
  assert.equal(indexResponseMatches("nothing", "absent").length, 0);
  assert.equal(indexResponseMatches("nothing", "").length, 0);
  const cases = indexResponseMatches("本地-🌙-Sample-SAMPLE", "sample");
  assert.deepEqual(cases.get(1), { start: 13, end: 19 });
});
