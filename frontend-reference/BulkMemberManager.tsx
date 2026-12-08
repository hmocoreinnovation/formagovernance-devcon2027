import { useState, useEffect } from "react";
import {
  Settings,
  Users,
  Activity,
  FileSpreadsheet,
  Download,
  Play,
  CheckCircle,
  Loader2,
} from "lucide-react";
import axios from "axios";

// For fast and easy CSV export
const exportToCsv = (filename: string, rows: any[]) => {
  if (!rows || !rows.length) {
    return;
  }
  const separator = ",";
  const keys = Object.keys(rows[0]);
  const csvContent =
    keys.join(separator) +
    "\n" +
    rows
      .map((row) => {
        return keys
          .map((k) => {
            let cell = row[k] === null || row[k] === undefined ? "" : row[k];
            cell = cell instanceof Date
              ? cell.toLocaleString()
              : cell.toString().replace(/"/g, '""');
            if (cell.search(/("|,|\n)/g) >= 0) {
              cell = `"${cell}"`;
            }
            return cell;
          })
          .join(separator);
      })
      .join("\n");

  const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
  const link = document.createElement("a");
  if (link.download !== undefined) {
    const url = URL.createObjectURL(blob);
    link.setAttribute("href", url);
    link.setAttribute("download", filename);
    link.style.visibility = "hidden";
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  }
};

type Product = {
  id: string;
  name: string;
};

type Project = {
  id: string;
  name: string;
};

type Company = {
  id: string;
  name: string;
};

type Role = {
  id: string;
  name: string;
};

const API_BASE = "http://localhost:3001";

const BulkMemberManager = () => {
  const [hubs, setHubs] = useState<any[]>([]);
  const [loadingHubs, setLoadingHubs] = useState(true);
  const [sessionExpired, setSessionExpired] = useState(false);

  const handleFetchError = (err: any, context: string) => {
    console.error(`${context} error`, err);
    if (err.response?.status === 401 || err.message?.includes("timeout") || err.code === "ECONNABORTED" || err.message?.includes("Network Error")) {
      setSessionExpired(true);
    }
  };

  useEffect(() => {
    const fetchHubs = async () => {
      setSessionExpired(false);
      try {
        const res = await axios.get(`${API_BASE}/api/qa/hubs`, {
          withCredentials: true,
        });
        setHubs(res.data || []);
      } catch (err) {
        handleFetchError(err, "Failed to fetch hubs");
      } finally {
        setLoadingHubs(false);
      }
    };
    fetchHubs();
  }, []);

  const [accountId, setAccountId] = useState(process.env.ACC_ACCOUNT_ID || "00000000-0000-0000-0000-000000000000");
  const [projects, setProjects] = useState<Project[]>([]);
  const [companies, setCompanies] = useState<Company[]>([]);
  const [roles, setRoles] = useState<Role[]>([]);

  const [selectedProjects, setSelectedProjects] = useState<string[]>([]);
  const [email, setEmail] = useState("");
  const [companyId, setCompanyId] = useState("");
  const [roleId, setRoleId] = useState("");
  const [accessLevel, setAccessLevel] = useState<"member" | "administrator">(
    "member"
  );
  const [selectedProducts, setSelectedProducts] = useState<string[]>([]);
  const [addToAccount, setAddToAccount] = useState(false);
  const [dryRun, setDryRun] = useState(false);
  const [activityLog, setActivityLog] = useState("Ready.");
  const [loadingOptions, setLoadingOptions] = useState(false);
  const [processing, setProcessing] = useState(false);

  // Export states
  const [exporting, setExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState({ current: 0, total: 0 });
  const [exportSuccess, setExportSuccess] = useState(false);

  // 🔹 For now, statically map ACP modules → product keys expected by backend
  const products: Product[] = [
    { id: "docs", name: "Docs" },
    { id: "build", name: "Build" },
    { id: "insight", name: "Insight" },
    { id: "cost", name: "Cost" },
    { id: "model", name: "Model Coordination" },
  ];

  const handleSelectAllProjects = () => {
    if (selectedProjects.length === projects.length) {
      setSelectedProjects([]);
    } else {
      setSelectedProjects(projects.map((p) => p.id));
    }
  };

  const handleProductToggle = (productId: string) => {
    setSelectedProducts((prev) =>
      prev.includes(productId)
        ? prev.filter((p) => p !== productId)
        : [...prev, productId]
    );
  };

  const appendLog = (msg: string) => {
    setActivityLog((prev) => (prev ? `${prev}\n${msg}` : msg));
  };

  const handleLoadData = async () => {
    if (!accountId) {
      setActivityLog("⚠️ Please enter an ACC Account ID first.");
      return;
    }

    setSessionExpired(false);
    try {
      setLoadingOptions(true);
      setActivityLog(
        `Loading data for account: ${accountId}...\nFetching companies, projects, and roles...`
      );

      const res = await axios.get(`${API_BASE}/api/bulk/options`, {
        params: { accountId },
        withCredentials: true,
      });

      const { companies = [], projects = [], roles = [] } = res.data || {};

      // Normalize just in case
      setCompanies(
        companies.map((c: any) => ({
          id: c.id,
          name: c.name || c.companyName || c.displayName || c.id,
        }))
      );

      setProjects(
        projects.map((p: any) => ({
          id: p.id,
          name: p.name || p.projectName || p.attributes?.name || p.id,
        }))
      );

      setRoles(
        roles.map((r: any) => ({
          id: r.id || r.roleId || r.oxygenId,
          name: r.name || r.roleName || r.displayName || r.id,
        }))
      );

      appendLog("✓ Companies, projects and roles loaded.");
    } catch (err: any) {
      handleFetchError(err, "Failed to load options");
      setActivityLog(
        `❌ Error loading options for account ${accountId}.\nCheck console/network logs for details.`
      );
    } finally {
      setLoadingOptions(false);
    }
  };

  // Map selectedProducts into whatever your backend expects as "productAccess"
  const buildProductAccess = () => {
    if (!selectedProducts.length) return null;

    // Example shape – adapt to what importUsersToProjectSmart expects.
    const access: Record<string, boolean> = {};
    for (const p of products) {
      access[p.id] = selectedProducts.includes(p.id);
    }
    return access;
  };

  const handleAddSingle = async () => {
    if (!accountId) {
      appendLog("⚠️ Please load options (account) before importing.");
      return;
    }
    if (!email) {
      appendLog("⚠️ Please enter an email address.");
      return;
    }

    try {
      setProcessing(true);
      appendLog(
        `${dryRun ? "[DRY RUN] " : ""}Importing member ${email} into projects...`
      );

      const payload = {
        accountId,
        emails: [email],
        addToAccount,
        companyId: companyId || null,
        roleIds: roleId ? [roleId] : [],
        productAccess: buildProductAccess(),
        projectIds: selectedProjects.length ? selectedProjects : null,
        dryRun,
      };

      const res = await axios.post(
        `${API_BASE}/api/bulk/import`,
        payload,
        { withCredentials: true }
      );

      appendLog(
        `${dryRun ? "[DRY RUN] " : ""}Import complete.\n${JSON.stringify(
          res.data,
          null,
          2
        )}`
      );
    } catch (err: any) {
      console.error(err);
      appendLog("❌ Error during import. Check console/network logs.");
    } finally {
      setProcessing(false);
    }
  };

  const handleProcessCsv = () => {
    // Future: parse CSV, extract emails, then call /api/bulk/import with emails[]
    appendLog(
      "⚠️ CSV processing not wired yet. Parse file and call /api/bulk/import with emails[] similar to single entry."
    );
  };

  const handleDownloadTemplate = () => {
    appendLog("Template download not wired yet (TODO).");
  };

  const handleExportRoles = async () => {
    if (!accountId) {
      appendLog("⚠️ Please enter an ACC Account ID in Target Scope to export.");
      return;
    }

    try {
      appendLog("Fetching all projects for role export...");
      setExportSuccess(false);
      setExporting(true);

      const optsRes = await fetch(`${API_BASE}/api/bulk/all-projects?accountId=${accountId}`);
      if (!optsRes.ok) {
        throw new Error("Error fetching projects. Check your Account ID.");
      }
      
      const optsData = await optsRes.json();
      const exportProjects = optsData.projects || [];
      
      if (exportProjects.length === 0) {
        throw new Error("No projects found for this account.");
      }

      setExportProgress({ current: 0, total: exportProjects.length });
      
      const allRows: any[] = [];
      const CONCURRENCY = 3;
      const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

      appendLog(`Starting export for ${exportProjects.length} projects...`);

      for (let i = 0; i < exportProjects.length; i += CONCURRENCY) {
        const batch = exportProjects.slice(i, i + CONCURRENCY);
        
        await Promise.all(
          batch.map(async (project: any) => {
            let retries = 3;
            while (retries > 0) {
              try {
                const res = await fetch(`${API_BASE}/api/bulk/project-users/${project.id}?accountId=${accountId}`);
                if (res.ok) {
                  const users = await res.json();
                  users.forEach((u: any) => {
                    let finalRoles = u.roles;
                    if (!finalRoles && Array.isArray(u.roleIds)) {
                        finalRoles = u.roleIds.map((rid: string) => {
                          const found = roles.find(r => r.id === rid);
                          return found ? found.name : rid;
                        }).join(", ");
                    }

                    allRows.push({
                      "Project Name": project.name,
                      "Project ID": project.id,
                      "Project Last Modified": u.projectLastModified || "Unknown",
                      "User Name": u.userName,
                      "Email": u.userEmail,
                      "Roles": finalRoles,
                      "Company": u.company
                    });
                  });
                  break;
                } else if (res.status === 429) {
                  appendLog(`[Rate Limit 429] Waiting 5 seconds before retrying ${project.name}...`);
                  await sleep(5000);
                  retries--;
                } else if (res.status >= 500) {
                  appendLog(`[Server Exhaustion 500] API failed for ${project.name}. Cooling down for 60 seconds...`);
                  await sleep(60000);
                  retries--;
                } else {
                  appendLog(`Error ${res.status} fetching users for project ${project.name}.`);
                  break; 
                }
              } catch (err: any) {
                appendLog(`[Network Error] API failed for ${project.name}: ${err.message}. Waiting 10s...`);
                retries--;
                if (retries > 0) await sleep(10000);
              }
            }
            setExportProgress(prev => ({ ...prev, current: prev.current + 1 }));
          })
        );
        
        // Pace out requests between batches
        await sleep(1500);
      }

      if (allRows.length > 0) {
        exportToCsv(`Roles_${accountId}_${new Date().toISOString().split("T")[0]}.csv`, allRows);
        setExportSuccess(true);
        appendLog(`✓ Export complete! Downloaded CSV with ${allRows.length} member roles.`);
      } else {
        throw new Error("No users or roles found across the projects.");
      }

    } catch (err: any) {
      appendLog(`❌ Export Error: ${err.message || err}`);
    } finally {
      setExporting(false);
    }
  };

  // 🔽 the JSX below is the same structure we had before, just bound to new state/handlers
  return (
    <div className="max-w-7xl mx-auto px-6 py-8 space-y-6">
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
        <div>
          <h1 className="text-2xl md:text-3xl font-bold text-primary">
            Bulk Member Management
          </h1>
          <p className="text-gray-700 text-sm md:text-base mt-1">
            Configura el alcance y agrega miembros a múltiples proyectos de
            Autodesk Construction Cloud de forma masiva.
          </p>
        </div>
      </div>

      <div className="grid lg:grid-cols-2 gap-6 mb-4">
        {/* Target scope card */}
        <div className="bg-white rounded-2xl border border-orange-200 shadow-sm p-6 md:p-8">
          <div className="flex items-center gap-2 mb-4">
            <Settings className="h-5 w-5 text-primary" />
            <h2 className="text-lg font-semibold text-gray-900">
              Target Scope
            </h2>
          </div>
          <p className="text-sm text-gray-600 mb-4">
            Define la cuenta, proyectos, compañías y roles que serán afectados.
          </p>

          <div className="space-y-4">
            <div className="space-y-1">
              <label
                htmlFor="accountId"
                className="text-sm font-medium text-gray-700"
              >
                ACC Account ID
              </label>
              <input
                id="accountId"
                className="w-full rounded-xl border border-gray-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary/60"
                placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
                value={accountId}
                onChange={(e) => setAccountId(e.target.value)}
              />
              <p className="text-[11px] text-gray-500">
                Usa el accountId de ACC (no BIM 360).
              </p>
            </div>

            {/* Projects */}
            <div className="space-y-2">
              <label className="text-sm font-medium text-gray-700">
                Projects
              </label>
              <div className="border border-gray-200 rounded-xl p-3 h-48 overflow-y-auto bg-gray-50 flex flex-col">
                {sessionExpired ? (
                  <div className="text-center py-4 space-y-3 m-auto animate-in fade-in duration-200">
                    <AlertCircle className="w-8 h-8 text-red-500 mx-auto" />
                    <p className="text-xs font-bold text-gray-800">Sesión de Autodesk Vencida</p>
                    <p className="text-[10px] text-gray-600 px-2">Tu acceso ha expirado o se ha agotado el tiempo de espera.</p>
                    <button
                      onClick={() => window.location.href = "http://localhost:3001/auth/login"}
                      className="px-4 py-1.5 bg-primary text-white text-xs font-bold rounded-full hover:bg-primary/95 transition hover:scale-[1.02] active:scale-95 transform shadow animate-bounce"
                    >
                      Iniciar sesión de nuevo
                    </button>
                  </div>
                ) : projects.length === 0 ? (
                  <p className="text-xs text-gray-400 m-auto">
                    No projects loaded yet. Load data with the button below.
                  </p>
                ) : (
                  projects.map((project) => (
                    <label
                      key={project.id}
                      className="flex items-center gap-2 text-sm text-gray-800 cursor-pointer mb-1"
                    >
                      <input
                        type="checkbox"
                        className="rounded border-gray-300 accent-primary"
                        checked={selectedProjects.includes(project.id)}
                        onChange={(e) => {
                          const checked = e.target.checked;
                          setSelectedProjects((prev) =>
                            checked
                              ? [...prev, project.id]
                              : prev.filter((p) => p !== project.id)
                          );
                        }}
                      />
                      <span>{project.name}</span>
                    </label>
                  ))
                )}
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleSelectAllProjects}
                  className="px-3 py-1.5 rounded-full border border-gray-300 text-xs font-medium text-gray-700 hover:bg-gray-100 transition"
                  disabled={!projects.length}
                >
                  {selectedProjects.length === projects.length
                    ? "Clear all"
                    : "Select all"}
                </button>
                <p className="text-[11px] text-gray-500">
                  Si no seleccionas proyectos, se usarán{" "}
                  <strong>todos</strong> los proyectos retornados.
                </p>
              </div>
            </div>

            {/* Companies */}
            <div className="space-y-1">
              <label
                htmlFor="companies"
                className="text-sm font-medium text-gray-700"
              >
                Companies
              </label>
              <select
                id="companies"
                className="w-full rounded-xl border border-gray-300 px-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-primary/60"
                value={companyId}
                onChange={(e) => setCompanyId(e.target.value)}
              >
                <option value="">Select company</option>
                <option value="none">(none)</option>
                {companies.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>

            {/* Roles */}
            <div className="space-y-1">
              <label
                htmlFor="roles"
                className="text-sm font-medium text-gray-700"
              >
                Roles
              </label>
              <select
                id="roles"
                className="w-full rounded-xl border border-gray-300 px-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-primary/60"
                value={roleId}
                onChange={(e) => setRoleId(e.target.value)}
              >
                <option value="">Select role</option>
                <option value="none">(none)</option>
                {roles.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
              </select>
              <p className="text-[11px] text-gray-500">
                Roles cargados desde ACC (via /api/bulk/options).
              </p>
            </div>

            <button
              type="button"
              onClick={handleLoadData}
              className="w-full mt-2 inline-flex items-center justify-center px-4 py-2.5 rounded-xl bg-primary text-white text-sm font-semibold shadow-md hover:opacity-90 transition disabled:opacity-60"
              disabled={loadingOptions}
            >
              {loadingOptions ? "Cargando..." : "Cargar compañías, proyectos y roles"}
            </button>
          </div>
        </div>

        {/* Add members card – same layout, but wired to handleAddSingle */}
        <div className="bg-white rounded-2xl border border-orange-200 shadow-sm p-6 md:p-8">
          <div className="flex items-center gap-2 mb-4">
            <Users className="h-5 w-5 text-primary" />
            <h2 className="text-lg font-semibold text-gray-900">Add Members</h2>
          </div>
          <p className="text-sm text-gray-600 mb-4">
            Agrega miembros de forma individual o procesa múltiples usuarios con
            un archivo CSV.
          </p>

          <div className="grid md:grid-cols-2 gap-6">
            {/* Single entry */}
            <div className="space-y-4">
              <h3 className="text-sm font-semibold text-gray-800">
                Single Entry
              </h3>

              <div className="space-y-1">
                <label
                  htmlFor="email"
                  className="text-sm font-medium text-gray-700"
                >
                  Email
                </label>
                <input
                  id="email"
                  type="email"
                  placeholder="user@company.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full rounded-xl border border-gray-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary/60"
                />
              </div>

              {/* Company & role reuse above selections */}
              <div className="space-y-1">
                <label className="text-sm font-medium text-gray-700">
                  Company
                </label>
                <select
                  className="w-full rounded-xl border border-gray-300 px-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-primary/60"
                  value={companyId}
                  onChange={(e) => setCompanyId(e.target.value)}
                >
                  <option value="">Select company</option>
                  <option value="none">(none)</option>
                  {companies.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1">
                <label className="text-sm font-medium text-gray-700">
                  Role
                </label>
                <select
                  className="w-full rounded-xl border border-gray-300 px-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-primary/60"
                  value={roleId}
                  onChange={(e) => setRoleId(e.target.value)}
                >
                  <option value="">Select role</option>
                  <option value="none">(none)</option>
                  {roles.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name}
                    </option>
                  ))}
                </select>
              </div>

              {/* Access level */}
              <div className="space-y-1">
                <div className="text-sm font-medium text-gray-700">
                  Access level
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setAccessLevel("member")}
                    className={`px-3 py-1.5 rounded-full text-xs font-semibold border ${
                      accessLevel === "member"
                        ? "bg-primary text-white border-primary"
                        : "bg-white text-gray-700 border-gray-300 hover:bg-gray-50"
                    }`}
                  >
                    Project Member
                  </button>
                  <button
                    type="button"
                    onClick={() => setAccessLevel("administrator")}
                    className={`px-3 py-1.5 rounded-full text-xs font-semibold border ${
                      accessLevel === "administrator"
                        ? "bg-primary text-white border-primary"
                        : "bg-white text-gray-700 border-gray-300 hover:bg-gray-50"
                    }`}
                  >
                    Project Admin
                  </button>
                </div>
              </div>

              {/* Products */}
              <div className="space-y-1">
                <div className="text-sm font-medium text-gray-700">
                  Products
                </div>
                <div className="flex flex-wrap gap-2">
                  {products.map((product) => {
                    const selected = selectedProducts.includes(product.id);
                    return (
                      <button
                        key={product.id}
                        type="button"
                        onClick={() => handleProductToggle(product.id)}
                        className={`px-3 py-1 rounded-full text-xs font-semibold border transition ${
                          selected
                            ? "bg-primary text-white border-primary"
                            : "bg-white text-gray-700 border-gray-300 hover:bg-gray-50"
                        }`}
                      >
                        {product.name}
                      </button>
                    );
                  })}
                </div>
                <p className="text-[11px] text-gray-500">
                  Haz clic para activar/desactivar productos (Docs, Build,
                  Insight, etc.).
                </p>
              </div>

              {/* Add to account */}
              <label className="flex items-center gap-2 text-sm text-gray-700 cursor-pointer select-none">
                <input
                  type="checkbox"
                  className="rounded border-gray-300 accent-primary"
                  checked={addToAccount}
                  onChange={(e) => setAddToAccount(e.target.checked)}
                />
                <span>Add to Account (HQ) first</span>
              </label>

              <button
                type="button"
                onClick={handleAddSingle}
                className="w-full inline-flex items-center justify-center px-4 py-2.5 rounded-xl bg-primary text-white text-sm font-semibold shadow-md hover:opacity-90 transition disabled:opacity-60"
                disabled={processing}
              >
                <Play className="mr-2 h-4 w-4" />
                {processing ? "Processing..." : "Add to selected projects"}
              </button>
            </div>

            {/* CSV import – still mostly UI; backend wiring is later */}
            <div className="space-y-4">
              <h3 className="text-sm font-semibold text-gray-800">
                CSV / Excel Import
              </h3>

              <div className="space-y-1">
                <label className="text-sm font-medium text-gray-700">
                  Upload file
                </label>
                <input
                  type="file"
                  accept=".csv,.xlsx"
                  className="block w-full text-xs text-gray-700 file:mr-3 file:py-1.5 file:px-3 file:rounded-full file:border-0 file:text-xs file:font-semibold file:bg-primary file:text-white hover:file:opacity-90 cursor-pointer"
                />
                <p className="text-[11px] text-gray-500">
                  Columnas esperadas:{" "}
                  <code className="bg-gray-100 px-1 py-0.5 rounded">
                    email, company_name, role_id, add_to_account
                  </code>
                </p>
              </div>

              <button
                type="button"
                onClick={handleDownloadTemplate}
                className="w-full inline-flex items-center justify-center px-4 py-2.5 rounded-xl border border-gray-300 text-sm font-semibold text-gray-700 bg-white hover:bg-gray-50 transition"
              >
                <Download className="mr-2 h-4 w-4" />
                Download CSV template
              </button>

              <button
                type="button"
                onClick={handleProcessCsv}
                className="w-full inline-flex items-center justify-center px-4 py-2.5 rounded-xl bg-primary text-white text-sm font-semibold shadow-md hover:opacity-90 transition"
              >
                <FileSpreadsheet className="mr-2 h-4 w-4" />
                Process CSV
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Data Export Card */}
      <div className="bg-white rounded-2xl border border-orange-200 shadow-sm p-6 md:p-8">
        <div className="flex items-center gap-2 mb-4">
          <Download className="h-5 w-5 text-primary" />
          <h2 className="text-lg font-semibold text-gray-900">Data Export</h2>
        </div>
        <p className="text-sm text-gray-600 mb-6 max-w-2xl">
          Exporta los roles de todos los miembros a nivel cuenta de todos los proyectos en ACC hacia un archivo CSV. Usa el <strong>Target Scope</strong> para configurar la cuenta objetivo.
        </p>

        <div className="flex flex-col items-center justify-center p-6 border border-gray-100 rounded-xl bg-gray-50/50">
          {exportSuccess && (
            <div className="mb-6 bg-green-50 border border-green-200 text-green-700 p-4 rounded-lg flex items-center gap-3 w-full max-w-md">
              <CheckCircle className="w-5 h-5 flex-shrink-0" />
              <p className="text-sm font-medium">Exportación completada exitosamente.</p>
            </div>
          )}

          <button
            onClick={handleExportRoles}
            disabled={exporting || !accountId}
            className="bg-primary hover:bg-[#c94a1d] text-white px-8 py-3 rounded-lg font-medium shadow-sm transition disabled:opacity-50 flex items-center justify-center gap-2"
          >
            {exporting ? (
               <>
                 <Loader2 className="w-5 h-5 animate-spin" />
                 Procesando ({exportProgress.current}/{exportProgress.total})...
               </>
            ) : "Export Project Roles (CSV)"}
          </button>
          
          {exporting && exportProgress.total > 0 && (
            <div className="mt-4 w-full max-w-md">
              <div className="w-full bg-gray-200 rounded-full h-2">
                <div 
                  className="bg-primary h-2 rounded-full transition-all duration-300" 
                  style={{ width: `${(exportProgress.current / exportProgress.total) * 100}%` }}
                ></div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Activity log */}
      <div className="bg-white rounded-2xl border border-orange-200 shadow-sm p-6 md:p-8">
        <div className="flex items-center justify-between mb-3">
          <div className="flex items-center gap-2">
            <Activity className="h-5 w-5 text-primary" />
            <h2 className="text-lg font-semibold text-gray-900">Activity</h2>
          </div>
          <label className="flex items-center gap-2 text-sm text-gray-700 cursor-pointer select-none">
            <input
              type="checkbox"
              className="rounded border-gray-300 accent-primary"
              checked={dryRun}
              onChange={(e) => setDryRun(e.target.checked)}
            />
            <span>Dry run</span>
          </label>
        </div>

        <div className="rounded-xl bg-slate-900 text-slate-100 p-4 font-mono text-xs md:text-sm min-h-[140px] whitespace-pre-wrap overflow-auto">
          {activityLog}
        </div>
      </div>
    </div>
  );
};

export default BulkMemberManager;
