import { readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as z from 'zod/v4';

export const defaultCredentialPath = fileURLToPath(new URL('../../../data/integration-clients.json', import.meta.url));

export function apiUrl(): string {
  const url = new URL(process.env.PESALENS_API_URL ?? 'http://127.0.0.1:4187');
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || url.username
    || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('The local demo MCP bridge requires an http://127.0.0.1:<port> backend origin.');
  }
  return url.origin;
}

export function credential(): string {
  const path = process.env.PESALENS_CLIENTS_FILE ?? defaultCredentialPath;
  if (statSync(path).mode & 0o077) throw new Error('The demo credential file must have mode 0600.');
  const schema = z.object({
    mode: z.literal('synthetic-demo'),
    clients: z.array(z.object({
      client_id: z.string(),
      token: z.string().min(32),
      accounts: z.array(z.string()),
      permissions: z.array(z.string()),
    }).strict()),
  }).strict();
  let value: unknown;
  try {
    value = JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    if (error instanceof SyntaxError) throw new Error('The demo credential file is not valid JSON.');
    throw error;
  }
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new Error('The demo credential file does not match the client schema.');
  const client = parsed.data.clients.find(item => item.client_id === (process.env.PESALENS_MCP_CLIENT ?? 'assistant'));
  if (!client) throw new Error('The selected demo MCP client profile does not exist.');
  return client.token;
}
