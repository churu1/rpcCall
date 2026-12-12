// Run after npm run build. Exercise the shipped CSS and React tree in a fresh,
// nonpersistent macOS WebView with an in-memory Wails fixture.
import Cocoa
import WebKit

let fixture = #"""
const rows = (n, build) => Array.from({length:n}, (_,i) => build(i+1));
const method = {serviceName:"local.Service1",methodName:"Echo",methodType:"unary",fullName:"local.Service1.Echo"};
localStorage.setItem("rpccall-lang","zh");
localStorage.setItem("rpccall:request-drafts:v1",JSON.stringify({
  version:1,activeIndex:0,tabs:[{title:"Echo",projectId:"sample",method,requestBody:"{}",
    address:"127.0.0.1:1",timeoutSec:7,metadata:[]}]
}));
let folders = 0, requestsLoaded = 0;
let created, saved;
const app = {
  ListProtoProjects: () => [{id:"sample",name:"Sample"}],
  LoadSavedProtos: () => [{projectId:"sample",path:"/sample/test.proto",
    services:rows(80,i=>({name:"Service"+i,fullName:"local.Service"+i,methods:i===1?[method]:[]}))}],
  SaveCollection: name => created = {id:1,name,requestCount:0},
  SaveRequestToCollection: request => saved = {...request,id:1},
  ListCollections: () => created ? [{...created,requestCount:saved?1:0}] : rows(folders,id=>({id,name:"Folder "+id,requestCount:50})),
  ListCollectionRequests: id => {
    requestsLoaded++;
    return rows(50,n=>({...saved,id:n,name:"Request "+n,collectionId:id}));
  },
  CheckProtoChanges: () => ({changed:false}),
  GetDefaultAddress: () => "",
};
window.go={ main:{ App:new Proxy(app,{get:(target,key)=>async (...args)=>target[key]?.(...args) ?? null}) } };
window.runtime={EventsOn:()=>()=>{}, EventsOff:()=>{}};
"""#

let checks = #"""
(async () => {
  const find = s => document.querySelector(s);
  // WebKit throttles timers in offscreen windows. Wait for the DOM change itself.
  const wait = predicate => new Promise((resolve,reject) => {
    const observer = new MutationObserver(check);
    const timer = setTimeout(()=>finish(Error("Timed out waiting for " + predicate)),3000);
    function finish(error) {
      observer.disconnect();
      clearTimeout(timer);
      if (error) reject(error); else resolve();
    }
    function check() {
      const root = find("#root");
      if (root.textContent.includes("界面渲染出错")) finish(Error(root.innerText));
      else if (predicate()) finish();
    }
    observer.observe(document.body,{childList:true,subtree:true,attributes:true,characterData:true});
    check();
  });
  const check = (value,message) => { if (!value) throw Error(message); };
  const refresh = n => {
    folders=n;
    document.dispatchEvent(new Event("rpccall:collections-changed"));
  };
  await wait(()=>find("[data-collection-list]") && document.body.innerText.includes("Service80"));
  const panel = find("[data-collection-panel]"), header = panel.querySelector("button");
  const sidebar = panel.parentElement, list = find("[data-collection-list]");
  const tree = [...panel.previousElementSibling.querySelectorAll("div")].find(el=>
    getComputedStyle(el).overflowY==="auto" && el.scrollHeight>el.clientHeight);
  const bounded = () => check(panel.offsetHeight <= sidebar.clientHeight * 0.4 + 1 &&
    tree.clientHeight > 50, "Favorites pushed the service tree out of view");
  bounded();
  const empty = panel.offsetHeight;
  const dialog = () => find("[data-collection-dialog]");
  const save = () => dialog()?.querySelector("button.ui-btn-primary");
  const close = async () => {
    dialog().querySelector('button[aria-label="关闭"]').click();
    await wait(()=>!dialog());
  };
  const openSave = async () => {
    find('button[title="保存请求到集合"]').click();
    await wait(()=>dialog()?.querySelector("input")?.value==="local.Service1/Echo");
  };
  await openSave();
  check(save().disabled,"Cannot save without a collection");
  await close();
  panel.querySelector('button[title="新建集合"]').click();
  await wait(()=>dialog()?.querySelector("input")===document.activeElement);
  const field = dialog().querySelector("input");
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(field,"First");
  field.dispatchEvent(new Event("input",{bubbles:true}));
  await wait(()=>save()?.disabled===false);
  save().click();
  await wait(()=>!dialog() && find('[data-collection-id] button[title="First"]'));
  await openSave();
  await wait(()=>save()?.disabled===false);
  save().click();
  await wait(()=>!dialog() && find('[data-collection-id] button[title="运行集合"]'));
  check(saved.collectionId===created.id && saved.methodName==="Echo" && saved.timeoutSec===7,"Lost request context");
  check(requestsLoaded===0,"Saving expanded a collection");
  created=undefined;
  refresh(1);
  await wait(()=>find('[data-collection-id] button[title="Folder 1"]'));
  check(empty < sidebar.clientHeight*0.3 && panel.offsetHeight < sidebar.clientHeight*0.3, "Small collections stretched");
  await wait(()=>find("[data-collection-id] button"));
  check(requestsLoaded===0,"Fetched collapsed contents");
  find("[data-collection-id] button").click();
  await wait(()=>find('[data-request-id="50"]'));
  bounded();
  list.scrollTop=1e6;
  check(list.scrollTop>0 && find('[data-request-id="50"]').getBoundingClientRect().bottom <= innerHeight+1, "Last request hidden");
  find("[data-collection-id] button").click();
  refresh(80);
  await wait(()=>find('[data-collection-id="80"]'));
  bounded();
  const top=header.getBoundingClientRect().top;
  list.scrollTop=1e6;
  const end=list.scrollTop;
  check(end>0 && tree.scrollTop===0 && header.getBoundingClientRect().top===top &&
    find('[data-collection-id="80"]').getBoundingClientRect().bottom<=innerHeight+1,"Cannot reach final folder");
  tree.scrollTop=1e6;
  check(tree.scrollTop>0 && list.scrollTop===end,"Scroll areas are coupled");
  const before=tree.clientHeight;
  header.click();
  await wait(()=>!find("[data-collection-list]"));
  check(tree.clientHeight>before,"Fold did not return space");
  header.click();
  await wait(()=>find('[data-collection-id="80"]'));
  bounded();
  const first = find('[data-collection-id="1"]');
  for (const label of ["重命名","删除"]) {
    first.querySelector('button[title="更多操作"]').click();
    const action = () => [...document.querySelectorAll('[role="dialog"] button')]
      .find(button=>button.textContent.trim()===label);
    await wait(action);
    action().click();
    await wait(()=>dialog()?.innerText.includes(label));
    await close();
    check(first.isConnected,"Closing the action removed the collection");
  }
  first.querySelector('button[title="运行集合"]').click();
  await wait(()=>dialog()?.innerText.includes("Request 50"));
  await close();
  window.webkit.messageHandlers.result.postMessage("PASS");
})().catch(e=>window.webkit.messageHandlers.result.postMessage(String(e)));
"""#

final class Results: NSObject, WKScriptMessageHandler {
    var remaining = 2
    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        let size = message.webView?.frame.size ?? .zero
        print("Collection sidebar \(Int(size.width)) × \(Int(size.height))", message.body)
        if message.body as? String != "PASS" { exit(1) }
        remaining -= 1
        if remaining == 0 { exit(0) }
    }
}

let results = Results()
let directory = URL(fileURLWithPath: "dist/assets", isDirectory: true)
let files = try FileManager.default.contentsOfDirectory(at: directory, includingPropertiesForKeys: nil)
func asset(_ ext: String) throws -> String {
    guard let url = files.first(where: { $0.lastPathComponent.hasPrefix("index-") && $0.pathExtension == ext }) else {
        fatalError("Run npm run build first")
    }
    return try String(contentsOf: url, encoding: .utf8)
}

let js = try asset("js").replacingOccurrences(of: "</script", with: "<\\/script")
let css = try asset("css")
let _ = NSApplication.shared
var views: [WKWebView] = []
for (width, height, scale) in [(1280,800,100), (900,600,150)] {
    let config = WKWebViewConfiguration()
    config.websiteDataStore = .nonPersistent()
    config.userContentController.add(results, name: "result")
    let webView = WKWebView(frame: NSRect(x: 0, y: 0, width: width, height: height), configuration: config)
    let html = """
    <!doctype html><meta charset="utf-8"><style>\(css)</style><div id="root"></div>
    <script>localStorage.setItem("rpccall-font-scale","\(scale)");\(fixture)</script>
    <script type="module">\(js)</script><script>\(checks)</script>
    """
    webView.loadHTMLString(html, baseURL: URL(string: "https://localhost/"))
    views.append(webView)
}
RunLoop.main.run(until: Date(timeIntervalSinceNow: 12))
print("Timed out waiting for WebKit")
exit(1)
