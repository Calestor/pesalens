import { existsSync, readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as z from 'zod/v4';

export class ChatError extends Error {
  constructor(public code: string, message: string) { super(message); }
}

const origins = {
  openai: 'https://api.openai.com/v1',
  deepseek: 'https://api.deepseek.com',
  gemini: 'https://generativelanguage.googleapis.com/v1beta/openai',
  groq: 'https://api.groq.com/openai/v1',
};
const schema = z.object({
  enabled: z.boolean(),
  provider: z.enum(['openai', 'deepseek', 'gemini', 'groq', 'local', 'compatible']),
  model: z.string().max(120),
  base_url: z.string().max(300).optional(),
  api_key_env: z.string().regex(/^[A-Z][A-Z0-9_]{0,79}$/).default('PESALENS_MODEL_API_KEY'),
  api_key_file: z.string().min(1).max(1000).optional(),
  external_data_approved: z.boolean().default(false),
  usage_approved: z.boolean().default(false),
}).strict();
export type ModelConfig = z.infer<typeof schema>;
export const configPath = fileURLToPath(new URL('../../../data/model-config.json', import.meta.url));

export function loadModelConfig(): ModelConfig {
  const path = process.env.PESALENS_MODEL_CONFIG ?? configPath;
  if (!existsSync(path)) return {
    enabled: false, provider: 'local', model: '', api_key_env: 'PESALENS_MODEL_API_KEY',
    external_data_approved: false, usage_approved: false,
  };
  if (statSync(path).mode & 0o077) {
    throw new ChatError('configuration_error', 'Model configuration must have owner-only permissions (0600).');
  }
  const result = schema.safeParse(JSON.parse(readFileSync(path, 'utf8')));
  if (!result.success) throw new ChatError('configuration_error', 'Model configuration does not match the documented schema.');
  return result.data;
}

export function connection(config: ModelConfig) {
  if (!config.enabled) throw new ChatError('model_disabled', 'No model is enabled. No provider request was made.');
  if (!config.usage_approved) throw new ChatError('approval_required', 'Model usage needs explicit approval in server configuration.');
  if (!config.model.trim()) throw new ChatError('configuration_error', 'Choose a tool-capable model in server configuration.');
  const known = config.provider in origins ? origins[config.provider as keyof typeof origins] : undefined;
  const url = new URL(config.base_url ?? known ?? 'http://127.0.0.1:11434/v1');
  const loopback = url.hostname === '127.0.0.1' || url.hostname === '[::1]';
  if (url.username || url.password || url.search || url.hash
    || (url.protocol !== 'https:' && !(loopback && url.protocol === 'http:'))
    || (config.provider === 'local' && !loopback)
    || (known && url.href.replace(/\/$/, '') !== known)) {
    throw new ChatError('configuration_error', 'Use the documented provider endpoint, an approved HTTPS compatible endpoint, or a loopback local endpoint.');
  }
  if (!loopback && !config.external_data_approved) {
    throw new ChatError('approval_required', 'Sending synthetic questions and evidence outside this machine needs explicit approval.');
  }
  let key = process.env[config.api_key_env];
  if (config.api_key_file) {
    const info = statSync(config.api_key_file);
    if (!info.isFile() || (info.mode & 0o077) || info.size > 4096) {
      throw new ChatError('configuration_error', 'The model key file must be a small owner-only (0600) file.');
    }
    key = readFileSync(config.api_key_file, 'utf8').trim();
    if (!/^[A-Za-z0-9._-]{20,4096}$/.test(key)) {
      throw new ChatError('credential_invalid', 'The model key file does not contain a valid single API key.');
    }
  }
  if (!loopback && !key) throw new ChatError('credential_missing', 'The configured model API key environment variable is not set.');
  return { url: url.href.replace(/\/$/, '') + '/chat/completions', key };
}

export function modelStatus() {
  const config = loadModelConfig();
  if (config.enabled) connection(config);
  return {
    state: config.enabled ? 'ready' : 'disabled',
    provider: config.provider, model: config.model || null,
    detail: config.enabled
      ? 'Configured, not connectivity-tested. Each question may send synthetic evidence to the selected endpoint.'
      : 'No model connected. Chat is built, but no AI answer or provider request is generated.',
    max_model_calls_per_turn: 4, max_tool_calls_per_turn: 6, max_turns_per_run: 10,
  };
}

export interface ModelMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | null;
  tool_calls?: ToolCall[];
  tool_call_id?: string;
  reasoning_content?: string | null;
}
const callSchema = z.object({
  id: z.string().min(1).max(120),
  type: z.literal('function'),
  function: z.object({ name: z.string().min(1).max(80), arguments: z.string().max(8192) }),
  extra_content: z.object({
    google: z.object({ thought_signature: z.string().max(100000) }),
  }).optional(),
});
export type ToolCall = z.infer<typeof callSchema>;
const completionSchema = z.object({
  choices: z.array(z.object({
    finish_reason: z.string(),
    message: z.object({
      content: z.string().max(16000).nullable().optional(),
      tool_calls: z.array(callSchema).max(6).optional(),
      reasoning_content: z.string().max(100000).nullable().optional(),
    }),
  })).min(1),
  usage: z.object({
    prompt_tokens: z.number().int().nonnegative(),
    completion_tokens: z.number().int().nonnegative(),
  }).optional(),
});

