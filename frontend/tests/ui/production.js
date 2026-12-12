{
  const calls = [];
  const buttonLike = (text,scope=document) => [...scope.querySelectorAll("button")].find(el=>el.offsetWidth&&el.textContent.includes(text));
  const review = () => find("[data-confirm-dialog]");
  const response = find("[data-response-panel]");
  const request = find("[data-request-panel]");
  const address = "127.0.0.1:1";
  const target = {projectId:"sample",address,serviceName:"local.Service1",methodName:"Echo"};
  const shortcut = () => request.querySelector("textarea").dispatchEvent(new KeyboardEvent("keydown",
    {bubbles:true,cancelable:true,key:"Enter",metaKey:true}));
  Object.assign(app,{
    PrepareRequest:req=>({...req,environmentId:activeEnv?.id??0,isProduction:!!activeEnv}),
    InvokeRPC:(req,approval)=>{ calls.push({req,approval}); return {body:'{"result":"local-response"}',statusCode:"OK",elapsedMs:1}; },
    ListMetadataProfilesByAddress:()=>[{id:1,name:"Local profile",enabled:true,metadata:[{key:"x-test",value:"old"}],
      sourceRequest:{...target,address:"{{host}}",methodName:"Refresh"}}],
    RefreshMetadataProfileByID:()=>calls.push("metadata"),
    InvokeChain:()=>{calls.push("chain");return {steps:[]};},
    ListServicesViaReflection:()=>{calls.push("reflection");return [];},
  });
  click("发送");
  await wait(()=>response.textContent.includes("local-response"));
  const tabsWidth = (scope,label) => button(label,scope).parentElement.parentElement.clientWidth;
  const resizeRequest = find('[data-split="request"]');
  const sendButton = button("发送");
  const endpoint = [...document.querySelectorAll("input")].find(input=>input.value===address);
  check(endpoint?.clientWidth>=90 && sendButton.getBoundingClientRect().right<=window.innerWidth,
    "Address layout clipped ("+endpoint?.clientWidth+", "+sendButton.getBoundingClientRect().right+" of "+window.innerWidth+")");
  const sidebarHandle = find('[data-split="sidebar"]');
  key(sidebarHandle,"End");
  await wait(()=>sidebarHandle.getAttribute("aria-valuenow")===sidebarHandle.getAttribute("aria-valuemax"));
  check(endpoint.clientWidth>=90 && sendButton.getBoundingClientRect().right<=window.innerWidth,
    "Max sidebar clips address ("+endpoint.clientWidth+", "+sendButton.getBoundingClientRect().right+" of "+window.innerWidth+")");
  sidebarHandle.dispatchEvent(new MouseEvent("dblclick",{bubbles:true}));
  await wait(()=>Number(sidebarHandle.getAttribute("aria-valuenow"))===280);
  key(resizeRequest,"End");
  await wait(()=>Number(resizeRequest.getAttribute("aria-valuenow"))>50);
  check(tabsWidth(response,"响应")>=70,"Response tabs lost ("+tabsWidth(response,"响应")+" px)");
  key(resizeRequest,"Home");
  await wait(()=>Number(resizeRequest.getAttribute("aria-valuenow"))<50);
  check(tabsWidth(request,"请求体")>=70,"Request tabs lost ("+tabsWidth(request,"请求体")+" px)");
  resizeRequest.dispatchEvent(new MouseEvent("dblclick",{bubbles:true}));
  await wait(()=>Number(resizeRequest.getAttribute("aria-valuenow"))===50);
  check(calls.length===1 && !calls[0].approval.confirmedProduction,"Unexpected call count for local request");
  click("无环境");
  await wait(()=>buttonLike("GuardedLocal"));
  buttonLike("GuardedLocal").click();
  await wait(()=>find("#root").innerText.includes("生产环境"));
  const cancel = async title => {
    await wait(()=>review()?.innerText.includes(title));
    check(review().innerText.includes("GuardedLocal") && review().innerText.includes(address),"Review lacks effective target");
    check(document.activeElement.textContent==="取消","Confirmation did not focus Cancel");
    click("取消",review());
    await wait(()=>!review());
  };
  click("发送");
  await cancel("确认发送生产请求");
  check(calls.length===1 && response.textContent.includes("local-response"),"Cancel invoked RPC or cleared previous reply");
  shortcut();
  await wait(()=>review()?.innerText.includes("/local.Service1/Echo"));
  shortcut();
  click("确认执行",review());
  await wait(()=>!review() && calls.length===2 && button("发送"));
  check(calls[1].approval.environmentId===7 && calls[1].approval.confirmedProduction &&
    calls[1].approval.targets[0].address===address && !("body" in calls[1].approval.targets[0]),"Bad approval scope");
  buttonLike("元数据",request).click();
  await wait(()=>button("刷新",request));
  click("刷新",request);
  await cancel("Refresh");
  click("链式调用",request);
  await wait(()=>button("执行链式调用",request));
  click("执行链式调用",request);
  await cancel("确认执行生产链式调用");
  click("请求体",request);
  if (!button("服务端反射",proto.parentElement)) {
    click("更多操作",proto.parentElement);
    await wait(()=>button("服务端反射"));
  }
  click("服务端反射");
  await cancel("确认连接生产反射服务");
  check(calls.length===2,"Unconfirmed operation was sent");
  buttonLike("GuardedLocal").click();
  await wait(()=>button("无环境"));
  click("无环境");
  await wait(()=>!find("#root").innerText.includes("生产环境"));
}
