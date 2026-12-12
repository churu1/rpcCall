import assert from "node:assert/strict";
import test from "node:test";
import { diffText, formatMetadata, splitDiffText } from "../src/lib/text-diff.ts";

function verify(a,b) {
  const result=diffText(a,b);
  for(const key of ["left","right"]) {
    const reconstructed=result.rows.filter(r=>r[key]>=0).map(r=>result[key][r[key]]);
    assert.deepEqual(reconstructed,result[key]);
  }
  for(const {left,right,changed} of result.rows) {
    assert.equal(changed,left<0||right<0||result.left[left]!==result.right[right]);
  }
  return result;
}

test("pairs replacements and aligns unchanged lines, including empty lines",()=>{
  const d=verify("a\r\nb\r\n\r\nd\r\n","a\nx\ny\n\nd\n");
  assert.deepEqual(d.rows.map(r=>[r.left,r.right]),[[0,0],[1,1],[-1,2],[2,3],[3,4],[4,5]]);
  assert.equal(d.added,2);
  assert.equal(d.removed,1);
  assert.equal(verify("","").rows.length,0);
  assert.equal(verify("single","").removed,1);
  assert.equal(verify("a\na\nb","a\nb").removed,1);
});

test("large shifted responses align on shared lines and bound allocations",()=>{
  const lines=Array.from({length:25000},(_,i)=>"field "+i);
  const a=["left",...lines,"old"];
  const b=["right","insert",...lines,"new"];
  const d=verify(a.join("\n"),b.join("\n"));
  assert.equal(d.rows.filter(row=>!row.changed).length,25000);
  assert.equal(d.added,3);
  assert.equal(d.removed,2);
  const repeated=verify("one\n".repeat(35000),"two\n".repeat(35000));
  assert.equal(repeated.approximate,true);
  assert.equal(repeated.removed,35000);
});

test("preserves duplicate headers and every character in oversized input",()=>{
  assert.equal(formatMetadata([{key:"x",value:"one"},{key:"x",value:"two"}]),'x: "one"\nx: "two"');
  const s="😀a\n".repeat(200000);
  const parts=splitDiffText(s,true);
  assert.equal(parts.join(""),s);
  assert.ok(parts.length<1000 && parts.every(x=>x.length<=8192 && !/[\uD800-\uDBFF]$/.test(x)));
  assert.equal(diffText(s,s+"b").chunks,true);
});

test("many different edit shapes reconstruct both sides",()=>{
  let seed=735;
  const rand = limit => (seed=(seed*1664525+1013904223)>>>0)%limit;
  const sample = () => Array.from({length:rand(80)},()=>String(rand(7))).join("\n");
  for(let i=0;i<100;i++) verify(sample(),sample());
});
