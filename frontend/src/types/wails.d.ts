declare interface MethodSchema {
  input: string;
  output: string;
  comment: string;
  messages: Record<string, {
    number: number;
    name: string;
    jsonName: string;
    type: string;
    rule: string;
    oneof: string;
    comment: string;
    message: string;
    values?: string[];
  }[]>;
}

declare interface AIConfig {
  endpoint: string;
  apiKey: string;
  model: string;
}

declare interface AddressTLSSettings {
  address: string;
  useTls: boolean;
  certPath: string;
  keyPath: string;
  caPath: string;
}

declare interface CallTarget {
  address: string;
  projectId: string;
  serviceName: string;
  methodName: string;
}

declare interface CallReview {
  environmentId: number;
  confirmedProduction: boolean;
  targets: CallTarget[];
}

declare interface GrpcRequest {
  requestId: string;
  methodType: string;
  tlsAddress: string;
  environmentId?: number;
  isProduction?: boolean;
  projectId: string;
  address: string;
  serviceName: string;
  methodName: string;
  body: string;
  metadata: { key: string; value: string }[];
  useTls: boolean;
  certPath: string;
  keyPath: string;
  caPath: string;
  timeoutSec: number;
}

declare interface TimingDetail {
  connectMs: number;
  serializeMs: number;
  rpcMs: number;
  totalMs: number;
}

declare interface FieldInfo {
  fieldNumber: number;
  name: string;
  typeName: string;
  repeated: boolean;
  mapEntry: boolean;
}

declare interface GrpcResponse {
  body: string;
  headers: { key: string; value: string }[];
  trailers: { key: string; value: string }[];
  statusCode: string;
  elapsedMs: number;
  error?: string;
  timing?: TimingDetail;
}

declare interface RequestValidationError {
  path: string;
  line: number;
  column: number;
  expected: string;
  actual: string;
  message: string;
}

declare interface BenchmarkVariable {
  name: string;
  type: 'sequence' | 'random_int' | 'random_string' | 'list';
  min: number;
  max: number;
  values: string[];
}

declare interface BenchmarkConfig {
  mode: 'count' | 'duration' | 'qps';
  concurrency: number;
  totalRequests: number;
  durationSec: number;
  targetQps: number;
  rampUpEnabled: boolean;
  rampUpStepSec: number;
  rampUpStepAdd: number;
  variables: BenchmarkVariable[];
}

declare interface BenchmarkProgress {
  elapsedMs: number;
  totalSent: number;
  totalSuccess: number;
  totalError: number;
  currentQps: number;
  avgLatencyMs: number;
  p50Ms: number;
  p90Ms: number;
  p99Ms: number;
  minLatencyMs: number;
  maxLatencyMs: number;
  errorCodes: Record<string, number>;
}

declare interface LatencyBucket {
  labelMs: string;
  count: number;
}

declare interface BenchmarkResult extends BenchmarkProgress {
  concurrency: number;
  durationMs: number;
  latencyBuckets: LatencyBucket[];
}

declare interface BenchmarkHistoryEntry {
  id: number;
  address: string;
  serviceName: string;
  methodName: string;
  config: BenchmarkConfig;
  result: BenchmarkResult;
  createdAt: string;
}

declare interface ChainStep {
  timeoutSec: number;
  tlsAddress: string;
  projectId: string;
  address: string;
  serviceName: string;
  methodName: string;
  body: string;
  metadata: { key: string; value: string }[];
  useTls: boolean;
  certPath: string;
  keyPath: string;
  caPath: string;
}

declare interface ChainStepResult {
  index: number;
  statusCode: string;
  body: string;
  elapsedMs: number;
  error?: string;
}

declare interface ChainResult {
  steps: ChainStepResult[];
}

declare interface ChainTemplate {
  id: number;
  name: string;
  stepsJson: string;
  createdAt: string;
}

declare interface MockRule {
  serviceName: string;
  methodName: string;
  statusCode: string;
  delayMs: number;
  responseBody: string;
}

declare interface Environment {
  color: string;
  isProduction: boolean;
  id: number;
  name: string;
  variables: Record<string, string>;
  isActive: boolean;
  createdAt: string;
}

declare interface AppCollection {
  requestCount: number;
  requestIds?: string;
  id: number;
  name: string;
  createdAt: string;
}

