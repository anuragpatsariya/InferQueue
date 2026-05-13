import { Router, type IRouter } from "express";
import healthRouter from "./health.js";
import machinesRouter from "./machines.js";
import queueRouter from "./queue.js";
import sessionsRouter from "./sessions.js";
import statsRouter from "./stats.js";

const router: IRouter = Router();

router.use(healthRouter);
router.use(machinesRouter);
router.use(queueRouter);
router.use(sessionsRouter);
router.use(statsRouter);

export default router;
