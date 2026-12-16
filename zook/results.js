// Public API key only. Do not initialize an auth client or load a player session.
const rpc = "https://nvgwfygusjwjgqtlpnyf.supabase.co/rest/v1/rpc/";
const apikey = "sb_publishable_-Z0UxgUw3aVdJw0AnKmXeQ_vR_bIhS3";
const pendingKey = "zook:pending-result";

export function createResults(win) {
  let sending;

  function request(name, params) {
    return win.fetch(rpc + name, {
      method: "POST", credentials: "omit", referrerPolicy: "no-referrer",
      headers: { apikey, "Content-Type": "application/json" },
      body: JSON.stringify(params), keepalive: true, signal: win.AbortSignal.timeout(6000)
    });
  }

  function pending() {
    try { return JSON.parse(win.localStorage.getItem(pendingKey)); }
    catch { return null; }
  }

  // Create a receipt only for a newly finished daily game on the live site.
  // An interrupted request can retry with the same receipt until midnight.
  async function record(puzzle, won, guesses, fresh) {
    if (win.location.origin !== "https://zebrabookclub.com" || sending || !win.crypto?.randomUUID) return;
    const saved = pending();
    const valid = typeof saved?.receipt === "string" && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(saved.receipt);
    let receipt = valid && saved.puzzle === puzzle ? saved.receipt : null;
    if (!receipt && fresh) {
      receipt = win.crypto.randomUUID();
      try { win.localStorage.setItem(pendingKey, JSON.stringify({ puzzle, receipt })); }
      catch { /* Still submit once if storage is unavailable. */ }
    }
    if (!receipt) return;
    try {
      sending = request("record_zook_result", {
        p_puzzle: puzzle, p_receipt: receipt, p_won: won, p_guesses: guesses
      });
      if ((await sending).ok && pending()?.receipt === receipt) win.localStorage.removeItem(pendingKey);
    } catch { /* A failed submission must never interrupt the game. */ }
    finally { sending = null; }
  }

  async function today(puzzle) {
    try {
      await sending;
      const response = await request("get_zook_stats", {});
      if (!response.ok) return null;
      const data = await response.json();
      const { played, wins, winning_guesses: total } = data;
      if (data.puzzle !== puzzle || ![played, wins, total].every(Number.isSafeInteger)
        || wins < 0 || played < wins || total < wins || total > wins * 6) return null;
      return {
        played: played.toLocaleString("en-US"),
        rate: played ? Math.round(100 * wins / played) + "%" : "—",
        average: wins ? (total / wins).toFixed(2) : "—"
      };
    } catch { return null; }
  }

  return { record, today };
}

// The two 979 editions have publisher-supplied ASINs. For 978 print books,
// Amazon uses the corresponding ISBN-10, including its own check digit.
const asins = { "9798217314638": "B0GFT942WQ", "9798217314652": "B0GFZ9KLX6" };
export function amazonLink(book) {
  let asin = asins[book.isbn];
  if (book.isbn.startsWith("978")) {
    const digits = book.isbn.slice(3, 12);
    const sum = [...digits].reduce((n, digit, i) => n + digit * (10 - i), 0);
    asin = digits + "0123456789X"[(11 - sum % 11) % 11];
  }
  const url = new URL(asin ? "https://www.amazon.com/dp/" + asin : "https://www.amazon.com/s");
  if (!asin) url.searchParams.set("k", book.title + " " + book.author);
  url.searchParams.set("tag", "zebrabookclub-20");
  return url.href;
}
