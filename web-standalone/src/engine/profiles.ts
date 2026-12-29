import type { EnvVarStatus, ModelProfile, ModelProfileConfig } from "@/lib/types";

const KEYS_STORAGE_KEY = "daosub_standalone_keys_v1";
const PROFILES_STORAGE_KEY = "daosub_standalone_profiles_v1";
const ENV_VAR_IN_URL_RE = /\$\{([A-Z0-9_]+)\}|\$([A-Z0-9_]+)/g;

export const DEFAULT_PROFILES: Record<string, ModelProfileConfig> = {
  gemini: {
    provider: "openai",
    base_url: "https://generativelanguage.googleapis.com/v1beta/openai/",
    api_key_env: "GEMINI_API_KEY",
    model: "gemini-3.8-flash",
    reasoning_effort: "low",
    temperature: 0.3,
    max_tokens: 8000,
    batch: 80,
    parallel: 1,
    min_interval: 7,
    timeout: 300,
    key_help: "https://aistudio.google.com/apikey",
  },
  qwen: {
    provider: "openai",
    api_key_env: "DASHSCOPE_API_KEY",
    model: "qwen4-max",
    model_hint: "qwen",
    temperature: 0.3,
    max_tokens: 8000,
    extra_body: { enable_thinking: false },
    batch: 60,
    parallel: 1,
    min_interval: 1,
    timeout: 300,
    base_url: "https://${ALIBABA_WORKSPACE_ID}.ap-southeast-1.maas.aliyuncs.com/compatible-mode/v1",
    key_help: "Alibaba Cloud Model Studio console (Singapore region): API Keys + Workspace ID",
  },
  "qwen-intl": {
    provider: "openai",
    api_key_env: "DASHSCOPE_API_KEY",
    model: "qwen4-max",
    model_hint: "qwen",
    temperature: 0.3,
    max_tokens: 8000,
    extra_body: { enable_thinking: false },
    batch: 60,
    parallel: 1,
    min_interval: 1,
    timeout: 300,
    base_url: "https://dashscope-intl.aliyuncs.com/compatible-mode/v1",
    key_help: "Alibaba Cloud Model Studio console (Singapore region): API Keys",
  },
  sophea: {
    provider: "openai",
    base_url: "https://platform.sophea.ai/api/v1",
    api_key_env: "SOPHEA_API_KEY",
    key_help: "https://platform.sophea.ai/console/api-keys",
    model: "qwen4-max:free",
    model_hint: "qwen",
    temperature: 0.3,
    max_tokens: 8000,
    batch: 60,
    parallel: 1,
    min_interval: 2,
    timeout: 300,
    reasoning_effort: "none",
  },
  "sophea-paid": {
    provider: "openai",
    base_url: "https://platform.sophea.ai/api/v1",
    api_key_env: "SOPHEA_API_KEY",
    key_help: "https://platform.sophea.ai/console/api-keys",
    model: "qwen4-max",
    model_hint: "qwen",
    temperature: 0.3,
    max_tokens: 8000,
    batch: 60,
    parallel: 1,
    min_interval: 2,
    timeout: 300,
    reasoning_effort: "none",
  },
  "oneai-kimi": {
    provider: "openai",
    base_url: "https://api.oneaiapikey.com/v1",
    api_key_env: "ONEAIAPIKEY_API_KEY",
    key_help: "https://oneaiapikey.com/console/sign-up",
    temperature: 0.3,
    max_tokens: 8000,
    batch: 100,
    parallel: 1,
    min_interval: 2,
    timeout: 300,
    model: "moonshotai-kimi-k3.1-pro:free",
    model_hint: "kimi",
  },
  "oneai-deepseek": {
    provider: "openai",
    base_url: "https://api.oneaiapikey.com/v1",
    api_key_env: "ONEAIAPIKEY_API_KEY",
    key_help: "https://oneaiapikey.com/console/sign-up",
    temperature: 0.3,
    max_tokens: 8000,
    batch: 100,
    parallel: 1,
    min_interval: 2,
    timeout: 300,
    model: "deepseek-deepseek-v4.1-flash:free",
    model_hint: "deepseek",
  },
  "oneai-glm": {
    provider: "openai",
    base_url: "https://api.oneaiapikey.com/v1",
    api_key_env: "ONEAIAPIKEY_API_KEY",
    key_help: "https://oneaiapikey.com/console/sign-up",
    temperature: 0.3,
    max_tokens: 8000,
    batch: 100,
    parallel: 1,
    min_interval: 2,
    timeout: 300,
    model: "z-ai-glm-5.3:free",
    model_hint: "glm",
  },
  vercel: {
    provider: "openai",
    base_url: "https://ai-gateway.vercel.sh/v1",
    api_key_env: "AI_GATEWAY_API_KEY",
    key_help: "Vercel dashboard > AI Gateway > API Keys",
    model: "alibaba/qwen4-max",
    model_hint: "qwen",
    reasoning_effort: "low",
    temperature: 0.3,
    max_tokens: 8000,
    batch: 60,
    parallel: 1,
    min_interval: 1,
    timeout: 300,
  },
  "qwen-27b": {
    provider: "openai",
    api_key_env: "DASHSCOPE_API_KEY",
    model: "qwen3.8-27b",
    model_hint: "qwen3.8",
    temperature: 0.3,
    max_tokens: 8000,
    extra_body: { enable_thinking: false },
    batch: 60,
    parallel: 1,
    min_interval: 1,
    timeout: 300,
    base_url: "https://${ALIBABA_WORKSPACE_ID}.ap-southeast-1.maas.aliyuncs.com/compatible-mode/v1",
    key_help: "Alibaba Cloud Model Studio console (Singapore region): API Keys + Workspace ID",
  },
  "qwen-plus": {
    provider: "openai",
    api_key_env: "DASHSCOPE_API_KEY",
    model: "qwen3.7-plus",
    model_hint: "qwen3.7",
    temperature: 0.3,
    max_tokens: 8000,
    extra_body: { enable_thinking: false },
    batch: 60,
    parallel: 1,
    min_interval: 1,
    timeout: 300,
    base_url: "https://${ALIBABA_WORKSPACE_ID}.ap-southeast-1.maas.aliyuncs.com/compatible-mode/v1",
    key_help: "Alibaba Cloud Model Studio console (Singapore region): API Keys + Workspace ID",
  },
  "qwen-flash": {
    provider: "openai",
    api_key_env: "DASHSCOPE_API_KEY",
    model: "qwen3.7-flash",
    model_hint: "qwen3.7",
    temperature: 0.3,
    max_tokens: 8000,
    extra_body: { enable_thinking: false },
    batch: 60,
    parallel: 1,
    min_interval: 1,
    timeout: 300,
    base_url: "https://${ALIBABA_WORKSPACE_ID}.ap-southeast-1.maas.aliyuncs.com/compatible-mode/v1",
    key_help: "Alibaba Cloud Model Studio console (Singapore region): API Keys + Workspace ID",
  },
  "qwen-deepseek": {
    provider: "openai",
    api_key_env: "DASHSCOPE_API_KEY",
    model: "deepseek-v4.1-flash",
    model_hint: "deepseek",
    temperature: 0.3,
    max_tokens: 8000,
    extra_body: { enable_thinking: false },
    batch: 60,
    parallel: 1,
    min_interval: 1,
    timeout: 300,
    base_url: "https://${ALIBABA_WORKSPACE_ID}.ap-southeast-1.maas.aliyuncs.com/compatible-mode/v1",
    key_help: "Alibaba Cloud Model Studio console (Singapore region): API Keys + Workspace ID",
  },
};

