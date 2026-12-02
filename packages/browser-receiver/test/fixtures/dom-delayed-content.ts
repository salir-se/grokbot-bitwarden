/// <reference lib="dom" />
// Test-only schedule: page completion precedes the real extension listener for this one route.
if (["/listener-delay", "/frame-listener-delay"].includes(location.pathname))
  setTimeout(() => {
    void import("../../src/content-script.ts");
  }, 250);
else void import("../../src/content-script.ts");
