{
  const hp = find("[data-history-panel]");
  app.GetHistoryDetail = id => ({...method,id,statusCode:"OK",elapsedMs:30,
    requestBody:rows(1000,n=>n===930?"changed on "+id:"line "+n).join("\n"),
    responseBody:"same", requestMetadata:[{key:"x",value:String(id)},{key:"x",value:"fixed"}]});
  for(const id of [5,4]) {
    hp.querySelector('[data-history-id="'+id+'"]').dispatchEvent(new MouseEvent("click",{bubbles:true,metaKey:true}));
    await wait(()=>id===5 ? hp.innerText.includes("再选一条") : button("对比",hp));
  }
  click("对比",hp);
  await wait(()=>find("[data-diff]"));
  check(find("[data-diff]").childElementCount===120,"Diff is not paginated");
  click("下一页",dialog());
  await wait(()=>find("[data-diff]").innerText.includes("line 121"));
  click("只看差异",dialog());
  await wait(()=>find("[data-diff]").innerText.includes("changed on 5"));
  check(find("[data-diff]").childElementCount===1 && find("[data-diff]").innerText.includes("changed on 4"),"Replacement rows not aligned");
  click("请求元数据",dialog());
  await wait(()=>find("[data-diff]").innerText.includes('x: "fixed"'));
  check(find("[data-diff]").innerText.includes('x: "5"'),"Duplicate header missing");
  click("响应体",dialog());
  await wait(()=>dialog().innerText.includes("内容相同"));
  await close();
}
