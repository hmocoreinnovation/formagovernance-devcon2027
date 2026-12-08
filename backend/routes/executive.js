import express from "express";
import axios from "axios";
import svc from "../services/aps.js";
import {
    loadAccUsersDirectoryFromFirestore,
    loadHistoricalRemovedUsersFromFirestore,
    saveHistoricalRemovedUsersToFirestore,
} from "../services/firebase.js";

const router = express.Router();
const APS_BASE_URL = "https://developer.api.autodesk.com";
const DEFAULT_ACCOUNT_ID = process.env.ACC_ACCOUNT_ID || process.env.ACC_ACCOUNT_ID || "00000000-0000-0000-0000-000000000000";

const REGEX_AUTODESK_UID = /^[A-Z0-9]{10,22}$/;
const REGEX_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function looksLikeRawId(str) {
    if (!str || typeof str !== "string") return false;
    const s = str.trim();
    return REGEX_AUTODESK_UID.test(s) || REGEX_UUID.test(s);
}

// Global in-memory cache of Hub Master Directory + HQ Users + Historical Removed Users + Account Roles/Companies
let _globalHubIdentityCache = {
    expiresAt: 0,
    promise: null,
    userById: {},
    roleById: {},
    companyById: {},
    liveHqKeys: new Set(),
};

// Per-project active member & Docs creator/modifier cache (3 min TTL)
const _projectIdentityCache = new Map();

async function getGlobalHubIdentities() {
    if (Date.now() < _globalHubIdentityCache.expiresAt && Object.keys(_globalHubIdentityCache.userById).length > 0) {
        return _globalHubIdentityCache;
    }
    if (_globalHubIdentityCache.promise) {
        return _globalHubIdentityCache.promise;
    }

    _globalHubIdentityCache.promise = (async () => {
        const userById = { ..._globalHubIdentityCache.userById };
        const roleById = { ..._globalHubIdentityCache.roleById };
        const companyById = { ..._globalHubIdentityCache.companyById };
        const liveHqKeys = new Set();

        const registerUser = (u, isLiveHq = false, source = "directory") => {
            if (!u) return;
            const rawName = (
                u.name ||
                `${u.firstName || u.first_name || ""} ${u.lastName || u.last_name || ""}`.trim() ||
                u.email ||
                ""
            ).trim();
            if (!rawName || looksLikeRawId(rawName)) return;

            const id = String(u.id || "").trim();
            const uid = String(u.autodeskId || u.uid || "").trim();
            const email = String(u.email || "").toLowerCase().trim();
            const isInactiveInHq = u.status && u.status !== "active";

            if (isLiveHq && !isInactiveInHq) {
                if (id) liveHqKeys.add(id);
                if (uid) liveHqKeys.add(uid);
                if (email) liveHqKeys.add(email);
            }

            const entry = {
                name: rawName,
                email,
                id,
                autodeskId: uid,
                companyName: u.companyName || u.company_name || "",
                roleName: u.defaultRoleName || u.default_role || "",
                status: u.status || "active",
                source,
            };

            if (id) userById[id] = entry;
            if (uid) userById[uid] = entry;
            if (email) userById[email] = entry;

            const cId = u.companyId || u.company_id;
            const cName = u.companyName || u.company_name;
            if (cId && cName) companyById[cId] = cName;

            const rId = u.defaultRoleId || u.default_role_id;
            const rName = u.defaultRoleName || u.default_role;
            if (rId && rName) roleById[rId] = rName;
        };

        try {
            const [dirData, histUsers, hqUsers] = await Promise.all([
                loadAccUsersDirectoryFromFirestore().catch(() => null),
                loadHistoricalRemovedUsersFromFirestore().catch(() => []),
                svc.getAccountUsersACC(DEFAULT_ACCOUNT_ID).catch(() => []),
            ]);

            // 1. Historical removed users archive first
            for (const hu of histUsers || []) {
                registerUser(hu, false, "historical_archive");
            }

            // 2. Firestore Master Directory (3,585+ users from project & hub scans)
            for (const du of dirData?.users || []) {
                registerUser(du, false, "firestore_directory");
            }

            // 3. Live HQ Account Users (3,380+ active account users)
            for (const hqu of hqUsers || []) {
                registerUser(hqu, true, "live_hq");
            }

            // Detect users present in Firestore directory who were removed from live HQ and archive them
            if (Array.isArray(hqUsers) && hqUsers.length > 100 && Array.isArray(dirData?.users)) {
                const removedFromHubList = dirData.users.filter((du) => {
                    const id = String(du.id || "").trim();
                    const uid = String(du.autodeskId || "").trim();
                    const email = String(du.email || "").toLowerCase().trim();
                    return (
                        (!id || !liveHqKeys.has(id)) &&
                        (!uid || !liveHqKeys.has(uid)) &&
                        (!email || !liveHqKeys.has(email))
                    );
                });
                if (removedFromHubList.length > 0) {
                    saveHistoricalRemovedUsersToFirestore(removedFromHubList).catch(() => {});
                }
            }
        } catch (err) {
            console.warn("[Executive Identity Cache] Warning:", err.message);
        }

        _globalHubIdentityCache = {
            expiresAt: Date.now() + 10 * 60 * 1000,
            promise: null,
            userById,
            roleById,
            companyById,
            liveHqKeys,
        };
        return _globalHubIdentityCache;
    })();

    return _globalHubIdentityCache.promise;
}

function harvestNamesFromRawPayloads(payloads, harvestedMap) {
    const visit = (node) => {
        if (!node || typeof node !== "object") return;
        if (Array.isArray(node)) {
            for (let i = 0; i < node.length; i++) visit(node[i]);
            return;
        }
        const id = node.autodeskId || node.userId || node.id || node.subjectId;
        const name = node.name || node.displayName || node.userName || node.fullName;
        const email = node.email ? String(node.email).toLowerCase().trim() : "";

        if (name && typeof name === "string" && !looksLikeRawId(name) && name.trim().length > 1) {
            const cleanName = name.trim();
            if (id && typeof id === "string" && looksLikeRawId(id)) {
                harvestedMap[id.trim()] = cleanName;
            }
            if (email && email.includes("@")) {
                harvestedMap[email] = cleanName;
            }
        }

        if (node.createUserId && node.createUserName && !looksLikeRawId(node.createUserName)) {
            harvestedMap[String(node.createUserId).trim()] = String(node.createUserName).trim();
        }
        if (node.lastModifiedUserId && node.lastModifiedUserName && !looksLikeRawId(node.lastModifiedUserName)) {
            harvestedMap[String(node.lastModifiedUserId).trim()] = String(node.lastModifiedUserName).trim();
        }
        if (node.updatedBy && node.updatedByName && !looksLikeRawId(node.updatedByName)) {
            harvestedMap[String(node.updatedBy).trim()] = String(node.updatedByName).trim();
        }
        if (node.createdBy && node.createdByName && !looksLikeRawId(node.createdByName)) {
            harvestedMap[String(node.createdBy).trim()] = String(node.createdByName).trim();
        }

        for (const val of Object.values(node)) {
            if (val && typeof val === "object") visit(val);
        }
    };

    visit(payloads);
}

function tagAsRemoved(nameStr) {
    const clean = String(nameStr || "").trim();
    if (!clean) return "";
    if (clean.includes("[Removido]")) return clean;
    return `${clean} [Removido]`;
}

function createRemovedAwareActorResolver({ activeUserMap, roleMap, companyMap, hubIdentities, harvestedNames }) {
    const hubUserById = hubIdentities?.userById || {};
    const globalRoleById = hubIdentities?.roleById || {};
    const globalCompanyById = hubIdentities?.companyById || {};

    const resolveSingleKey = (rawKey) => {
        const key = String(rawKey || "").trim();
        if (!key) return null;
        const keyLc = key.toLowerCase();

        // 1. Active member in this project
        if (activeUserMap[key]) return activeUserMap[key];
        if (activeUserMap[keyLc]) return activeUserMap[keyLc];

        // 2. Role or Company ID (not a user)
        if (roleMap[key] || globalRoleById[key]) return roleMap[key] || globalRoleById[key];
        if (companyMap[key] || globalCompanyById[key]) return companyMap[key] || globalCompanyById[key];

        // 3. Removed from project / Hub: recover name from payload/Docs harvester or Hub Master Directory / Historical Archive
        const harvested = harvestedNames[key] || harvestedNames[keyLc];
        if (harvested && !looksLikeRawId(harvested)) {
            return tagAsRemoved(harvested);
        }

        const hubEntry = hubUserById[key] || hubUserById[keyLc];
        if (hubEntry && hubEntry.name && !looksLikeRawId(hubEntry.name)) {
            return tagAsRemoved(hubEntry.name);
        }

        // 4. If it's a raw Autodesk UID or UUID that couldn't be matched to any name, tag it clearly as [Removido]
        if (looksLikeRawId(key)) {
            return tagAsRemoved(`ID ${key}`);
        }

        return null;
    };

    const resolveActor = (val, fallback = "Sin asignar") => {
        if (!val) return fallback;
        if (Array.isArray(val)) {
            const mapped = val.map((v) => resolveActor(v, "")).filter(Boolean);
            return mapped.length > 0 ? [...new Set(mapped)].join(", ") : fallback;
        }
        if (typeof val === "object") {
            const uid = String(val.autodeskId || val.id || val.userId || val.subjectId || "").trim();
            const email = val.email ? String(val.email).toLowerCase().trim() : "";
            const inlineName = (val.name || val.displayName || val.userName || "").trim();

            if (uid && (activeUserMap[uid] || activeUserMap[uid.toLowerCase()])) {
                return activeUserMap[uid] || activeUserMap[uid.toLowerCase()];
            }
            if (email && activeUserMap[email]) {
                return activeUserMap[email];
            }
            if (uid && (roleMap[uid] || globalRoleById[uid] || companyMap[uid] || globalCompanyById[uid])) {
                return roleMap[uid] || globalRoleById[uid] || companyMap[uid] || globalCompanyById[uid];
            }

            // If object has an explicit name and we have active project users loaded, check if this user was removed
            if (inlineName && !looksLikeRawId(inlineName)) {
                const hasActiveCatalog = Object.keys(activeUserMap).length > 0;
                const isKnownRemovedId =
                    hasActiveCatalog &&
                    ((uid && !activeUserMap[uid]) || (email && !activeUserMap[email]));
                return isKnownRemovedId ? tagAsRemoved(inlineName) : inlineName;
            }

            if (uid) {
                const resolvedUid = resolveSingleKey(uid);
                if (resolvedUid) return resolvedUid;
            }
            if (email) {
                const resolvedEmail = resolveSingleKey(email);
                if (resolvedEmail) return resolvedEmail;
                return Object.keys(activeUserMap).length > 0 ? tagAsRemoved(email) : email;
            }

            if (Array.isArray(val.users) || Array.isArray(val.roles) || Array.isArray(val.companies)) {
                const parts = [
                    ...(val.users || []).map((u) => resolveActor(u, "")),
                    ...(val.roles || []).map((r) => resolveActor(r, "")),
                    ...(val.companies || []).map((c) => resolveActor(c, "")),
                ].filter(Boolean);
                return parts.length > 0 ? [...new Set(parts)].join(", ") : fallback;
            }
            return fallback;
        }

        const s = String(val).trim();
        if (!s) return fallback;
        const resolved = resolveSingleKey(s);
        return resolved || s;
    };

    return resolveActor;
}

