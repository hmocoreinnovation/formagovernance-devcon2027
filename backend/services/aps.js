// backend/services/aps.js (ESM version of your old service)

import https from "https";
import { SdkManagerBuilder } from "@aps_sdk/autodesk-sdkmanager";
import {
  AuthenticationClient,
  Scopes,
  ResponseType,
} from "@aps_sdk/authentication";
import { DataManagementClient } from "@aps_sdk/data-management";
import { AdminClient } from "@aps_sdk/construction-account-admin";
import {
  APS_CLIENT_ID,
  APS_CLIENT_SECRET,
  APS_CALLBACK_URL,
  APS_REGION,
} from "../config.js";

const service = {};
export default service;

// ---------- SDK CLIENTS ----------
const sdk = SdkManagerBuilder.create().build();
const authenticationClient = new AuthenticationClient(sdk);
const dataManagementClient = new DataManagementClient(sdk);
const adminClient = new AdminClient(sdk);

// ---------- 2-LEGGED AUTH ----------
let app2LO = { token: null, expiresAt: 0 };

async function get2LO() {
  if (app2LO.token && Date.now() < app2LO.expiresAt - 60000)
    return app2LO.token;

  const creds = await authenticationClient.getTwoLeggedToken(
    APS_CLIENT_ID,
    APS_CLIENT_SECRET,
    [Scopes.AccountRead, Scopes.AccountWrite, Scopes.DataRead, Scopes.DataWrite]
  );

  app2LO = {
    token: creds.access_token,
    expiresAt: Date.now() + creds.expires_in * 1000,
  };
  return app2LO.token;
}

// Expose get2LO for other modules
service.get2LO = get2LO;

// ---------- 3-LEGGED AUTH HELPERS (optional, if you want them) ----------
service.getAuthorizationUrl = () =>
  authenticationClient.authorize(
    APS_CLIENT_ID,
    ResponseType.Code,
    APS_CALLBACK_URL,
    [Scopes.DataRead, Scopes.AccountRead, Scopes.AccountWrite]
  );

service.authCallbackMiddleware = async (req, _res, next) => {
  const credentials = await authenticationClient.getThreeLeggedToken(
    APS_CLIENT_ID,
    req.query.code,
    APS_CALLBACK_URL,
    { clientSecret: APS_CLIENT_SECRET }
  );

  req.session.token = credentials.access_token;
  req.session.refresh_token = credentials.refresh_token;
  req.session.expires_at = Date.now() + credentials.expires_in * 1000;

  try {
    const info = await authenticationClient.getUserInfo(
      credentials.access_token
    );
    req.session.autodesk_id = info?.sub || null;
    req.session.user_name = info?.name || null;
  } catch (_) {
    // ignore
  }

  next();
};

service.authRefreshMiddleware = async (req, res, next) => {
  const { refresh_token, expires_at } = req.session || {};
  if (!refresh_token) return res.status(401).end();

  if (expires_at < Date.now()) {
    const cred = await authenticationClient.getRefreshToken(
      APS_CLIENT_ID,
      refresh_token,
      {
        clientSecret: APS_CLIENT_SECRET,
        scopes: [Scopes.DataRead, Scopes.AccountRead, Scopes.AccountWrite],
      }
    );

    req.session.token = cred.access_token;
    req.session.refresh_token = cred.refresh_token;
    req.session.expires_at = Date.now() + cred.expires_in * 1000;

    try {
      const info = await authenticationClient.getUserInfo(cred.access_token);
      req.session.autodesk_id =
        info?.sub || req.session.autodesk_id || null;
      req.session.user_name =
        info?.name || req.session.user_name || null;
    } catch (_) {
      // ignore
    }
  }

  req.oAuthToken = {
    access_token: req.session.token,
    expires_in: Math.round(
      (req.session.expires_at - Date.now()) / 1000
    ),
  };

  next();
};

service.getUserProfile = async (token) =>
  authenticationClient.getUserInfo(token.access_token);

// ---------- DATA MANAGEMENT ----------
service.getHubs = async (token) => {
  const resp = await dataManagementClient.getHubs({
    accessToken: token.access_token,
  });
  return resp.data.filter((i) => i.id.startsWith("b."));
};

service.getProjects = async (hubId, token) => {
  const resp = await dataManagementClient.getHubProjects(hubId, {
    accessToken: token.access_token,
  });
  return resp.data.filter(
    (i) => i.attributes.extension.data.projectType === "ACC"
  );
};

