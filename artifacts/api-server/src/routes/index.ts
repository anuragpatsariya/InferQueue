import { Router, type IRouter } from "express";
import adminRouter from "./admin.js";
import healthRouter from "./health.js";
import machinesRouter from "./machines.js";
import queueRouter from "./queue.js";
import sessionsRouter from "./sessions.js";
import statsRouter from "./stats.js";

const router: IRouter = Router();

router.use(adminRouter);
router.use(healthRouter);
router.use(machinesRouter);
router.use(queueRouter);
router.use(sessionsRouter);
router.use(statsRouter);

export default router;
