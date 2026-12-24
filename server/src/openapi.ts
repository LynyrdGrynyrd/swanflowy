import type { Agent } from '@swanflowy/core';
import { asShownTo, TOOLS } from './tools.ts';

/**
 * Describes the plain web API, which has one address per tool, for programs that can read such a description. Anyone may
 * read it; what is only for some agents is in it when one of them asks.
 */
export function openApi(address: string, version: string, agent: Agent | null): object {
  const problem = { description: 'What was wrong', content: { 'application/json': { schema: { type: 'object', properties: { error: { type: 'string' } } } } } };
  return {
    openapi: '3.1.0',
    info: { title: 'Swanflowy', version, description: 'Read and change your outline. Create a key in Swanflowy under Settings, Agents.' },
    servers: [{ url: `${address}/api/v1` }],
    security: [{ key: [] }],
    components: { securitySchemes: { key: { type: 'http', scheme: 'bearer' } } },
    paths: Object.fromEntries(TOOLS.map((t) => asShownTo(agent, t)).map((t) => [`/${t.name}`, {
      post: {
        operationId: t.name, summary: t.title, description: t.description,
        requestBody: { required: true, content: { 'application/json': { schema: t.input } } },
        responses: { 200: t.asFile ? { description: 'The file itself', content: { 'application/octet-stream': {} } } : { description: 'Done', content: { 'application/json': { schema: { type: 'object' } } } }, 400: problem, 401: problem, 403: problem },
      },
    }])),
  };
}
