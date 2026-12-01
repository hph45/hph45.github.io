const encoder = new TextEncoder();
const base64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');

export function createAPNsSender(config: {teamID: string; keyID: string; privateKey: string; topic: string; environment?: 'production' | 'sandbox'}, transport = fetch, clock = Date.now) {
  let key: Promise<CryptoKey> | undefined;
  let cached: {value: string; issued: number} | undefined;
  function signingKey() {
    if (!key) {
      const pem = config.privateKey.replace(/\\n/g, '\n');
      const der = Uint8Array.from(atob(pem.replace(/-----[^-]+-----/g, '').replace(/\s/g, '')), c => c.charCodeAt(0));
      key = crypto.subtle.importKey('pkcs8', der, {name: 'ECDSA', namedCurve: 'P-256'}, false, ['sign']);
    }
    return key;
  }
  async function token() {
    const now = Math.floor(clock() / 1000);
    if (cached && now >= cached.issued && now - cached.issued < 2400) return cached.value;
    if (!/^[A-Z0-9]{10}$/.test(config.teamID) || !/^[A-Z0-9]{10}$/.test(config.keyID) || config.topic !== 'com.zebrabookclub.ios') {
      throw new Error('APNS_CONFIGURATION');
    }
    const header = base64url(encoder.encode(JSON.stringify({alg: 'ES256', kid: config.keyID})));
    const claims = base64url(encoder.encode(JSON.stringify({iss: config.teamID, iat: now})));
    const input = `${header}.${claims}`;
    const signature = await crypto.subtle.sign({name: 'ECDSA', hash: 'SHA-256'}, await signingKey(), encoder.encode(input));
    cached = {issued: now, value: `${input}.${base64url(new Uint8Array(signature))}`};
    return cached.value;
  }
  const send = async (job: {id: string; device_token: string; environment: string; user_id: string; match_count: number; released_at: string}) => {
    if (!/^[0-9a-f]{32,512}$/.test(job.device_token) || job.device_token.length % 2 ||
        !['sandbox', 'production'].includes(job.environment) || !Number.isInteger(job.match_count) || job.match_count < 1) {
      return {outcome: 'failed', reason: 'INVALID_JOB'};
    }
    if (config.environment && job.environment !== config.environment) return {outcome: 'skipped', reason: 'ENVIRONMENT_NOT_CONFIGURED'};
    const expiry = Math.floor(Date.parse(job.released_at) / 1000) + 86400;
    if (!Number.isFinite(expiry) || expiry <= clock() / 1000) return {outcome: 'skipped', reason: 'EXPIRED'};
    const host = job.environment === 'sandbox' ? 'api.sandbox.push.apple.com' : 'api.push.apple.com';
    let response: Response;
    try {
      response = await transport(`https://${host}/3/device/${job.device_token}`, {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(12000),
        headers: {
          authorization: `bearer ${await token()}`, 'content-type': 'application/json',
          'apns-topic': config.topic, 'apns-push-type': 'alert', 'apns-priority': '10',
          'apns-id': job.id, 'apns-collapse-id': job.id, 'apns-expiration': String(expiry),
        },
        body: JSON.stringify({
          aps: {alert: {
            title: job.match_count === 1 ? 'You have a new match 📚' : `You have ${job.match_count} new matches 📚`,
            body: 'Open Zebra Book Club to meet your next reading connection.',
          }, sound: 'default', 'thread-id': 'new-matches'},
          zbc_kind: 'new_matches', zbc_user_id: job.user_id,
        }),
      });
    } catch { return {outcome: 'retry', reason: 'APNS_CONNECTION'}; }
    if (response.status === 200) return {outcome: 'sent', reason: null};
    const body = await response.json().catch(() => ({})) as {reason?: string; timestamp?: number};
    const reason = /^[A-Za-z]{1,64}$/.test(body.reason || '') ? body.reason! : `HTTP_${response.status}`;
    if (reason === 'ExpiredProviderToken') cached = undefined;
    if (response.status === 410 || ['BadDeviceToken', 'DeviceTokenNotForTopic', 'Unregistered', 'ExpiredToken'].includes(reason)) {
      return {outcome: 'invalid', reason, invalidBefore: Number.isFinite(body.timestamp) ? new Date(body.timestamp!).toISOString() : null};
    }
    if (response.status === 429 || response.status >= 500 || response.status === 403) return {outcome: 'retry', reason};
    return {outcome: 'failed', reason};
  };
  return Object.assign(send, {async validate() {
    try { await token(); return true; } catch { return false; }
  }});
}