declare interface SavedRequest {
  projectId: string;
  timeoutSec: number;
  tlsAddress?: string;
  assertions: string;
  id: number;
  collectionId: number;
  name: string;
  address: string;
  serviceName: string;
  methodName: string;
  methodType: string;
  requestBody: string;
  metadata: string;
  useTls: boolean;
  certPath: string;
  keyPath: string;
  caPath: string;
  createdAt: string;
}

declare interface MetadataMapping {
  path: string;
  key: string;
  template: string;
  enabled: boolean;
}

declare interface MetadataSourceRequest {
  projectId: string;
  address: string;
  serviceName: string;
  methodName: string;
  methodType: string;
  body: string;
  metadata: { key: string; value: string }[];
  useTls: boolean;
  certPath: string;
  keyPath: string;
  caPath: string;
  timeoutSec: number;
}

declare interface MetadataProfile {
  id: number;
  address: string;
  name: string;
  metadata: { key: string; value: string }[];
  mappings: MetadataMapping[];
  sourceRequest: MetadataSourceRequest;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
}

declare type DecodeEncoding = "auto" | "hex" | "base64" | "escape" | "raw";
declare type DecodeTarget = "input" | "output" | "message";

declare interface MessageTypeOption {
  messageType: string;
  protoPath: string;
  fieldCount: number;
  maxFieldNumber?: number;
}

declare interface NestedDecodeRule {
  fieldPath: string;
  messageType: string;
  protoPath?: string;
  importPaths?: string[];
}

declare interface DecodeRequest {
  projectId: string;
  serviceName: string;
  methodName: string;
  target: DecodeTarget;
  explicitMessageType: string;
  explicitMessageProtoPath?: string;
  payload: string;
  encoding: DecodeEncoding;
  nestedRules: NestedDecodeRule[];
}

declare interface DecodeResponse {
  ok: boolean;
  detectedEncoding: DecodeEncoding;
  json: string;
  rawTags?: DecodeRawTag[];
  warnings: string[];
  elapsedMs: number;
  nestedHits: number;
  errorCode?: string;
  error?: string;
}

declare interface DecodeBatchRequest {
  common: DecodeRequest;
  items: string[];
}

declare interface DecodeItemResult {
  index: number;
  ok: boolean;
  detectedEncoding: DecodeEncoding;
  json: string;
  rawTags?: DecodeRawTag[];
  nestedHits: number;
  errorCode?: string;
  error?: string;
  warnings: string[];
  elapsedMs: number;
}

declare interface DecodeRawTag {
  fieldNumber: number;
  wireType: number;
  count: number;
}

declare interface DecodeBatchResponse {
  total: number;
  success: number;
  failed: number;
  results: DecodeItemResult[];
}

declare interface DecodeHistoryEntry {
  id: number;
  createdAt: string;
  projectId: string;
  projectName: string;
  serviceName: string;
  methodName: string;
  target: string;
  messageType: string;
  protoPath?: string;
  inputEncoding: string;
  detectedEncoding: string;
  success: boolean;
  errorCode?: string;
  error?: string;
  elapsedMs: number;
  payloadSize: number;
  nestedHits: number;
}

declare interface ProtoProject {
  id: string;
  name: string;
  createdAt: string;
}

declare interface DecodeHistoryDetail extends DecodeHistoryEntry {
  payloadText: string;
  resultJson: string;
  nestedRules: NestedDecodeRule[];
  warnings: string[];
}

declare interface DecodeTemplate {
  id: number;
  createdAt: string;
  updatedAt: string;
  projectId: string;
  projectName: string;
  name: string;
  messageType: string;
  protoPath?: string;
  encoding: DecodeEncoding;
  batchMode: boolean;
  payloadText: string;
  nestedRules: NestedDecodeRule[];
}

