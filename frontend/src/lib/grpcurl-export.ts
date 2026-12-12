export interface GrpcurlMethod {
  serviceName: string;
  methodName: string;
  fullName: string;
  methodType: string;
}

export interface GrpcurlExportParams {
  address: string;
  method: GrpcurlMethod;
  body: string;
  metadata: { key: string; value: string }[];
  timeoutSec?: number;
  useTls: boolean;
  certPath: string;
  keyPath: string;
  caPath: string;
}

function buildMethodPath(method: GrpcurlMethod): string {
  const { serviceName, methodName, fullName } = method;
  if (fullName && fullName.endsWith(`.${methodName}`)) {
    const prefix = fullName.slice(0, -methodName.length - 1);
    if (prefix) return `${prefix}/${methodName}`;
  }
  if (fullName && fullName.includes("/")) return fullName;
  if (fullName && fullName.includes(".")) {
    const idx = fullName.lastIndexOf(".");
    return `${fullName.slice(0, idx)}/${fullName.slice(idx + 1)}`;
  }
  return `${serviceName}/${methodName}`;
}

// Validate with the native parser, then copy the original tokens. Serializing
// parsed JS numbers would round int64/uint64 values or turn 1e400 into null.
export function formatRequestJson(text: string, pretty = false, stream = false): string {
  const value = JSON.parse(text);
  const batch = stream && Array.isArray(value);
  if (stream && (value === null || (batch && (!value.length || value.includes(null))))) {
    throw new Error("流式请求需要非空消息 / A stream needs at least one non-null message");
  }
  const source = text.trim();
  const input = batch ? source.slice(1,-1) : source;
  const output: string[] = [];
  let depth = 0, previous = "";
  const newline = () => output.push("\n" + "  ".repeat(Math.min(depth,64)));
  for (let i=0; i<input.length;) {
    const c = input[i];
    if (/\s/.test(c)) { i++; continue; }
    const closing = c === "}" || c === "]";
    if (closing) depth--;
    const opened = previous === "{" || previous === "[";
    if (pretty && ((opened && !closing) || (!opened && closing) || previous === ",")) newline();
    if (c === '"') {
      const start = i++;
      while (i < input.length) {
        const char = input[i++];
        if (char === '"') break;
        if (char === "\\") i++;
      }
      output.push(input.slice(start,i));
    } else {
      if (c === "{" || c === "[") depth++;
      if (batch && depth === 0 && c === ",") output.push("\n");
      else if (c === ":" && pretty) output.push(": ");
      else output.push(c);
      i++;
    }
    previous = c;
  }
  return output.join("");
}

function shellQuote(value: string): string {
  if (value === "") return "''";
  if (/^[A-Za-z0-9@%+=:,./_-]+$/.test(value)) return value;
  return `'${value.replace(/'/g, "'\\''")}'`;
}

export function buildGrpcurlCommand(params: GrpcurlExportParams, mode: "local" | "share" = "local"): string {
  const { address, method, body, metadata, useTls, certPath, keyPath, caPath } = params;
  const share = mode === "share";
  if (!address.trim() || address.startsWith("-") || /[\r\n\0]/.test(address)) {
    throw new Error("无效目标地址 / Invalid destination");
  }
  if (useTls && !!certPath !== !!keyPath) {
    throw new Error("请同时设置客户端证书和私钥 / Provide both the client certificate and key");
  }
  const flags: string[] = [];
  if (params.timeoutSec) flags.push("-max-time", String(params.timeoutSec));

  if (!useTls) {
    flags.push("-plaintext");
  } else {
    if (caPath) flags.push("-cacert", shellQuote(share ? "<ca-file>" : caPath));
    if (certPath && keyPath) {
      flags.push("-cert", shellQuote(share ? "<certificate-file>" : certPath),
        "-key", shellQuote(share ? "<key-file>" : keyPath));
    }
  }

  for (const m of metadata) {
    if (!m.key.trim()) continue;
    flags.push("-H", shellQuote(share ? "<metadata-key>: <value>" : m.key.trim() + ": " + m.value));
  }
  const clientStream = method.methodType === "client_streaming" || method.methodType === "bidi_streaming";
  const payload = share ? "<request-json>" : formatRequestJson(body,false,clientStream);
  flags.push("-d", shellQuote(payload));

  const methodPath = buildMethodPath(method).replace(/^\//,"");
  if (!/^[a-zA-Z_]\w*(?:\.[a-zA-Z_]\w*)*\/[a-zA-Z_]\w*$/.test(methodPath)) {
    throw new Error("无效方法路径 / Invalid method path");
  }
  return ["grpcurl", ...flags, shellQuote(share ? "<address>" : address), methodPath].join(" ");
}
