{
  const secret="only-for-the-local-test";
  const fullNumber="18446744073709551615";
  let copied;
  window.runtime.ClipboardSetText=async text => {copied=text;return true;};
  app.PrepareRequest = req => ({...req,environmentId:0,isProduction:false,useTls:true,certPath:"lab.cert",
    keyPath:"lab.key",caPath:"lab.ca",metadata:[{key:"private-key",value:secret}],body:'{"id":'+fullNumber+'}'});
  click("导出 grpcurl 命令");
  await wait(()=>dialog()?.querySelector("pre")?.textContent.includes("<address>"));
  const output = () => dialog().querySelector("pre").textContent;
  const template = output();
  for(const marker of [secret,fullNumber,"lab.cert","private-key","127.0.0.1"]) {
    check(!dialog().textContent.includes(marker),"Exposed a secret in shared command");
  }
  click("复制脱敏模板",dialog());
  await wait(()=>copied===template && button("已复制",dialog()) && !button("完整命令",dialog()).disabled);
  click("完整命令",dialog());
  await wait(()=>output().includes(secret));
  check(output().includes(fullNumber) && !output().includes("-insecure"),"Bad full command");
  click("复制完整命令",dialog());
  await wait(()=>copied===output() && button("已复制",dialog()));
  await close();
  click("预览实际请求");
  await wait(()=>button("显示敏感内容",dialog()||document));
  check(!dialog().innerText.includes(secret) && !dialog().innerText.includes(fullNumber),"Preview leaked fields");
  click("显示敏感内容",dialog());
  await wait(()=>dialog()?.innerText.includes(secret));
  check(dialog().innerText.includes(fullNumber),"Missing exact preview body");
  await close();
}