const refreshTokenIfNeeded = async (req) => {
    const { tokens } = req.session;
    if (!tokens) return null;
    if (Date.now() > tokens.expires_at - 300000) {
        try {
            const params = new URLSearchParams();
            params.append("grant_type", "refresh_token");
            params.append("refresh_token", tokens.refresh_token);
            params.append("client_id", process.env.APS_CLIENT_ID);
            params.append("client_secret", process.env.APS_CLIENT_SECRET);
            const response = await axios.post("https://developer.api.autodesk.com/authentication/v2/token", params, { headers: { "Content-Type": "application/x-www-form-urlencoded" } });
            const newTokens = response.data;
            req.session.tokens = { access_token: newTokens.access_token, refresh_token: newTokens.refresh_token, expires_in: newTokens.expires_in, expires_at: Date.now() + newTokens.expires_in * 1000 };
            return newTokens.access_token;
        } catch (error) {
            return null;
        }
    }
    return tokens.access_token;
};

const requireAuth = async (req, res, next) => {
    if (!req.session || !req.session.tokens) return res.status(401).json({ error: "Unauthorized" });
    const token = await refreshTokenIfNeeded(req);
    if (!token) return res.status(401).json({ error: "Session expired" });
    req.accessToken = token;
    next();
};

router.use(requireAuth);
const getHeaders = (req) => ({ Authorization: `Bearer ${req.accessToken}`, "Content-Type": "application/json" });

router.get("/hubs", async (req, res) => {
    try {
        const response = await axios.get(`${APS_BASE_URL}/project/v1/hubs`, { headers: getHeaders(req) });
        res.json(response.data.data.map(hub => ({ id: hub.id, name: hub.attributes.name })));
    } catch (error) {
        const detail = error.response?.data || error.message;
        console.error("[Executive /hubs] Error:", JSON.stringify(detail));
        res.status(error.response?.status || 500).json({ error: `Hubs fetch failed: ${JSON.stringify(detail)}` });
    }
});

const REGEX_APS_ID = /^[0-9a-f-]{36}$/i;

router.get("/account/:accountId/projects", async (req, res) => {
    try {
        const { accountId } = req.params;
        if (!REGEX_APS_ID.test(accountId.startsWith("b.") ? accountId.substring(2) : accountId)) {
            return res.status(400).json({ error: "Invalid accountId format" });
        }

        let projects = [];
        let method = "2LO Admin SDK";

        try {
            // Primary: 2-legged Admin SDK (requires app to be ACC Account Admin)
            projects = await svc.getProjectsACC(accountId);
        } catch (twoLegErr) {
            // Fallback: 3-legged via Data Management using the user's token
            const detail = twoLegErr.response?.data || twoLegErr.body || twoLegErr.message;
            console.warn("[Executive] 2LO Admin SDK failed, falling back to 3LO Data Management:", JSON.stringify(detail));
            method = "3LO Data Management (fallback)";

            // Try to list hubs and then projects for the matching hub
            const hubId = accountId.startsWith("b.") ? accountId : `b.${accountId}`;
            const response = await axios.get(`${APS_BASE_URL}/project/v1/hubs/${hubId}/projects`, {
                headers: getHeaders(req)
            });
            projects = (response.data.data || []).map(p => ({
                id: p.id,
                name: p.attributes.name,
                projectName: p.attributes.name
            }));
        }

        console.log(`[Executive] Fetched ${projects.length} projects via ${method}`);
        res.json(projects.map(p => ({ id: p.id, name: p.name || p.projectName || "Unknown", hubId: accountId })));
    } catch (error) {
        const detail = error.response?.data || error.body || error.message;
        console.error("[Executive /account/projects] Final error:", JSON.stringify(detail));
        res.status(error.response?.status || error.statusCode || 500).json({
            error: `Projects fetch failed: ${typeof detail === 'object' ? JSON.stringify(detail) : detail}`
        });
    }
});

router.get("/hubs/:hubId/projects", async (req, res) => {
    try {
        const { hubId } = req.params;
        if (!REGEX_APS_ID.test(hubId.startsWith("b.") ? hubId.substring(2) : hubId)) {
            return res.status(400).json({ error: "Invalid hubId format" });
        }
        const response = await axios.get(`${APS_BASE_URL}/project/v1/hubs/${req.params.hubId}/projects`, { headers: getHeaders(req) });
        res.json(response.data.data.map(project => ({ id: project.id, name: project.attributes.name, hubId: req.params.hubId })));
    } catch (error) {
        res.status(500).json({ error: "Failed" });
    }
});