export function loadStoredKeys(): Record<string, string> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(KEYS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

export function saveStoredKeys(keys: Record<string, string>) {
  if (typeof window === "undefined") return;
  const cleaned: Record<string, string> = {};
  for (const [k, v] of Object.entries(keys)) {
    if (v && v.trim()) cleaned[k] = v.trim();
  }
  window.localStorage.setItem(KEYS_STORAGE_KEY, JSON.stringify(cleaned));
}

export function loadRawProfiles(): Record<string, ModelProfileConfig> {
  if (typeof window === "undefined") return { ...DEFAULT_PROFILES };
  try {
    const raw = window.localStorage.getItem(PROFILES_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_PROFILES };
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object") {
      return parsed;
    }
  } catch {}
  return { ...DEFAULT_PROFILES };
}

export function saveRawProfiles(profiles: Record<string, ModelProfileConfig>) {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(PROFILES_STORAGE_KEY, JSON.stringify(profiles));
}

export function resetProfilesToDefault(): Record<string, ModelProfileConfig> {
  saveRawProfiles({ ...DEFAULT_PROFILES });
  return { ...DEFAULT_PROFILES };
}

export function extractUrlEnvVars(baseUrl: string): string[] {
  const vars: string[] = [];
  const re = new RegExp(ENV_VAR_IN_URL_RE.source, "g");
  let m: RegExpExecArray | null;
  while ((m = re.exec(baseUrl || "")) !== null) {
    const name = m[1] || m[2];
    if (name && !vars.includes(name)) vars.push(name);
  }
  return vars;
}

export function expandBaseUrl(baseUrl: string, keys: Record<string, string>): string {
  return (baseUrl || "").replace(ENV_VAR_IN_URL_RE, (full, g1, g2) => {
    const name = g1 || g2;
    return keys[name] || full;
  });
}

export function getHydratedProfiles(): { profiles: ModelProfile[]; envVars: EnvVarStatus[] } {
  const raw = loadRawProfiles();
  const keys = loadStoredKeys();
  const envMap = new Map<string, EnvVarStatus>();
  const profiles: ModelProfile[] = [];

  for (const [name, p] of Object.entries(raw)) {
    const keyEnv = p.api_key_env || "";
    const urlVars = extractUrlEnvVars(p.base_url || "");
    const reqVars = (keyEnv ? [keyEnv] : []).concat(urlVars.filter((v) => v !== keyEnv));
    for (const v of reqVars) {
      if (!envMap.has(v)) {
        envMap.set(v, {
          name: v,
          in_browser: Boolean(keys[v]),
          key_help: p.key_help || "",
          is_secret: /KEY|TOKEN|SECRET/i.test(v),
        });
      }
    }
    const missing = reqVars.filter((v) => !keys[v]);
    profiles.push({
      name,
      ...p,
      required_env_vars: reqVars,
      missing_env_vars: missing,
      ready: missing.length === 0,
    });
  }

  return { profiles, envVars: Array.from(envMap.values()) };
}
