import { join } from "node:path";
import { Agent } from "./agent.js";
import { ConsoleChannel } from "./channel/console.js";
import { TelegramChannel } from "./channel/telegram.js";
import {
  ConfigError,
  configPath,
  loadConfig,
  updateConfigCategories,
  validateConfig,
  type Config,
} from "./config.js";
import { AnthropicLlm, type Llm } from "./llm.js";
import { Logger } from "./log.js";
import { YtDlpAcquirer } from "./pipeline/fetch-video.js";
import { Transcriber } from "./pipeline/transcribe.js";
import { FakeLlm } from "./testing/fake-llm.js";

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

  // Dev mode without a real key uses the deterministic fake (no network).
  const hasRealKey = config.anthropicApiKey.startsWith("sk-ant-");
  const llm: Llm =
    dev && !hasRealKey ? new FakeLlm() : new AnthropicLlm(config.anthropicApiKey, config.model);
  if (dev && !hasRealKey) {
    console.log("(dev) no ANTHROPIC_API_KEY set — using offline fake LLM");
  }

  const transcriber = new Transcriber(config.media);
  const media = {
    transcriber,
    videoAcquirer: new YtDlpAcquirer(config.media, transcriber),
  };

  const hooks = {
    // Dev mode has no config file to write back to.
    persistCategories: dev
      ? () => {}
      : (categories: typeof config.categories) => updateConfigCategories(configPath(), categories),
  };

  const agent = new Agent(
    config,
    channel,
    logger,
    llm,
    join(config.dataDir, "state.db"),
    media,
    fetch,
    hooks,
  );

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
