import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const volume = "nowchatbot_eval_3025_state";
const label = "io.nowchatbot.instance";
const instance = "qa-3025";
const loginFile = path.join(root, ".local", "qa-3025-login.json");
const mode = process.argv[2];

function run(command, args, { quiet = false, input, env = process.env } = {}) {
  const result = spawnSync(command, args, {
    cwd: root, env, input, encoding: "utf8", windowsHide: true,
    stdio: [input === undefined ? "ignore" : "pipe", quiet ? "pipe" : "inherit", quiet ? "pipe" : "inherit"],
  });
  if (result.status !== 0) throw new Error(`${command} ${args[0]} failed (exit ${result.status ?? "unknown"}).`);
  return result.stdout?.trim() ?? "";
}
const docker = (args, options) => run("docker", args, options);
const git = (...args) => run("git", args, { quiet: true });
const volumeInfo = (format) => docker(["volume", "inspect", "--format", format, volume], { quiet: true });

try {
  if (process.argv.length > 3 || (mode && !["--build-only", "--start"].includes(mode))) {
    throw new Error("Usage: node scripts/run-qa-3025.mjs [--build-only|--start]");
  }
  if (git("status", "--porcelain")) throw new Error("Commit your changes first so the QA image SHA describes the actual source.");
  const sha = git("rev-parse", "HEAD");
  const image = `nowchatbot-qa:${sha}`;
  const buildLabel = "org.opencontainers.image.revision";
  if (mode !== "--start") docker(["build", "--target", "qa-3025", "--label", `${buildLabel}=${sha}`, "-t", image, "."]);
  if (docker(["image", "inspect", "--format", `{{index .Config.Labels "${buildLabel}"}}`, image], { quiet: true }) !== sha) {
    throw new Error("The QA image does not match the commit.");
  }
  if (mode !== "--build-only") {
    const config = JSON.parse(docker(["exec", "nowchatbot-app-1", "node", "-e",
      "process.stdout.write(JSON.stringify({AI_PROVIDER:process.env.AI_PROVIDER,OPENAI_MODEL:process.env.OPENAI_MODEL,OPENAI_API_KEY:process.env.OPENAI_API_KEY}))",
    ], { quiet: true }));
    if (config.AI_PROVIDER !== "openai" || !config.OPENAI_MODEL || !config.OPENAI_API_KEY) {
      throw new Error("The source container has no complete OpenAI configuration. Nothing was started.");
    }
    if (!docker(["volume", "ls", "--format", "{{.Name}}"], { quiet: true }).split(/\r?\n/).includes(volume)) {
      docker(["volume", "create", "--label", `${label}=${instance}`, volume]);
    }
    if (volumeInfo(`{{index .Labels "${label}"}}`) !== instance) throw new Error("Refusing to use a volume without the expected QA label.");
    const target = ["--mount", `type=volume,src=${volume},dst=/data`];
    const ready = docker(["run", "--rm", "--network", "none", "--mount", `type=volume,src=${volume},dst=/data,readonly`, image,
      "node", "-e", "const fs=require('node:fs'); const f='/data/church.sqlite'; if(!fs.existsSync(f)){console.log('new');process.exit()} const db=new(require('node:sqlite').DatabaseSync)(f,{readOnly:true});console.log(db.prepare(\"SELECT value FROM meta WHERE key='qa_3025_synthetic_fixture'\").get()?.value===2?'ready':'incomplete');db.close()",
    ], { quiet: true });
    if (ready !== "ready") {
      if (!existsSync(loginFile)) {
        const username = process.env.CHURCH_QA_USERNAME?.trim().toLowerCase();
        if (!username || !/^[a-z0-9_-]{4,24}$/.test(username) || ["admin", "development-manager", "development-member"].includes(username)) {
          throw new Error("Set CHURCH_QA_USERNAME to the non-reserved owner username for initial setup.");
        }
        mkdirSync(path.dirname(loginFile), { recursive: true, mode: 0o700 });
        writeFileSync(loginFile, JSON.stringify({ username, password: randomBytes(21).toString("base64url") }, null, 2) + "\n", { flag: "wx", mode: 0o600 });
      }
      docker(["run", "--rm", "-i", "--network", "none", ...target, "-e", "CHURCH_QA_EVAL=1", image, "node", "scripts/seed-qa-3025.mjs"],
        { input: readFileSync(loginFile, "utf8") });
      console.log(`Initial QA password file: ${loginFile}`);
    }
    docker(["compose", "-f", "compose.qa-3025.yaml", "up", "-d", "--wait", "--wait-timeout", "90"],
      { env: { ...process.env, ...config, CHURCH_QA_SHA: sha, CHURCH_QA_IMAGE: image } });
    console.log(`QA running at http://127.0.0.1:3025 (commit ${sha}).`);
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
