// Zero-dependency Opik tracing, feedback score, and experiment adapter (Node.js 20+ built-ins only)
import process from "node:process";
import { randomBytes } from "node:crypto";

const DEFAULT_PROJECT = "courseware-workflow";
const DEFAULT_OPIK_URL = "https://www.comet.com/opik/api";

let lastMs = 0;
let lastSeq = 0;

/**
 * Generates an RFC 9562 UUIDv7 (time-ordered, Opik-recommended ID format).
 */
export function generateUuidV7() {
  let ms = Date.now();
  if (ms === lastMs) {
    lastSeq = (lastSeq + 1) & 0x0fff;
    if (lastSeq === 0) ms += 1;
  } else {
    lastSeq = randomBytes(2).readUInt16BE(0) & 0x0fff;
  }
  lastMs = ms;

  const bytes = randomBytes(16);
  // 48-bit big-endian Unix timestamp in ms
  bytes[0] = (ms / 0x10000000000) & 0xff;
  bytes[1] = (ms / 0x100000000) & 0xff;
  bytes[2] = (ms >>> 24) & 0xff;
  bytes[3] = (ms >>> 16) & 0xff;
  bytes[4] = (ms >>> 8) & 0xff;
  bytes[5] = ms & 0xff;
  // Version 7 + 12-bit monotonic sequence
  bytes[6] = 0x70 | ((lastSeq >>> 8) & 0x0f);
  bytes[7] = lastSeq & 0xff;
  // RFC 4122 / 9562 variant 10xx
  bytes[8] = (bytes[8] & 0x3f) | 0x80;

  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function getOpikConfig(overrides = {}) {
  const apiKey = overrides.apiKey ?? process.env.OPIK_API_KEY ?? "";
  const urlOverride = overrides.urlOverride ?? process.env.OPIK_URL_OVERRIDE ?? "";
  const workspace = overrides.workspace ?? process.env.OPIK_WORKSPACE ?? "";
  const projectName = overrides.projectName ?? process.env.OPIK_PROJECT_NAME ?? DEFAULT_PROJECT;
  const baseUrl = (urlOverride || DEFAULT_OPIK_URL).replace(/\/+$/, "");
  const configured = Boolean(apiKey || urlOverride);
  return { apiKey, urlOverride, baseUrl, workspace, projectName, configured };
}

export function ensureOpikTrace(live, options = {}) {
  const cfg = getOpikConfig(options);
  const nowIso = new Date().toISOString();
  if (!live.opik) {
    live.opik = {
      project_name: cfg.projectName,
      thread_id: live.task_id || "courseware-task",
      trace_id: generateUuidV7(),
      start_time: nowIso,
      end_time: null,
      tags: ["courseware-workflow", `v${live.version || "3.2.1"}`, ...(options.tags || [])],
      metadata: {
        workflow_version: live.version || "3.2.1",
        task_id: live.task_id,
        cst_hashes: live.cst?.hashes || {}
      },
      spans: [],
      feedback_scores: []
    };
  } else {
    live.opik.metadata = {
      ...(live.opik.metadata || {}),
      workflow_version: live.version || "3.2.1",
      task_id: live.task_id,
      cst_hashes: live.cst?.hashes || {}
    };
    if (!Array.isArray(live.opik.spans)) live.opik.spans = [];
    if (!Array.isArray(live.opik.feedback_scores)) live.opik.feedback_scores = [];
  }
  return live.opik;
}

export function recordSpan(live, opts) {
  const trace = ensureOpikTrace(live);
  const endTime = opts.endTime || new Date().toISOString();
  const startTime = opts.startTime || endTime;
  const span = {
    id: generateUuidV7(),
    trace_id: trace.trace_id,
    parent_span_id: opts.parentSpanId ?? null,
    name: opts.name,
    type: opts.type || "general",
    start_time: startTime,
    end_time: endTime,
    ...(opts.input ? { input: opts.input } : {}),
    ...(opts.output ? { output: opts.output } : {}),
    ...(opts.metadata ? { metadata: opts.metadata } : {}),
    ...(opts.tags?.length ? { tags: opts.tags } : {}),
    ...(opts.model ? { model: opts.model } : {}),
    ...(opts.provider ? { provider: opts.provider } : {}),
    ...(opts.usage ? { usage: opts.usage } : {}),
    ...(opts.errorInfo ? { error_info: opts.errorInfo } : {})
  };
  trace.spans.push(span);
  trace.end_time = endTime;
  return span;
}

export function recordFeedbackScore(live, opts) {
  const trace = ensureOpikTrace(live);
  const score = {
    name: opts.name,
    value: Number(opts.value),
    ...(opts.reason ? { reason: String(opts.reason) } : {}),
    ...(opts.categoryName ? { category_name: String(opts.categoryName) } : {}),
    source: opts.source || "sdk",
    trace_id: trace.trace_id,
    span_id: opts.spanId ?? null,
    recorded_at: new Date().toISOString()
  };
  trace.feedback_scores.push(score);
  return score;
}

export function normalizeUsage({
  inputTokens = 0,
  outputTokens = 0,
  cachedTokens = 0,
  model = "",
  provider = "",
  costCny = 0,
  costUsd = null
}) {
  const prompt = Number(inputTokens) || 0;
  const completion = Number(outputTokens) || 0;
  const cached = Number(cachedTokens) || 0;
  const total = prompt + completion;
  const usage = {
    input_tokens: prompt,
    cached_tokens: cached,
    output_tokens: completion,
    prompt_tokens: prompt,
    completion_tokens: completion,
    total_tokens: total,
    estimated_cost_cny: Number(costCny) || 0
  };
  if (model) usage.model = String(model);
  if (provider) usage.provider = String(provider);
  if (costUsd !== null && costUsd !== undefined && costUsd !== "") {
    usage.estimated_cost_usd = Number(costUsd) || 0;
  }
  return usage;
}

export function buildOpikTracePayload(live) {
  const opik = ensureOpikTrace(live);
  const trace = {
    id: opik.trace_id,
    project_name: opik.project_name,
    thread_id: opik.thread_id,
    name: `courseware:${live.task_id}`,
    start_time: opik.start_time,
    end_time: opik.end_time || new Date().toISOString(),
    input: {
      task_id: live.task_id,
      brief: live.brief || {},
      slide_count: (live.deck?.slides || []).length
    },
    output: {
      phase: live.phase,
      preview_sha256: live.preview?.artifact_sha256 || "",
      browser_passed: Boolean(live.preview?.checks?.browser?.passed),
      review_status: live.review?.status || "pending",
      human_decision: live.human?.decision || "pending",
      delivery: live.delivery || null
    },
    metadata: {
      ...(opik.metadata || {}),
      usage: live.usage || null
    },
    tags: opik.tags || []
  };
  return {
    schema: "opik/export/v1",
    exported_at: new Date().toISOString(),
    project_name: opik.project_name,
    trace,
    spans: opik.spans || [],
    feedback_scores: opik.feedback_scores || []
  };
}

async function opikPost(cfg, path, body) {
  const headers = { "content-type": "application/json" };
  if (cfg.apiKey) headers.authorization = cfg.apiKey;
  if (cfg.workspace) headers["Comet-Workspace"] = cfg.workspace;
  const res = await fetch(`${cfg.baseUrl}${path}`, {
    method: "POST",
    headers,
    body: JSON.stringify(body)
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`Opik API POST ${path} failed (${res.status}): ${text.slice(0, 240)}`);
  }
  return res.status;
}

export async function syncToOpik(payload, options = {}) {
  const cfg = getOpikConfig({ projectName: payload.project_name, ...options });
  if (!cfg.configured) {
    return {
      uploaded: false,
      mode: "offline",
      reason: "OPIK_API_KEY / OPIK_URL_OVERRIDE not configured; kept local Opik export."
    };
  }
  await opikPost(cfg, "/v1/private/traces", payload.trace);
  if (payload.spans?.length) {
    await opikPost(cfg, "/v1/private/spans/batch", {
      spans: payload.spans.map(s => ({ ...s, project_name: payload.project_name }))
    });
  }
  if (payload.feedback_scores?.length) {
    await opikPost(cfg, "/v1/private/traces/feedback-scores", {
      scores: payload.feedback_scores.map(s => ({
        id: s.trace_id,
        project_name: payload.project_name,
        name: s.name,
        value: s.value,
        reason: s.reason || "",
        category_name: s.category_name,
        source: s.source || "sdk"
      }))
    });
  }
  return {
    uploaded: true,
    mode: "online",
    endpoint: cfg.baseUrl,
    project_name: payload.project_name,
    trace_id: payload.trace.id,
    spans_uploaded: payload.spans?.length || 0,
    feedback_scores_uploaded: payload.feedback_scores?.length || 0
  };
}

export async function syncExperimentToOpik(experimentReport, options = {}) {
  const cfg = getOpikConfig({ projectName: experimentReport.project_name, ...options });
  if (!cfg.configured) {
    return {
      uploaded: false,
      mode: "offline",
      reason: "OPIK_API_KEY / OPIK_URL_OVERRIDE not configured; kept local Opik experiment report."
    };
  }
  const projectName = experimentReport.project_name || cfg.projectName;
  await opikPost(cfg, "/v1/private/datasets", {
    name: experimentReport.dataset.name,
    description: experimentReport.dataset.description || ""
  });
  await opikPost(cfg, "/v1/private/experiments", {
    id: experimentReport.experiment_id,
    dataset_name: experimentReport.dataset.name,
    name: experimentReport.experiment_name,
    metadata: experimentReport.experiment_config
  });
  const expItems = [];
  const allScores = [];
  for (const item of experimentReport.items || []) {
    await opikPost(cfg, "/v1/private/traces", {
      id: item.trace_id,
      project_name: projectName,
      name: `eval:${experimentReport.dataset.name}:${item.dataset_item_id}`,
      start_time: item.evaluated_at,
      end_time: item.evaluated_at,
      input: item.input,
      output: item.actual_output,
      metadata: {
        dataset_item_id: item.dataset_item_id,
        experiment_name: experimentReport.experiment_name,
        expected_output: item.expected_output
      }
    });
    for (const s of item.feedback_scores || []) {
      allScores.push({
        id: item.trace_id,
        project_name: projectName,
        name: s.name,
        value: s.value,
        reason: s.reason || "",
        source: "sdk"
      });
    }
    expItems.push({
      id: generateUuidV7(),
      experiment_id: experimentReport.experiment_id,
      dataset_item_id: item.dataset_item_id,
      trace_id: item.trace_id
    });
  }
  if (allScores.length) {
    await opikPost(cfg, "/v1/private/traces/feedback-scores", { scores: allScores });
  }
  if (expItems.length) {
    await opikPost(cfg, "/v1/private/experiments/items", { experiment_items: expItems });
  }
  return {
    uploaded: true,
    mode: "online",
    endpoint: cfg.baseUrl,
    experiment_id: experimentReport.experiment_id,
    experiment_name: experimentReport.experiment_name,
    items_uploaded: expItems.length
  };
}