router.get("/projects/:projectId/dashboard", async (req, res) => {
    try {
        const { projectId } = req.params;
        const projectUuid = projectId.startsWith("b.") ? projectId.substring(2) : projectId;

        if (!REGEX_APS_ID.test(projectUuid)) {
            return res.status(400).json({ error: "Invalid projectId format" });
        }

        const debugLogs = [];
        const log = (msg) => { console.log(msg); debugLogs.push(msg); };
        const headers = { Authorization: `Bearer ${req.accessToken}`, "Content-Type": "application/json" };

        const fetchAllPages = async (url, label, pageSize = 100) => {
            let allItems = [], offset = 0;
            while (allItems.length < 3000) {
                try {
                    const res = await axios.get(`${url}${url.includes('?') ? '&' : '?'}offset=${offset}&limit=${pageSize}`, { headers, timeout: 15000 });
                    const items = res.data.results || res.data.data || (Array.isArray(res.data) ? res.data : []);
                    if (items.length === 0) break;
                    allItems = allItems.concat(items);
                    log(`[${label}] ${allItems.length} items`);
                    if (items.length < pageSize) break;
                    offset += pageSize;
                } catch (err) {
                    log(`[${label}] Error: ${err.message}`);
                    break;
                }
            }
            return allItems;
        };

        // Fetch all modules in parallel
        const [issues, rfisV3, rfisV2, reviews, submittals, transmittals] = await Promise.all([
            fetchAllPages(`${APS_BASE_URL}/construction/issues/v1/projects/${projectUuid}/issues`, "Issues", 100).catch(() => []),
            fetchAllPages(`${APS_BASE_URL}/construction/rfis/v3/projects/${projectUuid}/rfis`, "RFIs-v3", 100).catch(() => []),
            fetchAllPages(`${APS_BASE_URL}/construction/rfis/v2/projects/${projectUuid}/rfis`, "RFIs-v2", 100).catch(() => []),
            fetchAllPages(`${APS_BASE_URL}/construction/reviews/v1/projects/${projectUuid}/reviews`, "Reviews", 50).catch(() => []),
            fetchAllPages(`${APS_BASE_URL}/construction/submittals/v2/projects/${projectUuid}/items`, "Submittals", 50).catch(() => []),
            fetchAllPages(`${APS_BASE_URL}/construction/transmittals/v1/projects/${projectUuid}/transmittals`, "Transmittals", 100).catch(() => []),
        ]);

        const rfis = rfisV3.length >= rfisV2.length ? rfisV3 : rfisV2;

        // Fetch metadata lookups in parallel: issue types, root causes, project users, global Hub/Historical users, Docs metadata, RFI types, submittal responses & specs
        let typeMap = {}, subTypeMap = {}, rootCauseMap = {}, userMap = {}, roleMap = {}, companyMap = {}, rfiTypeMap = {}, submittalResponseMap = {}, submittalSpecMap = {};
        const harvestedNames = {};
        let pfFolderId = null;

        // Harvest any inline {id, name} pairs inside the raw module payloads
        harvestNamesFromRawPayloads([issues, rfis, reviews, submittals, transmittals], harvestedNames);

        const [hubIdentities] = await Promise.all([
            getGlobalHubIdentities().catch(() => ({ userById: {}, roleById: {}, companyById: {} })),
            axios.get(`${APS_BASE_URL}/construction/issues/v1/projects/${projectUuid}/issue-types?include=subtypes&limit=200`, { headers, timeout: 10000 })
                .then((typesRes) => {
                    (typesRes.data.results || []).forEach(type => {
                        typeMap[type.id] = type.title;
                        if (type.subtypes) type.subtypes.forEach(st => subTypeMap[st.id] = st.title);
                    });
                })
                .catch((err) => log(`[Types] ERROR: ${err.message}`)),
            axios.get(`${APS_BASE_URL}/construction/issues/v1/projects/${projectUuid}/issue-root-cause-categories?include=rootcauses&limit=200`, { headers, timeout: 10000 })
                .then((rcRes) => {
                    (rcRes.data.results || []).forEach(cat => {
                        if (cat.rootCauses) cat.rootCauses.forEach(rc => rootCauseMap[rc.id] = rc.title);
                    });
                })
                .catch((err) => log(`[RootCauses] ERROR: ${err.message}`)),
            fetchAllPages(`${APS_BASE_URL}/construction/admin/v1/projects/${projectUuid}/users`, "ProjectUsers", 200)
                .then((usersList) => {
                    usersList.forEach(u => {
                        const displayName = u.name || `${u.firstName || ""} ${u.lastName || ""}`.trim() || u.email || u.autodeskId || u.id;
                        if (u.autodeskId) userMap[u.autodeskId] = displayName;
                        if (u.id) userMap[u.id] = displayName;
                        if (u.email) userMap[u.email.toLowerCase()] = displayName;
                        if (u.companyId && u.companyName) companyMap[u.companyId] = u.companyName;
                        if (Array.isArray(u.roles)) {
                            u.roles.forEach(r => {
                                if (r.id && r.name) roleMap[r.id] = r.name;
                                if (r.roleGroupId && r.name) roleMap[r.roleGroupId] = r.name;
                            });
                        }
                    });
                    log(`[Users] ${usersList.length} project users mapped`);
                })
                .catch((err) => log(`[Users] ERROR: ${err.message}`)),
            // Harvest createUserName / lastModifiedUserName from ACC Docs topFolders & Project Files contents (preserves names of users removed from the Hub)
            axios.get(`${APS_BASE_URL}/project/v1/hubs/b.${DEFAULT_ACCOUNT_ID}/projects/b.${projectUuid}/topFolders`, { headers, timeout: 6000 })
                .then(async (tfRes) => {
                    const folders = tfRes.data?.data || [];
                    for (const f of folders) {
                        const attr = f.attributes || {};
                        if (attr.createUserId && attr.createUserName && !looksLikeRawId(attr.createUserName)) {
                            harvestedNames[String(attr.createUserId).trim()] = String(attr.createUserName).trim();
                        }
                        if (attr.lastModifiedUserId && attr.lastModifiedUserName && !looksLikeRawId(attr.lastModifiedUserName)) {
                            harvestedNames[String(attr.lastModifiedUserId).trim()] = String(attr.lastModifiedUserName).trim();
                        }
                        const dName = String(attr.displayName || attr.name || "").trim().toLowerCase();
                        if (dName === "project files" || dName === "archivos de proyecto") {
                            pfFolderId = f.id;
                        }
                    }
                    if (!pfFolderId && folders[0]?.id) pfFolderId = folders[0].id;
                    if (pfFolderId) {
                        const cRes = await axios.get(
                            `${APS_BASE_URL}/data/v1/projects/b.${projectUuid}/folders/${encodeURIComponent(pfFolderId)}/contents?page[limit]=100`,
                            { headers, timeout: 5500 }
                        ).catch(() => null);
                        for (const item of cRes?.data?.data || []) {
                            const attr = item.attributes || {};
                            if (attr.createUserId && attr.createUserName && !looksLikeRawId(attr.createUserName)) {
                                harvestedNames[String(attr.createUserId).trim()] = String(attr.createUserName).trim();
                            }
                            if (attr.lastModifiedUserId && attr.lastModifiedUserName && !looksLikeRawId(attr.lastModifiedUserName)) {
                                harvestedNames[String(attr.lastModifiedUserId).trim()] = String(attr.lastModifiedUserName).trim();
                            }
                        }
                    }
                })
                .catch(() => {}),
            axios.get(`${APS_BASE_URL}/construction/rfis/v3/projects/${projectUuid}/rfi-types`, { headers, timeout: 10000 })
                .then((rfiTypesRes) => {
                    (rfiTypesRes.data.results || []).forEach(type => {
                        rfiTypeMap[type.id] = type.name;
                    });
                })
                .catch(() => {}),
            axios.get(`${APS_BASE_URL}/construction/submittals/v2/projects/${projectUuid}/responses?limit=100`, { headers, timeout: 10000 })
                .then((respRes) => {
                    (respRes.data.results || []).forEach(r => {
                        submittalResponseMap[r.id] = r.value || r.platformValue || r.name || "Respondido";
                    });
                })
                .catch(() => {}),
            axios.get(`${APS_BASE_URL}/construction/submittals/v2/projects/${projectUuid}/specs?limit=200`, { headers, timeout: 10000 })
                .then((specRes) => {
                    (specRes.data.results || []).forEach(sp => {
                        submittalSpecMap[sp.id] = { identifier: sp.identifier, title: sp.title };
                    });
                })
                .catch(() => {}),
        ]);

        // Targeted ACC Docs search fallback for any remaining unresolved Autodesk UIDs across all 5 modules
        if (pfFolderId) {
            const candidateIds = new Set();
            const collectId = (v) => {
                if (!v) return;
                if (typeof v === "string" && REGEX_AUTODESK_UID.test(v.trim())) {
                    const k = v.trim();
                    if (!userMap[k] && !harvestedNames[k] && !hubIdentities?.userById?.[k] && !roleMap[k] && !companyMap[k]) {
                        candidateIds.add(k);
                    }
                } else if (Array.isArray(v)) {
                    v.forEach(collectId);
                } else if (typeof v === "object") {
                    collectId(v.autodeskId || v.id || v.userId || v.respondedBy);
                }
            };
            for (const i of issues) {
                collectId(i.createdBy); collectId(i.assignedTo); collectId(i.closedBy); collectId(i.updatedBy); collectId(i.openedBy); collectId(i.officialResponse);
            }
            for (const r of rfis) {
                collectId(r.createdBy); collectId(r.assignedTo); collectId(r.managerId); collectId(r.closedBy); collectId(r.answeredBy); collectId(r.respondedBy); collectId(r.ballInCourt);
            }
            for (const rv of reviews) {
                collectId(rv.createdBy); collectId(rv.approvedBy); collectId(rv.nextActionBy);
            }
            for (const s of submittals) {
                collectId(s.manager); collectId(s.submittedBy); collectId(s.respondedBy); collectId(s.publishedBy); collectId(s.subcontractor); collectId(s.createdBy);
            }
            for (const t of transmittals) {
                collectId(t.sentBy); collectId(t.createdBy);
            }

            const unresolvedUids = Array.from(candidateIds).slice(0, 10);
            if (unresolvedUids.length > 0) {
                const newlyDiscoveredUsers = [];
                await Promise.all(
                    unresolvedUids.map(async (uid) => {
                        try {
                            const sRes = await axios.get(
                                `${APS_BASE_URL}/data/v1/projects/b.${projectUuid}/folders/${encodeURIComponent(pfFolderId)}/search?filter[lastModifiedUserId]=${encodeURIComponent(uid)}&page[limit]=1`,
                                { headers, timeout: 3500 }
                            );
                            const hit = (sRes.data?.data || [])[0] || (sRes.data?.included || [])[0];
                            const attr = hit?.attributes || {};
                            const foundName =
                                (String(attr.lastModifiedUserId || "").trim() === uid && attr.lastModifiedUserName) ||
                                (String(attr.createUserId || "").trim() === uid && attr.createUserName) ||
                                null;
                            if (foundName && !looksLikeRawId(foundName)) {
                                harvestedNames[uid] = String(foundName).trim();
                                newlyDiscoveredUsers.push({
                                    autodeskId: uid,
                                    name: String(foundName).trim(),
                                    status: "removed_from_hub",
                                    source: "docs_search_fallback",
                                });
                            }
                        } catch {}
                    })
                );
                if (newlyDiscoveredUsers.length > 0) {
                    saveHistoricalRemovedUsersToFirestore(newlyDiscoveredUsers).catch(() => {});
                }
            }
        }

        // Cache per-project identity maps for 3 minutes so the Item History Drawer resolves removed users instantly
        _projectIdentityCache.set(projectUuid, {
            expiresAt: Date.now() + 3 * 60 * 1000,
            userMap: { ...userMap },
            roleMap: { ...roleMap },
            companyMap: { ...companyMap },
            harvestedNames: { ...harvestedNames },
            pfFolderId,
        });

        const resolveActor = createRemovedAwareActorResolver({
            activeUserMap: userMap,
            roleMap,
            companyMap,
            hubIdentities,
            harvestedNames,
        });

        // Fetch detailed version approval statuses for CLOSED reviews in parallel (Note: field is `approveStatus` in ACC Reviews v1)
        const closedReviews = reviews.filter(r => String(r.status || "").toUpperCase() === "CLOSED");
        const detailedStatusMap = {};
        const reviewVersionStatsMap = {};
        try {
            const detailedStatuses = await Promise.all(
                closedReviews.slice(0, 120).map(async (r) => {
                    try {
                        const response = await axios.get(`${APS_BASE_URL}/construction/reviews/v1/projects/${projectUuid}/reviews/${r.id}/versions?limit=100`, { headers, timeout: 8000 });
                        const results = response.data.results || [];
                        const statuses = results.map(v => v.approveStatus || v.approvalStatus).filter(Boolean);
                        const approvedCount = statuses.filter(s => String(s.value || "").toUpperCase() === "APPROVED" && !String(s.label || "").toLowerCase().includes("comment")).length;
                        const commentsCount = statuses.filter(s => String(s.value || "").toUpperCase() === "APPROVED_WITH_COMMENTS" || String(s.label || "").toLowerCase().includes("comment")).length;
                        const rejectedCount = statuses.filter(s => String(s.value || "").toUpperCase() === "REJECTED" || String(s.label || "").toLowerCase().includes("reject")).length;
                        reviewVersionStatsMap[r.id] = {
                            filesCount: results.length,
                            approvedCount,
                            commentsCount,
                            rejectedCount,
                        };
                        if (statuses.length > 0) {
                            if (rejectedCount > 0) return { id: r.id, status: "Rejected" };
                            if (commentsCount > 0) return { id: r.id, status: "Approved with comments" };
                            if (approvedCount > 0) return { id: r.id, status: "Approved" };
                            return { id: r.id, status: statuses[0].label || "Closed" };
                        }
                    } catch {}
                    return { id: r.id, status: "Closed" };
                })
            );
            detailedStatuses.forEach(item => {
                detailedStatusMap[item.id] = item.status;
            });
        } catch (err) {
            log(`[Reviews Detailed] Global fetch error: ${err.message}`);
        }

        // 1. Normalize Issues (handle all ACC Issues v1 statuses accurately)
        const classifyIssueStatus = (rawStatus, closedAt) => {
            const s = String(rawStatus || "").trim().toLowerCase();
            if (
                s === "closed" ||
                s === "completed" ||
                s === "resolved" ||
                s === "approved" ||
                s.startsWith("closed") ||
                Boolean(closedAt && s !== "open" && s !== "in_progress" && s !== "pending")
            ) {
                return { bucket: "closed", isClosed: true };
            }
            if (s === "void" || s === "canceled" || s === "cancelled") {
                return { bucket: "void", isClosed: true };
            }
            if (
                s === "in_review" ||
                s === "in review" ||
                s === "ready_to_inspect" ||
                s === "ready to inspect" ||
                s === "answered" ||
                s === "work_completed"
            ) {
                return { bucket: "inReview", isClosed: false };
            }
            return { bucket: "open", isClosed: false };
        };

        const extractText = (val) => {
            if (val === null || val === undefined) return "";
            if (typeof val === "string") return val;
            if (typeof val === "number" || typeof val === "boolean") return String(val);
            if (Array.isArray(val)) return val.map(extractText).filter(Boolean).join(", ");
            if (typeof val === "object") {
                return extractText(
                    val.response ??
                        val.text ??
                        val.body ??
                        val.comment ??
                        val.value ??
                        val.label ??
                        val.name ??
                        val.title ??
                        val.description ??
                        ""
                );
            }
            return "";
        };

        const normalizedIssues = issues.map(i => {
            const cls = classifyIssueStatus(i.status, i.closedAt);
            const offObj = typeof i.officialResponse === "object" && i.officialResponse !== null ? i.officialResponse : null;
            const offText = extractText(i.officialResponse);
            const offBy = offObj?.respondedBy ? resolveActor(offObj.respondedBy, "") : "";
            const offAt = offObj?.respondedAt || null;
            const linkedDocs = Array.isArray(i.linkedDocuments)
                ? i.linkedDocuments.map(ld => ({
                      type: extractText(ld.type),
                      urn: extractText(ld.urn),
                      createdBy: resolveActor(ld.createdBy, ""),
                      createdAt: ld.createdAt || null,
                      closedBy: resolveActor(ld.closedBy, ""),
                      closedAt: ld.closedAt || null,
                      viewableName: extractText(ld.details?.viewable?.name),
                  }))
                : [];
            return {
                id: i.id,
                identifier: extractText(i.displayId || i.identifier || "N/A"),
                title: extractText(i.title) || "Incidencia sin título",
                description: extractText(i.description),
                status: extractText(i.status) || "open",
                status_bucket: cls.bucket,
                is_closed: cls.isClosed,
                root_cause: rootCauseMap[i.rootCauseId] || "Other",
                category: typeMap[i.issueTypeId] || "General",
                type: subTypeMap[i.issueSubtypeId] || "Unspecified",
                raw_category_id: i.issueTypeId,
                raw_type_id: i.issueSubtypeId,
                raw_root_cause_id: i.rootCauseId,
                assigned_to: resolveActor(i.assignedTo, "Unassigned"),
                assigned_to_type: extractText(i.assignedToType) || "user",
                location: extractText(i.locationDetails) || "Unspecified",
                due_date: i.dueDate || "",
                start_date: i.startDate || "",
                created_at: i.createdAt,
                updated_at: i.updatedAt || i.closedAt || offAt || i.createdAt,
                created_by: resolveActor(i.createdBy, "Unknown"),
                updated_by: resolveActor(i.updatedBy, ""),
                opened_by: resolveActor(i.openedBy, ""),
                opened_at: i.openedAt || null,
                closed_by: resolveActor(i.closedBy, "") || offBy,
                closed_at: i.closedAt || offAt || null,
                official_response: offText,
                responded_by: offBy,
                responded_at: offAt,
                comment_count: Number(i.commentCount) || 0,
                attachment_count: Number(i.attachmentCount) || 0,
                linked_documents: linkedDocs,
                watchers: resolveActor(i.watchers, ""),
            };
        });

        // 2. Normalize RFIs (handle both ACC RFIs v2 and v3 statuses, responses, and actors)
        const classifyRfiStatus = (rawStatus, closedAt, officialResponseStatus) => {
            const s = String(rawStatus || "").trim().toLowerCase();
            if (
                s === "closed" ||
                s.startsWith("closed") ||
                s === "resolved" ||
                s === "answered" ||
                s === "answeredmanager" ||
                s === "answeredrev1" ||
                s === "answeredrev2" ||
                s === "rejected" ||
                s === "void" ||
                Boolean(closedAt && !s.startsWith("open") && s !== "submitted")
            ) {
                return { isClosed: true };
            }
            if (String(officialResponseStatus || "").toLowerCase() === "answered" && Boolean(closedAt)) {
                return { isClosed: true };
            }
            return { isClosed: false };
        };

        const normalizedRFIs = rfis.map(r => {
            const cls = classifyRfiStatus(r.status, r.closedAt, r.officialResponseStatus);
            const bicResolved = resolveActor(
                r.ballInCourt || r.ballInCourtUsers || r.assignedTo || r.reviewers || r.managerId,
                "Cerrado / Sin turno pendiente"
            );
            const responsesList = Array.isArray(r.responses)
                ? r.responses.map(resp => ({
                      id: resp.id || "",
                      text: resp.text || resp.body || "",
                      status: resp.status || resp.state || "answered",
                      createdBy: resolveActor(resp.createdBy || resp.userId, "Revisor"),
                      createdAt: resp.createdAt || resp.updatedAt || null,
                  }))
                : [];
            return {
                id: r.id,
                identifier: r.customIdentifier || r.identifier || r.rfiNumber || r.number || "N/A",
                title: r.title || "RFI sin título",
                question: r.question || r.description || "",
                status: r.status || "open",
                is_closed: cls.isClosed,
                type: rfiTypeMap[r.rfiTypeId] || "Unspecified",
                ball_in_court: bicResolved,
                priority: r.priority || "Normal",
                discipline: Array.isArray(r.discipline) ? (r.discipline.join(", ") || "Unspecified") : (r.discipline || "Unspecified"),
                category: Array.isArray(r.category) ? (r.category.join(", ") || "Unspecified") : (r.category || "Unspecified"),
                assigned_to: resolveActor(r.assignedTo || r.managerId, "Unassigned"),
                manager: resolveActor(r.managerId, ""),
                reviewers: resolveActor(r.reviewers || r.coReviewers, ""),
                created_by: resolveActor(r.createdBy, "Unknown"),
                updated_by: resolveActor(r.updatedBy, ""),
                answered_by: resolveActor(r.answeredBy || r.respondedBy || r.officialResponseActors, ""),
                answered_at: r.answeredAt || r.respondedAt || null,
                closed_by: resolveActor(r.closedBy, ""),
                due_date: r.dueDate || "",
                created_at: r.createdAt,
                updated_at: r.updatedAt || r.closedAt || r.createdAt,
                closed_at: r.closedAt || null,
                official_response: r.officialResponse || "",
                official_response_status: r.officialResponseStatus || "",
                suggested_answer: r.suggestedAnswer || "",
                location_description: r.locationDescription || r.location?.description || "",
                cost_impact: r.costImpact || "",
                schedule_impact: r.scheduleImpact || "",
                comments_count: Number(r.commentsCount) || 0,
                attachments_count: Number(r.attachmentsCount) || 0,
                responses: responsesList,
            };
        });

        // 3. Normalize Reviews
        const normalizedReviews = reviews.map(r => {
            const rawUpper = String(r.status || "OPEN").toUpperCase();
            let status = r.status || "OPEN";
            if (rawUpper === "CLOSED" || Boolean(r.finishedAt)) {
                status = detailedStatusMap[r.id] || "Closed";
            }
            const isClosed = rawUpper === "CLOSED" || Boolean(r.finishedAt) || (rawUpper !== "OPEN" && rawUpper !== "VOID");
            const vStats = reviewVersionStatsMap[r.id] || {};
            const candidatesList = [
                ...(r.nextActionBy?.candidates?.users || []).map(u => u.name || resolveActor(u.autodeskId, "")),
                ...(r.nextActionBy?.candidates?.roles || []).map(rl => rl.name || ""),
                ...(r.nextActionBy?.candidates?.companies || []).map(c => c.name || ""),
            ].filter(Boolean);
            return {
                id: r.id,
                sequence_id: r.sequenceId || 0,
                name: r.name || "Design Review",
                notes: r.notes || "",
                status: status,
                raw_status: r.status || "OPEN",
                is_closed: isClosed,
                workflow_id: r.workflowId || "",
                current_step_id: r.currentStepId || "",
                current_step_due_date: r.currentStepDueDate || "",
                created_by: resolveActor(r.createdBy, "Unknown"),
                approved_by: resolveActor(r.approvedBy, ""),
                approved_at: r.approvedAt || r.finishedAt || "",
                created_at: r.createdAt,
                updated_at: r.updatedAt || r.finishedAt || r.createdAt,
                finished_at: r.finishedAt || "",
                archived: r.archived || false,
                archived_by: resolveActor(r.archivedBy, ""),
                archived_at: r.archivedAt || "",
                next_action_candidates: candidatesList.join(", "),
                files_count: vStats.filesCount || 0,
                approved_count: vStats.approvedCount || 0,
                comments_count: vStats.commentsCount || 0,
                rejected_count: vStats.rejectedCount || 0,
            };
        });

        // 4. Normalize Submittals (Fixed ACC Submittals API v2 statusId & stateId mapping!)
        // In ACC Submittals v2:
        // statusId: "1" = Required (sbc-1), "2" = Open / In Review (mgr-1, rev, mgr-2), "3" = Closed (sbc-2), "4" = Void (void), "5" = Draft (dft)
        const classifySubmittalStatus = (s) => {
            const stId = String(s.statusId ?? s.status ?? "").trim().toLowerCase();
            const stateId = String(s.stateId ?? "").trim().toLowerCase();

            if (
                stateId === "sbc-2" ||
                stateId === "closed" ||
                stId === "3" ||
                stId === "closed" ||
                stId === "completed" ||
                stId === "approved" ||
                Boolean(s.publishedDate) ||
                Boolean(s.closedAt)
            ) {
                return { statusName: "Closed", isClosed: true };
            }
            if (stateId === "void" || stId === "4" || stId === "void") {
                return { statusName: "Void", isClosed: true };
            }
            if (stateId === "dft" || stateId === "draft" || stId === "5" || stId === "draft") {
                return { statusName: "Draft", isClosed: false };
            }
            if (stateId === "sbc-1" || stateId === "required" || stId === "1" || stId === "required") {
                return { statusName: "Required", isClosed: false };
            }
            if (
                stateId === "mgr-1" ||
                stateId === "mgr-2" ||
                stateId === "rev" ||
                stId === "2" ||
                stId === "open" ||
                stId === "in_review" ||
                stId === "in review" ||
                stId === "submitted"
            ) {
                return { statusName: "Open", isClosed: false };
            }
            return { statusName: s.statusName || "Open", isClosed: false };
        };

        const normalizedSubmittals = submittals.map(s => {
            const cls = classifySubmittalStatus(s);
            const specInfo = submittalSpecMap[s.specId] || {};
            const responseLabel =
                submittalResponseMap[s.responseId] ||
                s.response?.value ||
                s.response?.platformValue ||
                (cls.statusName === "Closed" ? "Closed / Distributed" : "");
            const bicList = [
                ...(Array.isArray(s.ballInCourtUsers) ? s.ballInCourtUsers.map(uId => resolveActor(uId, "")) : []),
                ...(Array.isArray(s.ballInCourtRoles) ? s.ballInCourtRoles.map(rId => resolveActor(rId, "")) : []),
                ...(Array.isArray(s.ballInCourtCompanies) ? s.ballInCourtCompanies.map(cId => resolveActor(cId, "")) : []),
            ].filter(Boolean);
            return {
                id: s.id,
                identifier: s.customIdentifierHumanReadable || s.customIdentifier || s.identifier?.toString() || "N/A",
                title: s.title || "Shop Drawings",
                description: s.description || "",
                spec_identifier: s.specIdentifier || specInfo.identifier || "Unspecified",
                spec_title: s.specTitle || specInfo.title || "Unspecified",
                subsection: s.subsection || "",
                package_identifier: s.packageIdentifier || "",
                package_title: s.packageTitle || "",
                priority: s.priority === 1 ? "Low" : s.priority === 2 ? "Normal" : s.priority === 3 ? "High" : (s.priority || "Normal"),
                status_id: String(s.statusId || ""),
                state_id: s.stateId || "",
                status_name: cls.statusName,
                is_closed: cls.isClosed,
                response_id: s.responseId || "",
                response_label: responseLabel,
                response_comment: s.responseComment || "",
                responded_by: resolveActor(s.respondedBy, ""),
                responded_at: s.respondedAt || null,
                submitted_by: resolveActor(s.submittedBy, ""),
                sent_to_review_by: resolveActor(s.sentToReviewBy, ""),
                sent_to_review_at: s.sentToReviewAt || null,
                received_from_review_by: resolveActor(s.receivedFromReviewBy, ""),
                received_from_review_at: s.receivedFromReviewAt || null,
                published_by: resolveActor(s.publishedBy, ""),
                published_at: s.publishedDate || s.closedAt || null,
                revision: s.revision ?? 0,
                due_date: s.dueDate || s.requiredDate || "",
                required_on_job_date: s.requiredOnJobDate || "",
                created_at: s.createdAt,
                updated_at: s.updatedAt || s.publishedDate || s.createdAt,
                created_by: resolveActor(s.createdBy, ""),
                manager: resolveActor(s.manager, "Unassigned"),
                subcontractor: resolveActor(s.subcontractor, "Unassigned"),
                ball_in_court: bicList.length > 0 ? [...new Set(bicList)].join(", ") : (cls.isClosed ? "Cerrado / Distribuido" : "Unassigned"),
            };
        });

        // 5. Normalize Transmittals
        const normalizedTransmittals = transmittals.map(t => {
            const rawSt = String(t.status || "COMPLETED").toUpperCase();
            const isClosed =
                rawSt === "COMPLETED" ||
                rawSt === "SENT" ||
                rawSt === "CLOSED" ||
                rawSt === "RECEIVED" ||
                String(t.packedStatus || "").toUpperCase() === "SUCCESS";
            const recUsers = (t.recipients?.users || []).map(u => u.name || u.email || resolveActor(u.autodeskId, "")).filter(Boolean);
            const recRoles = (t.recipients?.roles || []).map(r => r.name || "").filter(Boolean);
            const recCompanies = (t.recipients?.companies || []).map(c => c.name || "").filter(Boolean);
            const extMembers = (t.externalMembers || []).map(e => e.name || e.email || "").filter(Boolean);
            const allRecSummary = [...recUsers, ...recRoles, ...recCompanies, ...extMembers];
            return {
                id: t.id,
                sequence_id: t.sequenceId || "",
                title: t.title || "Transmittal Oficial",
                message: t.message || "",
                status: isClosed ? "COMPLETED" : (t.status || "SENDING"),
                raw_status: t.status || "COMPLETED",
                packed_status: t.packedStatus || "",
                is_closed: isClosed,
                sent_by: t.sentBy?.name || t.sentBy?.email || resolveActor(t.sentBy?.autodeskId, "Unknown"),
                sent_by_email: t.sentBy?.email || "",
                sent_by_company: t.sentBy?.companyName || "",
                recipients_summary: allRecSummary.join(", ") || "Miembros del Proyecto",
                recipients_users: recUsers,
                recipients_roles: recRoles,
                recipients_companies: recCompanies,
                created_at: t.createdAt,
                updated_at: t.updatedAt || t.createdAt,
                documents_count: t.documentsCount || 0,
            };
        });

        const calculateStats = (items, field) => {
            const counts = {};
            items.forEach(i => counts[i[field] || "Other"] = (counts[i[field] || "Other"] || 0) + 1);
            return Object.entries(counts).map(([name, value]) => ({ name, value }));
        };

        const issueStats = {
            total: normalizedIssues.length,
            open: normalizedIssues.filter(i => i.status_bucket === "open").length,
            inReview: normalizedIssues.filter(i => i.status_bucket === "inReview").length,
            closed: normalizedIssues.filter(i => i.is_closed).length,
            byType: calculateStats(normalizedIssues, 'category')
        };

        let totalTime = 0, closedCount = 0;
        normalizedRFIs.forEach(r => {
            const endTs = r.closed_at || r.answered_at || (r.is_closed ? r.updated_at : null);
            if (r.is_closed && r.created_at && endTs) {
                const days = (new Date(endTs) - new Date(r.created_at)) / 86400000;
                if (days >= 0) { totalTime += days; closedCount++; }
            }
        });

        const reviewStats = {
            total: normalizedReviews.length,
            open: normalizedReviews.filter(r => !r.is_closed && String(r.raw_status || "").toUpperCase() !== "VOID").length,
            closed: normalizedReviews.filter(r => r.is_closed && String(r.raw_status || "").toUpperCase() !== "VOID").length,
            void: normalizedReviews.filter(r => String(r.raw_status || "").toUpperCase() === "VOID" || String(r.status || "").toUpperCase() === "VOID").length
        };

        const submittalStats = {
            total: normalizedSubmittals.length,
            draft: normalizedSubmittals.filter(s => s.status_name === "Draft").length,
            required: normalizedSubmittals.filter(s => s.status_name === "Required").length,
            open: normalizedSubmittals.filter(s => s.status_name === "Open").length,
            closed: normalizedSubmittals.filter(s => s.status_name === "Closed" || s.is_closed).length,
            void: normalizedSubmittals.filter(s => s.status_name === "Void").length
        };

        const transmittalStats = {
            total: normalizedTransmittals.length,
            completed: normalizedTransmittals.filter(t => t.is_closed).length,
            sending: normalizedTransmittals.filter(t => !t.is_closed).length,
            documentsTransmitted: normalizedTransmittals.reduce((sum, t) => sum + (t.documents_count || 0), 0)
        };

        res.json({
            issues: normalizedIssues,
            rfis: normalizedRFIs,
            reviews: normalizedReviews,
            submittals: normalizedSubmittals,
            transmittals: normalizedTransmittals,
            rfiStats: {
                open: normalizedRFIs.filter(r => !r.is_closed).length,
                closed: normalizedRFIs.filter(r => r.is_closed).length,
                overdue: 0,
                avgResponseTime: closedCount > 0 ? Math.round(totalTime / closedCount) : 0
            },
            issueStats,
            reviewStats,
            submittalStats,
            transmittalStats,
            debug: debugLogs
        });
    } catch (error) {
        res.json({
            issues: [], rfis: [], reviews: [], submittals: [], transmittals: [],
            rfiStats: { open: 0, closed: 0, overdue: 0, avgResponseTime: 0 },
            issueStats: { total: 0, open: 0, inReview: 0, closed: 0, byType: [] },
            reviewStats: { total: 0, open: 0, closed: 0, void: 0 },
            submittalStats: { total: 0, draft: 0, required: 0, open: 0, closed: 0, void: 0 },
            transmittalStats: { total: 0, completed: 0, sending: 0, documentsTransmitted: 0 },
            debug: [`ERROR: ${error.message}`]
        });
    }
});

