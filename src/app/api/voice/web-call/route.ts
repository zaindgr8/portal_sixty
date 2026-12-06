import { json, readJson, route, HttpError } from '@/lib/voice/server/http';
import { createWebCall } from '@/lib/voice/server/retell';

/**
 * POST /api/voice/web-call — start a browser test call with an agent.
 * Creates a Retell web call with the workspace's saved key and returns the
 * connection details to the requesting browser session only. The access token
 * is short-lived and is never logged or stored.
 */
export const POST = route(async (req) => {
  const body = await readJson<{ agent_id?: string }>(req);
  const agent_id = String(body.agent_id ?? '').trim();
  if (!agent_id) throw new HttpError(400, 'Pick an agent to test.');
  const call = await createWebCall(agent_id);
  return json(
    {
      call_id: call.call_id,
      access_token: call.access_token,
      transport: call.transport ?? null,
      url: call.url ?? null,
      ice_servers: call.ice_servers ?? [],
      expires_at: call.expires_at ?? null,
    },
    { status: 201 },
  );
});
