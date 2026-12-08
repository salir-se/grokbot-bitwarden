import { publishTutorial } from "./publication.ts";

try {
  if (!process.env.GBB_TUTORIAL_RUN_DIR) throw new Error("VIDEO_RUN_REQUIRED");
  const result = await publishTutorial(
    process.env.GBB_TUTORIAL_RUN_DIR,
    {
      clientId: process.env.YOUTUBE_CLIENT_ID ?? "",
      clientSecret: process.env.YOUTUBE_CLIENT_SECRET ?? "",
      refreshToken: process.env.YOUTUBE_REFRESH_TOKEN ?? "",
    },
    process.argv[2] === "status",
  );
  console.log(JSON.stringify(result));
} catch (error) {
  console.error(
    error instanceof Error && /^[A-Z_\d]+$/.test(error.message)
      ? error.message
      : "YOUTUBE_PUBLICATION_FAILED",
  );
  process.exitCode = 1;
}
