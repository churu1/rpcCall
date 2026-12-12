import { test } from "node:test";
import assert from "node:assert/strict";
import { buildGrpcurlCommand, formatRequestJson } from "../src/lib/grpcurl-export.ts";

const method = {serviceName:"Demo",methodName:"Echo",fullName:"local.Demo.Echo",methodType:"unary"};
const req = {method,address:"127.0.0.1:3000",metadata:[{key:"x-user-id",value:"private'value"}],
  timeoutSec:13,useTls:true,caPath:"",certPath:"",keyPath:"",
  body:'{ "big": 9223372036854775807, "small": 1.2300e-21, "str": " [a, ] " }'};

test("secure transport and shell quoting follow the prepared call",()=>{
  const actual=buildGrpcurlCommand(req);
  assert.ok(!actual.includes("-plaintext") && !actual.includes("-insecure"));
  assert.ok(actual.includes("-max-time 13") && actual.endsWith("127.0.0.1:3000 local.Demo/Echo"));
  assert.ok(actual.includes("private'\\''value"));
  assert.ok(actual.includes('{"big":9223372036854775807,"small":1.2300e-21,"str":" [a, ] "}'));
  assert.ok(buildGrpcurlCommand({...req,useTls:false}).includes("-plaintext"));
  const tls=buildGrpcurlCommand({...req,caPath:"a b",certPath:"cert.pem",keyPath:"key.pem"});
  assert.match(tls,/-cacert 'a b' -cert cert.pem -key key.pem/);
  for (const field of ["certPath","keyPath"]) assert.throws(()=>buildGrpcurlCommand({...req,[field]:"x"}));
  for (const body of ["{invalid","", "[] trailing"]) assert.throws(()=>buildGrpcurlCommand({...req,body}));
  assert.throws(()=>buildGrpcurlCommand({...req,address:"-flag"}));
});

test("sharing never embeds the real destination, header names, paths or body",()=>{
  const cmd=buildGrpcurlCommand({...req,caPath:"local_ca",certPath:"user.crt",keyPath:"private.key"},"share");
  for(const marker of ["127.0.0.1","3000","x-user-id","private","big","9223372036854775807","local_ca","user.crt"]) {
    assert.ok(!cmd.includes(marker),marker);
  }
  for(const marker of ["<address>","<request-json>","<metadata-key>","local.Demo/Echo","-cert","-key"]) assert.ok(cmd.includes(marker),marker);
});

test("stream messages split only at top-level delimiters with no numeric conversion",()=>{
  for(const methodType of ["client_streaming","bidi_streaming"]) {
    const stream={...req,method:{...method,methodType}};
    const first=String.raw`{"text":"},\"x\",[a]","nested":[1,2],"id":18446744073709551615}`;
    const cmd=buildGrpcurlCommand({...stream,body:"[ "+first+" , "+req.body+" ]"});
    assert.ok(cmd.includes(first+"\n"+formatRequestJson(req.body)));
    assert.throws(()=>buildGrpcurlCommand({...stream,body:"[]"}));
    assert.throws(()=>buildGrpcurlCommand({...stream,body:"[{},null]"}));
    assert.ok(buildGrpcurlCommand(stream).includes("9223372036854775807"));
  }
});

test("request formatting preserves lexemes and nested empty collections",()=>{
  const source=String.raw`{"f":-0,"x":1e400,"f":18446744073709551615,"text":" \\ \" , ] } [ ","nested":[{},[]]}`;
  const pretty=formatRequestJson(source,true);
  assert.ok(pretty.includes('\n  "f": -0,') && pretty.includes('"x": 1e400'));
  assert.equal(formatRequestJson(pretty),source);
  assert.throws(()=>formatRequestJson("{ bad"));
});