// ---------- PAGINATION HELPER ----------
async function collectPaged(fetchPage, startOffset = 0) {
  let all = [];
  let offset = startOffset;

  while (true) {
    const resp = await fetchPage(offset);
    const items = Array.isArray(resp)
      ? resp
      : Array.isArray(resp?.results)
        ? resp.results
        : Array.isArray(resp?.data)
          ? resp.data
          : [];

    all = all.concat(items);

    const pg = resp?.pagination;
    if (pg && pg.limit && pg.totalResults) {
      offset += pg.limit;
      if (offset >= pg.totalResults) break;
    } else {
      break;
    }
  }

  return all;
}

// ---------- ACC ADMIN ----------
service.getProjectsACC = async (accountId) => {
  const accessToken = await get2LO();
  return await collectPaged((o) =>
    adminClient.getProjects(accountId, { offset: o, accessToken })
  );
};

service.getAccountUsersACC = async (accountId) => {
  const accessToken = await get2LO();
  const host = "developer.api.autodesk.com";
  let all = [];
  let offset = 0;
  const BATCH_PAGES = 5;

  while (true) {
    const pageOffsets = Array.from({ length: BATCH_PAGES }, (_, i) => offset + i * 100);
    const responses = await Promise.all(
      pageOffsets.map((off) =>
        httpsGetJSON(
          host,
          `/hq/v1/accounts/${encodeURIComponent(accountId)}/users?limit=100&offset=${off}`,
          { Authorization: `Bearer ${accessToken}` }
        ).catch(() => [])
      )
    );

    let reachedEnd = false;
    for (const resp of responses) {
      const items = Array.isArray(resp) ? resp : Array.isArray(resp?.results) ? resp.results : [];
      if (items.length > 0) {
        all = all.concat(items);
        if (items.length < 100) {
          reachedEnd = true;
          break;
        }
      } else {
        reachedEnd = true;
        break;
      }
    }

    if (reachedEnd) break;
    offset += BATCH_PAGES * 100;
    if (offset >= 15000) break;
  }

  return all;
};

service.listCompaniesACC = async (accountId) => {
  const accessToken = await get2LO();
  const host = "developer.api.autodesk.com";
  let all = [];
  let offset = 0;

  while (offset < 5000) {
    const resp = await httpsGetJSON(
      host,
      `/hq/v1/accounts/${encodeURIComponent(accountId)}/companies?limit=100&offset=${offset}`,
      { Authorization: `Bearer ${accessToken}` }
    ).catch(() => null);

    const items = Array.isArray(resp) ? resp : Array.isArray(resp?.results) ? resp.results : [];
    if (items.length === 0) break;
    all = all.concat(items);
    if (items.length < 100) break;
    offset += 100;
  }

  if (all.length > 0) return all;

  return await collectPaged(async (o) => {
    const path = `/construction/admin/v1/accounts/${encodeURIComponent(accountId)}/companies?limit=100&offset=${o}`;
    return await httpsGetJSON(host, path, {
      Authorization: `Bearer ${accessToken}`,
      ...(APS_REGION ? { Region: APS_REGION } : {})
    });
  });
};

service.searchAccountUserByEmail = async (accountId, email) => {
  const accessToken = await get2LO();
  const resp = await adminClient.searchUsers(accountId, {
    email,
    limit: 1,
    accessToken,
  });

  if (Array.isArray(resp?.results)) return resp.results[0] || null;
  if (Array.isArray(resp)) return resp[0] || null;
  return null;
};

service.createAccountUser = async (accountId, email, companyId) => {
  const accessToken = await get2LO();
  const body = { email };
  if (companyId) body.companyId = companyId;
  return await adminClient.createUser(accountId, body, { accessToken });
};

service.listRolesACC = async (accountId) => {
  const accessToken = await get2LO();
  const fetchPage = async (o) =>
    adminClient.getRoles?.(accountId, { offset: o, accessToken });

  const roles = await collectPaged(fetchPage, 0);

  return roles
    .map((r) => ({
      id: r.id || r.roleId || r.oxygenId,
      name: r.name || r.displayName || "",
    }))
    .filter((r) => r.id && r.name);
};

// ---------- SMART ROLES LOADER ----------
service.listRolesSmart = async (accountId) => {
  try {
    const roles = await service.listRolesACC(accountId);
    if (roles && roles.length) return roles;
  } catch (err) {
    console.warn(
      "listRolesACC failed, falling back to inferRolesFromProjects",
      err.message
    );
  }

  // fallback: infer roles from project users
  const projects = await service.getProjectsACC(accountId);
  const seen = new Map();

  for (const p of projects.slice(0, 5)) {
    try {
      const users = await service.getProjectUsersACC(p.id);
      for (const u of users) {
        if (Array.isArray(u.roles)) {
          for (const r of u.roles) {
            const id = r.id || r.roleId || r.oxygenId;
            const name = r.name || r.displayName || "";
            if (id && !seen.has(id)) seen.set(id, { id, name });
          }
        }
      }
    } catch (_) {
      // ignore
    }
  }

  return [...seen.values()];
};

