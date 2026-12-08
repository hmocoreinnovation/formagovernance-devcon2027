// backend/server.js — Standalone Express server for Forma Telemetry & Bulk Governance
import express from "express";
import cors from "cors";
import cookieSession from "cookie-session";
import { PORT, SESSION_SECRET, APS_CLIENT_ID } from "./config.js";
import apsService from "./services/aps.js";
import bulkRouter from "./routes/bulk.js";
import executiveRouter from "./routes/executive.js";

const app = express();
app.use(cors({ origin: true, credentials: true }));
app.use(express.json({ limit: "25mb" }));
app.use(
  cookieSession({
    name: "forma_governance_session",
    keys: [SESSION_SECRET],
    maxAge: 24 * 60 * 60 * 1000,
  })
);

app.get("/api/health", (_req, res) => {
  res.json({
    ok: true,
    service: "forma-governance-devcon2027",
    apsConfigured: Boolean(APS_CLIENT_ID),
    routes: ["/api/auth/login", "/api/auth/callback", "/api/bulk/*", "/api/executive/*"],
  });
});

app.get("/api/auth/login", (_req, res) => {
  if (!APS_CLIENT_ID) {
    return res.status(400).json({ error: "Set APS_CLIENT_ID and APS_CLIENT_SECRET in .env" });
  }
  res.redirect(apsService.getAuthorizationUrl());
});

app.get("/api/auth/callback", apsService.authCallbackMiddleware, (_req, res) => {
  res.json({ authenticated: true, message: "APS 3LO session initialized." });
});

app.use("/api/bulk", bulkRouter);
app.use("/api/executive", executiveRouter);

if (process.argv[1] && process.argv[1].endsWith("server.js")) {
  app.listen(PORT, () => {
    console.log(`[forma-governance] Listening on http://localhost:${PORT}`);
    console.log(`[forma-governance] Health check: http://localhost:${PORT}/api/health`);
  });
}

export default app;
