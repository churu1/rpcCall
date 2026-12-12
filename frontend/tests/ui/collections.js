{
  const calls = [];
  let all = rows(30,id=>({id,name:"Test "+id,requestCount:id===1?4:0}));
  let reviewed;
  let report;
  Object.assign(app, {
    ListCollections: () => all,
    DeleteCollections: items => {
      reviewed = items;
      all = all.filter(c=>!items.some(item=>item.id===c.id));
    },
    ListCollectionRequests: id => rows(4,i=>({...saved,id:i,collectionId:id,name:"Demo "+i,requestBody:String(i)})),
    PrepareRequest: req => ({...req,environmentId:0,isProduction:false}),
    InvokeRPC: req => {
      calls.push(req.body);
      return {statusCode:req.body==="3" && calls.length===2 ? "Unavailable":"OK",elapsedMs:10,body:"{}"};
    },
    ExportCollectionReport: json => { report=JSON.parse(json); return "example.json"; },
  });
  refresh(30);
  await wait(()=>button("Test 30",panel));
  click("管理集合",panel);
  await wait(()=>dialog()?.innerText.includes("Test 30"));
  click("选择空集合",dialog());
  await wait(()=>dialog().querySelectorAll("input:checked").length===29);
  click("删除所选",dialog());
  await wait(()=>button("确认删除",dialog()));
  check(!reviewed && !dialog().querySelector("input"),"Deleted without reviewing");
  click("返回",dialog());
  await wait(()=>dialog().querySelector("input"));
  type(dialog().querySelector("input"),"Test 3");
  await wait(()=>dialog().querySelectorAll('input[type="checkbox"]').length===2);
  click("全选当前结果",dialog());
  await wait(()=>dialog().querySelectorAll("input:checked").length===2);
  click("删除所选",dialog());
  await wait(()=>button("确认删除",dialog()));
  click("确认删除",dialog());
  await wait(()=>!dialog() && !button("Test 30",panel));
  check(reviewed.map(item=>item.id).join(",")==="3,30" && all.length===28,"Deleted hidden collections");
  click("运行集合",panel);
  await wait(()=>dialog()?.innerText.includes("Demo 4"));
  dialog().querySelector('[data-run-id="2"]').click();
  dialog().querySelector("[data-stop-on-failure]").click();
  await wait(()=>!dialog().querySelector('[data-run-id="2"]').checked);
  click("开始运行",dialog());
  await wait(()=>button("只重跑失败项",dialog()));
  check(calls.join(",")==="1,3","Batch ran an unchecked or skipped request");
  click("导出 JSON",dialog());
  await wait(()=>dialog().innerText.includes("example.json"));
  check(report.stopped && report.total===3 && report.skipped===1,"Wrong batch report scope");
  click("只重跑失败项",dialog());
  await wait(()=>button("导出 JSON",dialog()) && !button("只重跑失败项",dialog()));
  check(calls.join(",")==="1,3,3","Retried a passing or skipped request");
  click("导出 JSON",dialog());
  await wait(()=>dialog().innerText.includes("example.json"));
  check(report.total===1 && report.passed===1,"Retry report mixed attempts");
  await close();
}