interface Window {
  go: {
    main: {
      App: {
        OpenProtoFileDialog: (projectId: string) => Promise<any[] | null>;
        OpenProtoDirDialog: (projectId: string) => Promise<any[] | null>;
        RemoveReflectionSource: (projectId: string, address: string) => Promise<void>;
        ListServicesViaReflection: (projectId: string, address: string, review: CallReview) => Promise<any[]>;
        GetMethodSchema: (projectId: string, serviceName: string, methodName: string) => Promise<MethodSchema>;
        GetMethodTemplate: (projectId: string, serviceName: string, methodName: string) => Promise<string>;
        ValidateRequestBody: (req: GrpcRequest) => Promise<RequestValidationError[] | null>;
        PrepareRequest: (req: GrpcRequest) => Promise<GrpcRequest>;
        InvokeRPC: (req: GrpcRequest, review: CallReview) => Promise<GrpcResponse>;
        CancelRequest: (id: string) => Promise<void>;
        StorageError: () => Promise<string>;
        CheckProtoChanges: (projectId: string) => Promise<{changed: boolean; warnings: string[] | null}>;
        SaveEnvironmentSettings: (id: number, name: string, variables: Record<string, string>, color: string, isProduction: boolean) => Promise<Environment>;
        SearchRequests: (query: string) => Promise<SavedRequest[]>;
        ReorderCollections: (ids: number[]) => Promise<void>;
        ReorderRequests: (collectionId: number, ids: number[]) => Promise<void>;
        ExportCollectionReport: (content: string, format: "html" | "json") => Promise<string>;
        SelectCertFile: () => Promise<string>;
        SelectDecodeFile: () => Promise<string>;
        GetHistory: (limit: number) => Promise<any[]>;
        GetHistoryDetail: (id: number) => Promise<any>;
        DeleteHistoryEntries: (ids: number[]) => Promise<void>;
        DeleteHistory: (id: number) => Promise<void>;
        ClearHistory: () => Promise<void>;
        SaveAddress: (name: string, address: string) => Promise<{ id: number; name: string; address: string; createdAt: string } | null>;
        ListAddresses: () => Promise<{ id: number; name: string; address: string; createdAt: string }[] | null>;
        UpdateAddress: (id: number, name: string, address: string) => Promise<void>;
        DeleteAddress: (id: number) => Promise<void>;
        GetDefaultAddress: () => Promise<string>;
        SetDefaultAddress: (address: string) => Promise<void>;
        ClearDefaultAddress: () => Promise<void>;
        GetAddressTLSSettings: (address: string) => Promise<AddressTLSSettings | null>;
        SaveAddressTLSSettings: (settings: AddressTLSSettings) => Promise<AddressTLSSettings | null>;
        ListProtoProjects: () => Promise<ProtoProject[] | null>;
        CreateProtoProject: (name: string) => Promise<ProtoProject | null>;
        RenameProtoProject: (projectId: string, name: string) => Promise<ProtoProject>;
        DeleteProtoProject: (projectId: string) => Promise<void>;
        LoadSavedProtos: (projectId: string) => Promise<any[] | null>;
        ListProtoSources: (projectId: string) => Promise<{ id: number; projectId: string; sourceType: string; path: string; importPaths: string[]; createdAt: string }[] | null>;
        RemoveProtoSources: (projectId: string, sources: import("@/lib/proto-import-groups").ProtoImportSource[]) => Promise<import("@/store/app-store").ProtoFile[] | null>;
        DeleteProtoSource: (id: number) => Promise<void>;
        ClearProtoSources: (projectId: string) => Promise<void>;
        StartBenchmark: (req: GrpcRequest, cfg: BenchmarkConfig) => Promise<void>;
        StopBenchmark: () => Promise<void>;
        ExportBenchmarkResult: (result: BenchmarkResult, format: string) => Promise<string>;
        SaveBenchmarkHistory: (address: string, serviceName: string, methodName: string, config: BenchmarkConfig, result: BenchmarkResult) => Promise<void>;
        ListBenchmarkHistory: (limit: number) => Promise<BenchmarkHistoryEntry[] | null>;
        DeleteBenchmarkHistory: (id: number) => Promise<void>;
        ClearBenchmarkHistory: () => Promise<void>;
        ExportBenchmarkHTML: (result: BenchmarkResult) => Promise<string>;
        SaveEnvironment: (name: string, variables: Record<string, string>) => Promise<Environment | null>;
        ListEnvironments: () => Promise<Environment[] | null>;
        UpdateEnvironment: (id: number, name: string, variables: Record<string, string>) => Promise<void>;
        DeleteEnvironment: (id: number) => Promise<void>;
        SetActiveEnvironment: (id: number) => Promise<void>;
        GetActiveEnvironment: () => Promise<Environment | null>;
        SaveCollection: (name: string) => Promise<AppCollection | null>;
        ListCollections: () => Promise<AppCollection[] | null>;
        UpdateCollection: (id: number, name: string) => Promise<void>;
        DeleteCollection: (id: number) => Promise<void>;
        DeleteCollections: (reviewed: AppCollection[]) => Promise<void>;
        SaveRequestToCollection: (req: SavedRequest) => Promise<SavedRequest | null>;
        ListCollectionRequests: (collectionId: number) => Promise<SavedRequest[] | null>;
        DeleteSavedRequest: (id: number) => Promise<void>;
        SaveMetadataProfile: (profile: MetadataProfile) => Promise<MetadataProfile | null>;
        GetMetadataProfile: (address: string) => Promise<MetadataProfile | null>;
        ListMetadataProfiles: () => Promise<MetadataProfile[] | null>;
        ListMetadataProfilesByAddress: (address: string) => Promise<MetadataProfile[] | null>;
        SetMetadataProfileEnabled: (address: string, enabled: boolean) => Promise<void>;
        SetMetadataProfileEnabledByID: (id: number, enabled: boolean) => Promise<void>;
        DeleteMetadataProfile: (address: string) => Promise<void>;
        DeleteMetadataProfileByID: (id: number) => Promise<void>;
        RefreshMetadataProfile: (address: string, review: CallReview) => Promise<MetadataProfile | null>;
        RefreshMetadataProfileByID: (id: number, review: CallReview) => Promise<MetadataProfile | null>;
        GetMessageFields: (projectId: string, serviceName: string, methodName: string) => Promise<FieldInfo[] | null>;
        GetMessageTypeFields: (projectId: string, messageType: string, protoPath: string) => Promise<FieldInfo[] | null>;
        ListMessageTypeOptions: (projectId: string) => Promise<MessageTypeOption[] | null>;
        ResolveMethodInputMessage: (projectId: string, serviceName: string, methodName: string) => Promise<MessageTypeOption | null>;
        GetAllMessageTypes: (projectId: string) => Promise<string[] | null>;
        ExportWorkspace: () => Promise<string>;
        ImportWorkspace: () => Promise<void>;
        InvokeChain: (requestId: string, steps: ChainStep[], review: CallReview) => Promise<ChainResult>;
        SaveChainTemplate: (name: string, stepsJson: string) => Promise<ChainTemplate | null>;
        ListChainTemplates: () => Promise<ChainTemplate[] | null>;
        UpdateChainTemplate: (id: number, name: string, stepsJson: string) => Promise<void>;
        DeleteChainTemplate: (id: number) => Promise<void>;
        StartMockServer: (port: number, rules: MockRule[]) => Promise<void>;
        StopMockServer: () => Promise<void>;
        IsMockServerRunning: () => Promise<boolean>;
        GetMockServerPort: () => Promise<number>;
        GetAIConfig: () => Promise<AIConfig>;
        SaveAIConfig: (cfg: AIConfig) => Promise<void>;
        AIGenerateBody: (projectId: string, serviceName: string, methodName: string) => Promise<string>;
        AIAnalyzeResponse: (serviceName: string, methodName: string, responseBody: string, statusCode: string) => Promise<string>;
        AIDiagnoseError: (serviceName: string, methodName: string, statusCode: string, errorMessage: string, trailers: { key: string; value: string }[]) => Promise<string>;
        DecodePayload: (req: DecodeRequest) => Promise<DecodeResponse>;
        DecodeBatch: (req: DecodeBatchRequest) => Promise<DecodeBatchResponse>;
        DecodeJSONProtobufFields: (jsonBody: string) => Promise<string>;
        GetDecodeHistory: (limit: number) => Promise<DecodeHistoryEntry[] | null>;
        GetDecodeHistoryDetail: (id: number) => Promise<DecodeHistoryDetail | null>;
        DeleteDecodeHistory: (id: number) => Promise<void>;
        ClearDecodeHistory: () => Promise<void>;
        SaveDecodeTemplate: (
          projectId: string,
          name: string,
          messageType: string,
          protoPath: string,
          encoding: DecodeEncoding,
          batchMode: boolean,
          payloadText: string,
          nestedRules: NestedDecodeRule[]
        ) => Promise<DecodeTemplate | null>;
        ListDecodeTemplates: (projectId: string, limit: number) => Promise<DecodeTemplate[] | null>;
        DeleteDecodeTemplate: (id: number) => Promise<void>;
      };
    };
  };
  runtime: {
    WindowToggleMaximise: () => void;
    EventsOn: (event: string, callback: (...args: any[]) => void) => () => void;
    EventsOff: (event: string) => void;
  };
}
