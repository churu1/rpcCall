import { test } from "node:test";
import assert from "node:assert/strict";
import {
  draftSession, findMethod, metadataSource, parseDrafts, requestFromTab, resolveText, savedFields,
} from "../src/lib/request-data.ts";

const method = { serviceName: "sample.Greeter", methodName: "Stream", methodType: "server_streaming" };
const saved = {
  projectId: "test",
  address: "{{host}}",
  timeoutSec: 7,
  serviceName: method.serviceName,
  methodName: method.methodName,
  metadata: JSON.stringify([{ key: "x-lab", value: "A", enabled: false }]),
  requestBody: "{}",
  useTls: true,
  tlsAddress: "one:443",
  certPath: "certA",
};

test("templates use one pass, preserve replacement literals and editor fields", () => {
  const vars = { host: "$&:8080", nested: "{{host}}" };
  assert.equal(resolveText("{{host}} {{nested}} {{unknown}}", vars), "$&:8080 {{host}} {{unknown}}");
  const tab = { ...savedFields(saved), method };
  const req = requestFromTab(tab, "nonce");
  assert.equal(req.address, "{{host}}");
  assert.equal(req.timeoutSec, 7);
  assert.equal(req.tlsAddress, "one:443");
  assert.deepEqual(req.metadata, []);
  assert.equal(tab.metadata.length, 1);
  assert.equal(req.methodType, "server_streaming");
});

test("replay infers legacy method only within its project", () => {
  const files = ["prod", "test"].map(projectId => ({
    projectId,
    services: [{ methods: [{ ...method, methodType: projectId === "prod" ? "unary" : "server_streaming" }] }],
  }));
  assert.equal(findMethod(files, "test", saved)?.methodType, "server_streaming");
  assert.equal(findMethod(files, "missing", saved), undefined);
});

test("drafts keep title, project, timeout and active tab without response data or running state", () => {
  const draft = {
    ...savedFields(saved), id: "tab-45", title: "my local draft", method,
    responseBody: "giant reply", chainResults: ["private"], isLoading: true,
  };
  const stored = draftSession([draft, draft], 1);
  assert.doesNotMatch(stored, /giant reply|private|isLoading/);
  const parsed = parseDrafts(stored);
  assert.equal(parsed.activeIndex, 1);
  assert.equal(parsed.tabs[1].title, draft.title);
  assert.equal(parsed.tabs[1].timeoutSec, 7);
  assert.equal(parsed.tabs[1].projectId, "test");
  assert.equal(parseDrafts("bad json"), null);
  assert.equal(parseDrafts('{"version":1,"tabs":[{"metadata":123}]}'), null);
});

test("saved metadata stays bound to original response after the editor or environment changes", () => {
  const sent = {
    ...requestFromTab({ ...savedFields(saved), method }, "sent"),
    address: "127.0.0.1:1",
    body: '{"text":"first"}',
    metadata: [{ key: "token", value: "default" }, { key: "one", value: "resolved" }],
  };
  const source = metadataSource(sent, [{ key: "one", enabled: true, value: "{{value}}" }]);
  assert.equal(source.address, "127.0.0.1:1");
  assert.deepEqual(source.metadata, [{ key: "one", value: "resolved" }]);
  assert.equal(source.body, sent.body);
});

test("never guess between services with the same short name", () => {
  const files = [{projectId:"A",services:["alpha","beta"].map(pkg=>({
    fullName:pkg+".Lab", name:"Lab", methods:[{serviceName:pkg+".Lab",methodName:"Echo"}],
  }))}];
  const old = {serviceName:"Lab",methodName:"Echo"};
  assert.equal(findMethod(files, "A", old),undefined);
  assert.equal(findMethod(files, "A", {...old, serviceName:"beta.Lab"}).serviceName,"beta.Lab");
  files[0].services.pop();
  assert.equal(findMethod(files, "A", old).serviceName,"alpha.Lab");
});

test("duplicate and reopen use independent drafts without a live response or save target", async () => {
  const { detachedDraft } = await import("../src/lib/request-data.ts");
  const original = {
    ...savedFields(saved), id:"tab-10", title:"lab", method, projectId:"A",
    requestBody:"{}", responseBody:"private", isLoading:true, collectionRequestId:41,
    savedRequest:{id:41}, savedSnapshot:"snap", isDirty:true, chainResults:[{}],
    chainSteps:[{serviceName:"lab.S",body:"old"}], statusCode:"OK",
  };
  const draft=detachedDraft(original);
  for(const key of ["id","responseBody","isLoading","collectionRequestId","savedRequest","savedSnapshot","isDirty","chainResults","statusCode"])
    assert.ok(!(key in draft),key);
  assert.equal(draft.timeoutSec,7);
  assert.equal(draft.useTls,true);
  assert.equal(draft.certPath,"certA");
  assert.equal(draft.projectId,"A");
  draft.chainSteps[0].body="new";
  draft.metadata[0].value="new";
  assert.equal(original.chainSteps[0].body,"old");
  assert.equal(original.metadata[0].value,"A");
});