// ---------- HTTPS GET/POST JSON ----------
function httpsGetJSON(host, path, headers = {}) {
  const opts = {
    method: "GET",
    host,
    path,
    headers: {
      ...headers,
    },
  };

  return new Promise((resolve, reject) => {
    const req = https.request(opts, (res) => {
      let data = "";
      res.on("data", (d) => (data += d));
      res.on("end", () => {
        let parsed;
        try {
          parsed = data ? JSON.parse(data) : {};
        } catch {
          parsed = { raw: data };
        }
        if (res.statusCode >= 200 && res.statusCode < 300)
          return resolve(parsed);
        const err = new Error(`HTTP ${res.statusCode}: ${data}`);
        err.statusCode = res.statusCode;
        err.body = parsed;
        reject(err);
      });
    });
    req.on("error", reject);
    req.end();
  });
}

function httpsPostJSON(host, path, bodyObj, headers = {}) {
  const body = JSON.stringify(bodyObj || {});
  const opts = {
    method: "POST",
    host,
    path,
    headers: {
      "Content-Type": "application/json",
      "Content-Length": Buffer.byteLength(body),
      ...headers,
    },
  };

  return new Promise((resolve, reject) => {
    const req = https.request(opts, (res) => {
      let data = "";
      res.on("data", (d) => (data += d));
      res.on("end", () => {
        let parsed;
        try {
          parsed = data ? JSON.parse(data) : {};
        } catch {
          parsed = { raw: data };
        }
        if (res.statusCode >= 200 && res.statusCode < 300)
          return resolve(parsed);
        const err = new Error(`HTTP ${res.statusCode}: ${data}`);
        err.statusCode = res.statusCode;
        err.body = parsed;
        reject(err);
      });
    });
    req.on("error", reject);
    req.write(body);
    req.end();
  });
}

// ---------- NORMALIZE USERS FOR V2 ----------
function normalizeUsersForV2(users) {
  return users.map((src) => {
    const out = { email: src.email };

    // only include valid names
    if (src.firstName && src.firstName.trim()) {
      out.firstName = src.firstName.trim();
    }
    if (src.lastName && src.lastName.trim()) {
      out.lastName = src.lastName.trim();
    }

    if (src.userId) out.userId = src.userId;
    if (src.companyId) out.companyId = src.companyId;

    // normalize roles
    const roles = Array.isArray(src.roleIds)
      ? src.roleIds
      : Array.isArray(src.roleOxygenIds)
        ? src.roleOxygenIds
        : [];

    if (roles.length) out.roleIds = roles;

    // normalize products
    let productsArray = [];
    if (Array.isArray(src.products)) {
      productsArray = src.products;
    } else if (src.productAccess && typeof src.productAccess === "object") {
      productsArray = Object.entries(src.productAccess).map(
        ([key, access]) => {
          let normalizedAccess = access;
          if (access === "project_member") normalizedAccess = "member";
          if (
            access === "project_administrator" ||
            access === "administrator"
          )
            normalizedAccess = "administrator";
          return { key, access: normalizedAccess };
        }
      );
    }

    // ensure at least one valid product
    if (!productsArray.length) {
      productsArray = [{ key: "docs", access: "member" }];
    }

    out.products = productsArray;
    return out;
  });
}

// ---------- IMPORT USERS ----------
service.importUsersToProjectSmart = async (
  projectId,
  users,
  userAutodeskId = null
) => {
  const accessToken = await get2LO();
  const host = "developer.api.autodesk.com";

  const v2Users = normalizeUsersForV2(users);
  const headers = {
    Authorization: `Bearer ${accessToken}`,
    ...(APS_REGION ? { Region: APS_REGION } : {}),
    ...(userAutodeskId ? { "User-Id": userAutodeskId } : {}),
  };

  const path = `/construction/admin/v2/projects/${encodeURIComponent(
    projectId
  )}/users:import`;

  return await httpsPostJSON(host, path, { users: v2Users }, headers);
};

