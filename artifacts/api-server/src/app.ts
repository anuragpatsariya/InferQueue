import express, { type Express, type Request, type Response, type NextFunction } from "express";
import cors from "cors";
import pinoHttp from "pino-http";
import router from "./routes/index.js";
import { handleHttpProxy, isSessionProxyHost } from "./routes/proxy.js";
import { logger } from "./lib/logger.js";
import type { IncomingMessage, ServerResponse } from "http";

const app: Express = express();

const trustProxy = process.env["TRUST_PROXY"];
const terminatesTls = Boolean(process.env["TLS_CERT_FILE"] || process.env["TLS_KEY_FILE"]);
if (trustProxy && terminatesTls) {
  logger.warn("TRUST_PROXY is ignored when the API terminates TLS directly");
} else if (trustProxy) {
  const parsed = trustProxy === "true"
    ? true
    : trustProxy === "false"
      ? false
      : /^\d+$/.test(trustProxy)
        ? Number(trustProxy)
        : trustProxy;
  app.set("trust proxy", parsed);
}

app.use(
  pinoHttp({
    logger,
    serializers: {
      req(req) {
        return {
          id: req.id,
          method: req.method,
          url: req.url?.split("?")[0],
        };
      },
      res(res) {
        return {
          statusCode: res.statusCode,
        };
      },
    },
  }),
);

const allowedBrowserOrigins = process.env["ROUTER_PUBLIC_ORIGIN"]
  ? [process.env["ROUTER_PUBLIC_ORIGIN"] as string]
  : false;

app.use((req: Request, res: Response, next: NextFunction) => {
  const url = req.url ?? "";
  if (url.startsWith("/api/proxy/") || isSessionProxyHost(req.headers.host)) {
    handleHttpProxy(req as unknown as IncomingMessage, res as unknown as ServerResponse);
  } else {
    next();
  }
});

app.use((req: Request, res: Response, next: NextFunction) => {
  res.setHeader("x-content-type-options", "nosniff");
  res.setHeader("referrer-policy", "no-referrer");
  if (req.secure) {
    res.setHeader("strict-transport-security", "max-age=31536000; includeSubDomains");
  }
  next();
});

app.use(cors({ origin: allowedBrowserOrigins }));

app.use(express.json());
app.use(express.urlencoded({ extended: true }));

app.use("/api", router);

export default app;
