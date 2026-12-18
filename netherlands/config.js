// Stapje talks to Claude through your Cloudflare Worker (the same one as the kids tutor).
// The API key lives only in Cloudflare; this address is safe to publish.
window.STAPJE_CONFIG = {
  apiUrl: "https://kidstutor.kidtutor.workers.dev/api/dutch",
};
