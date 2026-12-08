<a id="readme-top"></a>
<div align="center">

<a href="https://hmocoreinnovation.github.io/formagovernance-devcon2027/"><img src="docs/media/banner.jpg" alt="Who Still Has Admin Access? Auditing 267 Forma Projects with APS" width="100%"></a>

**Can you tell right now who still holds admin access across every Autodesk Forma project in your organization—and whether your teams are following project standards?**

<a href="https://hmocoreinnovation.github.io/formagovernance-devcon2027/"><img src="docs/media/readme/btn-site.png" alt="Open the landing page" height="44"></a>&nbsp;&nbsp;<a href="https://hmocoreinnovation.github.io/formagovernance-devcon2027/#film"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/media/readme/btn-film-dark.png"><img src="docs/media/readme/btn-film-light.png" alt="Watch the class film" height="44"></picture></a>

[How it works](#how-it-works) · [Key code](#what-the-class-teaches) · [Design decisions](#design-decisions) · [Repository](#repository) · [References](#references)

</div>

<table align="center"><tr>
<td align="center" width="20%"><h3>3</h3><sub>LEARNING&nbsp;OBJECTIVES</sub></td>
<td align="center" width="20%"><h3>3</h3><sub>PROVEN&nbsp;IN&nbsp;CODE</sub></td>
<td align="center" width="20%"><h3>11</h3><sub>SOURCE&nbsp;FILES</sub></td>
<td align="center" width="20%"><h3>11,782</h3><sub>LINES&nbsp;OF&nbsp;CODE</sub></td>
<td align="center" width="20%"><h3>4</h3><sub>APS&nbsp;SERVICES</sub></td>
</tr></table>

## Overview

Across 267 ACC and BIM 360 projects and 1,028 active users at Grupo Hermosillo, we built an enterprise governance and telemetry layer inside our Core Innovation Hub on Autodesk Platform Services (APS). By unifying APS Data Connector extracts, 30-day windowed project activity logs (shared with our Forma Spatial Graph pipeline), bulk permission governance, and a 5-tier historical user identity resolver, we made enterprise construction data trustworthy—detecting standards deviations early and saving 1,200+ estimated hours across 3 months and 3 piloted projects (906 Hub interactions across 38 non-admin users).

- **Speaker:** Josue Balderrama Macias — Core Innovation Lead, Grupo Hermosillo
- **Event:** Autodesk DevCon 2027, class proposal
- **Stack:** Node.js (ESM, Express), TypeScript (React + Forma Spatial Graph activity collector), Autodesk Platform Services (Data Connector v1, Account Admin v1, HQ v1/v2, Issues v1, RFIs v2/v3, Reviews v1)


> **Forma Spatial Graph Integration:** Includes the 30-day windowed ACC activity-log collector ([`accdsActivity.ts`](integrations/forma-spatial-graph/accdsActivity.ts), [`accdsActivityMap.ts`](integrations/forma-spatial-graph/accdsActivityMap.ts)) co-developed with Luis Eduardo Cortés González's companion DevCon 2027 class [`formasptialgraph-devcon2027`](https://github.com/hmocoreinnovation/formasptialgraph-devcon2027) so bulk governance audits and spatial activity embeddings share one trustworthy event backbone.

## Demo

<a href="https://hmocoreinnovation.github.io/formagovernance-devcon2027/#film"><img src="docs/media/poster.jpg" alt="Class film preview" width="100%"></a>

<sub>Class film, 1 min 42 s: live walkthrough of Bulk Member Governance, Data Connector extractions, 5-tier historical identity resolution, and Executive Adoption KPIs across 267 projects. The full film plays on the [landing page](https://hmocoreinnovation.github.io/formagovernance-devcon2027/#film).</sub>

<div align="right"><sub><a href="#readme-top">Back to top</a></sub></div>

## What the class teaches

| # | Learning objective | Evidence |
| :-: | --- | --- |
| 1 | Audit and normalize project-level permissions across ACC and BIM 360 using APS Data Connector v1, Construction Admin v1, and HQ v1/v2. | <img src="docs/media/readme/pill-code.png" alt="Proven in code" height="20"><br>[`bulk.js`](backend/routes/bulk.js) · [`aps.js`](backend/services/aps.js) · [`BulkMemberManager.tsx`](frontend-reference/BulkMemberManager.tsx) |
| 2 | Resolve historical and departed user identities across Issues, RFIs, Reviews, and Docs without losing audit attribution. | <img src="docs/media/readme/pill-code.png" alt="Proven in code" height="20"><br>[`executive.js`](backend/routes/executive.js) · [`firebase.js`](backend/services/firebase.js) · [`ExecutiveAdoptionKPIs.tsx`](frontend-reference/ExecutiveAdoptionKPIs.tsx) |
| 3 | Combine Data Connector extracts with 30-day windowed project activity logs to detect standards deviations and quantify adoption impact. | <img src="docs/media/readme/pill-code.png" alt="Proven in code" height="20"><br>[`accdsActivity.ts`](integrations/forma-spatial-graph/accdsActivity.ts) · [`accdsActivityMap.ts`](integrations/forma-spatial-graph/accdsActivityMap.ts) · [`governance.test.mjs`](test/governance.test.mjs) |

Key code, from the files above:

<details>
<summary><b>Canonical module normalization across ACC Construction Admin v1 and legacy BIM 360 HQ v2.</b> <code>bulk.js</code>, lines 32-47</summary>

```javascript
const ASSIGNABLE_MODULES = [
  {
    key: "docs",
    label: "Docs (Data Management)",
    shortLabel: "Docs",
    accKey: "docs",
    legacyAliases: ["documentManagement"],
    bim360Services: ["document_management"],
    adminOnly: false,
  },
  {
    key: "build",
    label: "Build",
    shortLabel: "Build",
    accKey: "build",
    legacyAliases: ["fieldManagement", "projectManagement", "field", "assets"],
```

[View lines 32-47 on GitHub](backend/routes/bulk.js#L32-L47)

</details>
<details>
<summary><b>5-tier global + historical identity cache keeping departed users attributable in executive telemetry.</b> <code>executive.js</code>, lines 36-51</summary>

```javascript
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
```

[View lines 36-51 on GitHub](backend/routes/executive.js#L36-L51)

</details>
<details>
<summary><b>30-day windowed ACC activity collector (shared with Forma Spatial Graph) preventing double-counted boundaries.</b> <code>accdsActivity.ts</code>, lines 28-41</summary>

```typescript
export async function fetchActivityWindow(args: {
  getToken: () => Promise<string>;
  projectId: string;
  startISO: string;
  endISO: string;
  limit: number;
  offset: number;
  fetchImpl?: typeof fetch;
  maxAttempts?: number;
  sleep?: (ms: number) => Promise<void>;
}): Promise<AccdsPage> {
  const fetchImpl = args.fetchImpl ?? fetch;
  const maxAttempts = args.maxAttempts ?? 4;
  const sleep = args.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
```

[View lines 28-41 on GitHub](integrations/forma-spatial-graph/accdsActivity.ts#L28-L41)

</details>

<div align="right"><sub><a href="#readme-top">Back to top</a></sub></div>

## How it works

<picture><source media="(prefers-color-scheme: dark)" srcset="docs/media/diagram-dark.png"><img src="docs/media/diagram-light.png" alt="Architecture pipeline: 267 Forma Projects -> APS Data Connector -> 5-Tier Identity Cache -> Bulk Governance API -> Trustworthy Telemetry" width="100%"></picture>

| APS / Autodesk API | Used for |
| --- | --- |
| Data Connector API v1 | Creates extraction requests, polls jobs, and downloads account-wide governance datasets |
| Construction Account Admin v1 & HQ v1/v2 | Reads and updates cross-project user roles, companies, and canonical module access |
| Construction Issues v1, RFIs v2/v3, Reviews v1 | Aggregates live project telemetry and resolves historical actor identities |
| Authentication API (OAuth 2.0 2LO & 3LO) | Manages scoped app tokens for background audits and user-delegated governance actions |

<div align="right"><sub><a href="#readme-top">Back to top</a></sub></div>

## Design decisions

- **Canonical module mapping across ACC & BIM 360.** One unified module catalog translates legacy BIM 360 service keys (`document_management`, `field_management`) and ACC keys (`docs`, `build`) into a single governance schema. [`bulk.js`](backend/routes/bulk.js)
- **5-tier historical user identity resolution.** Active HQ directory, project member lists, Docs creator/modifier fields, and persisted historical snapshots ensure departed team members never collapse into raw UUIDs. [`executive.js`](backend/routes/executive.js)
- **30-day non-overlapping activity windows.** Shared with our Forma Spatial Graph project, activity queries slice time into 30-day windows ending 1 ms early so boundary events are never double-counted. [`accdsActivity.ts`](integrations/forma-spatial-graph/accdsActivity.ts)
- **Drop-in local JSON persistence for reviewers.** A zero-config local store adapter mirrors the production Firestore interface so reviewers can run the server and tests immediately without cloud credentials. [`firebase.js`](backend/services/firebase.js)

<div align="right"><sub><a href="#readme-top">Back to top</a></sub></div>

## Repository

<details>
<summary>File manifest (11 source files)</summary>

```text
backend/config.js
backend/routes/bulk.js
backend/routes/executive.js
backend/server.js
backend/services/aps.js
backend/services/firebase.js
frontend-reference/BulkMemberManager.tsx
frontend-reference/ExecutiveAdoptionKPIs.tsx
integrations/forma-spatial-graph/accdsActivity.ts
integrations/forma-spatial-graph/accdsActivityMap.ts
test/governance.test.mjs
```

</details>

| File | Language | Lines | Role |
| --- | --- | --: | --- |
| [`config.js`](backend/config.js) | JavaScript | 13 | Environment-driven APS and session configuration. |
| [`bulk.js`](backend/routes/bulk.js) | JavaScript | 5,467 | Production Data Connector v1, HQ v1/v2, Construction Admin v1 bulk member governance & audit routes. |
| [`executive.js`](backend/routes/executive.js) | JavaScript | 1,752 | Production Issues/RFIs/Reviews executive telemetry & 5-tier historical user identity resolver. |
| [`server.js`](backend/server.js) | JavaScript | 51 | Standalone Express entrypoint mounting /api/auth, /api/bulk, /api/executive, and /api/health. |
| [`aps.js`](backend/services/aps.js) | JavaScript | 613 | Production APS 2-Legged and 3-Legged OAuth token & SDK client wrapper. |
| [`firebase.js`](backend/services/firebase.js) | JavaScript | 81 | Local JSON persistence adapter replacing private Firestore config for standalone execution. |
| [`BulkMemberManager.tsx`](frontend-reference/BulkMemberManager.tsx) | TypeScript | 831 | Production React/TypeScript bulk access & member governance UI. |
| [`ExecutiveAdoptionKPIs.tsx`](frontend-reference/ExecutiveAdoptionKPIs.tsx) | TypeScript | 2,712 | Production React/TypeScript executive adoption & standards-deviation dashboard. |
| [`accdsActivity.ts`](integrations/forma-spatial-graph/accdsActivity.ts) | TypeScript | 159 | 30-day windowed ACC activity-log collector shared with Forma Spatial Graph (Lalo Cortés). |
| [`accdsActivityMap.ts`](integrations/forma-spatial-graph/accdsActivityMap.ts) | TypeScript | 58 | Canonical activity-event mapper shared with Forma Spatial Graph. |
| [`governance.test.mjs`](test/governance.test.mjs) | JavaScript | 45 | Automated Node.js verification tests for sanitization and local persistence. |

## Quick Start

```bash
npm install
cp .env.example .env
npm test
npm start
```

<div align="right"><sub><a href="#readme-top">Back to top</a></sub></div>

## Screenshots

<table>
<tr>
<td width="50%" valign="top"><img src="docs/media/readme/fig-1.jpg" alt="Class 01 overview slide showing 267 projects and governance scope" width="100%"><br><sub><b>Fig. 1</b> Enterprise governance overview: auditing 267 Forma projects and resolving historical user identities.</sub></td>
<td width="50%" valign="top"><img src="docs/media/readme/fig-2.jpg" alt="Class 01 live Hub screenshot showing bulk governance and telemetry" width="100%"><br><sub><b>Fig. 2</b> Live Core Innovation Hub Bulk Member Manager & Executive Adoption KPIs in action.</sub></td>
</tr>
</table>

<div align="right"><sub><a href="#readme-top">Back to top</a></sub></div>

## References

1. [ACC Data Connector API field guide](https://aps.autodesk.com/en/docs/acc/v1/overview/field-guide/data-connector/), Autodesk Platform Services
2. [Construction Account Admin API v1](https://aps.autodesk.com/en/docs/acc/v1/overview/field-guide/admin/), Autodesk Platform Services
3. [Construction Issues, RFIs & Reviews APIs](https://aps.autodesk.com/en/docs/acc/v1/overview/introduction/), Autodesk Platform Services
4. [Authentication API (OAuth 2.0) developer's guide](https://aps.autodesk.com/en/docs/oauth/v2/developers_guide/overview/), Autodesk Platform Services

## Related classes

<table><tr>
<td width="33%" valign="top"><a href="https://formaspatialgraph-devcon2027.pages.dev"><img src="docs/media/readme/related-spatialgraph.jpg" alt="Spot Red Flags in Autodesk Forma with 2D and 3D Activity Embeddings" width="100%"></a><br><b><a href="https://formaspatialgraph-devcon2027.pages.dev">Spot Red Flags in Autodesk Forma with 2D and 3D Activity Embeddings</a></b><br><sub><a href="https://github.com/hmocoreinnovation/formasptialgraph-devcon2027">Code on GitHub</a></sub></td>
<td width="33%" valign="top"><a href="https://hmocoreinnovation.github.io/forma3dgsassets-devcon2027/"><img src="docs/media/readme/related-3dgs.jpg" alt="From Site Video to Forma Assets: Connecting Gaussian Splats, BIM and AI" width="100%"></a><br><b><a href="https://hmocoreinnovation.github.io/forma3dgsassets-devcon2027/">From Site Video to Forma Assets: Connecting Gaussian Splats, BIM and AI</a></b><br><sub><a href="https://github.com/hmocoreinnovation/forma3dgsassets-devcon2027">Code on GitHub</a></sub></td>
<td width="33%" valign="top"><a href="https://hmocoreinnovation.github.io/revitpanelautomation-devcon2027/"><img src="docs/media/readme/related-revit.jpg" alt="372 Views in 29 Minutes: When Real Corners Broke Our Revit Add-In" width="100%"></a><br><b><a href="https://hmocoreinnovation.github.io/revitpanelautomation-devcon2027/">372 Views in 29 Minutes: When Real Corners Broke Our Revit Add-In</a></b><br><sub><a href="https://github.com/hmocoreinnovation/revitpanelautomation-devcon2027">Code on GitHub</a></sub></td>
</tr></table>

## Notice

This repository supports a class proposal for Autodesk DevCon 2027. It holds real, sanitized production modules extracted from Grupo Hermosillo's Core Innovation Hub and Revit Add-In (`CoreTiltup`). Account, project, model, folder, and user identifiers are read from environment variables or replaced with placeholders; credentials are never stored in code.

© 2026 Grupo Hermosillo — Core Innovation. MIT License — see [LICENSE](LICENSE).
