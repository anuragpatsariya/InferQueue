if (!process.env.npm_config_user_agent?.startsWith("pnpm/"))
  throw Error("Run pnpm install from the project root.");
const [major, minor] = process.versions.node.split(".").map(Number);
if (major < 22 || (major === 22 && minor < 13))
  throw Error("Use Node.js 24 LTS.");
