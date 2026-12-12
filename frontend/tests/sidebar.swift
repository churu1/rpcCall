// Run after npm run build. Exercise the shipped CSS and React tree in a fresh,
// nonpersistent macOS WebView with a local, read-only Wails fixture.
import Cocoa
import WebKit

let fixture = #"""
const rows = (n, build) => Array.from({length:n}, (_,i) => build(i+1));
let folders = 0, requestsLoaded = 0;
const app = {
  ListProtoProjects: () => [{id:"sample",name:"Sample"}],
  LoadSavedProtos: () => [{projectId:"sample",path:"/sample/test.proto",
    services:rows(80,i=>({name:"Service"+i,fullName:"local.Service"+i,methods:[]}))}],
  ListCollections: () => rows(folders,id=>({id,name:"Folder "+id,requestCount:50})),
  ListCollectionRequests: id => {
    requestsLoaded++;
    return rows(50,n=>({id:n,name:"Request "+n,collectionId:id}));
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
  const wait = async predicate => {
    for (let i=0;i<150;i++) {
      if (predicate()) return;
      await new Promise(r=>setTimeout(r,20));
    }
    throw Error("Timed out waiting for " + predicate);
  };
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
  refresh(1);
  await wait(()=>find("[data-collection-id]"));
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
