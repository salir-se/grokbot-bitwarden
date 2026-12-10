import type { FetchLike, OwnerSourceSocket } from "@salir/gbb-common/owner-source";

export const SERVICE_ORIGIN = "https://gbb.salir.one";
export interface CliAdmission {
  path: string;
  token: string;
  resume: string;
}

export async function claimHandoff(
  code: string,
  fetcher: FetchLike = fetch,
  signal?: AbortSignal,
): Promise<CliAdmission> {
  try {
    if (!/^h\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{22}$/.test(code)) throw new Error();
    const response = await fetcher(SERVICE_ORIGIN + "/pair/cli/claim", {
      method: "POST",
      redirect: "error",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ code }),
      signal: signal
        ? AbortSignal.any([signal, AbortSignal.timeout(15000)])
        : AbortSignal.timeout(15000),
    });
    if (!response.ok || !response.body) throw new Error();
    const reader = response.body.getReader();
    let body = "";
    try {
      for (;;) {
        const chunk = await reader.read();
        if (chunk.done) break;
        body += new TextDecoder().decode(chunk.value);
        if (body.length > 1024) throw new Error();
      }
    } finally {
      await reader.cancel();
    }
    const value = JSON.parse(body);
    if (
      Object.keys(value).sort().join() !== "path,resume,token" ||
      !/^\/pair\/cli\/s\.[A-Za-z0-9_-]{22}\/ws$/.test(value.path) ||
      !/^[A-Za-z0-9_-]{22}$/.test(value.token) ||
      !/^[A-Za-z0-9_-]{22}$/.test(value.resume)
    )
      throw new Error();
    return value;
  } catch {
    throw new Error("CLI_ADMISSION_REFUSED");
  }
}

export function openCliSocket(admission: CliAdmission, unlocked: boolean): OwnerSourceSocket {
  return new (
    WebSocket as unknown as new (
      url: string,
      options: { headers: Record<string, string> },
    ) => WebSocket
  )(SERVICE_ORIGIN.replace("https:", "wss:") + admission.path, {
    headers: {
      authorization: "Bearer " + admission.token,
      "x-cli-resume": admission.resume,
      "x-cli-unlocked": String(unlocked),
      origin: SERVICE_ORIGIN,
    },
  }) as unknown as OwnerSourceSocket;
}
