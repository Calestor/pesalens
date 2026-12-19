import { fileURLToPath } from 'node:url';
import { apiUrl, defaultCredentialPath } from './settings.js';

console.log(JSON.stringify({
  mcpServers: {
    pesalens: {
      command: process.execPath,
      args: [fileURLToPath(new URL('./index.js', import.meta.url))],
      env: {
        PESALENS_API_URL: apiUrl(),
        PESALENS_CLIENTS_FILE: process.env.PESALENS_CLIENTS_FILE ?? defaultCredentialPath,
        PESALENS_MCP_CLIENT: 'assistant',
      },
    },
  },
}, null, 2));
