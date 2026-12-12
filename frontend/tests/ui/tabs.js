{
  const hotkey = (key,shiftKey=false) => window.dispatchEvent(new KeyboardEvent("keydown",{metaKey:true,shiftKey,key,bubbles:true,cancelable:true}));
  const tabs = () => [...document.querySelectorAll("[data-tab-id]")];
  const active = () => find('[data-tab-id][aria-current="page"]');
  const count = tabs().length;
  const original = active()?.dataset.tabId;
  check(!!original,"Expected an active request");
  hotkey("d");
  await wait(()=>tabs().length===count+1 && active()?.innerText.includes("副本"));
  const copyId = active().dataset.tabId;
  check(copyId!==original,"Duplicate shared a tab id");
  hotkey("w");
  await wait(()=>tabs().length===count);
  hotkey("T",true);
  await wait(()=>tabs().length===count+1 && active()?.innerText.includes("副本"));
  check(active().dataset.tabId!==copyId,"Reopened draft reused an async callback target");
  active().dispatchEvent(new MouseEvent("contextmenu",{bubbles:true,clientX:window.innerWidth-4,clientY:50}));
  await wait(()=>find("[data-tab-menu]"));
  const menu = find("[data-tab-menu]");
  check(menu.getBoundingClientRect().right<=window.innerWidth,"Tab menu overflows right edge");
  click("复制请求",menu);
  await wait(()=>tabs().length===count+2);
  hotkey("w");
  await wait(()=>tabs().length===count+1);
  hotkey("w");
  await wait(()=>tabs().length===count);
  const handle = name => find('[data-split="'+name+'"]');
  for (const [name,keyName,field] of [["sidebar","ArrowRight","sidebar"],["request","ArrowRight","request"],["history","ArrowUp","history"]]) {
    const h = handle(name);
    check(h?.getAttribute("role")==="separator","Missing split handle "+name);
    const value = () => Number(h.getAttribute("aria-valuenow"));
    const before = value();
    key(h,keyName);
    await wait(()=>value()>before);
    check(Number(localStorage.getItem("rpccall:pane:"+field))===value(),"Pane size was not persisted");
    h.dispatchEvent(new MouseEvent("dblclick",{bubbles:true}));
    await wait(()=>value()===before);
  }
  check(find("[data-request-panel]").clientWidth>175 && find("[data-response-panel]").clientWidth>175,"Unusable split at narrow width");
}