// ---------- PROJECT HELPERS ----------
// Helper: decide if a project is ACC platform
function isAccProject(p) {
  const platform =
    p.platform ||
    p.projectPlatform ||
    p.serviceType ||
    p.attributes?.extension?.data?.projectType ||
    p.attributes?.extension?.data?.serviceType;

  const s = (platform || "").toString().toLowerCase();

  // Explicit BIM 360 / BIM keywords → exclude
  if (s.includes("bim360") || s.includes("bim 360") || s.includes("bim")) {
    return false;
  }

  // Explicit ACC keywords → include
  if (s.includes("acc") || s.includes("acc_project")) {
    return true;
  }

  // If we don't know, be conservative: treat as NOT ACC to avoid 400s
  return false;
}

service.getProjectsACC = async (accountId) => {
  const accessToken = await get2LO();

  const rawProjects = await collectPaged((o) =>
    adminClient.getProjects(accountId, { offset: o, accessToken })
  );

  const accProjects = rawProjects.filter(isAccProject);

  // Optional: log what we filtered so you can tune if needed
  const skipped = rawProjects.length - accProjects.length;
  if (skipped > 0) {
    console.warn(
      `[Bulk] getProjectsACC: ${rawProjects.length} total, ${accProjects.length} ACC, ${skipped} non-ACC skipped`
    );
  }

  return accProjects;
};

service.getAllAccountProjects = async (accountId) => {
  const accessToken = await get2LO();
  return await collectPaged((o) =>
    adminClient.getProjects(accountId, { offset: o, accessToken })
  );
};


service.getProjectUsersBIM360 = async (accountId, projectId, accessToken) => {
  const host = "developer.api.autodesk.com";
  const path = `/hq/v1/accounts/${encodeURIComponent(accountId)}/projects/${encodeURIComponent(projectId)}/users?limit=100`;
  
  let all = [];
  let offset = 0;
  while (true) {
    const p = `${path}&offset=${offset}`;
    const resp = await httpsGetJSON(host, p, { Authorization: `Bearer ${accessToken}` });
    if (!Array.isArray(resp) || resp.length === 0) break;
    all = all.concat(resp);
    if (resp.length < 100) break;
    offset += 100;
  }
  return all;
};

service.getProjectUsersSmart = async (accountId, projectId, token) => {
  const accessToken = token?.access_token || (await get2LO());
  try {
    // Try ACC API First
    return await collectPaged((o) =>
      adminClient.getProjectUsers(projectId, { offset: o, accessToken })
    );
  } catch (err) {
    // If it fails (likely 400 Bad Request or 404 because it's a BIM 360 project), fallback to HQ API
    console.warn(`[getProjectUsersSmart] ACC API failed for ${projectId}, falling back to BIM 360 HQ API...`);
    try {
      return await service.getProjectUsersBIM360(accountId, projectId, accessToken);
    } catch (hqErr) {
       console.error(`[getProjectUsersSmart] BIM 360 HQ API ALSO failed for ${projectId}:`, hqErr.message);
       throw hqErr; // throw final error
    }
  }
};

service.getProjectLastActivity = async (accountId, projectId, token) => {
  const accessToken = token?.access_token || (await get2LO());
  
  // Data Management expects b. prefix for Hubs and Projects
  const hubId = accountId.startsWith('b.') ? accountId : `b.${accountId}`;
  const dmProjectId = projectId.startsWith('b.') ? projectId : `b.${projectId}`;
  
  const host = "developer.api.autodesk.com";
  const path = `/project/v1/hubs/${encodeURIComponent(hubId)}/projects/${encodeURIComponent(dmProjectId)}/topFolders`;
  
  try {
    const resp = await httpsGetJSON(host, path, { Authorization: `Bearer ${accessToken}` });
    if (resp && resp.data && Array.isArray(resp.data)) {
        let maxDate = null;
        for (const folder of resp.data) {
            const modTime = folder.attributes?.lastModifiedTime;
            if (modTime) {
                const date = new Date(modTime);
                if (!maxDate || date > maxDate) maxDate = date;
            }
        }
        return maxDate ? maxDate.toISOString() : null;
    }
  } catch(e) {
      console.warn(`[getProjectLastActivity] no foldertree activity found for ${projectId}`);
  }
  return null;
};

service.createProjectACC = async (accountId, projectInfo, token) => {
  const accessToken = token?.access_token || (await get2LO());
  return await adminClient.createProject(accountId, projectInfo, {
    accessToken,
  });
};

service.addProjectAdminACC = async (projectId, email, token) => {
  const accessToken = token?.access_token || (await get2LO());
  const userBody = {
    email,
    products: [
      { key: "projectAdministration", access: "administrator" },
      { key: "docs", access: "administrator" },
    ],
  };
  return await adminClient.assignProjectUser(projectId, userBody, {
    accessToken,
  });
};