export interface ModelAdapter {
  complete(messages: ModelMessage[], tools: unknown[], signal?: AbortSignal): Promise<z.infer<typeof completionSchema>>;
}

function transportFailure(signal: AbortSignal): never {
  if (signal.aborted) {
    throw new ChatError('provider_timeout', 'The model exceeded its response time limit. No automatic retry or provider fallback was attempted. You can manually submit a new question later.');
  }
  throw new ChatError('provider_unavailable', 'Could not connect to the model endpoint or read its response. Check your internet connection and provider availability. No automatic retry or provider fallback was attempted.');
}

export class OpenAIChatAdapter implements ModelAdapter {
  constructor(private config: ModelConfig) {}
  async complete(messages: ModelMessage[], tools: unknown[], signal?: AbortSignal) {
    const target = connection(this.config);
    if (JSON.stringify(messages).length > 100000) {
      throw new ChatError('context_limit', 'Evidence exceeds this demo context limit. Start a narrower investigation.');
    }
    const requestTimeout = AbortSignal.timeout(45000);
    const requestSignal = signal ? AbortSignal.any([requestTimeout, signal]) : requestTimeout;
    let response: Response;
    try {
      response = await fetch(target.url, {
        method: 'POST', redirect: 'error', signal: requestSignal,
        headers: {
          'Content-Type': 'application/json',
          ...(target.key ? { Authorization: `Bearer ${target.key}` } : {}),
        },
        body: JSON.stringify({
          model: this.config.model, messages, tools, tool_choice: 'auto',
          max_tokens: 800, stream: false,
        }),
      });
    } catch {
      transportFailure(requestSignal);
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new ChatError(
        response.status === 429 ? 'provider_rate_limit' : 'provider_rejected',
        `Model endpoint returned HTTP ${response.status}. Check account quota, credentials and model compatibility. No automatic retry was made.`,
      );
    }
    if (!response.body) throw new ChatError('provider_protocol', 'Model endpoint returned no response body.');
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      for await (const chunk of response.body) {
        size += chunk.length;
        if (size > 262144) throw new ChatError('provider_protocol', 'Model response exceeds the demo response limit.');
        chunks.push(chunk);
      }
    } catch (error) {
      if (error instanceof ChatError) throw error;
      transportFailure(requestSignal);
    }
    let value: unknown;
    try { value = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
    catch { throw new ChatError('provider_protocol', 'Model endpoint returned invalid JSON.'); }
    const parsed = completionSchema.safeParse(value);
    if (!parsed.success) throw new ChatError('provider_protocol', 'Model endpoint returned an unsupported chat/tool response.');
    return parsed.data;
  }
}
