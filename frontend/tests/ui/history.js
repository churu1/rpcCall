{
  const hp = find("[data-history-panel]");
  const entry = {timestamp:"2026-01-02T11:22:33Z",address:"127.0.0.1:4040",projectId:"sample",
    serviceName:"local.Service1",methodName:"Echo",statusCode:"OK",elapsedMs:45};
  let data = [{...entry,id:4,projectId:"other",statusCode:"Unavailable",elapsedMs:201},
    {...entry,id:3,statusCode:"Unavailable",elapsedMs:200}, {...entry,id:2}, {...entry,id:1,methodName:"Run"}];
  let removed = [];
  app.GetHistory = () => data;
  app.DeleteHistoryEntries = ids => {removed=ids;data=data.filter(e=>!ids.includes(e.id));};
  const refreshHistory = () => window.dispatchEvent(new Event("rpccall:history-refresh"));
  const ids = () => [...hp.querySelectorAll("[data-history-id]")].map(e=>e.dataset.historyId).join(",");
  refreshHistory();
  await wait(()=>ids()==="4,3,2,1");
  const filter = () => find("[data-history-filter]");
  click("筛选历史",hp);
  await wait(filter);
  const choose = (i,value) => {
    const select = filter().querySelectorAll("select")[i];
    select.value = value;
    select.dispatchEvent(new Event("change",{bubbles:true}));
  };
  choose(0,"id:sample");
  await wait(()=>ids()==="3,2,1");
  filter().querySelector('[type="checkbox"]').click();
  await wait(()=>ids()==="3,2");
  choose(1,"code:Unavailable");
  await wait(()=>ids()==="3");
  type(filter().querySelector("input"),"201");
  await wait(()=>ids()==="");
  type(filter().querySelector("input"),"200");
  await wait(()=>ids()==="3");
  click("完成",filter());
  await wait(()=>!filter());
  const confirmHistory = () => find("[data-confirm-dialog]");
  click("删除筛选结果",hp);
  await wait(()=>confirmHistory()?.innerText.includes("筛选命中"));
  check(document.activeElement.textContent==="取消","Destructive action must default to Cancel");
  data=[{...data[1],id:5},...data];
  refreshHistory();
  await wait(()=>ids()==="5,3");
  click("确认",confirmHistory());
  await wait(()=>ids()==="5");
  check(removed.join()==="3","Deleted a new or hidden entry");
  click("清除筛选",hp);
  await wait(()=>ids()==="5,4,2,1");
  click("清空历史",hp);
  await wait(()=>confirmHistory()?.innerText.includes("4 条"));
  click("取消",confirmHistory());
  await wait(()=>!confirmHistory());
  check(ids()==="5,4,2,1","Cancelled clear still deleted entries");
}
