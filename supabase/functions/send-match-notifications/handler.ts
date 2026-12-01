type Claim = {delivery_id: string; lease_id: string};
type Outcome = {outcome: string; reason?: string | null; invalidBefore?: string | null};

async function matchesSecret(received: string, expected: string) {
  if (expected.length < 32 || received.length !== expected.length) return false;
  const bytes = new TextEncoder();
  const [a, b] = await Promise.all([received, expected].map(value => crypto.subtle.digest('SHA-256', bytes.encode(value))));
  let difference = 0;
  const left = new Uint8Array(a), right = new Uint8Array(b);
  for (let i = 0; i < left.length; i++) difference |= left[i] ^ right[i];
  return difference === 0;
}

export function createPushHandler(deps: {
  secret: string; configured: () => boolean | Promise<boolean>;
  claim: () => Promise<Claim[]>;
  read: (claim: Claim) => Promise<any | null>;
  send: (job: any) => Promise<Outcome>;
  finish: (claim: Claim, result: Outcome) => Promise<void>;
}) {
  const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), {
    status, headers: {'content-type': 'application/json', 'cache-control': 'no-store'},
  });
  return async (request: Request) => {
    if (request.method !== 'POST') return json({error: 'METHOD_NOT_ALLOWED'}, 405);
    if (!(await matchesSecret(request.headers.get('x-zbc-push-secret') || '', deps.secret))) return json({error: 'UNAUTHORIZED'}, 401);
    if (!(await deps.configured())) return json({error: 'PUSH_NOT_CONFIGURED'}, 503);
    let body: {mode?: string};
    try { body = await request.json(); } catch { return json({error: 'INVALID_REQUEST'}, 400); }
    if (body?.mode === 'health') return json({configured: true});
    if (body?.mode !== 'dispatch') return json({error: 'INVALID_REQUEST'}, 400);
    // Callers cannot choose recipients, notification content or APNs destinations.
    const counts: Record<string, number> = {sent: 0, retry: 0, invalid: 0, failed: 0, skipped: 0};
    try {
      const deadline = Date.now() + 45000;
      // Drain up to 500 devices per invocation, with bounded concurrency/time.
      // Leases let the next minute's worker overlap safely if Apple is slow.
      for (let batch = 0; batch < 10 && Date.now() < deadline; batch++) {
        const claims = await deps.claim();
        for (let offset = 0; offset < claims.length; offset += 10) {
          await Promise.all(claims.slice(offset, offset + 10).map(async claim => {
            const job = await deps.read(claim); // Recheck consent, session and visibility immediately before send.
            const result = job ? await deps.send({id: claim.delivery_id, ...job}) : {outcome: 'skipped', reason: 'NO_LONGER_ELIGIBLE'};
            await deps.finish(claim, result);
            counts[result.outcome] = (counts[result.outcome] || 0) + 1;
          }));
        }
        if (claims.length < 50) break;
      }
      return json(counts);
    } catch {
      // Leases expire so a crashed worker can resume. Never log tokens, account
      // identifiers, keys, request headers or raw provider/database exceptions.
      return json({error: 'DISPATCH_INCOMPLETE', ...counts}, 503);
    }
  };
}
