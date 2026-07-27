import { join } from "node:path";
import { Agent } from "./agent.js";
import { ConsoleChannel } from "./channel/console.js";
import { TelegramChannel } from "./channel/telegram.js";
import { ConfigError, loadConfig, validateConfig, type Config } from "./config.js";
import { Logger } from "./log.js";

/**
 * Entry point. Normal mode: load ~/bucket/config.json, start Telegram.
 * Dev mode (BUCKET_DEV=1): console channel + ./dev-data, no secrets needed.
 */
async function main(): Promise<void> {
  const dev = process.env.BUCKET_DEV === "1";

  let config: Config;
  if (dev) {
    config = validateConfig(
      {
        anthropicApiKey: process.env.ANTHROPIC_API_KEY ?? "dev-placeholder",
        telegramBotToken: "dev-placeholder",
        ownerTelegramId: 1,
        categories: [
          { name: "projects", hint: "things I'm building" },
          { name: "reading", hint: "articles and books" },
        ],
        dataDir: join(process.cwd(), "dev-data"),
      },
      "dev-config",
    );
  } else {
    config = loadConfig();
  }

  const logger = new Logger(join(config.dataDir, "logs"));
  const channel = dev
    ? new ConsoleChannel()
    : new TelegramChannel(config.telegramBotToken, config.ownerTelegramId, logger);

  const agent = new Agent(config, channel, logger, join(config.dataDir, "state.db"));

  const shutdown = (): void => {
    logger.log("agent.stopping", {});
    agent.stop();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);

  await agent.start();
}

main().catch((e) => {
  if (e instanceof ConfigError) {
    console.error(`config error: ${e.message}`);
    process.exit(2);
  }
  console.error(e);
  process.exit(1);
});
