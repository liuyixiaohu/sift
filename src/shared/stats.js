export function getTodayString(d = new Date()) {
  return (
    d.getFullYear() +
    "-" +
    String(d.getMonth() + 1).padStart(2, "0") +
    "-" +
    String(d.getDate()).padStart(2, "0")
  );
}

export function formatNumber(n) {
  if (typeof n !== "number" || !isFinite(n) || n < 0) return "0";
  if (n < 1000) return String(Math.floor(n));
  if (n < 999500) {
    return n < 9950 ? (n / 1000).toFixed(1) + "k" : Math.round(n / 1000) + "k";
  }
  return n < 9950000 ? (n / 1000000).toFixed(1) + "M" : Math.round(n / 1000000) + "M";
}

// Keep the batch local until the service worker acknowledges the write.
export function submitStats(batch, pending) {
  if (!Object.keys(batch).length) return;
  chrome.runtime.sendMessage({ type: "SIFT_STATS", batch }, (saved) => {
    if (!chrome.runtime.lastError && saved) return;
    const current = pending();
    for (const [key, count] of Object.entries(batch)) {
      current[key] = (current[key] || 0) + count;
    }
  });
}