// ─── ON-DEMAND FULL FORMA / ACC HISTORY & TRACEABILITY DOSSIER PER ITEM ───
// GET /api/executive/projects/:projectId/:moduleType/:itemId/history
router.get("/projects/:projectId/:moduleType/:itemId/history", async (req, res) => {
    try {
        const { projectId, moduleType, itemId } = req.params;
        const projectUuid = projectId.startsWith("b.") ? projectId.substring(2) : projectId;
        if (!REGEX_APS_ID.test(projectUuid)) {
            return res.status(400).json({ error: "Invalid projectId format" });
        }

        const headers = { Authorization: `Bearer ${req.accessToken}`, "Content-Type": "application/json" };

        // Map project users + global Hub/Historical users for actor resolution (tags removed users with [Removido])
        const cachedProjIdent = _projectIdentityCache.get(projectUuid);
        const userMap = cachedProjIdent && Date.now() < cachedProjIdent.expiresAt ? { ...cachedProjIdent.userMap } : {};
        const roleMap = cachedProjIdent && Date.now() < cachedProjIdent.expiresAt ? { ...cachedProjIdent.roleMap } : {};
        const companyMap = cachedProjIdent && Date.now() < cachedProjIdent.expiresAt ? { ...cachedProjIdent.companyMap } : {};
        const harvestedNames = cachedProjIdent ? { ...cachedProjIdent.harvestedNames } : {};

        const [hubIdentities] = await Promise.all([
            getGlobalHubIdentities().catch(() => ({ userById: {}, roleById: {}, companyById: {} })),
            Object.keys(userMap).length === 0
                ? axios.get(`${APS_BASE_URL}/construction/admin/v1/projects/${projectUuid}/users?limit=200`, { headers, timeout: 8000 })
                      .then((uRes) => {
                          (uRes.data.results || []).forEach(u => {
                              const name = u.name || `${u.firstName || ""} ${u.lastName || ""}`.trim() || u.email || u.autodeskId;
                              if (u.autodeskId) userMap[u.autodeskId] = name;
                              if (u.id) userMap[u.id] = name;
                              if (u.email) userMap[u.email.toLowerCase()] = name;
                              if (u.companyId && u.companyName) companyMap[u.companyId] = u.companyName;
                              if (Array.isArray(u.roles)) {
                                  u.roles.forEach(r => {
                                      if (r.id && r.name) roleMap[r.id] = r.name;
                                  });
                              }
                          });
                      })
                      .catch(() => {})
                : Promise.resolve(),
        ]);

        const resolveActor = createRemovedAwareActorResolver({
            activeUserMap: userMap,
            roleMap,
            companyMap,
            hubIdentities,
            harvestedNames,
        });

        const extractText = (val) => {
            if (val === null || val === undefined) return "";
            if (typeof val === "string") return val;
            if (typeof val === "number" || typeof val === "boolean") return String(val);
            if (Array.isArray(val)) return val.map(extractText).filter(Boolean).join(", ");
            if (typeof val === "object") {
                return extractText(
                    val.response ??
                        val.text ??
                        val.body ??
                        val.comment ??
                        val.value ??
                        val.label ??
                        val.name ??
                        val.title ??
                        val.description ??
                        ""
                );
            }
            return "";
        };

        const mod = String(moduleType || "").toLowerCase();
        const timeline = [];
        const comments = [];
        const attachments = [];
        const documents = [];
        const recipients = [];
        const steps = [];
        let detail = {};

        if (mod === "issues") {
            const [issueRes, commRes, attRes] = await Promise.all([
                axios.get(`${APS_BASE_URL}/construction/issues/v1/projects/${projectUuid}/issues/${encodeURIComponent(itemId)}`, { headers, timeout: 10000 }).catch(() => ({ data: {} })),
                axios.get(`${APS_BASE_URL}/construction/issues/v1/projects/${projectUuid}/issues/${encodeURIComponent(itemId)}/comments?limit=100`, { headers, timeout: 10000 }).catch(() => ({ data: { results: [] } })),
                axios.get(`${APS_BASE_URL}/construction/issues/v1/projects/${projectUuid}/attachments/${encodeURIComponent(itemId)}/items?limit=100`, { headers, timeout: 10000 })
                    .catch(() => axios.get(`${APS_BASE_URL}/construction/issues/v1/projects/${projectUuid}/issues/${encodeURIComponent(itemId)}/attachments?limit=100`, { headers, timeout: 10000 }))
                    .catch(() => ({ data: { results: [] } })),
            ]);

            const iss = issueRes.data || {};
            const offObj = typeof iss.officialResponse === "object" && iss.officialResponse !== null ? iss.officialResponse : null;
            const offText = extractText(iss.officialResponse);
            const offBy = offObj?.respondedBy ? resolveActor(offObj.respondedBy, "") : "";
            const offAt = offObj?.respondedAt || null;

            detail = {
                description: extractText(iss.description),
                officialResponse: offText,
                respondedBy: offBy,
                respondedAt: offAt,
                status: extractText(iss.status),
                locationDetails: extractText(iss.locationDetails),
                createdBy: resolveActor(iss.createdBy, "Usuario ACC"),
                createdAt: iss.createdAt || null,
                assignedTo: resolveActor(iss.assignedTo, "Sin asignar"),
                openedBy: resolveActor(iss.openedBy, ""),
                openedAt: iss.openedAt || null,
                closedBy: resolveActor(iss.closedBy, "") || offBy,
                closedAt: iss.closedAt || offAt || null,
                updatedBy: resolveActor(iss.updatedBy, ""),
                updatedAt: iss.updatedAt || null,
                dueDate: iss.dueDate || null,
            };

            if (iss.createdAt) {
                timeline.push({
                    timestamp: iss.createdAt,
                    actor: resolveActor(iss.createdBy, "Autor"),
                    action: "Creó el Issue en Autodesk Construction Cloud",
                    status: "OPEN",
                    detail: extractText(iss.description)
                        ? `Descripción: ${extractText(iss.description)}`
                        : `Asignado a: ${resolveActor(iss.assignedTo, "Sin asignar")}`,
                });
            }
            if (Array.isArray(iss.linkedDocuments)) {
                for (const ld of iss.linkedDocuments) {
                    const docName = extractText(ld.details?.viewable?.name || ld.urn) || "Plano / Modelo 3D";
                    documents.push({
                        name: docName,
                        type: extractText(ld.type) || "Pushpin 2D/3D",
                        status: ld.closedAt ? "Closed" : "Active",
                        updatedBy: resolveActor(ld.createdBy, ""),
                        updatedAt: ld.createdAt || iss.createdAt,
                    });
                    if (ld.createdAt) {
                        timeline.push({
                            timestamp: ld.createdAt,
                            actor: resolveActor(ld.createdBy || iss.createdBy, "Autor"),
                            action: `Vinculó pin en plano/modelo: ${docName}`,
                            status: "LINKED",
                            detail: ld.details?.position ? `Coordenadas 3D/2D registradas en visor` : "",
                        });
                    }
                }
            }

            const rawComments = commRes.data?.results || commRes.data?.data || (Array.isArray(commRes.data) ? commRes.data : []);
            for (const c of rawComments) {
                const author = resolveActor(c.createdBy || c.userId, "Participante");
                const body = extractText(c.body || c.text || c.comment);
                const ts = c.createdAt || c.updatedAt || null;
                comments.push({
                    id: c.id || ts,
                    author,
                    timestamp: ts,
                    body,
                });
                if (ts) {
                    timeline.push({
                        timestamp: ts,
                        actor: author,
                        action: "Agregó comentario en el Issue",
                        status: "COMMENT",
                        detail: body,
                    });
                }
            }

            const rawAtts = attRes.data?.results || attRes.data?.data || (Array.isArray(attRes.data) ? attRes.data : []);
            for (const a of rawAtts) {
                const name = extractText(a.displayName || a.name || a.fileName) || "Archivo adjunto";
                const author = resolveActor(a.createdBy, "");
                const ts = a.createdAt || a.updatedAt || null;
                attachments.push({
                    id: a.id || a.attachmentId || name,
                    name,
                    type: extractText(a.attachmentType || a.fileType) || "Adjunto",
                    createdBy: author,
                    createdAt: ts,
                    url: extractText(a.url || a.downloadUrl),
                });
                if (ts) {
                    timeline.push({
                        timestamp: ts,
                        actor: author || "Usuario ACC",
                        action: `Adjuntó archivo: ${name}`,
                        status: "ATTACHMENT",
                        detail: extractText(a.attachmentType),
                    });
                }
            }

            if (offText || offAt) {
                timeline.push({
                    timestamp: offAt || iss.updatedAt || iss.closedAt || iss.createdAt,
                    actor: offBy || resolveActor(iss.updatedBy || iss.closedBy || iss.assignedTo, "Responsable"),
                    action: "Emitió Respuesta Oficial",
                    status: "ANSWERED",
                    detail: offText || "Respuesta oficial registrada en ACC",
                });
                if (offText) {
                    comments.push({
                        id: "issue-official-response",
                        author: `${offBy || resolveActor(iss.closedBy || iss.assignedTo, "Responsable")} (Respuesta Oficial)`,
                        timestamp: offAt || iss.updatedAt || iss.closedAt,
                        body: offText,
                    });
                }
            }

            if (iss.closedAt || String(iss.status || "").toLowerCase() === "closed") {
                timeline.push({
                    timestamp: iss.closedAt || offAt || iss.updatedAt,
                    actor: resolveActor(iss.closedBy, "") || offBy || resolveActor(iss.updatedBy, "Revisor / Coordinador"),
                    action: "Cerró formalmente el Issue",
                    status: "CLOSED",
                    detail: `Estado final: ${extractText(iss.status) || "closed"}${offText ? ` · Respuesta: ${offText}` : ""}`,
                });
            }
        } else if (mod === "rfis") {
            let rfiRes = await axios.get(`${APS_BASE_URL}/construction/rfis/v3/projects/${projectUuid}/rfis/${encodeURIComponent(itemId)}`, { headers, timeout: 10000 }).catch(() => null);
            if (!rfiRes || !rfiRes.data?.id) {
                rfiRes = await axios.get(`${APS_BASE_URL}/construction/rfis/v2/projects/${projectUuid}/rfis/${encodeURIComponent(itemId)}`, { headers, timeout: 10000 }).catch(() => ({ data: {} }));
            }
            const [commRes, attRes] = await Promise.all([
                axios.get(`${APS_BASE_URL}/construction/rfis/v3/projects/${projectUuid}/rfis/${encodeURIComponent(itemId)}/comments?limit=100`, { headers, timeout: 8000 })
                    .catch(() => axios.get(`${APS_BASE_URL}/construction/rfis/v2/projects/${projectUuid}/rfis/${encodeURIComponent(itemId)}/comments?limit=100`, { headers, timeout: 8000 }))
                    .catch(() => ({ data: { results: [] } })),
                axios.get(`${APS_BASE_URL}/construction/rfis/v3/projects/${projectUuid}/rfis/${encodeURIComponent(itemId)}/attachments?limit=100`, { headers, timeout: 8000 })
                    .catch(() => axios.get(`${APS_BASE_URL}/construction/rfis/v2/projects/${projectUuid}/rfis/${encodeURIComponent(itemId)}/attachments?limit=100`, { headers, timeout: 8000 }))
                    .catch(() => ({ data: { results: [] } })),
            ]);

            const rfi = rfiRes.data || {};
            detail = {
                question: rfi.question || rfi.description || "",
                suggestedAnswer: rfi.suggestedAnswer || "",
                officialResponse: rfi.officialResponse || "",
                officialResponseStatus: rfi.officialResponseStatus || "",
                status: rfi.status || "",
                priority: rfi.priority || "",
                costImpact: rfi.costImpact || "",
                scheduleImpact: rfi.scheduleImpact || "",
                locationDescription: rfi.locationDescription || rfi.location?.description || "",
                createdBy: resolveActor(rfi.createdBy, "Autor"),
                createdAt: rfi.createdAt || null,
                manager: resolveActor(rfi.managerId, ""),
                assignedTo: resolveActor(rfi.assignedTo || rfi.ballInCourt, ""),
                reviewers: resolveActor(rfi.reviewers || rfi.coReviewers, ""),
                answeredBy: resolveActor(rfi.answeredBy || rfi.respondedBy || rfi.officialResponseActors, ""),
                answeredAt: rfi.answeredAt || rfi.respondedAt || null,
                closedBy: resolveActor(rfi.closedBy, ""),
                closedAt: rfi.closedAt || null,
            };

            if (rfi.createdAt) {
                timeline.push({
                    timestamp: rfi.createdAt,
                    actor: resolveActor(rfi.createdBy, "Autor"),
                    action: "Creó y envió el RFI",
                    status: "CREATED",
                    detail: rfi.question ? `Pregunta: ${rfi.question}` : "",
                });
            }

            if (Array.isArray(rfi.responses)) {
                for (const resp of rfi.responses) {
                    const actor = resolveActor(resp.createdBy || resp.userId, "Revisor Técnico");
                    const ts = resp.createdAt || resp.updatedAt || rfi.answeredAt || rfi.updatedAt;
                    const txt = resp.text || resp.body || "";
                    steps.push({
                        stepName: "Respuesta de Revisor",
                        actor,
                        status: resp.status || resp.state || "ANSWERED",
                        completedAt: ts,
                        notes: txt,
                    });
                    timeline.push({
                        timestamp: ts,
                        actor,
                        action: `Dictamen de Revisor (${resp.status || "Respondido"})`,
                        status: String(resp.status || "ANSWERED").toUpperCase(),
                        detail: txt,
                    });
                }
            }

            if (rfi.officialResponse || rfi.answeredAt || rfi.respondedAt) {
                timeline.push({
                    timestamp: rfi.answeredAt || rfi.respondedAt || rfi.updatedAt,
                    actor: resolveActor(rfi.answeredBy || rfi.respondedBy || rfi.officialResponseActors || rfi.managerId, "Manager / Revisor"),
                    action: "Respuesta Oficial del RFI registrada",
                    status: "ANSWERED",
                    detail: rfi.officialResponse || "Respuesta oficial emitida",
                });
            }

            const rawComments = commRes.data?.results || commRes.data?.data || (Array.isArray(commRes.data) ? commRes.data : []);
            for (const c of rawComments) {
                const author = resolveActor(c.createdBy || c.userId, "Participante");
                const body = c.body || c.text || c.comment || "";
                const ts = c.createdAt || c.updatedAt || null;
                comments.push({ id: c.id || ts, author, timestamp: ts, body });
                if (ts) {
                    timeline.push({
                        timestamp: ts,
                        actor: author,
                        action: "Comentó en el RFI",
                        status: "COMMENT",
                        detail: body,
                    });
                }
            }

            const rawAtts = attRes.data?.results || attRes.data?.data || (Array.isArray(attRes.data) ? attRes.data : []);
            for (const a of rawAtts) {
                const name = a.displayName || a.fileName || a.name || "Adjunto RFI";
                const author = resolveActor(a.createdBy, "");
                const ts = a.createdAt || a.updatedAt || null;
                attachments.push({
                    id: a.id || a.attachmentId || name,
                    name,
                    type: a.attachmentType || "Documento",
                    createdBy: author,
                    createdAt: ts,
                    url: a.url || a.downloadUrl || "",
                });
            }

            if (rfi.closedAt || String(rfi.status || "").toLowerCase().startsWith("closed")) {
                timeline.push({
                    timestamp: rfi.closedAt || rfi.updatedAt,
                    actor: resolveActor(rfi.closedBy || rfi.managerId || rfi.updatedBy, "Manager RFI"),
                    action: "Cerró y distribuyó el RFI",
                    status: "CLOSED",
                    detail: rfi.officialResponse ? `Cierre con respuesta oficial: ${rfi.officialResponse}` : "Cerrado en ACC",
                });
            }
        } else if (mod === "reviews") {
            const [revRes, progRes, versRes] = await Promise.all([
                axios.get(`${APS_BASE_URL}/construction/reviews/v1/projects/${projectUuid}/reviews/${encodeURIComponent(itemId)}`, { headers, timeout: 10000 }).catch(() => ({ data: {} })),
                axios.get(`${APS_BASE_URL}/construction/reviews/v1/projects/${projectUuid}/reviews/${encodeURIComponent(itemId)}/progress`, { headers, timeout: 10000 }).catch(() => ({ data: { results: [] } })),
                axios.get(`${APS_BASE_URL}/construction/reviews/v1/projects/${projectUuid}/reviews/${encodeURIComponent(itemId)}/versions?limit=200`, { headers, timeout: 10000 }).catch(() => ({ data: { results: [] } })),
            ]);

            const rev = revRes.data || {};
            detail = {
                name: rev.name || "",
                notes: rev.notes || "",
                status: rev.status || "",
                sequenceId: rev.sequenceId || "",
                createdBy: resolveActor(rev.createdBy, "Iniciador"),
                createdAt: rev.createdAt || null,
                approvedBy: resolveActor(rev.approvedBy, ""),
                approvedAt: rev.approvedAt || null,
                finishedAt: rev.finishedAt || null,
                workflowId: rev.workflowId || "",
            };

            const rawSteps = progRes.data?.results || (Array.isArray(progRes.data) ? progRes.data : []);
            for (const st of rawSteps) {
                const actor = resolveActor(st.actionBy || st.claimedBy || st.completedBy, "");
                const candidates = [
                    ...(st.candidates?.users || []).map(u => u.name || resolveActor(u.autodeskId, "")),
                    ...(st.candidates?.roles || []).map(r => r.name || ""),
                    ...(st.candidates?.companies || []).map(c => c.name || ""),
                ].filter(Boolean).join(", ");
                const stepTs = st.endTime || st.completedAt || st.startTime || null;
                steps.push({
                    stepId: st.stepId || "",
                    stepName: st.stepName || "Paso de Revisión",
                    status: st.status || "PENDING",
                    actor: actor || (candidates ? `Candidatos: ${candidates}` : "Pendiente"),
                    claimedBy: resolveActor(st.claimedBy, ""),
                    completedAt: stepTs,
                    notes: st.notes || "",
                });
                if (stepTs || st.status) {
                    timeline.push({
                        timestamp: stepTs || rev.updatedAt || rev.createdAt,
                        actor: actor || candidates || "Flujo de Revisión",
                        action: `Paso "${st.stepName || "Revisión"}" · ${st.status || "EN CURSO"}`,
                        status: st.status || "IN_PROGRESS",
                        detail: st.notes ? `Nota de revisor: ${st.notes}` : (candidates ? `Asignado a: ${candidates}` : ""),
                    });
                }
                if (st.notes) {
                    comments.push({
                        id: `${st.stepId}-note`,
                        author: actor || st.stepName || "Revisor",
                        timestamp: stepTs,
                        body: `[${st.stepName}] ${st.notes}`,
                    });
                }
            }

            const rawVers = versRes.data?.results || (Array.isArray(versRes.data) ? versRes.data : []);
            for (const v of rawVers) {
                const appSt = v.approveStatus || v.approvalStatus || {};
                documents.push({
                    name: v.name || "Documento / Modelo",
                    version: v.versionNumber || (v.urn?.includes("version=") ? v.urn.split("version=")[1] : "1"),
                    status: appSt.label || appSt.value || "En revisión",
                    statusValue: appSt.value || "",
                    urn: v.urn || v.itemUrn || "",
                });
            }

            if (rev.finishedAt || String(rev.status || "").toUpperCase() === "CLOSED") {
                timeline.push({
                    timestamp: rev.finishedAt || rev.approvedAt || rev.updatedAt,
                    actor: resolveActor(rev.approvedBy || rev.createdBy, "Aprobador Final"),
                    action: `Flujo de Revisión Finalizado (${documents.length} archivos dictaminados)`,
                    status: "CLOSED",
                    detail: rev.notes || "",
                });
            }
        } else if (mod === "submittals") {
            const [subRes, stepsRes, revsRes, attRes, respCatalogRes] = await Promise.all([
                axios.get(`${APS_BASE_URL}/construction/submittals/v2/projects/${projectUuid}/items/${encodeURIComponent(itemId)}`, { headers, timeout: 10000 }).catch(() => ({ data: {} })),
                axios.get(`${APS_BASE_URL}/construction/submittals/v2/projects/${projectUuid}/items/${encodeURIComponent(itemId)}/steps?limit=100`, { headers, timeout: 10000 }).catch(() => ({ data: { results: [] } })),
                axios.get(`${APS_BASE_URL}/construction/submittals/v2/projects/${projectUuid}/items/${encodeURIComponent(itemId)}/revisions?limit=100`, { headers, timeout: 10000 }).catch(() => ({ data: { results: [] } })),
                axios.get(`${APS_BASE_URL}/construction/submittals/v2/projects/${projectUuid}/items/${encodeURIComponent(itemId)}/attachments?limit=100`, { headers, timeout: 10000 }).catch(() => ({ data: { results: [] } })),
                axios.get(`${APS_BASE_URL}/construction/submittals/v2/projects/${projectUuid}/responses?limit=100`, { headers, timeout: 8000 }).catch(() => ({ data: { results: [] } })),
            ]);

            const respMap = {};
            (respCatalogRes.data?.results || []).forEach(r => {
                respMap[r.id] = r.value || r.platformValue || "Respondido";
            });

            const s = subRes.data || {};
            const finalRespLabel = respMap[s.responseId] || s.response?.value || "";
            detail = {
                title: s.title || "",
                description: s.description || "",
                specIdentifier: s.specIdentifier || "",
                specTitle: s.specTitle || "",
                packageTitle: s.packageTitle || "",
                statusId: String(s.statusId || ""),
                stateId: s.stateId || "",
                revision: s.revision ?? 0,
                manager: resolveActor(s.manager, ""),
                subcontractor: resolveActor(s.subcontractor, ""),
                submittedBy: resolveActor(s.submittedBy, ""),
                sentToReviewBy: resolveActor(s.sentToReviewBy, ""),
                sentToReviewAt: s.sentToReviewAt || null,
                receivedFromReviewBy: resolveActor(s.receivedFromReviewBy, ""),
                receivedFromReviewAt: s.receivedFromReviewAt || null,
                respondedBy: resolveActor(s.respondedBy, ""),
                respondedAt: s.respondedAt || null,
                responseLabel: finalRespLabel,
                responseComment: s.responseComment || "",
                publishedBy: resolveActor(s.publishedBy, ""),
                publishedDate: s.publishedDate || null,
                createdAt: s.createdAt || null,
                updatedAt: s.updatedAt || null,
            };

            if (s.createdAt) {
                timeline.push({
                    timestamp: s.createdAt,
                    actor: resolveActor(s.createdBy || s.manager, "Coordinador / Contratista"),
                    action: "Creó el Submittal Item",
                    status: "CREATED",
                    detail: s.description || `Spec: ${s.specIdentifier || "—"} ${s.specTitle || ""}`,
                });
            }

            if (s.sentToReviewAt) {
                timeline.push({
                    timestamp: s.sentToReviewAt,
                    actor: resolveActor(s.sentToReviewBy || s.manager, "Manager"),
                    action: "Envió el Submittal a Revisión Técnica",
                    status: "IN_REVIEW",
                    detail: `Responsable / Manager: ${resolveActor(s.manager, "—")}`,
                });
            }

            const rawSteps = stepsRes.data?.results || (Array.isArray(stepsRes.data) ? stepsRes.data : []);
            for (const st of rawSteps) {
                const tasks = Array.isArray(st.tasks) ? st.tasks : [];
                const taskActors = tasks.map(t => resolveActor(t.assignedTo || t.completedBy || t.respondedBy, "")).filter(Boolean).join(", ");
                const taskNotes = tasks.map(t => t.responseComment || t.comment || "").filter(Boolean).join(" | ");
                const taskResp = tasks.map(t => respMap[t.responseId] || t.status || "").filter(Boolean).join(", ");
                const ts = st.completedAt || st.startedAt || st.updatedAt || null;
                steps.push({
                    stepId: st.id || `step-${st.stepNumber}`,
                    stepName: `Paso ${st.stepNumber || 1} de Revisión`,
                    status: taskResp || st.status || "COMPLETED",
                    actor: taskActors || "Revisor",
                    completedAt: ts,
                    notes: taskNotes,
                });
                if (ts) {
                    timeline.push({
                        timestamp: ts,
                        actor: taskActors || "Revisor Técnico",
                        action: `Paso ${st.stepNumber || 1} de Revisión (${taskResp || st.status || "Completado"})`,
                        status: String(st.status || "COMPLETED").toUpperCase(),
                        detail: taskNotes,
                    });
                }
                if (taskNotes) {
                    comments.push({
                        id: st.id || ts,
                        author: taskActors || `Paso ${st.stepNumber || 1}`,
                        timestamp: ts,
                        body: taskNotes,
                    });
                }
            }

            const rawRevs = revsRes.data?.results || (Array.isArray(revsRes.data) ? revsRes.data : []);
            for (const rv of rawRevs) {
                const rvActor = resolveActor(rv.respondedBy || rv.publishedBy || rv.submittedBy || rv.manager, "Participante");
                const rvTs = rv.publishedDate || rv.respondedAt || rv.receivedFromReviewAt || rv.sentToReviewAt || rv.createdAt;
                const rvResp = respMap[rv.responseId] || "";
                const rvNote = rv.responseComment || rv.managerNotes || rv.subcontractorNotes || "";
                if (rvTs) {
                    timeline.push({
                        timestamp: rvTs,
                        actor: rvActor,
                        action: `Revisión #${rv.revision ?? 0}${rvResp ? ` · Dictamen: ${rvResp}` : ""}`,
                        status: rvResp ? "APPROVED" : "REVISION",
                        detail: rvNote,
                    });
                }
                if (rvNote) {
                    comments.push({
                        id: `rev-${rv.revision}-${rvTs}`,
                        author: `${rvActor} (Rev. ${rv.revision ?? 0})`,
                        timestamp: rvTs,
                        body: rvNote,
                    });
                }
            }

            if (s.respondedAt || s.responseComment || finalRespLabel) {
                timeline.push({
                    timestamp: s.respondedAt || s.receivedFromReviewAt || s.updatedAt,
                    actor: resolveActor(s.respondedBy || s.receivedFromReviewBy || s.manager, "Aprobador"),
                    action: `Dictamen Oficial: ${finalRespLabel || "Respondido"}`,
                    status: "ANSWERED",
                    detail: s.responseComment || "",
                });
                if (s.responseComment) {
                    comments.push({
                        id: "official-response-comment",
                        author: resolveActor(s.respondedBy || s.manager, "Dictamen Oficial"),
                        timestamp: s.respondedAt || s.updatedAt,
                        body: `[${finalRespLabel || "Respuesta Oficial"}] ${s.responseComment}`,
                    });
                }
            }

            if (s.publishedDate) {
                timeline.push({
                    timestamp: s.publishedDate,
                    actor: resolveActor(s.publishedBy || s.manager, "Manager Submittals"),
                    action: `Submittal Cerrado y Distribuido (${finalRespLabel || "Closed"})`,
                    status: "CLOSED",
                    detail: s.responseComment || "Distribuido oficialmente en ACC",
                });
            }

            const rawAtts = attRes.data?.results || (Array.isArray(attRes.data) ? attRes.data : []);
            for (const a of rawAtts) {
                attachments.push({
                    id: a.id || a.name,
                    name: a.name || a.fileName || "Documento Submittal",
                    type: `Rev. ${a.revision ?? 0}`,
                    createdBy: resolveActor(a.createdBy, ""),
                    createdAt: a.createdAt || a.updatedAt || null,
                    url: a.url || "",
                });
            }
        } else if (mod === "transmittals") {
            const [docsRes, recsRes] = await Promise.all([
                axios.get(`${APS_BASE_URL}/construction/transmittals/v1/projects/${projectUuid}/transmittals/${encodeURIComponent(itemId)}/documents?limit=200`, { headers, timeout: 10000 }).catch(() => ({ data: { results: [] } })),
                axios.get(`${APS_BASE_URL}/construction/transmittals/v1/projects/${projectUuid}/transmittals/${encodeURIComponent(itemId)}/recipients?limit=200`, { headers, timeout: 10000 }).catch(() => ({ data: { recipients: [] } })),
            ]);

            const rawDocs = docsRes.data?.results || (Array.isArray(docsRes.data) ? docsRes.data : []);
            for (const d of rawDocs) {
                documents.push({
                    name: d.fileName || d.name || "Documento",
                    version: d.version || d.versionNumber || 1,
                    revision: d.revisionLabel || "",
                    status: d.approveStatus?.label || d.approveStatus?.value || "Emitido",
                    updatedBy: d.updatedByName || resolveActor(d.updatedBy, ""),
                    updatedAt: d.lastUpdatedAt || null,
                    urn: d.urn || "",
                });
            }

            const rawRecs = recsRes.data?.recipients || recsRes.data?.results || (Array.isArray(recsRes.data) ? recsRes.data : []);
            for (const r of rawRecs) {
                recipients.push({
                    name: r.name || r.email || "Destinatario",
                    email: r.email || "",
                    companyName: r.companyName || "",
                    receivedAt: r.receivedAt || null,
                    viewedAt: r.viewedAt || null,
                    downloadedAt: r.downloadedAt || null,
                });
                if (r.viewedAt) {
                    timeline.push({
                        timestamp: r.viewedAt,
                        actor: `${r.name || r.email}${r.companyName ? ` (${r.companyName})` : ""}`,
                        action: "Visualizó el Transmittal en Autodesk Forma / ACC",
                        status: "VIEWED",
                        detail: r.email || "",
                    });
                }
                if (r.downloadedAt) {
                    timeline.push({
                        timestamp: r.downloadedAt,
                        actor: `${r.name || r.email}${r.companyName ? ` (${r.companyName})` : ""}`,
                        action: "Descargó los archivos del Transmittal",
                        status: "DOWNLOADED",
                        detail: r.email || "",
                    });
                }
            }
        }

        timeline.sort((a, b) => {
            const tA = a.timestamp ? new Date(a.timestamp).getTime() : 0;
            const tB = b.timestamp ? new Date(b.timestamp).getTime() : 0;
            return tA - tB;
        });

        res.json({
            projectId: projectUuid,
            moduleType: mod,
            itemId,
            detail,
            timeline,
            steps,
            comments,
            attachments,
            documents,
            recipients,
        });
    } catch (error) {
        console.error("[Executive Item History] Error:", error.message);
        res.status(500).json({
            error: error.message,
            timeline: [],
            steps: [],
            comments: [],
            attachments: [],
            documents: [],
            recipients: [],
        });
    }
});

export default router;
