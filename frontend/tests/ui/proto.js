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
  proto.click();
  await wait(()=>proto.getAttribute("aria-expanded")==="false");
  check(!search()?.offsetWidth,"Collapsed search is still visible");
  proto.click();
  await wait(()=>search()?.offsetWidth);
  check(search().value==="/local.Service1/Echo","Lost query after collapsing Proto");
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
    const action = () => button(label,find('[role="dialog"]') || toolbar);
    await wait(()=>action()?.clientWidth && !action().disabled);
    action().click();
  };
  await menuItem("定位当前方法");
  await wait(()=>tree.querySelector('[aria-current="true"]')?.offsetHeight);
  const row = tree.querySelector('[aria-current="true"]').getBoundingClientRect();
  check(row.top >= tree.getBoundingClientRect().top-1 && row.bottom<=tree.getBoundingClientRect().bottom+1,
    "Locate did not scroll to the selected row");
  // Open a method with a deliberately delayed template and edit the new draft.
  let resolveTemplate;
  app.GetMethodTemplate = () => new Promise(resolve => {resolveTemplate=resolve;});
  const palette = () => find('input[placeholder="搜索命令、方法或收藏..."]');
  const hotkey = key => window.dispatchEvent(new KeyboardEvent("keydown",{key,metaKey:true,bubbles:true,cancelable:true}));
  const tabCount = () => document.querySelectorAll("[data-tab-id]").length;
  const originalCount = tabCount();
  hotkey("k");
  await wait(palette);
  type(palette(),"Echo");
  const item = () => [...document.querySelectorAll("[data-index]")].find(row=>
    [...row.querySelectorAll("span")].some(span=>span.textContent==="Echo"));
  await wait(item);
  item().click();
  await wait(()=>tabCount()===originalCount+1);
  check(!palette(),"Command palette blocked the editor while loading a template");
  const editor = () => find("[data-request-panel] textarea");
  await wait(editor);
  const draft = '{"edited":true}';
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set.call(editor(),draft);
  editor().dispatchEvent(new Event("input",{bubbles:true}));
  resolveTemplate('{"late":true}');
  // Wait for the deferred Wails promise and the resulting React updates.
  await new Promise(resolve=>{const ch=new MessageChannel();ch.port1.onmessage=resolve;ch.port2.postMessage(1);});
  check(editor().value===draft,"Late template overwrote request input");
  hotkey("w");
  await wait(()=>tabCount()===originalCount);
  app.GetMethodTemplate = () => '{"generated":true}';
  click("搜索 Proto",toolbar);
  await wait(search);
  type(search(),"Echo");
  await wait(()=>search().value==="Echo");
  key(search(),"Enter");
  await wait(()=>tabCount()===originalCount+1 && editor()?.value==='{"generated":true}');
  key(search(),"Escape");
  await wait(()=>!search());
  hotkey("w");
  await wait(()=>tabCount()===originalCount);
  delete app.GetMethodTemplate;
  let removed = [];
  app.ListServicesViaReflection = () => [{name:"Remote",fullName:"lab.Remote",methods:[]}];
  app.RemoveReflectionSource = (...args) => removed.push(args);
  document.dispatchEvent(new Event("rpccall:reflection"));
  const reflected = () => tree.querySelector('[title="reflection://127.0.0.1:1"]');
  await wait(reflected);
  click("移除导入来源",reflected().parentElement);
  await wait(()=>find("[data-confirm-dialog]")?.innerText.includes("127.0.0.1:1"));
  click("取消",find("[data-confirm-dialog]"));
  await wait(()=>!find("[data-confirm-dialog]"));
  check(reflected() && !removed.length,"Cancel removed reflected definitions");
  click("移除导入来源",reflected().parentElement);
  await wait(()=>find("[data-confirm-dialog]")?.innerText.includes("反射缓存"));
  click("确认",find("[data-confirm-dialog]"));
  await wait(()=>!reflected());
  check(removed.length===1 && removed[0].join("/")==="sample/127.0.0.1:1","Reflection cache was not cleared for this endpoint");
  let cleared = 0;
  app.ClearProtoSources = () => cleared++;
  await menuItem("清除全部");
  await wait(()=>find("[data-confirm-dialog]")?.innerText.includes("Proto"));
  click("取消",find("[data-confirm-dialog]"));
  await wait(()=>!find("[data-confirm-dialog]"));
  check(!cleared && tree.innerText.includes("Service80"),"Cancel removed sources");
}
