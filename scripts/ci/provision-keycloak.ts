import { keycloakImage, previousKeycloakImage } from "../../packages/login-lab/src/keycloak.ts";

// CI provisions the exact local OIDC provider. The journey itself uses --pull=never.
if (import.meta.main) {
  try {
    const previous = process.argv[2] === "--previous";
    if (process.argv.length !== (previous ? 3 : 2)) throw new Error();
    const child = Bun.spawn(["docker", "pull", previous ? previousKeycloakImage : keycloakImage], {
      stdout: "ignore",
      stderr: "ignore",
      timeout: 180_000,
      killSignal: "SIGKILL",
    });
    if ((await child.exited) !== 0) throw new Error();
  } catch {
    console.error("Docker Keycloak provisioning failed");
    process.exitCode = 1;
  }
}
