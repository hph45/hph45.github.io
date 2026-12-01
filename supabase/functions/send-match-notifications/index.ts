import {createClient} from 'npm:@supabase/supabase-js@2.118.0';
import {createAPNsSender} from './apns.ts';
import {createPushHandler} from './handler.ts';

const keys = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') || '{}');
const client = createClient(Deno.env.get('SUPABASE_URL')!, keys.default || Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  {auth: {persistSession: false, autoRefreshToken: false}});
const config = {
  teamID: Deno.env.get('ZBC_APNS_TEAM_ID') || '', keyID: Deno.env.get('ZBC_APNS_KEY_ID') || '',
  privateKey: Deno.env.get('ZBC_APNS_PRIVATE_KEY') || '', topic: 'com.zebrabookclub.ios',
  environment: 'production' as const,
};
// APNs requires HTTP/2. Keep TLS verification enabled and refuse HTTP/1 fallback.
const http = Deno.createHttpClient({http1: false, http2: true});
const send = createAPNsSender(config, (url, init) => fetch(url, {...init, client: http}));
async function rpc(name: string, parameters: Record<string, unknown>) {
  const {data, error} = await client.rpc(name, parameters);
  if (error) throw new Error('PUSH_DATABASE');
  return data;
}
Deno.serve(createPushHandler({
  secret: Deno.env.get('ZBC_PUSH_DISPATCH_SECRET') || '',
  configured: () => send.validate(),
  claim: () => rpc('claim_matchmaking_push_deliveries', {p_limit: 50}),
  async read(claim) {
    return (await rpc('get_matchmaking_push_delivery', {p_delivery_id: claim.delivery_id, p_lease_id: claim.lease_id}))?.[0] || null;
  },
  send,
  async finish(claim, result) {
    await rpc('finish_matchmaking_push_delivery', {
      p_delivery_id: claim.delivery_id, p_lease_id: claim.lease_id, p_outcome: result.outcome,
      p_reason: result.reason || null, p_invalid_before: result.invalidBefore || null,
    });
  },
}));
