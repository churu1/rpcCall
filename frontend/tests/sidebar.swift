// Run after npm run build. Exercise the shipped CSS and React tree in a fresh,
// nonpersistent macOS WebView with an in-memory Wails fixture.
import Cocoa
import WebKit

let fixture = #"""
const rows = (n, build) => Array.from({length:n}, (_,i) => build(i+1));
const method = {serviceName:"local.Service1",methodName:"Echo",methodType:"unary",fullName:"local.Service1.Echo"};
localStorage.setItem("rpccall-lang","zh");
const startCollapsed = localStorage.getItem("rpccall-font-scale")==="150";
if (startCollapsed) {
  localStorage.setItem("rpccall:proto-collapsed","true");
  localStorage.setItem("rpccall:collections-collapsed","true");
}
localStorage.setItem("rpccall:request-drafts:v1",JSON.stringify({
  version:1,activeIndex:0,tabs:[{title:"Echo",projectId:"sample",method,requestBody:"{}",
    address:"127.0.0.1:1",timeoutSec:7,metadata:[]}]
}));
let folders = 0, requestsLoaded = 0;
let created, saved, renamed;
const projects = [{id:"sample",name:"Sample"}, {id:"other",name:"Other"}];
const guardedEnv = {id:7,name:"GuardedLocal",color:"",isProduction:true,variables:{host:"127.0.0.1:1"}};
let activeEnv = null;
const app = {
  ListEnvironments: () => [guardedEnv],
  GetActiveEnvironment: () => activeEnv,
  SetActiveEnvironment: id => {activeEnv=id ? guardedEnv : null;},
  ListProtoProjects: () => projects,
  RenameProtoProject: (id,name) => renamed = {id,name},
  CreateProtoProject: name => ({id:"new",name}),
  LoadSavedProtos: id => id==="sample" ? [
    {projectId:id,path:"/sample/test.proto",
      services:rows(80,i=>({name:"Service"+i,fullName:"local.Service"+i,methods:i===1?[method]:[]}))},
    {projectId:id,path:"/sample/types.proto",services:[]},
    {projectId:id,path:"/other/another.proto",services:[]},
  ] : [],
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

let scenarios = try ["collections","proto","history","diff","tabs","production","export","guide"].map {
    try String(contentsOfFile: "tests/ui/\($0).js", encoding: .utf8)
}.joined(separator: "\n")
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
  const type = (field,value) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(field,value);
    field.dispatchEvent(new Event("input",{bubbles:true}));
  };
  const key = (field,key) => field.dispatchEvent(new KeyboardEvent("keydown",{key,bubbles:true}));
  const refresh = n => {
    folders=n;
    document.dispatchEvent(new Event("rpccall:collections-changed"));
  };
  await wait(()=>find("[data-collection-list]") && find("#root").textContent.includes("Service80"));
  const panel = find("[data-collection-panel]"), header = panel.querySelector("button");
  const sidebar = panel.parentElement, list = find("[data-collection-list]");
  const tree = find("#proto-list"), proto = find('[aria-controls="proto-list"]');
  const picker = find("[data-project-picker]");
  check(proto?.textContent.trim()==="Proto (2)" && tree && picker,"Expected two directory groups and a project picker");
  if (startCollapsed) {
    check(!list.clientHeight && !tree.clientHeight,"Ignored saved collapse settings");
    header.click();
    proto.click();
    await wait(()=>list.clientHeight && tree.clientHeight);
  } else {
    check(proto.parentElement.querySelectorAll("button").length>=6,"Default Proto toolbar lost an action");
  }
  const edit = () => picker.querySelector('button[title="重命名项目"]').click();
  const input = () => picker.querySelector("input");
  const confirm = () => picker.querySelector('button[title="保存"]');
  edit();
  await wait(()=>input() && input()===document.activeElement);
  check(input().value==="Sample" && input().selectionEnd===6 && input().selectionStart===0,"Wrong project preselection");
  check(["autocomplete","autocorrect","autocapitalize"].every(k=>input().getAttribute(k)==="off") &&
    !input().spellcheck,"Project input has browser suggestions enabled");
  for (const invalid of ["   "," Other "]) {
    type(input(),invalid);
    await wait(()=>confirm().disabled && picker.querySelector('[role="alert"]'));
    key(input(),"Enter");
  }
  key(input(),"Escape");
  await wait(()=>!input());
  check(!renamed && picker.querySelector("select").value==="sample","Cancel or validation changed the project");
  edit();
  await wait(input);
  type(input(),"  示例项目  ");
  await wait(()=>!confirm().disabled);
  input().dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",isComposing:true,bubbles:true}));
  check(!renamed,"Confirmed a project while entering an IME candidate");
  key(input(),"Enter");
  await wait(()=>picker.querySelector("option:checked")?.textContent==="示例项目");
  check(renamed.id==="sample" && renamed.name==="示例项目" && picker.querySelector("select").value==="sample",
    "Rename changed project identity");
  check(tree.textContent.includes("Service80"),"Rename cleared the loaded service tree");
  const bounded = () => check(panel.offsetHeight <= sidebar.clientHeight * 0.4 + 1 &&
    tree.clientHeight > 50, "Favorites pushed the service tree out of view");
  bounded();
  const empty = panel.offsetHeight;
  const dialog = () => find("[data-modal-dialog]");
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
  type(dialog().querySelector("input"),"First");
  await wait(()=>save()?.disabled===false);
  save().click();
  await wait(()=>!dialog() && find('[data-collection-id] button[title="First"]'));
  await openSave();
  await wait(()=>save()?.disabled===false);
  save().click();
  await wait(()=>!dialog() && find('[data-collection-id] button[title="运行集合"]'));
  check(saved.collectionId===created.id && saved.methodName==="Echo" && saved.timeoutSec===7 &&
    saved.projectId==="sample","Lost request context");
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
  await wait(()=>!list.clientHeight);
  check(tree.clientHeight>before,"Fold did not return space");
  header.click();
  await wait(()=>list.clientHeight>0);
  check(list.scrollTop===end,"Lost collection scroll position");
  bounded();
  const first = find('[data-collection-id="1"]');
  first.querySelector("button").click();
  await wait(()=>find('[data-request-id="50"]'));
  const service = [...tree.querySelectorAll("span")].find(el=>el.textContent==="Service1");
  service.click();
  await wait(()=>tree.innerText.includes("Echo"));
  tree.scrollTop=180;
  list.scrollTop=125;
  proto.click();
  await wait(()=>!tree.clientHeight);
  check(picker.offsetHeight && panel.clientHeight>sidebar.clientHeight*0.6 &&
    Math.abs(panel.getBoundingClientRect().bottom-sidebar.getBoundingClientRect().bottom)<2,"Favorites did not fill sidebar");
  header.click();
  await wait(()=>!list.clientHeight);
  check(proto.offsetHeight && header.offsetHeight && picker.offsetHeight,"Both headers must stay reachable");
  check(localStorage.getItem("rpccall:proto-collapsed")==="true" &&
    localStorage.getItem("rpccall:collections-collapsed")==="true","Collapse preferences not saved");
  proto.click();
  await wait(()=>tree.clientHeight>0);
  header.click();
  await wait(()=>list.clientHeight>0);
  check(tree.innerText.includes("Echo") && list.innerText.includes("Request 50") && requestsLoaded===2,
    "Collapsing reset a service or collection");
  check(tree.scrollTop===180 && list.scrollTop===125,"Folding both panels lost list positions");
  check(localStorage.getItem("rpccall:proto-collapsed")==="false" &&
    localStorage.getItem("rpccall:collections-collapsed")==="false","Expand preferences not saved");
  bounded();
  const resize = width => {
    sidebar.nextElementSibling.dispatchEvent(new MouseEvent("mousedown",{bubbles:true}));
    document.dispatchEvent(new MouseEvent("mousemove",{clientX:width}));
    document.dispatchEvent(new MouseEvent("mouseup"));
  };
  resize(180);
  await wait(()=>sidebar.offsetWidth===180);
  for (const el of [picker,proto.parentElement,header.parentElement]) {
    check(el.scrollWidth<=el.clientWidth+1,"Toolbar overflows narrow sidebar");
  }
  check(header.clientWidth>=65,"Favorites label has only "+header.clientWidth+" px at 180px");
  const more = proto.parentElement.querySelector('button[title="更多操作"]');
  check(more && more.offsetWidth>0,"Missing narrow Proto menu");
  more.click();
  await wait(()=>find('[role="dialog"]'));
  for (const label of ["导入 Proto 文件","导入 Proto 目录","服务端反射","重新加载","清除全部"]) {
    check([...document.querySelectorAll('[role="dialog"] button, [data-proto-panel] button')]
      .some(el=>el.offsetWidth && (el.title===label || el.textContent.trim()===label)), "Missing action: "+label);
  }
  more.click();
  await wait(()=>!find('[role="dialog"]'));
  check(tree.clientHeight>0,"Toolbar click toggled Proto");
  resize(280);
  await wait(()=>sidebar.offsetWidth===280);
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
  const button = (label,scope=document) => [...scope.querySelectorAll("button")]
    .find(el => el.textContent.trim()===label || el.title===label || el.getAttribute("aria-label")===label);
  const click = (label,scope) => {
    const el = button(label,scope);
    check(el && el.clientWidth && !el.disabled, "Unavailable button: "+label);
    el.click();
  };
  \#(scenarios)
  picker.querySelector('button[title="新建项目"]').click();
  await wait(input);
  type(input(),"New");
  await wait(()=>!confirm().disabled);
  confirm().click();
  await wait(()=>find("[data-project-picker] select")?.value==="new");
  check(proto.textContent.trim()==="Proto (0)" && !tree.textContent.includes("Service80"),"New project retained previous groups");
  window.webkit.messageHandlers.result.postMessage("PASS");
})().catch(e=>window.webkit.messageHandlers.result.postMessage(String(e)));
"""#

final class Results: NSObject, WKScriptMessageHandler {
    var remaining = 2
    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        let size = message.webView?.frame.size ?? .zero
        print("RpcCall WebKit \(Int(size.width)) × \(Int(size.height))", message.body)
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
