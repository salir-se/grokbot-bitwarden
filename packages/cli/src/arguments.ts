export function parseArguments(args: readonly string[]): {
  command: "connect" | "help" | "version" | "status" | "lock" | "disconnect";
} {
  if (!args.length || (args.length === 1 && args[0] === "--version")) return { command: "version" };
  if (args.length === 1 && args[0] === "--help") return { command: "help" };
  if (args.length === 1 && ["connect", "status", "lock", "disconnect"].includes(args[0]!))
    return { command: args[0] as "connect" | "status" | "lock" | "disconnect" };
  throw new Error("CLI_ARGUMENTS_INVALID");
}
