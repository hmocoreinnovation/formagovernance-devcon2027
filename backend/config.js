// backend/config.js — Standalone APS configuration (reads from .env)
import dotenv from "dotenv";
dotenv.config();

export const APS_CLIENT_ID = process.env.APS_CLIENT_ID || "";
export const APS_CLIENT_SECRET = process.env.APS_CLIENT_SECRET || "";
export const APS_CALLBACK_URL =
  process.env.APS_CALLBACK_URL || "http://localhost:8080/api/auth/callback";
export const APS_REGION = process.env.APS_REGION || "US";
export const ACC_ACCOUNT_ID = process.env.ACC_ACCOUNT_ID || "";
export const SESSION_SECRET =
  process.env.SESSION_SECRET || "devcon2027-local-session-secret";
export const PORT = Number(process.env.PORT || 8080);
