import { defineCloudflareConfig } from "@opennextjs/cloudflare";
import staticAssetsIncrementalCache from "@opennextjs/cloudflare/overrides/incremental-cache/static-assets-incremental-cache";
// R2 incremental cache is preserved as an optional alternative if ISR routes are added later:
// import r2IncrementalCache from "@opennextjs/cloudflare/overrides/incremental-cache/r2-incremental-cache";

export default defineCloudflareConfig({
  // All /[locale]/* routes are force-dynamic; serving the 6 static assets from
  // Workers Static Assets avoids remote R2 populateCache hops and cuts latency/CPU.
  incrementalCache: staticAssetsIncrementalCache,
});
