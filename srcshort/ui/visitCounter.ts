/**
 * Counts visits to the live site with Cloudflare Web Analytics (no cookies).
 * Beta, previews and local dev are left out, and so are browsers driven by a
 * script. The token is public: it only says which site a visit is for.
 */
const LIVE_HOSTS = ['stackheap.run', 'www.stackheap.run'];
const TOKEN = '18effaa60f6343c1879998d99c940d0d';

/** The counter's script and settings, or null where visits aren't counted. */
export function visitCounter(host: string, scripted: boolean): { src: string; settings: string } | null {
  if (!LIVE_HOSTS.includes(host) || scripted) return null;
  // spa: moving between screens isn't another visit
  return { src: 'https://static.cloudflareinsights.com/beacon.min.js', settings: JSON.stringify({ token: TOKEN, spa: false }) };
}

export function countVisit(): void {
  const counter = visitCounter(window.location.hostname, navigator.webdriver);
  if (!counter) return;
  const script = document.createElement('script');
  script.type = 'module';
  script.src = counter.src;
  script.dataset.cfBeacon = counter.settings;
  document.body.append(script);
}
