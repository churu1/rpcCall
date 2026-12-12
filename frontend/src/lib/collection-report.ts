import type { BatchResult } from "./collection-assertions";

interface BatchReport {
  collection: string;
  startedAt: string;
  total: number;
  stopped: boolean;
  results: BatchResult[];
}

function escapeHTML(text: string) {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}

export function formatCollectionReport(report: BatchReport, format: "json" | "html", language = "zh") {
  const { collection, startedAt, total, stopped } = report;
  // Export only report columns. RPC errors, bodies and assertion values may contain credentials.
  const results = report.results.map(({ name, method, statusCode, elapsedMs, passed, checks }) => ({
    name, method, statusCode, elapsedMs, passed,
    assertions: checks.length,
    failedAssertions: checks.flatMap((check, i) => check.passed ? [] : [i + 1]),
  }));
  const passed = results.filter(r => r.passed).length;
  const failed = results.length - passed;
  const skipped = total - results.length;
  if (format === "json") {
    return JSON.stringify({ collection, startedAt, stopped, total, passed, failed, skipped, results }, null, 2);
  }
  const zh = language.startsWith("zh");
  const passLabel = zh ? "通过" : "Passed";
  const failLabel = zh ? "失败" : "Failed";
  const columns = zh
    ? ["请求", "方法", "状态码", "耗时", "断言数", "失败断言序号", "结果"]
    : ["Request", "Method", "Status", "Latency", "Assertions", "Failed rule #", "Result"];
  const title = escapeHTML(collection);
  return `<!DOCTYPE html>
<html lang="${zh ? "zh" : "en"}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>RpcCall · ${title}</title><style>body{font:14px/1.6 system-ui;margin:4%;color:#1e293b}h1,td{overflow-wrap:anywhere}table{width:100%;border-collapse:collapse}th,td{padding:8px;text-align:left;border-bottom:1px solid #e2e8f0}th{background:#f1f5f9}.pass{color:#067647}.fail{color:#b42318}</style></head>
<body><h1>${title}</h1><p>RpcCall · ${escapeHTML(startedAt)}${stopped ? (zh ? " · 已停止" : " · Stopped") : ""}</p>
<p>${zh ? "总数" : "Total"} ${total} · ${passLabel} ${passed} · ${failLabel} ${failed} · ${zh ? "未完成" : "Incomplete"} ${skipped}</p>
<table><thead><tr>${columns.map(c => "<th>" + c + "</th>").join("")}</tr></thead><tbody>
${results.map(r => `<tr><td>${escapeHTML(r.name)}</td><td>${escapeHTML(r.method)}</td><td>${escapeHTML(r.statusCode)}</td>
<td>${r.elapsedMs} ms</td><td>${r.assertions}</td><td>${r.failedAssertions.join(", ") || "—"}</td>
<td class="${r.passed ? "pass" : "fail"}">${r.passed ? passLabel : failLabel}</td></tr>`).join("\n")}
</tbody></table></body></html>`;
}
