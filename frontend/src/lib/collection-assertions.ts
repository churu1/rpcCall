export const statusCodes = [
  "OK", "Canceled", "Unknown", "InvalidArgument", "DeadlineExceeded", "NotFound", "AlreadyExists",
  "PermissionDenied", "ResourceExhausted", "FailedPrecondition", "Aborted", "OutOfRange",
  "Unimplemented", "Internal", "Unavailable", "DataLoss", "Unauthenticated",
];

export interface Assertion {
  kind: "status" | "field" | "latency";
  value: string;
  path?: string;
}

interface Check {
  passed: boolean;
  message: string;
}

// Accept copied paths, including quoted map keys. Avoid executing user expressions.
function pathParts(path: string): string[] | null {
  const parts: string[] = [];
  const token = /(?:^|\.)([^.\[\]]+)|\[(\d+|"(?:[^"\\]|\\.)*")\]/gy;
  let index = path.startsWith("$.") || path.startsWith("$[") || path === "$" ? 1 : 0;
  while (index < path.length) {
    token.lastIndex = index;
    const match = token.exec(path);
    if (!match) return null;
    const key = match[1] ?? match[2];
    if (match[2]?.startsWith('"')) {
      try { parts.push(JSON.parse(key)); } catch { return null; }
    } else {
      parts.push(key);
    }
    index = token.lastIndex;
  }
  return path ? parts : null;
}

function fieldAt(body: unknown, path: string) {
  let item = body;
  for (const key of pathParts(path) ?? []) {
    if (item === null || typeof item !== "object" || !Object.prototype.hasOwnProperty.call(item, key)) return undefined;
    item = (item as Record<string, unknown>)[key];
  }
  return item;
}

function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object" || Array.isArray(a) !== Array.isArray(b)) return false;
  const left = Object.entries(a);
  return left.length === Object.keys(b).length && left.every(([k, v]) =>
    Object.prototype.hasOwnProperty.call(b, k) && sameValue(v, (b as Record<string, unknown>)[k])
  );
}

function expectedValue(value: string): unknown {
  try { return JSON.parse(value); } catch { return value; }
}

export function validAssertion(rule: Assertion): boolean {
  if (!rule || typeof rule.value !== "string" || !rule.value.trim()) return false;
  switch (rule.kind) {
    case "status": return statusCodes.includes(rule.value);
    case "latency": return /^\d+$/.test(rule.value) && Number.isSafeInteger(Number(rule.value));
    case "field": return typeof rule.path === "string" && !!pathParts(rule.path.trim());
    default: return false;
  }
}

export function parseAssertions(raw: string): Assertion[] | null {
  if (typeof raw !== "string") return raw == null ? [] : null;
  if (!raw.trim()) return [];
  try {
    const rules = JSON.parse(raw);
    return Array.isArray(rules) && rules.every(validAssertion) ? rules : null;
  } catch {
    return null;
  }
}

type ResponseData = Pick<GrpcResponse, "statusCode" | "body" | "elapsedMs">;

export function evaluateAssertions(raw: string, response: ResponseData, language = "zh", methodType?: string): Check[] {
  const rules = parseAssertions(raw);
  const zh = language.startsWith("zh");
  if (!rules) return [{ passed: false, message: zh ? "断言配置无效" : "Invalid assertions" }];
  let body: unknown;
  let singleStreamMessage = false;
  if (rules.some(r => r.kind === "field")) {
    const delimiter = "\n---\n";
    const stream = methodType === "server_streaming" || methodType === "bidi_streaming";
    try {
      const multiple = response.body.includes(delimiter);
      body = multiple ? response.body.split(delimiter).map(message => JSON.parse(message)) : JSON.parse(response.body);
      singleStreamMessage = stream && !multiple;
    } catch { /* Non-JSON bodies fail field assertions. */ }
  }
  return rules.map(rule => {
    switch (rule.kind) {
      case "status":
        return { passed: response.statusCode === rule.value, message: (zh ? "状态码" : "Status") + " = " + rule.value };
      case "latency":
        return { passed: response.elapsedMs <= Number(rule.value), message: (zh ? "耗时" : "Latency") + " ≤ " + rule.value + " ms" };
      case "field": {
        const path = rule.path!.trim();
        // A single streamed message appears as an object in the tree but can also be asserted by index.
        const indexed = singleStreamMessage && /^\$?\[0\]/.test(path);
        const actual = fieldAt(indexed ? [body] : body, path);
        const passed = sameValue(actual, expectedValue(rule.value));
        const tip = actual === undefined ? (zh ? "（字段不存在）" : " (missing)") : "";
        return { passed, message: path + " = " + rule.value + tip };
      }
    }
  });
}

export interface BatchResult {
  name: string;
  method: string;
  statusCode: string;
  elapsedMs: number;
  passed: boolean;
  checks: Check[];
  error?: string;
}

export async function runCollection(
  requests: SavedRequest[],
  signal: AbortSignal,
  invoke: (request: SavedRequest, signal: AbortSignal) => Promise<GrpcResponse>,
  onResult: (result: BatchResult) => void,
  language = "zh",
) {
  for (const request of requests) {
    if (signal.aborted) return;
    const label = { name: request.name, method: request.serviceName + "/" + request.methodName };
    let result: BatchResult;
    try {
      const response = await invoke(request, signal);
      if (signal.aborted) return;
      const checks = evaluateAssertions(request.assertions, response, language, request.methodType);
      // Only an explicit status rule may turn an expected non-OK response into a pass.
      const expectsStatus = parseAssertions(request.assertions)?.some(rule => rule.kind === "status");
      const acceptedStatus = response.statusCode === "OK" ? !response.error : !!expectsStatus;
      const passed = acceptedStatus && checks.every(c => c.passed);
      result = { ...label, statusCode: response.statusCode, elapsedMs: response.elapsedMs, checks, passed, error: response.error };
    } catch (err) {
      if (signal.aborted) return;
      result = { ...label, statusCode: "ERROR", elapsedMs: 0, checks: [], passed: false, error: String(err) };
    }
    onResult(result);
  }
}
