// Local integration fixture only: never deploy this SQL bridge or provide real credentials.
interface Statement {
  bind(...values: unknown[]): Statement;
  all(): Promise<unknown>;
}
interface Environment {
  DB: {
    prepare(source: string): Statement;
    batch(statements: Statement[]): Promise<unknown>;
    exec(source: string): Promise<unknown>;
  };
}
export default {
  async fetch(request: Request, env: Environment) {
    const body = (await request.json()) as {
      mode: "all" | "batch" | "exec";
      queries: Array<{ source: string; params: unknown[] }>;
    };
    try {
      const prepared = body.queries.map((query) =>
        env.DB.prepare(query.source).bind(
          ...query.params.map((value) =>
            value && typeof value === "object" && "blob" in value
              ? new Uint8Array((value as { blob: number[] }).blob).buffer
              : typeof value === "boolean"
                ? Number(value)
                : value,
          ),
        ),
      );
      const result =
        body.mode === "batch"
          ? await env.DB.batch(prepared)
          : body.mode === "exec"
            ? await env.DB.exec(body.queries[0]!.source)
            : await prepared[0]!.all();
      return new Response(
        JSON.stringify(result, (_, value) =>
          value instanceof ArrayBuffer ? Array.from(new Uint8Array(value)) : value,
        ),
        { headers: { "content-type": "application/json" } },
      );
    } catch {
      return Response.json({ error: "QUERY_FAILED" }, { status: 500 });
    }
  },
};
