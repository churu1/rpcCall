{
  const seen = [];
  app.GetMethodSchema = (...args) => {
    seen.push(args);
    return {input:"lab.Request",output:"lab.Reply",comment:"Example method",messages:{
      "lab.Request":[{number:1,name:"user_info",jsonName:"userInfo",type:"lab.User",message:"lab.User",comment:"Display name"}],
      "lab.User":[{number:1,name:"child",jsonName:"child",type:"lab.User",message:"lab.User"},
        {number:2,name:"state",jsonName:"state",type:"lab.State",values:["ON = 1"]}],
      "lab.Reply":[],
    }};
  };
  const toolbar = proto.parentElement;
  click("搜索 Proto",toolbar);
  const search = () => find("[data-proto-search]");
  await wait(search);
  type(search(),"/local.Service1/Echo");
  await wait(()=>find("[data-proto-results]")?.innerText.includes("Echo"));
  click("查看字段定义",find("[data-proto-results]"));
  await wait(()=>dialog()?.innerText.includes("user_info"));
  check(seen.length===1 && seen[0].join("/")==="sample/local.Service1/Echo","Looked up the wrong descriptor");
  type(dialog().querySelector("input"),"nonsense");
  await wait(()=>dialog()?.innerText.includes("未找到匹配的字段"));
  type(dialog().querySelector("input"),"userinfo");
  await wait(()=>button("lab.User",dialog()));
  click("lab.User",dialog());
  await wait(()=>dialog()?.innerText.includes("ON = 1") && dialog().innerText.includes("引用自身"));
  click("返回上一级",dialog());
  await wait(()=>dialog()?.innerText.includes("user_info"));
  click("响应",dialog());
  await wait(()=>dialog()?.innerText.includes("此消息没有字段"));
  await close();
  key(search(),"Escape");
  await wait(()=>!search());
  tree.scrollTop=tree.scrollHeight;
  const menuItem = async label => {
    if (button(label,toolbar)) {click(label,toolbar);return;}
    click("更多操作",toolbar);
    await wait(()=>button(label,find('[role="dialog"]') || toolbar));
    click(label,find('[role="dialog"]'));
  };
  await menuItem("定位当前方法");
  await wait(()=>tree.querySelector('[aria-current="true"]')?.offsetHeight);
  const row = tree.querySelector('[aria-current="true"]').getBoundingClientRect();
  check(row.top >= tree.getBoundingClientRect().top-1 && row.bottom<=tree.getBoundingClientRect().bottom+1,
    "Locate did not scroll to the selected row");
  let cleared = 0;
  app.ClearProtoSources = () => cleared++;
  document.dispatchEvent(new Event("rpccall:clear-protos"));
  await wait(()=>find("[data-confirm-dialog]"));
  click("取消",find("[data-confirm-dialog]"));
  await wait(()=>!find("[data-confirm-dialog]"));
  check(!cleared && tree.innerText.includes("Service80"),"Cancel removed sources");
}
