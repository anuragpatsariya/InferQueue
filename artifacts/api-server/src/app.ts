import express, { type Express, type Request, type Response, type NextFunction } from "express";
import cors from "cors";
import pinoHttp from "pino-http";
import router from "./routes/index.js";
import { handleHttpProxy, isSessionProxyHost } from "./routes/proxy.js";
import { logger } from "./lib/logger.js";
import type { IncomingMessage, ServerResponse } from "http";

const app: Express = express();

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

app.use(cors({ origin: "*" }));

app.use((req: Request, res: Response, next: NextFunction) => {
  const url = req.url ?? "";
  if (url.startsWith("/api/proxy/") || isSessionProxyHost(req.headers.host)) {
    handleHttpProxy(req as unknown as IncomingMessage, res as unknown as ServerResponse);
  } else {
    next();
  }
});

app.use(express.json());
app.use(express.urlencoded({ extended: true }));

app.use("/api", router);

export default app;
