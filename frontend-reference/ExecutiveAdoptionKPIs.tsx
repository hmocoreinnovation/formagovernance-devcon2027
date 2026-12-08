import React, { useState, useEffect, useMemo, useCallback } from "react";
import { useNavigate } from "react-router-dom";
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ChevronRight,
  Clock,
  Eye,
  FileText,
  Filter,
  GitCommit,
  HelpCircle,
  Home,
  Info,
  Layers,
  Lock,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Presentation,
  RefreshCw,
  Save,
  Search,
  Settings,
  ShieldCheck,
  Sliders,
  Users,
  X,
  Star,
  Sparkles,
  Building2,
  ExternalLink
} from "lucide-react";
import hermosilloLogoSmall from "../assets/hermosillo-logo-small.png";
import hermosilloLogoWhite from "../assets/hermosillo-logo-white.webp";
import hermosilloLogoColor from "../assets/hermosillo-logo-color.png";
import { ChevronLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAuth } from "../hooks/useAuth";
import { trackUsage } from "../services/telemetryService";
import {
  ImplementationInitiative,
  CommitmentItem,
  EvidenceItem,
  ModelHealthCheck,
  ModelAuditRecord,
  RoleProposalData,
  LifecycleStageId,
  BlockerCategoryId,
  EvidenceConfidenceId,
  STAGE_LABELS_ES,
  OWNERSHIP_LABELS_ES,
  BLOCKER_LABELS_ES,
  CONFIDENCE_LABELS_ES,
  EVIDENCE_TYPE_LABELS_ES,
  formatFechaEs,
  formatMetricOrMissing,
  fetchAdoptionKpisBootstrap,
  updateInitiativeApi,
  upsertCommitmentApi,
  upsertEvidenceApi,
  upsertModelAuditApi,
  upsertModelCheckApi,
  updateCandidateAssessmentApi,
  updateUserMappingApi
} from "../services/adoptionKpisService";
import { ExecutiveBriefTwoPager } from "../components/adoption/ExecutiveBriefTwoPager";
import { AdoptionDossierDrawer } from "../components/adoption/AdoptionDossierDrawer";
import { LeanModuleShell, LeanNavSection } from "../components/common/LeanModuleShell";
import {
  CANONICAL_PROJECT_BRIDGE_MAP,
  findBridgeMapping,
  isBridgedFlagship,
  enrichInitiativesWithPortfolio,
  EnrichedExecutiveInitiative,
} from "../utils/projectBridge";
import { useSharedProjectBridge } from "../hooks/useSharedProjectBridge";
import { QUARTER_OPTIONS } from "../utils/portfolioSelectors";

type CommandRoomTab =
  | "executive"
  | "landscape"
  | "matrix"
  | "telemetry"
  | "commitments"
  | "ownership";

const ROOM_TABS: Array<{
  id: CommandRoomTab;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  adminOnly?: boolean;
}> = [
  { id: "executive", label: "Resumen Ejecutivo y Decisiones", icon: FileText, adminOnly: false },
  { id: "landscape", label: "Panorama y Línea de Tiempo", icon: Activity, adminOnly: false },
  { id: "matrix", label: "Diagnóstico Transversal y Embudos", icon: Layers, adminOnly: true },
  { id: "telemetry", label: "Telemetría Real y Salud del Modelo", icon: ShieldCheck, adminOnly: true },
  { id: "commitments", label: "Compromisos y Evidencia", icon: CheckCircle2, adminOnly: true },
  { id: "ownership", label: "Responsabilidad de Implementación", icon: Users, adminOnly: true }
];

const ExecutiveAdoptionKPIs: React.FC = () => {
  const navigate = useNavigate();
  const { user, permissions } = useAuth();
  const isAdmin =
    permissions?.role === "Admin" || permissions?.role === "VDC Admin";

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [activeRoom, setActiveRoom] = useState<CommandRoomTab>("executive");

  useEffect(() => {
    if (!isAdmin && activeRoom !== "executive" && activeRoom !== "landscape") {
      setActiveRoom("executive");
    }
  }, [isAdmin, activeRoom]);

  // Strategic Quarter & Scope Filters for Executive Leadership view
  const [selectedQuarter, setSelectedQuarter] = useState<string>("T4 2026");
  const [filterPillar, setFilterPillar] = useState<string>("all");
  const [filterScope, setFilterScope] = useState<"all" | "flagships">("all");

  // Shared Project Bridge — Autoritative integration with Core Innovation Portfolio
  const bridge = useSharedProjectBridge({ autoFetch: true });

  // Datos cargados del servidor (/api/adoption-kpis/bootstrap)
  const [cutoffDateFormatted, setCutoffDateFormatted] = useState("06 nov 2026");
  const [lastRefreshedAt, setLastRefreshedAt] = useState<string>("");
  const [sustainedCriteria, setSustainedCriteria] = useState<any>(null);
  const [executiveSummary, setExecutiveSummary] = useState<any>(null);
  const [initiatives, setInitiatives] = useState<ImplementationInitiative[]>([]);
  const [evidenceItems, setEvidenceItems] = useState<EvidenceItem[]>([]);
  const [commitments, setCommitments] = useState<CommitmentItem[]>([]);
  const [modelChecks, setModelChecks] = useState<ModelHealthCheck[]>([]);
  const [modelAudits, setModelAudits] = useState<ModelAuditRecord[]>([]);
  const [roleProposal, setRoleProposal] = useState<RoleProposalData | null>(null);
  const [liveTelemetry, setLiveTelemetry] = useState<any>(null);
  const [auditLogs, setAuditLogs] = useState<any[]>([]);

  // Filtros interactivos
  const [searchQuery, setSearchQuery] = useState("");
  const [filterInitiativeId, setFilterInitiativeId] = useState<string>("all");
  const [filterStage, setFilterStage] = useState<string>("all");
  const [filterHealth, setFilterHealth] = useState<string>("all");
  const [filterBlocker, setFilterBlocker] = useState<string>("all");
  const [filterConfidence, setFilterConfidence] = useState<string>("all");
  const [activityWindowDays, setActivityWindowDays] = useState<7 | 30 | 90>(90);

  // Selecciones y cajones contextuales (Progressive Disclosure)
  const [expandedInitiativeId, setExpandedInitiativeId] = useState<string | null>("INIT-ADDIN");
  const [dossierInitiativeId, setDossierInitiativeId] = useState<string | null>(null);
  const [selectedEvidenceModal, setSelectedEvidenceModal] = useState<EvidenceItem | null>(null);
  const [healthWhyPopupId, setHealthWhyPopupId] = useState<string | null>(null);
  const [showAdminMenu, setShowAdminMenu] = useState(false);

  // Estado para evaluación manual de candidata y carga recurrente
  const [candScores, setCandScores] = useState<Record<string, number | null>>({});
  const [candComments, setCandComments] = useState("");
  const [candDecision, setCandDecision] = useState("Por evaluar por Dirección");
  const [savingCandidate, setSavingCandidate] = useState(false);
  const [newWorkloadActivity, setNewWorkloadActivity] = useState("");
  const [newWorkloadHours, setNewWorkloadHours] = useState("");

  // Estado para agregar nueva auditoría de modelo o nuevo criterio
  const [showNewAuditModal, setShowNewAuditModal] = useState(false);
  const [newAuditProject, setNewAuditProject] = useState("");
  const [newAuditDiscipline, setNewAuditDiscipline] = useState("Multidisciplinario");
  const [newAuditTemplateVer, setNewAuditTemplateVer] = useState("HMO_Template_MTY_2026_V2.0.3.rte");
  const [newAuditStatusLabel, setNewAuditStatusLabel] = useState("En revisión");
  const [newAuditNotes, setNewAuditNotes] = useState("");

  // Estado para registrar nueva iniciativa de Diseño Ejecutivo
  const [showNewInitiativeModal, setShowNewInitiativeModal] = useState(false);
  const [newInitCode, setNewInitCode] = useState("");
  const [newInitName, setNewInitName] = useState("");
  const [newInitCategory, setNewInitCategory] = useState("Automatización BIM en Revit");
  const [newInitProblem, setNewInitProblem] = useState("");
  const [newInitOwner, setNewInitOwner] = useState("");

  const loadBootstrap = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await fetchAdoptionKpisBootstrap();
      setCutoffDateFormatted(data.cutoffDateFormatted || "06 nov 2026");
      setLastRefreshedAt(data.lastRefreshedAt || new Date().toISOString());
      setSustainedCriteria(data.sustainedCriteria || null);
      setExecutiveSummary(data.executiveSummary || null);
      setInitiatives(data.initiatives || []);
      setEvidenceItems(data.evidenceItems || []);
      setCommitments(data.commitments || []);
      setModelChecks(data.modelChecks || []);
      setModelAudits(data.modelAudits || []);
      setRoleProposal(data.roleProposal || null);
      setLiveTelemetry(data.liveTelemetry || null);
      setAuditLogs(data.auditLogs || []);

      if (data.roleProposal?.candidateContext) {
        setCandScores(data.roleProposal.candidateContext.evaluationScores || {});
        setCandComments(data.roleProposal.candidateContext.directorComments || "");
        setCandDecision(
          data.roleProposal.candidateContext.overallFitDecision || "Por evaluar por Dirección"
        );
      }
    } catch (err: any) {
      setError(err.message || "Error al cargar KPIs de Adopción");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadBootstrap();
    trackUsage({
      cardKey: "executive_design",
      cardTitle: "Executive Design",
      subcardKey: "adoption_kpis",
      subcardTitle: "KPIs de Adopción"
    });
  }, [loadBootstrap]);

  // Enriched Initiatives: Canonical Portfolio single source of truth for the 6 flagship initiatives
  const effectiveInitiatives: EnrichedExecutiveInitiative[] = useMemo(() => {
    if (bridge.projects && bridge.projects.length > 0) {
      return enrichInitiativesWithPortfolio(initiatives, bridge.projects);
    }
    return initiatives.map((init) => {
      const mapping = findBridgeMapping(init.id) || findBridgeMapping(init.code);
      return {
        ...init,
        canonicalProjectId: mapping ? mapping.portfolioId : init.id,
        canonicalProjectCode: mapping ? mapping.portfolioCode : init.code,
        canonicalTitle: mapping ? mapping.canonicalTitle : init.name,
        isBridged: Boolean(mapping),
      };
    });
  }, [initiatives, bridge.projects]);

  // Iniciativas filtradas
  const filteredInitiatives = useMemo(() => {
    return effectiveInitiatives.filter((init) => {
      if (filterInitiativeId !== "all" && init.id !== filterInitiativeId) return false;
      if (filterStage !== "all" && init.currentStage !== filterStage) return false;
      if (filterHealth !== "all" && init.healthStatus !== filterHealth) return false;
      if (filterScope === "flagships") {
        if (!isBridgedFlagship(init.id) && !isBridgedFlagship(init.code)) return false;
      }
      if (filterPillar !== "all") {
        const mapping = findBridgeMapping(init.id) || findBridgeMapping(init.code);
        if (mapping?.pillarCode !== filterPillar) return false;
      }
      if (
        filterBlocker !== "all" &&
        init.primaryBlocker !== filterBlocker &&
        !(init.secondaryBlockers || []).includes(filterBlocker as BlockerCategoryId)
      ) {
        return false;
      }
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const hay = `${init.name} ${init.code} ${init.category} ${init.businessOwner} ${init.coreOwner} ${init.healthExplanation}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [effectiveInitiatives, filterInitiativeId, filterStage, filterHealth, filterScope, filterPillar, filterBlocker, searchQuery]);

  // Evidencia filtrada
  const filteredEvidence = useMemo(() => {
    return evidenceItems.filter((ev) => {
      if (filterInitiativeId !== "all" && ev.initiativeId !== filterInitiativeId) return false;
      if (filterConfidence !== "all" && ev.confidence !== filterConfidence) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const hay = `${ev.subject} ${ev.summary} ${ev.author} ${ev.messageId || ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [evidenceItems, filterInitiativeId, filterConfidence, searchQuery]);

  const activeDossierInitiative = useMemo(
    () => effectiveInitiatives.find((i) => i.id === dossierInitiativeId) || null,
    [effectiveInitiatives, dossierInitiativeId]
  );

  const expandedInitiative = useMemo(
    () => effectiveInitiatives.find((i) => i.id === expandedInitiativeId) || effectiveInitiatives[0] || null,
    [effectiveInitiatives, expandedInitiativeId]
  );

  // 6 Canonical Flagship Initiatives paired with Portfolio
  const flagshipInitiatives = useMemo(() => {
    return CANONICAL_PROJECT_BRIDGE_MAP.map((bridgeMap) => {
      const match = effectiveInitiatives.find(
        (i) =>
          i.id === bridgeMap.initiativeId ||
          i.code?.toUpperCase() === bridgeMap.initiativeCode.toUpperCase() ||
          i.canonicalProjectId === bridgeMap.portfolioId ||
          i.canonicalProjectCode?.toUpperCase() === bridgeMap.portfolioCode.toUpperCase()
      );
      const linkedProject = bridge.projects?.find(
        (p) =>
          p.id === bridgeMap.portfolioId ||
          p.code?.toUpperCase() === bridgeMap.portfolioCode.toUpperCase()
      );
      return {
        bridge: bridgeMap,
        initiative: match || null,
        project: linkedProject || null,
        initiativeCode: bridgeMap.initiativeCode,
        portfolioCode: bridgeMap.portfolioCode,
        title: match?.name || bridgeMap.canonicalTitle,
        shortTitle: bridgeMap.executiveShortTitle,
        pillarCode: bridgeMap.pillarCode,
        description: match?.problemStatement || bridgeMap.description,
        coreOwner: match?.coreOwner || linkedProject?.coreOwnerName || "Core Innovation",
        businessOwner: match?.businessOwner || linkedProject?.businessOwnerName || "Diseño Ejecutivo",
        healthStatus: match?.healthStatus || "validation",
        healthLabel: match?.healthLabel || linkedProject?.healthLabel || "En seguimiento",
        currentStage: match?.currentStage || "discovery",
        progress: match?.canonicalProgress ?? linkedProject?.calculatedProgress ?? null,
        progressLabel:
          match?.canonicalProgressLabel ||
          linkedProject?.progressDisplayLabel ||
          (match?.canonicalProgress != null ? `${match.canonicalProgress}%` : "Sin medir"),
        nextAction: match?.nextAction || linkedProject?.nextAction || "Definir siguientes pasos",
        nextMilestoneTitle: match?.canonicalNextMilestoneTitle || linkedProject?.nextMilestoneTitle || "Por definir",
        nextMilestoneDate: match?.canonicalNextMilestoneDate || linkedProject?.nextMilestoneDate || null,
        blockers: match?.canonicalBlockers || linkedProject?.blockers?.filter((b) => !b.resolved) || [],
        primaryBlocker: match?.primaryBlocker || "unknown",
      };
    });
  }, [effectiveInitiatives, bridge.projects]);

  const navSections: LeanNavSection[] = useMemo(() => {
    const visibleTabs = ROOM_TABS.filter((tab) => !tab.adminOnly || isAdmin);
    return [
      {
        title: "SALAS DE CONTROL DE ADOPCIÓN",
        items: visibleTabs.map((tab) => ({
          id: tab.id,
          label: tab.label,
          icon: tab.icon,
          active: activeRoom === tab.id,
          onClick: () => setActiveRoom(tab.id),
        })),
      },
    ];
  }, [activeRoom, isAdmin]);

  const handleSaveInitiative = async (id: string, updates: Partial<ImplementationInitiative>) => {
    await updateInitiativeApi(id, updates);
    await loadBootstrap();
  };

  const handleSaveCommitment = async (payload: Partial<CommitmentItem>) => {
    await upsertCommitmentApi(payload);
    await loadBootstrap();
  };

  const handleSaveEvidence = async (payload: Partial<EvidenceItem>) => {
    await upsertEvidenceApi(payload);
    await loadBootstrap();
  };

  const handleCreateNewInitiative = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newInitName.trim()) return;
    const id = `INIT-${Date.now()}`;
    await updateInitiativeApi(id, {
      id,
      code: newInitCode.trim() || `EXEC-${initiatives.length + 1}`,
      name: newInitName.trim(),
      shortName: newInitName.trim().slice(0, 28),
      category: newInitCategory,
      problemStatement: newInitProblem.trim() || "Iniciativa registrada en el Centro de Control de Diseño Ejecutivo.",
      coreOwner: "Core Innovation",
      businessOwner: newInitOwner.trim() || "Sin determinar",
      hasNamedBusinessOwner: Boolean(newInitOwner.trim()),
      currentStage: "discovery",
      healthStatus: "validation",
      healthLabel: "Recién registrada · En definición",
      healthExplanation: "Iniciativa agregada para seguimiento de implementación y adopción en Diseño Ejecutivo.",
      developmentStartDate: "2026-11-06",
      developmentStartLabel: "06 nov 2026",
      developmentCompleteDate: null,
      readyForValidationDate: null,
      trainingCompletedDate: null,
      plannedAdoptionDate: null,
      firstValidationUseDate: null,
      firstPilotUseDate: null,
      repeatUseDate: null,
      sustainedAdoptionDate: null,
      lastVerifiedUseDate: null,
      lastVerifiedUseContext: "Sin evidencia / datos no conectados",
      currentPhaseStartDate: "2026-11-06",
      primaryBlocker: "unknown",
      secondaryBlockers: [],
      expectedUsersText: "Por definir",
      expectedProjectsText: "Por definir",
      discrepancyAlerts: [],
      nextAction: "Definir alcance, responsable en Diseño Ejecutivo y proyecto piloto.",
      nextActionOwner: newInitOwner.trim() || "Diseño Ejecutivo",
      diagnosticMatrix: {
        technicalReadiness: { status: "warning", label: "En definición" },
        requiredInputAvailable: { status: "unknown", label: "Sin determinar" },
        businessOwnerAssigned: {
          status: newInitOwner.trim() ? "ok" : "blocked",
          label: newInitOwner.trim() || "Sin responsable asignado"
        },
        pilotProjectAssigned: { status: "blocked", label: "Sin proyecto piloto asignado" },
        usersTrained: { status: "unknown", label: "Sin evidencia / datos no conectados" },
        toolInstalled: { status: "unknown", label: "Sin evidencia / datos no conectados" },
        firstUse: { status: "blocked", label: "Sin uso verificado" },
        repeatUse: { status: "blocked", label: "Sin uso verificado" },
        sustainedUse: { status: "blocked", label: "Sin adopción sostenida" },
        auditActive: { status: "blocked", label: "Sin auditoría activa" }
      },
      funnelUsers: {
        eligible: null,
        eligibleNote: "Sin evidencia / datos no conectados",
        assigned: null,
        assignedNote: "Sin evidencia / datos no conectados",
        trained: null,
        trainedNote: "Sin evidencia / datos no conectados",
        installed: null,
        installedNote: "Sin evidencia / datos no conectados",
        firstUse: 0,
        firstUseNote: "Sin uso verificado",
        repeatUse: 0,
        repeatUseNote: "Sin uso verificado",
        sustainedUse: 0,
        sustainedUseNote: "Sin adopción sostenida"
      },
      funnelProjects: {
        eligible: null,
        eligibleNote: "Sin evidencia / datos no conectados",
        assignedPilots: 0,
        assignedPilotsNote: "Sin proyecto piloto asignado",
        firstUse: 0,
        firstUseNote: "Sin uso verificado",
        repeatUse: 0,
        repeatUseNote: "Sin uso verificado",
        sustainedUse: 0,
        sustainedUseNote: "Sin adopción sostenida"
      },
      timelineSegments: [
        {
          id: `SEG-${Date.now()}`,
          stage: "discovery",
          label: "Registro inicial de la iniciativa en KPIs de Adopción",
          ownerZone: "shared",
          startDate: "2026-11-06",
          endDate: "2026-11-06",
          days: 1
        }
      ],
      technicalVsProcessIssues: []
    });
    setShowNewInitiativeModal(false);
    setNewInitCode("");
    setNewInitName("");
    setNewInitProblem("");
    setNewInitOwner("");
    await loadBootstrap();
  };

  const handleSaveCandidateEvaluation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!roleProposal || !roleProposal.candidateContext) return;
    setSavingCandidate(true);
    try {
      await updateCandidateAssessmentApi({
        manualWorkloadHoursEntries: roleProposal.manualWorkloadHoursEntries || [],
        candidateContext: {
          ...roleProposal.candidateContext,
          evaluationScores: candScores,
          directorComments: candComments,
          overallFitDecision: candDecision
        }
      });
      await loadBootstrap();
    } finally {
      setSavingCandidate(false);
    }
  };

  const handleAddWorkloadEntry = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!roleProposal || !newWorkloadActivity.trim() || !newWorkloadHours) return;
    const hours = Number(newWorkloadHours);
    if (Number.isNaN(hours) || hours <= 0) return;
    const nextEntries = [
      ...(roleProposal.manualWorkloadHoursEntries || []),
      {
        id: `WL-${Date.now()}`,
        activity: newWorkloadActivity.trim(),
        hoursPerWeek: hours,
        documentedBy: user?.email || "Dirección",
        date: "2026-11-06"
      }
    ];
    await updateCandidateAssessmentApi({
      manualWorkloadHoursEntries: nextEntries,
      candidateContext: roleProposal.candidateContext
    });
    setNewWorkloadActivity("");
    setNewWorkloadHours("");
    await loadBootstrap();
  };

  const handleCreateModelAudit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newAuditProject.trim()) return;
    await upsertModelAuditApi({
      projectName: newAuditProject.trim(),
      discipline: newAuditDiscipline,
      auditDate: "2026-11-06",
      auditor: user?.email || "Dirección / Calidad Digital",
      overallStatus: "in_review",
      overallStatusLabel: newAuditStatusLabel,
      templateVersionDetected: newAuditTemplateVer,
      checksSummary: {
        "CHK-TMPL-VER": "verificado",
        "CHK-NAMING": "en_revision",
        "CHK-PARAMS": "verificado",
        "CHK-GEOREF": "estandar_pendiente",
        "CHK-DRAFTING": "en_revision",
        "CHK-SHEETS": "verificado",
        "CHK-QAQC-SYNC": "en_revision"
      },
      notes: newAuditNotes.trim() || "Auditoría registrada manualmente."
    });
    setShowNewAuditModal(false);
    setNewAuditProject("");
    setNewAuditNotes("");
    await loadBootstrap();
  };

  if (loading && initiatives.length === 0) {
    return (
      <div className="h-dvh w-full bg-[#FAF8F5] flex flex-col items-center justify-center">
        <div className="w-11 h-11 rounded-xl bg-[#FF6500] flex items-center justify-center shadow-md animate-pulse mb-3">
          <img src={hermosilloLogoSmall} alt="Hermosillo" className="w-6 h-6 object-contain brightness-0 invert" />
        </div>
        <p className="text-sm font-bold text-[#173B59]">
          Cargando Centro de Control · KPIs de Adopción (Diseño Ejecutivo)...
        </p>
      </div>
    );
  }

  if (error && initiatives.length === 0) {
    return (
      <div className="h-dvh w-full bg-[#FAF8F5] flex flex-col items-center justify-center p-6">
        <div className="bg-white rounded-2xl border border-rose-200 p-8 max-w-lg text-center shadow-sm space-y-4">
          <Lock className="w-10 h-10 text-rose-600 mx-auto" />
          <h1 className="text-lg font-extrabold text-[#173B59]">
            No se pudo cargar KPIs de Adopción
          </h1>
          <p className="text-xs text-slate-600">{error}</p>
          <div className="flex items-center justify-center gap-3">
            <button
              onClick={() => navigate("/executive-design")}
              className="px-4 py-2 rounded-lg border border-stone-300 text-xs font-bold text-slate-700"
            >
              Volver a Diseño Ejecutivo
            </button>
            <button
              onClick={loadBootstrap}
              className="px-4 py-2 rounded-lg bg-[#FF6500] text-white text-xs font-bold"
            >
              Reintentar
            </button>
          </div>
        </div>
      </div>
    );
  }

  const overdueCommitments = commitments.filter((c) => !c.completedDate && (c.daysOverdue || 0) > 0);
  const openCommitments = commitments.filter((c) => !c.completedDate);

  return (
    <LeanModuleShell
      title="KPIs de Adopción · Diseño Ejecutivo"
      badgeText="Grupo Hermosillo"
      collapsed={sidebarCollapsed}
      onCollapsedChange={setSidebarCollapsed}
      secondaryBackLink={{
        to: "/executive-design",
        label: "Diseño Ejecutivo",
        icon: ArrowLeft,
      }}
      navSections={navSections}
      headerLeftExtra={
        <span className="px-2 py-0.5 rounded-full bg-slate-100 border border-slate-200 text-[10px] font-bold text-slate-600 hidden lg:inline-block">
          Corte: {cutoffDateFormatted}
          {isAdmin ? ` · Ventana: ${activityWindowDays} días` : ""}
        </span>
      }
      headerActions={
        <>
          {(isAdmin || activeRoom === "landscape") && (
            <div className="relative hidden md:block">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Buscar iniciativa, responsable..."
                className="pl-8 pr-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs w-48 focus:outline-none focus:border-[#FF6500]"
              />
            </div>
          )}

          <button
            type="button"
            onClick={loadBootstrap}
            className="p-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 transition cursor-pointer"
            title={`Actualizar datos (Última actualización: ${
              lastRefreshedAt
                ? new Date(lastRefreshedAt).toLocaleTimeString("es-MX")
                : "Reciente"
            })`}
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>

          {activeRoom !== "executive" && (
            <button
              type="button"
              onClick={() => setActiveRoom("executive")}
              className="px-3.5 py-1.5 rounded-lg bg-[#FF6500] hover:bg-[#e05800] text-white text-xs font-extrabold flex items-center gap-1.5 shadow-2xs transition cursor-pointer"
            >
              <FileText className="w-3.5 h-3.5" />
              <span>Reporte 2 Hojas</span>
            </button>
          )}
        </>
      }
      subHeader={
        activeRoom !== "executive" ? (
          <div className="bg-slate-50/90 border-b border-slate-200 px-6 py-2 flex flex-wrap items-center justify-between gap-3 shrink-0 text-[11px] font-mono text-slate-600">
            <div className="flex flex-wrap items-center gap-2">
              <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
              <span className="font-bold text-[#173B59] uppercase">
                CONTROL DE IMPLEMENTACIÓN EN VIVO
              </span>
              <span className="text-slate-300">·</span>
              <span>
                Iniciativas:{" "}
                <strong className="text-slate-900">
                  {executiveSummary?.trackedCount || effectiveInitiatives.length} monitoreadas
                </strong>
              </span>
              <span className="text-slate-300">·</span>
              <button
                type="button"
                onClick={() =>
                  setFilterHealth(filterHealth === "sustained" ? "all" : "sustained")
                }
                className={`font-bold cursor-pointer hover:underline ${
                  filterHealth === "sustained"
                    ? "text-emerald-700 underline"
                    : "text-emerald-600"
                }`}
              >
                {executiveSummary?.sustainedCount ?? 0} sostenida
              </button>
              <span className="text-slate-300">·</span>
              <button
                type="button"
                onClick={() =>
                  setFilterHealth(filterHealth === "at_risk" ? "all" : "at_risk")
                }
                className={`font-bold cursor-pointer hover:underline ${
                  filterHealth === "at_risk"
                    ? "text-amber-700 underline"
                    : "text-amber-600"
                }`}
              >
                {executiveSummary?.atRiskCount ?? 4} en riesgo
              </button>
              <span className="text-slate-300">·</span>
              <button
                type="button"
                onClick={() =>
                  setFilterHealth(filterHealth === "stalled" ? "all" : "stalled")
                }
                className={`font-bold cursor-pointer hover:underline ${
                  filterHealth === "stalled"
                    ? "text-rose-700 underline"
                    : "text-rose-600"
                }`}
              >
                {executiveSummary?.stalledCount ?? 1} detenida
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              {isAdmin ? (
                <button
                  type="button"
                  onClick={() => setActiveRoom("commitments")}
                  className="hover:underline text-slate-600 font-semibold cursor-pointer"
                >
                  COMPROMISOS:{" "}
                  <strong className="text-slate-900">
                    {openCommitments.length} ABIERTOS
                  </strong>{" "}
                  <span className="text-rose-600 font-bold">
                    ({overdueCommitments.length} VENCIDO)
                  </span>
                </button>
              ) : (
                <span className="text-slate-600 font-semibold">
                  COMPROMISOS:{" "}
                  <strong className="text-slate-900">
                    {commitments.length - openCommitments.length}/{commitments.length} CUMPLIDOS
                  </strong>
                </span>
              )}
              <span className="text-slate-300">|</span>
              <span>
                CORTE: <strong className="text-[#173B59]">{cutoffDateFormatted}</strong>
              </span>
            </div>
          </div>
        ) : undefined
      }
      sidebarExtraContent={(collapsed) =>
        !collapsed ? (
          <div className="pt-2 space-y-1">
            <div className="px-3 pt-2 pb-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
              INICIATIVAS MONITOREADAS ({effectiveInitiatives.length})
            </div>
            {effectiveInitiatives.map((init) => {
              const isFocused = expandedInitiativeId === init.id;
              const dotColor =
                init.healthStatus === "sustained"
                  ? "#16A34A"
                  : init.healthStatus === "stalled"
                  ? "#EF4444"
                  : init.healthStatus === "at_risk"
                  ? "#F59E0B"
                  : "#38BDF8";
              return (
                <button
                  key={init.id}
                  type="button"
                  onClick={() => {
                    setExpandedInitiativeId(init.id);
                    if (activeRoom !== "landscape") setActiveRoom("landscape");
                  }}
                  className={`w-full px-3 py-1.5 rounded-lg text-left text-xs flex items-center justify-between gap-2 transition cursor-pointer ${
                    isFocused && activeRoom === "landscape"
                      ? "bg-sidebar-accent font-bold text-white"
                      : "text-slate-300 hover:bg-sidebar-accent/70 hover:text-white"
                  }`}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className="w-2 h-2 rounded-full shrink-0"
                      style={{ backgroundColor: dotColor }}
                    />
                    <span className="truncate">{init.shortName}</span>
                  </div>
                  <span
                    onClick={(e) => {
                      e.stopPropagation();
                      setDossierInitiativeId(init.id);
                    }}
                    className="text-[10px] font-semibold text-[#FF6500] hover:underline shrink-0"
                  >
                    Ficha
                  </span>
                </button>
              );
            })}

            {/* Filtros avanzados exclusivos para Administradores */}
            {isAdmin && (
              <div className="pt-3 mt-3 border-t border-sidebar-border px-2 space-y-2.5">
                <div className="flex items-center justify-between px-1">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                    <Filter className="w-3 h-3 text-[#FF6500]" />
                    Filtros & Alcance
                  </span>
                  {(filterInitiativeId !== "all" ||
                    filterStage !== "all" ||
                    filterHealth !== "all" ||
                    filterBlocker !== "all" ||
                    filterConfidence !== "all" ||
                    filterPillar !== "all" ||
                    filterScope !== "all" ||
                    searchQuery) && (
                    <button
                      type="button"
                      onClick={() => {
                        setFilterInitiativeId("all");
                        setFilterStage("all");
                        setFilterHealth("all");
                        setFilterBlocker("all");
                        setFilterConfidence("all");
                        setFilterPillar("all");
                        setFilterScope("all");
                        setSearchQuery("");
                      }}
                      className="text-[10px] font-bold text-[#FF6500] hover:underline cursor-pointer"
                    >
                      Limpiar
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-1.5 px-1">
                  <div>
                    <label className="block text-[9px] font-bold uppercase tracking-wider text-slate-400 mb-1">
                      Trimestre
                    </label>
                    <select
                      value={selectedQuarter}
                      onChange={(e) => setSelectedQuarter(e.target.value)}
                      className="w-full rounded-lg bg-sidebar-accent border border-sidebar-border px-2 py-1 text-[11px] font-semibold text-white focus:outline-none focus:border-[#FF6500]"
                    >
                      {QUARTER_OPTIONS.map((q) => (
                        <option key={q.id} value={q.id} className="bg-[#1b1f27] text-white">
                          {q.id}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[9px] font-bold uppercase tracking-wider text-slate-400 mb-1">
                      Alcance
                    </label>
                    <select
                      value={filterScope}
                      onChange={(e) => setFilterScope(e.target.value as any)}
                      className="w-full rounded-lg bg-sidebar-accent border border-sidebar-border px-2 py-1 text-[11px] font-semibold text-white focus:outline-none focus:border-[#FF6500]"
                    >
                      <option value="all" className="bg-[#1b1f27] text-white">
                        Todas ({effectiveInitiatives.length})
                      </option>
                      <option value="flagships" className="bg-[#1b1f27] text-white">
                        Insignias ({flagshipInitiatives.length})
                      </option>
                    </select>
                  </div>
                </div>

                <div className="px-1">
                  <label className="block text-[9px] font-bold uppercase tracking-wider text-slate-400 mb-1">
                    Pilar Estratégico
                  </label>
                  <select
                    value={filterPillar}
                    onChange={(e) => setFilterPillar(e.target.value)}
                    className="w-full rounded-lg bg-sidebar-accent border border-sidebar-border px-2 py-1 text-[11px] font-semibold text-white focus:outline-none focus:border-[#FF6500]"
                  >
                    <option value="all" className="bg-[#1b1f27] text-white">Todos los pilares</option>
                    <option value="P2" className="bg-[#1b1f27] text-white">P2 · Automatización</option>
                    <option value="P3" className="bg-[#1b1f27] text-white">P3 · Calidad Digital</option>
                    <option value="P4" className="bg-[#1b1f27] text-white">P4 · Estandarización</option>
                    <option value="P8" className="bg-[#1b1f27] text-white">P8 · Habilitación</option>
                  </select>
                </div>

                <div className="px-1">
                  <label className="block text-[9px] font-bold uppercase tracking-wider text-slate-400 mb-1">
                    Iniciativa
                  </label>
                  <select
                    value={filterInitiativeId}
                    onChange={(e) => setFilterInitiativeId(e.target.value)}
                    className="w-full rounded-lg bg-sidebar-accent border border-sidebar-border px-2 py-1 text-[11px] font-semibold text-white focus:outline-none focus:border-[#FF6500]"
                  >
                    <option value="all" className="bg-[#1b1f27] text-white">
                      Todas las iniciativas ({effectiveInitiatives.length})
                    </option>
                    {effectiveInitiatives.map((i) => (
                      <option key={i.id} value={i.id} className="bg-[#1b1f27] text-white">
                        {i.shortName}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="grid grid-cols-2 gap-1.5 px-1">
                  <div>
                    <label className="block text-[9px] font-bold uppercase tracking-wider text-slate-400 mb-1">
                      Salud
                    </label>
                    <select
                      value={filterHealth}
                      onChange={(e) => setFilterHealth(e.target.value as any)}
                      className="w-full rounded-lg bg-sidebar-accent border border-sidebar-border px-2 py-1 text-[11px] font-semibold text-white focus:outline-none focus:border-[#FF6500]"
                    >
                      <option value="all" className="bg-[#1b1f27] text-white">Todas</option>
                      <option value="sustained" className="bg-[#1b1f27] text-white">Sostenida</option>
                      <option value="at_risk" className="bg-[#1b1f27] text-white">En riesgo</option>
                      <option value="stalled" className="bg-[#1b1f27] text-white">Detenidas</option>
                      <option value="validation" className="bg-[#1b1f27] text-white">En pausa / definición</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[9px] font-bold uppercase tracking-wider text-slate-400 mb-1">
                      Etapa
                    </label>
                    <select
                      value={filterStage}
                      onChange={(e) => setFilterStage(e.target.value)}
                      className="w-full rounded-lg bg-sidebar-accent border border-sidebar-border px-2 py-1 text-[11px] font-semibold text-white focus:outline-none focus:border-[#FF6500]"
                    >
                      <option value="all" className="bg-[#1b1f27] text-white">Todas</option>
                      {Object.entries(STAGE_LABELS_ES).map(([k, v]) => (
                        <option key={k} value={k} className="bg-[#1b1f27] text-white">
                          {v.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="px-1">
                  <label className="block text-[9px] font-bold uppercase tracking-wider text-slate-400 mb-1">
                    Categoría de Bloqueo
                  </label>
                  <select
                    value={filterBlocker}
                    onChange={(e) => setFilterBlocker(e.target.value)}
                    className="w-full rounded-lg bg-sidebar-accent border border-sidebar-border px-2 py-1 text-[11px] font-semibold text-white focus:outline-none focus:border-[#FF6500]"
                  >
                    <option value="all" className="bg-[#1b1f27] text-white">Todas las categorías</option>
                    {Object.entries(BLOCKER_LABELS_ES).map(([k, v]) => (
                      <option key={k} value={k} className="bg-[#1b1f27] text-white">
                        {v.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="px-1">
                  <label className="block text-[9px] font-bold uppercase tracking-wider text-slate-400 mb-1">
                    Ventana de Actividad
                  </label>
                  <div className="grid grid-cols-3 gap-1 bg-sidebar-accent p-0.5 rounded-lg border border-sidebar-border">
                    {([7, 30, 90] as const).map((d) => (
                      <button
                        key={d}
                        type="button"
                        onClick={() => setActivityWindowDays(d)}
                        className={`py-1 rounded-md text-[10px] font-bold transition cursor-pointer ${
                          activityWindowDays === d
                            ? "bg-[#FF6500] text-white"
                            : "text-slate-300 hover:text-white"
                        }`}
                      >
                        {d} días
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>
        ) : null
      }
      sidebarFooter={(collapsed) =>
        isAdmin ? (
          <div className="relative">
            {showAdminMenu && !collapsed && (
              <div className="absolute bottom-14 left-0.5 right-0.5 bg-white rounded-xl border border-slate-200 shadow-xl p-2 space-y-1 z-50 text-xs text-[#173B59]">
                <div className="px-2 py-1 text-[10px] font-extrabold uppercase text-slate-400">
                  Administración · KPIs de Adopción
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setShowAdminMenu(false);
                    setShowNewInitiativeModal(true);
                  }}
                  className="w-full px-2.5 py-1.5 rounded-lg text-left font-semibold text-slate-700 hover:bg-orange-50 hover:text-[#FF6500] flex items-center gap-2 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" /> Registrar nueva iniciativa
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowAdminMenu(false);
                    setShowNewAuditModal(true);
                  }}
                  className="w-full px-2.5 py-1.5 rounded-lg text-left font-semibold text-slate-700 hover:bg-orange-50 hover:text-[#FF6500] flex items-center gap-2 cursor-pointer"
                >
                  <ShieldCheck className="w-3.5 h-3.5" /> Registrar auditoría de modelo
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowAdminMenu(false);
                    setActiveRoom("telemetry");
                  }}
                  className="w-full px-2.5 py-1.5 rounded-lg text-left font-semibold text-slate-700 hover:bg-orange-50 hover:text-[#FF6500] flex items-center gap-2 cursor-pointer"
                >
                  <Users className="w-3.5 h-3.5" /> Mapeo de usuarios a Ejecutivo
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowAdminMenu(false);
                    navigate("/admin-tools/portfolio");
                  }}
                  className="w-full px-2.5 py-1.5 rounded-lg text-left font-semibold text-slate-700 hover:bg-orange-50 hover:text-[#FF6500] flex items-center gap-2 cursor-pointer"
                >
                  <Layers className="w-3.5 h-3.5" /> Ir a Innovation Control Center
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={() => setShowAdminMenu(!showAdminMenu)}
              className={`w-full p-2 rounded-lg hover:bg-sidebar-accent flex items-center justify-between gap-2 transition cursor-pointer ${
                collapsed ? "justify-center" : ""
              }`}
              title="Admin y Configuración"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-7 h-7 rounded-lg bg-sidebar-accent text-[#FF6500] flex items-center justify-center shrink-0">
                  <Settings className="w-4 h-4" />
                </div>
                {!collapsed && (
                  <div className="text-left min-w-0">
                    <div className="text-xs font-bold text-white truncate">
                      Admin y Configuración
                    </div>
                    <div className="text-[10px] text-slate-400 truncate">
                      Acceso · {permissions?.role || "Admin"}
                    </div>
                  </div>
                )}
              </div>
            </button>
          </div>
        ) : null
      }
      mainClassName="bg-[#FAF8F5] text-[#173B59] select-none print:select-text"
    >
      {/* ─── Lienzo Principal ─── */}
      <div className="px-6 py-6 space-y-6 print:p-0">
          {/* =====================================================================
              VISTA 0: RESUMEN EJECUTIVO Y DECISIONES (REPORTE 2 HOJAS + FICHAS)
             ===================================================================== */}
          {activeRoom === "executive" && (
            <ExecutiveBriefTwoPager
              embedded
              cutoffDateFormatted={cutoffDateFormatted}
              executiveSummary={executiveSummary}
              initiatives={effectiveInitiatives}
              commitments={commitments}
              evidenceItems={evidenceItems}
              modelChecks={modelChecks}
              modelAudits={modelAudits}
              roleProposal={roleProposal}
              onSelectInitiativeDossier={(id) => setDossierInitiativeId(id)}
              onSelectEvidence={(ev) => setSelectedEvidenceModal(ev)}
            />
          )}

          {/* =====================================================================
              VISTA 1: PANORAMA DE IMPLEMENTACIÓN Y LÍNEA DE TIEMPO (DESARROLLO → ADOPCIÓN)
             ===================================================================== */}
          {activeRoom === "landscape" && (
            <div className="space-y-6">
              {/* 3. Implementation Landscape (Mapa Conectado de Iniciativas de Diseño Ejecutivo) */}
              <section className="bg-white rounded-2xl border border-stone-200 p-5 shadow-2xs space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-[10px] font-extrabold uppercase tracking-wider text-[#FF6500]">
                      PANORAMA DE IMPLEMENTACIÓN · DISEÑO EJECUTIVO
                    </div>
                    <h2 className="text-base font-extrabold text-[#173B59]">
                      Ecosistema de Iniciativas — Estado de Ciclo de Vida, Responsables y Bloqueos Activos
                    </h2>
                  </div>
                  <div className="flex items-center gap-3 text-[11px] text-slate-500">
                    <span className="flex items-center gap-1">
                      <span className="w-2.5 h-2.5 rounded-full bg-emerald-600" /> Adopción sostenida
                    </span>
                    <span className="flex items-center gap-1">
                      <span className="w-2.5 h-2.5 rounded-full bg-amber-500" /> En riesgo / Espera insumos
                    </span>
                    <span className="flex items-center gap-1">
                      <span className="w-2.5 h-2.5 rounded-full bg-rose-600" /> Detenido / Sin piloto
                    </span>
                    <span className="flex items-center gap-1">
                      <span className="w-2.5 h-2.5 rounded-full bg-sky-600" /> En definición
                    </span>
                  </div>
                </div>

                {/* Nodo Central + Red Espacial de Nodos de Iniciativa */}
                <div className="relative bg-[#FAF8F5] rounded-xl border border-stone-200/90 p-5">
                  {/* Cabecera de Conexión */}
                  <div className="flex items-center justify-center mb-4">
                    <div className="bg-[#173B59] text-white px-5 py-2.5 rounded-xl shadow-sm border-b-2 border-[#FF6500] flex items-center gap-3">
                      <div className="w-2.5 h-2.5 rounded-full bg-[#FF6500]" />
                      <div>
                        <div className="text-[9px] font-extrabold uppercase tracking-[0.2em] text-orange-300">
                          NÚCLEO OPERATIVO
                        </div>
                        <div className="text-xs font-black tracking-wide">
                          DISEÑO EJECUTIVO · IMPLEMENTACIÓN Y CALIDAD DIGITAL
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Nodos de Iniciativa (Compactos, Espaciales, Progresivos) */}
                  <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
                    {filteredInitiatives.map((init) => {
                      const isSelected = expandedInitiativeId === init.id;
                      const stg = STAGE_LABELS_ES[init.currentStage] || STAGE_LABELS_ES.discovery;
                      const blk = BLOCKER_LABELS_ES[init.primaryBlocker] || BLOCKER_LABELS_ES.unknown;
                      const railColor =
                        init.healthStatus === "sustained"
                          ? "#16A34A"
                          : init.healthStatus === "stalled"
                          ? "#DC2626"
                          : init.healthStatus === "at_risk"
                          ? "#D97706"
                          : "#0284C7";

                      return (
                        <div
                          key={init.id}
                          onClick={() => setExpandedInitiativeId(init.id)}
                          className={`rounded-xl bg-white border transition-all cursor-pointer relative overflow-hidden ${
                            isSelected
                              ? "border-[#FF6500] ring-2 ring-[#FF6500]/20 shadow-md"
                              : "border-stone-200/90 hover:border-stone-300 shadow-2xs"
                          }`}
                        >
                          {/* Riel lateral de estado */}
                          <div
                            className="absolute left-0 top-0 bottom-0 w-1.5"
                            style={{ backgroundColor: railColor }}
                          />

                          <div className="pl-4 pr-3.5 py-3.5 space-y-2.5">
                            {/* Fila 1: Código + Nombre + Semáforo explicable */}
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5">
                                  <span className="text-[10px] font-extrabold uppercase text-[#FF6500]">
                                    {init.code}
                                  </span>
                                  <span
                                    className="px-2 py-0.5 rounded text-[10px] font-bold"
                                    style={{ backgroundColor: stg.bg, color: stg.color }}
                                  >
                                    {stg.shortLabel}
                                  </span>
                                </div>
                                <h3 className="text-sm font-extrabold text-[#173B59] mt-0.5 leading-snug">
                                  {init.name}
                                </h3>
                              </div>

                              {/* Botón de Semáforo: Clic explica por qué */}
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setHealthWhyPopupId(healthWhyPopupId === init.id ? null : init.id);
                                }}
                                className="px-2 py-1 rounded-lg border border-stone-200 bg-stone-50 hover:bg-stone-100 flex items-center gap-1 text-[10px] font-bold shrink-0"
                                title="Clic para ver por qué tiene este estado de salud"
                              >
                                <span
                                  className="w-2 h-2 rounded-full"
                                  style={{ backgroundColor: railColor }}
                                />
                                <span>¿Por qué?</span>
                              </button>
                            </div>

                            {/* Explicación emergente del semáforo */}
                            {healthWhyPopupId === init.id && (
                              <div
                                onClick={(e) => e.stopPropagation()}
                                className="p-2.5 rounded-lg bg-[#173B59] text-white text-[11px] leading-relaxed space-y-1"
                              >
                                <div className="font-bold text-orange-300 flex items-center justify-between">
                                  <span>Diagnóstico: {init.healthLabel}</span>
                                  <button
                                    onClick={() => setHealthWhyPopupId(null)}
                                    className="text-slate-300 hover:text-white"
                                  >
                                    <X className="w-3 h-3" />
                                  </button>
                                </div>
                                <p>{init.healthExplanation}</p>
                              </div>
                            )}

                            {/* Fila 2: Días en fase + Bloqueo actual + Responsable */}
                            <div className="grid grid-cols-2 gap-2 pt-1 border-t border-stone-100 text-[11px]">
                              <div>
                                <span className="text-slate-400 block text-[10px]">Bloqueo actual</span>
                                <span className="font-bold truncate block" style={{ color: blk.color }}>
                                  {blk.label}
                                </span>
                              </div>
                              <div>
                                <span className="text-slate-400 block text-[10px]">Días en fase / ciclo</span>
                                <span className="font-bold text-[#173B59] block">
                                  {init.computed?.daysInCurrentPhase != null
                                    ? `${init.computed.daysInCurrentPhase}d en fase`
                                    : "En curso"}
                                  {init.computed?.elapsedSinceFirstHandoff != null
                                    ? ` · ${init.computed.elapsedSinceFirstHandoff}d ciclo`
                                    : ""}
                                </span>
                              </div>
                            </div>

                            <div className="flex items-center justify-between pt-1 text-[11px]">
                              <span className="text-slate-500 truncate">
                                Resp. Ejecutivo: <strong className="text-slate-800">{init.businessOwner}</strong>
                              </span>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setDossierInitiativeId(init.id);
                                }}
                                className="text-[#FF6500] hover:underline font-extrabold shrink-0 ml-2"
                              >
                                Abrir expediente →
                              </button>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* Primer Nivel de Expansión Contextual para la Iniciativa Seleccionada */}
                  {expandedInitiative && (
                    <div className="mt-4 bg-white rounded-xl border border-[#FDBA74] p-4 shadow-xs space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="px-2 py-0.5 rounded bg-[#FFF3EB] text-[#FF6500] text-[10px] font-extrabold uppercase">
                            INSPECCIÓN RÁPIDA · {expandedInitiative.code}
                          </span>
                          <h3 className="text-sm font-extrabold text-[#173B59]">
                            {expandedInitiative.name}
                          </h3>
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            onClick={() => setDossierInitiativeId(expandedInitiative.id)}
                            className="px-3 py-1.5 rounded-lg bg-[#173B59] hover:bg-slate-800 text-white text-xs font-bold transition"
                          >
                            Ver Expediente Completo y Evidencia
                          </button>
                        </div>
                      </div>

                      <p className="text-xs text-slate-700 leading-relaxed">
                        {expandedInitiative.healthExplanation}
                      </p>

                      {expandedInitiative.discrepancyAlerts?.map((d) => (
                        <div
                          key={d.id}
                          className="p-2.5 rounded-lg bg-amber-50 border border-amber-300 text-xs text-amber-950 flex items-start gap-2"
                        >
                          <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                          <div>
                            <span className="font-bold">{d.title}: </span>
                            <span>{d.description}</span>
                          </div>
                        </div>
                      ))}

                      <div className="grid grid-cols-2 md:grid-cols-5 gap-2.5 pt-1 text-xs">
                        <div className="p-2.5 rounded-lg bg-stone-50 border border-stone-200">
                          <div className="text-[10px] text-slate-400 font-bold uppercase">Desarrollo (Core)</div>
                          <div className="font-bold text-[#173B59] mt-0.5">
                            {expandedInitiative.developmentCompleteDate
                              ? `Concluido ${formatFechaEs(expandedInitiative.developmentCompleteDate)}`
                              : expandedInitiative.developmentStartLabel}
                          </div>
                        </div>
                        <div className="p-2.5 rounded-lg bg-stone-50 border border-stone-200">
                          <div className="text-[10px] text-slate-400 font-bold uppercase">
                            Tiempo transcurrido desde milestone
                          </div>
                          <div className="font-extrabold text-amber-800 mt-0.5">
                            {expandedInitiative.computed?.elapsedSinceFirstHandoff != null
                              ? `${expandedInitiative.computed.elapsedSinceFirstHandoff} días calendario`
                              : "En definición"}
                          </div>
                        </div>
                        <div className="p-2.5 rounded-lg bg-stone-50 border border-stone-200">
                          <div className="text-[10px] text-slate-400 font-bold uppercase">Días esperando insumos</div>
                          <div className="font-bold text-[#173B59] mt-0.5">
                            {expandedInitiative.computed?.waitingInfoDays || 0} días calendario
                          </div>
                        </div>
                        <div className="p-2.5 rounded-lg bg-stone-50 border border-stone-200">
                          <div className="text-[10px] text-slate-400 font-bold uppercase">Días esperando piloto</div>
                          <div className="font-bold text-rose-700 mt-0.5">
                            {expandedInitiative.computed?.waitingPilotDays || 0} días calendario
                          </div>
                        </div>
                        <div className="p-2.5 rounded-lg bg-[#FFF3EB] border border-[#FDBA74]">
                          <div className="text-[10px] text-[#FF6500] font-bold uppercase">Siguiente Acción</div>
                          <div className="font-bold text-[#173B59] mt-0.5 truncate" title={expandedInitiative.nextAction}>
                            {expandedInitiative.nextActionOwner}
                          </div>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              </section>

              {/* 4. Development → Adoption Timeline (Elemento Analítico Central) */}
              <section className="bg-white rounded-2xl border border-stone-200 p-5 shadow-2xs space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="text-[10px] font-extrabold uppercase tracking-wider text-[#FF6500]">
                      ELEMENTO ANALÍTICO CENTRAL · DESARROLLO → ADOPCIÓN
                    </div>
                    <h2 className="text-base font-extrabold text-[#173B59]">
                      Línea de Tiempo de Ciclo de Vida — Desarrollo Técnico vs Espera e Implementación
                    </h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                      El tiempo total transcurrido nunca se etiqueta como tiempo de desarrollo de Core. Cada segmento muestra qué área tenía la acción o dependencia y enlaza a su evidencia verificada.
                    </p>
                  </div>

                  {/* Leyenda de Zonas de Responsabilidad / Dependencia */}
                  <div className="flex flex-wrap items-center gap-2 text-[11px]">
                    {Object.values(OWNERSHIP_LABELS_ES).map((z) => (
                      <span
                        key={z.label}
                        className="px-2 py-0.5 rounded border font-bold"
                        style={{ backgroundColor: z.bg, color: z.color, borderColor: z.border }}
                      >
                        {z.label}
                      </span>
                    ))}
                  </div>
                </div>

                {/* Carriles Horizontales por Iniciativa */}
                <div className="space-y-4">
                  {filteredInitiatives.map((init) => {
                    const segments = init.timelineSegments || [];
                    const totalWeight = segments.reduce((acc, s) => acc + Math.max(s.days || 18, 10), 0) || 1;

                    return (
                      <div
                        key={init.id}
                        className={`rounded-xl border p-4 transition ${
                          expandedInitiativeId === init.id
                            ? "border-[#FF6500] bg-orange-50/15"
                            : "border-stone-200 bg-[#FAF8F5]/60"
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
                          <div className="flex items-center gap-2">
                            <span className="text-xs font-extrabold text-[#FF6500]">{init.code}</span>
                            <button
                              onClick={() => setDossierInitiativeId(init.id)}
                              className="text-sm font-extrabold text-[#173B59] hover:text-[#FF6500] transition"
                            >
                              {init.name}
                            </button>
                            <span className="text-[11px] text-slate-500">
                              · Inicio desarrollo: <strong>{init.developmentStartLabel}</strong>
                            </span>
                          </div>

                          <div className="flex flex-wrap items-center gap-2 text-[11px]">
                            {init.developmentCompleteDate && (
                              <span className="px-2 py-0.5 rounded bg-blue-50 text-blue-900 font-bold border border-blue-200">
                                Desarrollo concluido: {formatFechaEs(init.developmentCompleteDate)}
                              </span>
                            )}
                            {init.id === "INIT-ADDIN" && (
                              <span className="px-2.5 py-0.5 rounded bg-rose-50 text-rose-800 font-extrabold border border-rose-200">
                                224 días transcurridos (30 ene → 11 sep) en espera de piloto/insumos (NO desarrollo)
                              </span>
                            )}
                            {init.id === "INIT-QAQC" && (
                              <span className="px-2.5 py-0.5 rounded bg-amber-50 text-amber-900 font-extrabold border border-amber-200">
                                336 días en ciclo al corte 06 nov (283d en espera de insumos/alineación)
                              </span>
                            )}
                            {init.id === "INIT-TEMPLATE" && (
                              <span className="px-2.5 py-0.5 rounded bg-purple-50 text-purple-900 font-extrabold border border-purple-200">
                                63 días desde disponibilidad (21 ago) hasta capacitación (23 oct)
                              </span>
                            )}
                          </div>
                        </div>

                        {/* Barra de Segmentos Proporcionales */}
                        <div className="w-full h-11 rounded-xl overflow-hidden flex border border-stone-300 bg-white shadow-2xs">
                          {segments.map((seg) => {
                            const weight = Math.max(seg.days || 18, 10);
                            const widthPct = Math.max(10, Math.round((weight / totalWeight) * 100));
                            const zone = OWNERSHIP_LABELS_ES[seg.ownerZone] || OWNERSHIP_LABELS_ES.unknown;
                            const stg = STAGE_LABELS_ES[seg.stage] || STAGE_LABELS_ES.discovery;
                            const ev = evidenceItems.find((e) => e.id === seg.evidenceId);

                            return (
                              <button
                                key={seg.id}
                                type="button"
                                onClick={() => {
                                  if (ev) setSelectedEvidenceModal(ev);
                                  else setDossierInitiativeId(init.id);
                                }}
                                style={{
                                  width: `${widthPct}%`,
                                  backgroundColor: zone.bg,
                                  borderRight: `2px solid ${zone.border}`
                                }}
                                className="h-full px-2.5 text-left flex flex-col justify-center overflow-hidden hover:brightness-95 transition"
                                title={`${stg.label} (${zone.label}): ${seg.label} — Clic para ver evidencia`}
                              >
                                <div className="flex items-center justify-between gap-1">
                                  <span
                                    className="text-[10px] font-extrabold truncate"
                                    style={{ color: zone.color }}
                                  >
                                    {stg.shortLabel}
                                  </span>
                                  <span className="text-[9px] font-bold text-slate-600 shrink-0">
                                    {seg.days != null ? `${seg.days}d` : "Hito"}
                                  </span>
                                </div>
                                <div className="text-[10px] text-slate-700 truncate font-medium">
                                  {zone.label}: {seg.label}
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            </div>
          )}

          {/* =====================================================================
              VISTA 2: DIAGNÓSTICO TRANSVERSAL ("¿POR QUÉ NO SE HA ADOPTADO?"), EMBUDOS Y CAUSAS
             ===================================================================== */}
          {isAdmin && activeRoom === "matrix" && (
            <div className="space-y-6">
              {/* Matriz Ejecutiva de 5 Segundos: ¿Por qué no se ha adoptado? */}
              <section className="bg-white rounded-2xl border border-stone-200 p-5 shadow-2xs space-y-4">
                <div>
                  <div className="text-[10px] font-extrabold uppercase tracking-wider text-[#FF6500]">
                    DIAGNÓSTICO TRANSVERSAL DE 5 SEGUNDOS
                  </div>
                  <h2 className="text-base font-extrabold text-[#173B59]">
                    ¿Dónde se interrumpe exactamente la implementación de cada iniciativa?
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Permite distinguir de inmediato una herramienta técnicamente lista de una iniciativa detenida por falta de insumos, proyecto piloto, capacitación o auditoría.
                  </p>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-[#173B59] text-white text-[10px] font-extrabold uppercase tracking-wider">
                        <th className="py-3 px-3 rounded-tl-lg">Iniciativa</th>
                        <th className="py-3 px-2.5">Disponibilidad técnica</th>
                        <th className="py-3 px-2.5">Información requerida</th>
                        <th className="py-3 px-2.5">Responsable</th>
                        <th className="py-3 px-2.5">Proyecto piloto</th>
                        <th className="py-3 px-2.5">Capacitación</th>
                        <th className="py-3 px-2.5">Instalación</th>
                        <th className="py-3 px-2.5">Primer uso</th>
                        <th className="py-3 px-2.5">Uso recurrente</th>
                        <th className="py-3 px-2.5">Adopción sostenida</th>
                        <th className="py-3 px-2.5">Auditoría</th>
                        <th className="py-3 px-3 rounded-tr-lg">Bloqueo actual</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-stone-200">
                      {filteredInitiatives.map((init) => {
                        const dm = init.diagnosticMatrix;
                        const blk = BLOCKER_LABELS_ES[init.primaryBlocker] || BLOCKER_LABELS_ES.unknown;
                        const renderCell = (cell?: { status: string; label: string }) => {
                          if (!cell) return <span className="text-slate-400">Sin determinar</span>;
                          const badgeStyle =
                            cell.status === "ok"
                              ? "bg-emerald-50 text-emerald-800 border-emerald-200"
                              : cell.status === "warning"
                              ? "bg-amber-50 text-amber-900 border-amber-200"
                              : cell.status === "blocked"
                              ? "bg-rose-50 text-rose-800 border-rose-200"
                              : "bg-stone-100 text-slate-600 border-stone-200";
                          const dotStyle =
                            cell.status === "ok"
                              ? "bg-emerald-600"
                              : cell.status === "warning"
                              ? "bg-amber-500"
                              : cell.status === "blocked"
                              ? "bg-rose-600"
                              : "bg-slate-400";
                          return (
                            <div
                              className={`p-2 rounded-lg border text-[11px] leading-snug ${badgeStyle}`}
                              title={cell.label}
                            >
                              <div className="flex items-center gap-1.5 font-bold">
                                <span className={`w-2 h-2 rounded-full shrink-0 ${dotStyle}`} />
                                <span className="line-clamp-2">{cell.label}</span>
                              </div>
                            </div>
                          );
                        };

                        return (
                          <tr
                            key={init.id}
                            onClick={() => setDossierInitiativeId(init.id)}
                            className="hover:bg-orange-50/30 cursor-pointer transition"
                          >
                            <td className="py-3 px-3 font-extrabold text-[#173B59] whitespace-nowrap">
                              <div>{init.shortName}</div>
                              <div className="text-[10px] font-normal text-slate-500">{init.code}</div>
                            </td>
                            <td className="py-2.5 px-2">{renderCell(dm.technicalReadiness)}</td>
                            <td className="py-2.5 px-2">{renderCell(dm.requiredInputAvailable)}</td>
                            <td className="py-2.5 px-2">{renderCell(dm.businessOwnerAssigned)}</td>
                            <td className="py-2.5 px-2">{renderCell(dm.pilotProjectAssigned)}</td>
                            <td className="py-2.5 px-2">{renderCell(dm.usersTrained)}</td>
                            <td className="py-2.5 px-2">{renderCell(dm.toolInstalled)}</td>
                            <td className="py-2.5 px-2">{renderCell(dm.firstUse)}</td>
                            <td className="py-2.5 px-2">{renderCell(dm.repeatUse)}</td>
                            <td className="py-2.5 px-2">{renderCell(dm.sustainedUse)}</td>
                            <td className="py-2.5 px-2">{renderCell(dm.auditActive)}</td>
                            <td className="py-2.5 px-3 font-bold" style={{ color: blk.color }}>
                              {blk.label}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </section>

              {/* Criterio Configurable de Adopción Sostenida + Embudos de Adopción */}
              <section className="bg-white rounded-2xl border border-stone-200 p-5 shadow-2xs space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3 bg-[#FAF8F5] p-3.5 rounded-xl border border-stone-200">
                  <div>
                    <div className="text-[10px] font-extrabold uppercase tracking-wider text-[#FF6500]">
                      DEFINICIÓN EXPLÍCITA Y CONFIGURABLE DE ADOPCIÓN SOSTENIDA
                    </div>
                    <p className="text-xs font-bold text-[#173B59] mt-0.5">
                      {sustainedCriteria?.label ||
                        "Uso recurrente verificado durante 3 o más semanas consecutivas en al menos 2 proyectos activos sin intervención directa de Core Innovation."}
                    </p>
                  </div>
                  <span className="px-2.5 py-1 rounded bg-white border border-stone-200 text-[11px] font-bold text-slate-700">
                    Sin score opaco · Dimensiones visibles por separado
                  </span>
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  {filteredInitiatives.map((init) => (
                    <div key={init.id} className="p-4 rounded-xl border border-stone-200 bg-stone-50/50 space-y-3">
                      <div className="flex items-center justify-between">
                        <h3 className="text-sm font-extrabold text-[#173B59]">{init.name}</h3>
                        <button
                          onClick={() => setDossierInitiativeId(init.id)}
                          className="text-xs font-bold text-[#FF6500] hover:underline"
                        >
                          Ver detalle →
                        </button>
                      </div>

                      <div className="text-[11px] font-bold text-slate-500 uppercase">
                        Embudo de Usuarios: Elegibles → Asignados → Capacitados → Instalados → Primer uso → Uso recurrente → Adopción sostenida
                      </div>
                      <div className="grid grid-cols-7 gap-1.5 text-center">
                        {[
                          { k: "Elegibles", v: init.funnelUsers.eligible },
                          { k: "Asignados", v: init.funnelUsers.assigned },
                          { k: "Capacitados", v: init.funnelUsers.trained },
                          { k: "Habilitados", v: init.funnelUsers.installed },
                          { k: "Primer uso", v: init.funnelUsers.firstUse },
                          { k: "Recurrente", v: init.funnelUsers.repeatUse },
                          { k: "Sostenida", v: init.funnelUsers.sustainedUse }
                        ].map((st, idx) => (
                          <div key={idx} className="bg-white p-2 rounded-lg border border-stone-200">
                            <div className="text-[9px] font-bold text-slate-400 truncate">{st.k}</div>
                            <div className="text-xs font-extrabold text-[#173B59] mt-1">
                              {st.v === null || st.v === undefined ? "Sin evid." : st.v}
                            </div>
                          </div>
                        ))}
                      </div>

                      <div className="text-[11px] font-bold text-slate-500 uppercase pt-1">
                        Embudo de Proyectos: Elegibles → Pilotos asignados → Primer uso → Uso recurrente → Adopción sostenida
                      </div>
                      <div className="grid grid-cols-5 gap-1.5 text-center">
                        {[
                          { k: "Elegibles", v: init.funnelProjects.eligible },
                          { k: "Pilotos asig.", v: init.funnelProjects.assignedPilots },
                          { k: "Primer uso", v: init.funnelProjects.firstUse },
                          { k: "Recurrente", v: init.funnelProjects.repeatUse },
                          { k: "Sostenida", v: init.funnelProjects.sustainedUse }
                        ].map((st, idx) => (
                          <div key={idx} className="bg-white p-2 rounded-lg border border-stone-200">
                            <div className="text-[9px] font-bold text-slate-400 truncate">{st.k}</div>
                            <div className="text-xs font-extrabold text-[#173B59] mt-1">
                              {st.v === null || st.v === undefined ? "Sin evid." : st.v}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            </div>
          )}

          {/* =====================================================================
              VISTA 3: TELEMETRÍA REAL FILTRADA Y SALUD DEL MODELO
             ===================================================================== */}
          {isAdmin && activeRoom === "telemetry" && (
            <div className="space-y-6">
              {/* Aviso de Integridad de Telemetría (Global vs Diseño Ejecutivo) */}
              <div className="bg-[#FFF3EB] border border-[#FDBA74] rounded-xl p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
                <div className="space-y-1 max-w-4xl">
                  <div className="font-extrabold text-[#FF6500] uppercase tracking-wider text-[10px]">
                    REGLA DE INTEGRIDAD DE TELEMETRÍA · DISEÑO EJECUTIVO VS GLOBAL HERMOSILLO
                  </div>
                  <p className="text-[#173B59] font-medium">
                    {liveTelemetry?.globalContext?.warning ||
                      "Las métricas globales históricas (~69 registros en Hub / ~52 usuarios diarios y ~16 usuarios de Add-in) corresponden al contexto global de Hermosillo y NO se presentan como adopción de Diseño Ejecutivo a menos que los usuarios estén explícitamente mapeados al departamento."}
                  </p>
                </div>
                <div className="bg-white px-3.5 py-2 rounded-lg border border-orange-200 text-right">
                  <div className="text-[10px] font-bold text-slate-400 uppercase">
                    Usuarios Mapeados a Diseño Ejecutivo
                  </div>
                  <div className="text-base font-extrabold text-[#173B59]">
                    {liveTelemetry?.mappedExecutiveUsersCount ?? 0} confirmados
                  </div>
                </div>
              </div>

              {/* KPIs Específicos por Herramienta (Add-in, QA/QC, Template 2.0, EXDIS) */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                {/* 1. ADD-IN REVIT */}
                <div className="bg-white rounded-2xl border border-stone-200 p-5 space-y-3">
                  <div className="flex items-center justify-between">
                    <div>
                      <span className="text-[10px] font-extrabold uppercase text-[#FF6500]">
                        TELEMETRÍA Y EVIDENCIA · ADD-IN REVIT
                      </span>
                      <h3 className="text-sm font-extrabold text-[#173B59]">
                        Add-in Revit / Tilt-Up & Precast (V1.0.0 · 17 herramientas)
                      </h3>
                    </div>
                    <span className="px-2.5 py-1 rounded bg-rose-50 text-rose-700 text-[11px] font-bold">
                      En espera de 3 proyectos piloto
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-2.5 text-xs">
                    <div className="p-2.5 rounded-lg bg-stone-50 border border-stone-200">
                      <div className="text-[10px] text-slate-400 font-bold">Usuarios únicos Ejecutivo ({activityWindowDays}d)</div>
                      <div className="font-extrabold text-[#173B59] mt-0.5">
                        {liveTelemetry?.activeExecutiveAddinUsersCount != null
                          ? `${liveTelemetry.activeExecutiveAddinUsersCount} usuarios verificados`
                          : "Sin evidencia / requiere mapeo nominal"}
                      </div>
                    </div>
                    <div className="p-2.5 rounded-lg bg-stone-50 border border-stone-200">
                      <div className="text-[10px] text-slate-400 font-bold">Caso de prueba V1.0 (30 ene 2026)</div>
                      <div className="font-extrabold text-[#173B59] mt-0.5">
                        372 vistas y 31 planos en 29 min
                      </div>
                    </div>
                    <div className="p-2.5 rounded-lg bg-stone-50 border border-stone-200">
                      <div className="text-[10px] text-slate-400 font-bold">Validación real (10 jul 2026)</div>
                      <div className="font-bold text-slate-800 mt-0.5">
                        PROMO SampleClient 02 (80 paneles, 10 planos, ~4 h) y PPA6 (vistas)
                      </div>
                    </div>
                    <div className="p-2.5 rounded-lg bg-stone-50 border border-stone-200">
                      <div className="text-[10px] text-slate-400 font-bold">Último uso documentado en Ejecutivo</div>
                      <div className="font-bold text-slate-800 mt-0.5">
                        10 jul 2026 (Validación) · Taller: 31 jul 2026
                      </div>
                    </div>
                  </div>
                </div>

                {/* 2. QA/QC CHECKLIST */}
                <div className="bg-white rounded-2xl border border-stone-200 p-5 space-y-3">
                  <div className="flex items-center justify-between">
                    <div>
                      <span className="text-[10px] font-extrabold uppercase text-[#FF6500]">
                        CONEXIÓN EN VIVO FIRESTORE (`qa_qc_reviews`)
                      </span>
                      <h3 className="text-sm font-extrabold text-[#173B59]">
                        QA/QC Checklist en Core Innovation Hub
                      </h3>
                    </div>
                    <span className="px-2.5 py-1 rounded bg-amber-50 text-amber-800 text-[11px] font-bold">
                      336 días en ciclo al corte
                    </span>
                  </div>
                  <div className="grid grid-cols-2 md:grid-cols-3 gap-2.5 text-xs">
                    <div className="p-2.5 rounded-lg bg-stone-50 border border-stone-200">
                      <div className="text-[10px] text-slate-400 font-bold">Proyectos con al menos 1 revisión</div>
                      <div className="font-extrabold text-[#173B59] mt-0.5">
                        {liveTelemetry?.qaQcRealTelemetry?.projectsWithAtLeastOneReview ?? 0} proyectos en Hub
                      </div>
                    </div>
                    <div className="p-2.5 rounded-lg bg-stone-50 border border-stone-200">
                      <div className="text-[10px] text-slate-400 font-bold">Revisiones creadas / cerradas</div>
                      <div className="font-extrabold text-[#173B59] mt-0.5">
                        {liveTelemetry?.qaQcRealTelemetry?.reviewsCreated ?? 0} creadas ·{" "}
                        {liveTelemetry?.qaQcRealTelemetry?.reviewsClosed ?? 0} cerradas
                      </div>
                    </div>
                    <div className="p-2.5 rounded-lg bg-stone-50 border border-stone-200">
                      <div className="text-[10px] text-slate-400 font-bold">Revisiones abiertas &gt;14 días</div>
                      <div className="font-extrabold text-rose-700 mt-0.5">
                        {liveTelemetry?.qaQcRealTelemetry?.overdueReviews ?? 0} vencidas
                      </div>
                    </div>
                  </div>
                  <div className="text-[11px] text-slate-600 bg-stone-50 p-2.5 rounded-lg border border-stone-200">
                    <strong>Proyecto objetivo inmediato:</strong> SampleClient (solicitado el 28 ago 2026; curso introductorio el 04 sep con Mónica Ponce; en espera de alineación con Template RVT 2.0 y avances por disciplina al 26 oct).
                  </div>
                </div>

                {/* 3. TEMPLATE RVT 2.0 */}
                <div className="bg-white rounded-2xl border border-stone-200 p-5 space-y-3">
                  <div className="flex items-center justify-between">
                    <div>
                      <span className="text-[10px] font-extrabold uppercase text-[#FF6500]">
                        ESTANDARIZACIÓN BIM · TEMPLATE RVT 2.0
                      </span>
                      <h3 className="text-sm font-extrabold text-[#173B59]">
                        HMO_Template_MTY_2026_V2.0.3.rte
                      </h3>
                    </div>
                    <span className="px-2.5 py-1 rounded bg-purple-50 text-purple-900 text-[11px] font-bold">
                      Capacitación: 23 oct 2026
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-2.5 text-xs">
                    <div className="p-2.5 rounded-lg bg-stone-50 border border-stone-200">
                      <div className="text-[10px] text-slate-400 font-bold">Fecha de disponibilidad vs capacitación</div>
                      <div className="font-bold text-[#173B59] mt-0.5">
                        Disponible: 21 ago 2026 · Capacitación: 23 oct 2026 (63 días)
                      </div>
                    </div>
                    <div className="p-2.5 rounded-lg bg-stone-50 border border-stone-200">
                      <div className="text-[10px] text-slate-400 font-bold">Proyectos verificados en V2.0.3</div>
                      <div className="font-bold text-slate-700 mt-0.5">
                        Sin evidencia / datos no conectados (requiere auditoría BIM)
                      </div>
                    </div>
                    <div className="p-2.5 rounded-lg bg-stone-50 border border-stone-200 col-span-2">
                      <div className="text-[10px] text-slate-400 font-bold">Decisiones de estándar pendientes</div>
                      <div className="font-bold text-amber-900 mt-0.5">
                        1) Recomendación de Georreferenciación (Elisa y Caín · compromiso reprogramado a 06 nov 2026) · 2) Alineación de puntos con QA/QC Checklist.
                      </div>
                    </div>
                  </div>
                </div>

                {/* 4. EXDIS / EXAMEN DE NUEVO INGRESO */}
                <div className="bg-white rounded-2xl border border-stone-200 p-5 space-y-3">
                  <div className="flex items-center justify-between">
                    <div>
                      <span className="text-[10px] font-extrabold uppercase text-[#FF6500]">
                        CONEXIÓN EN VIVO FIRESTORE (`exdis_evaluaciones`)
                      </span>
                      <h3 className="text-sm font-extrabold text-[#173B59]">
                        Examen de Nuevo Ingreso / EXDIS
                      </h3>
                    </div>
                    <span className="px-2.5 py-1 rounded bg-blue-50 text-blue-900 text-[11px] font-bold">
                      Entregado: 20 oct 2026
                    </span>
                  </div>
                  <div className="grid grid-cols-3 gap-2.5 text-xs">
                    <div className="p-2.5 rounded-lg bg-stone-50 border border-stone-200">
                      <div className="text-[10px] text-slate-400 font-bold">Programados Ejecutivo</div>
                      <div className="font-extrabold text-[#173B59] mt-0.5">
                        3 participantes (26–28 nov)
                      </div>
                      <div className="text-[10px] text-slate-500">Ana Karina, Fabiola, Octavio</div>
                    </div>
                    <div className="p-2.5 rounded-lg bg-stone-50 border border-stone-200">
                      <div className="text-[10px] text-slate-400 font-bold">Evaluaciones en Firestore</div>
                      <div className="font-extrabold text-[#173B59] mt-0.5">
                        {liveTelemetry?.exdisRealTelemetry?.totalRecordsInFirestore ?? 0} registros
                      </div>
                    </div>
                    <div className="p-2.5 rounded-lg bg-stone-50 border border-stone-200">
                      <div className="text-[10px] text-slate-400 font-bold">Responsable Ejecutivo</div>
                      <div className="font-extrabold text-[#173B59] mt-0.5">Caín (asignado 26 oct)</div>
                    </div>
                  </div>
                </div>
              </div>

              {/* Monitor de Salud del Modelo (Configurable BIM Audit Matrix) */}
              <section className="bg-white rounded-2xl border border-stone-200 p-5 shadow-2xs space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-[10px] font-extrabold uppercase tracking-wider text-[#FF6500]">
                      MONITOR DE SALUD DEL MODELO · ESTÁNDARES BIM CONFIGURABLES
                    </div>
                    <h2 className="text-base font-extrabold text-[#173B59]">
                      Matriz de Cumplimiento de Estándares por Proyecto y Estado de Definición
                    </h2>
                  </div>
                  <button
                    onClick={() => setShowNewAuditModal(true)}
                    className="px-3 py-1.5 rounded-lg bg-[#173B59] text-white text-xs font-bold flex items-center gap-1.5"
                  >
                    <Plus className="w-3.5 h-3.5" /> Registrar Auditoría de Proyecto
                  </button>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-stone-100 border-b border-stone-200 text-[10px] font-extrabold uppercase text-slate-600">
                        <th className="py-2.5 px-3">Proyecto / Caso</th>
                        <th className="py-2.5 px-3">Fecha</th>
                        <th className="py-2.5 px-3">Template Detectado</th>
                        {modelChecks.map((chk) => (
                          <th key={chk.id} className="py-2.5 px-2.5" title={chk.description}>
                            <div>{chk.code}</div>
                            <div className="text-[9px] font-normal text-slate-500 truncate max-w-[110px]">
                              {chk.name}
                            </div>
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-stone-200">
                      {modelAudits.map((aud) => (
                        <tr key={aud.id} className="hover:bg-stone-50">
                          <td className="py-3 px-3 font-extrabold text-[#173B59]">
                            <div>{aud.projectName}</div>
                            <div className="text-[10px] font-normal text-slate-500">{aud.discipline}</div>
                          </td>
                          <td className="py-3 px-3 whitespace-nowrap">{formatFechaEs(aud.auditDate)}</td>
                          <td className="py-3 px-3 font-semibold">{aud.templateVersionDetected}</td>
                          {modelChecks.map((chk) => {
                            const val = aud.checksSummary?.[chk.id] || "sin_auditar";
                            const badge =
                              val === "verificado"
                                ? { lbl: "Verificado", cls: "bg-emerald-50 text-emerald-800 border-emerald-200" }
                                : val === "verificado_parcial"
                                ? { lbl: "Parcial", cls: "bg-teal-50 text-teal-800 border-teal-200" }
                                : val === "bloqueado_alineacion"
                                ? { lbl: "Por alinear", cls: "bg-rose-50 text-rose-800 border-rose-200" }
                                : val === "estandar_pendiente"
                                ? { lbl: "Estándar pend.", cls: "bg-amber-50 text-amber-900 border-amber-200" }
                                : val === "en_revision"
                                ? { lbl: "En revisión", cls: "bg-blue-50 text-blue-800 border-blue-200" }
                                : { lbl: "Sin auditar", cls: "bg-stone-100 text-slate-500 border-stone-200" };
                            return (
                              <td key={chk.id} className="py-2.5 px-2.5">
                                <span className={`px-2 py-0.5 rounded border text-[10px] font-bold ${badge.cls}`}>
                                  {badge.lbl}
                                </span>
                              </td>
                            );
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>

              {/* Tabla Admin de Mapeo Seguro de Usuarios a Diseño Ejecutivo */}
              <section className="bg-white rounded-2xl border border-stone-200 p-5 shadow-2xs space-y-3">
                <div>
                  <div className="text-[10px] font-extrabold uppercase tracking-wider text-[#FF6500]">
                    MAPEO SEGURO DE USUARIOS A DISEÑO EJECUTIVO (SIN ADIVINAR DEPARTAMENTOS)
                  </div>
                  <h3 className="text-sm font-extrabold text-[#173B59]">
                    Confirmación Nominal de Pertenencia a Diseño Ejecutivo y Capacitación
                  </h3>
                  <p className="text-xs text-slate-500">
                    Filtra exclusivamente roles operativos de Diseño Ejecutivo (<strong>Jefe de Diseño</strong>, <strong>Coordinador</strong> y <strong>Modelador</strong>), excluyendo actividad de Precon, Admin, VDC, Lean y Obra.
                  </p>
                </div>

                <div className="max-h-64 overflow-y-auto border border-stone-200 rounded-xl">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead className="bg-stone-100 sticky top-0">
                      <tr className="text-[10px] font-extrabold uppercase text-slate-600 border-b border-stone-200">
                        <th className="py-2 px-3">Usuario (Correo)</th>
                        <th className="py-2 px-3">Rol en Hub</th>
                        <th className="py-2 px-3">Pertenece a Diseño Ejecutivo</th>
                        <th className="py-2 px-3">Capacitado Add-in</th>
                        <th className="py-2 px-3">Capacitado QA/QC</th>
                        <th className="py-2 px-3">Capacitado Template 2.0</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-stone-200">
                      {(liveTelemetry?.userDirectory || [])
                        .filter((u: any) => {
                          const norm = String(u?.role || "")
                            .trim()
                            .toLowerCase()
                            .normalize("NFD")
                            .replace(/[\u0300-\u036f]/g, "");
                          return norm === "jefe de diseno" || norm === "coordinador" || norm === "modelador";
                        })
                        .slice(0, 60)
                        .map((u: any) => (
                        <tr key={u.email} className="hover:bg-stone-50">
                          <td className="py-2 px-3 font-semibold text-[#173B59]">{u.email}</td>
                          <td className="py-2 px-3">{u.role}</td>
                          <td className="py-2 px-3">
                            <input
                              type="checkbox"
                              checked={Boolean(u.isConfirmedExecutive)}
                              onChange={async (e) => {
                                await updateUserMappingApi({
                                  email: u.email,
                                  isExecutiveDesign: e.target.checked,
                                  trainedAddin: u.trainedAddin,
                                  trainedQaQc: u.trainedQaQc,
                                  trainedTemplate2: u.trainedTemplate2,
                                  addinInstalledVerified: u.addinInstalledVerified
                                });
                                await loadBootstrap();
                              }}
                              className="w-4 h-4 accent-[#FF6500]"
                            />
                          </td>
                          <td className="py-2 px-3">
                            <input
                              type="checkbox"
                              checked={Boolean(u.trainedAddin)}
                              onChange={async (e) => {
                                await updateUserMappingApi({
                                  email: u.email,
                                  isExecutiveDesign: u.isConfirmedExecutive,
                                  trainedAddin: e.target.checked,
                                  trainedQaQc: u.trainedQaQc,
                                  trainedTemplate2: u.trainedTemplate2,
                                  addinInstalledVerified: u.addinInstalledVerified
                                });
                                await loadBootstrap();
                              }}
                              className="w-4 h-4 accent-[#FF6500]"
                            />
                          </td>
                          <td className="py-2 px-3">
                            <input
                              type="checkbox"
                              checked={Boolean(u.trainedQaQc)}
                              onChange={async (e) => {
                                await updateUserMappingApi({
                                  email: u.email,
                                  isExecutiveDesign: u.isConfirmedExecutive,
                                  trainedAddin: u.trainedAddin,
                                  trainedQaQc: e.target.checked,
                                  trainedTemplate2: u.trainedTemplate2,
                                  addinInstalledVerified: u.addinInstalledVerified
                                });
                                await loadBootstrap();
                              }}
                              className="w-4 h-4 accent-[#FF6500]"
                            />
                          </td>
                          <td className="py-2 px-3">
                            <input
                              type="checkbox"
                              checked={Boolean(u.trainedTemplate2)}
                              onChange={async (e) => {
                                await updateUserMappingApi({
                                  email: u.email,
                                  isExecutiveDesign: u.isConfirmedExecutive,
                                  trainedAddin: u.trainedAddin,
                                  trainedQaQc: u.trainedQaQc,
                                  trainedTemplate2: e.target.checked,
                                  addinInstalledVerified: u.addinInstalledVerified
                                });
                                await loadBootstrap();
                              }}
                              className="w-4 h-4 accent-[#FF6500]"
                            />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            </div>
          )}

          {/* =====================================================================
              VISTA 4: SEGUIMIENTO DE COMPROMISOS E INTELIGENCIA DE EVIDENCIA
             ===================================================================== */}
          {isAdmin && activeRoom === "commitments" && (
            <div className="space-y-6">
              {/* Seguimiento de Compromisos */}
              <section className="bg-white rounded-2xl border border-stone-200 p-5 shadow-2xs space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-[10px] font-extrabold uppercase tracking-wider text-[#FF6500]">
                      SEGUIMIENTO DE COMPROMISOS (COMMITMENT TRACKER)
                    </div>
                    <h2 className="text-base font-extrabold text-[#173B59]">
                      Trazabilidad de Fechas Originales, Reprogramaciones y Días de Atraso
                    </h2>
                  </div>
                  <div className="text-xs font-bold text-rose-700 bg-rose-50 px-3 py-1 rounded-lg border border-rose-200">
                    {overdueCommitments.length} compromisos vencidos · {openCommitments.length} abiertos en total
                  </div>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-stone-100 border-b border-stone-200 text-[10px] font-extrabold uppercase text-slate-600">
                        <th className="py-3 px-3">Iniciativa Bloqueada</th>
                        <th className="py-3 px-3">Responsable</th>
                        <th className="py-3 px-3">Compromiso Acordado</th>
                        <th className="py-3 px-3">Fecha Original</th>
                        <th className="py-3 px-3">Fecha Revisada</th>
                        <th className="py-3 px-3">Fecha Completada</th>
                        <th className="py-3 px-3">Estado / Atraso</th>
                        <th className="py-3 px-3">Motivo Documentado</th>
                        <th className="py-3 px-3">Evidencia</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-stone-200">
                      {commitments.map((c) => {
                        const ev = evidenceItems.find((e) => e.id === c.evidenceId);
                        return (
                          <tr key={c.id} className="hover:bg-stone-50">
                            <td className="py-3 px-3 font-extrabold text-[#173B59]">{c.initiativeName}</td>
                            <td className="py-3 px-3 font-semibold">{c.owner}</td>
                            <td className="py-3 px-3 max-w-xs">{c.commitment}</td>
                            <td className="py-3 px-3 whitespace-nowrap">{formatFechaEs(c.originalDueDate)}</td>
                            <td className="py-3 px-3 whitespace-nowrap">
                              {c.revisedDueDate ? formatFechaEs(c.revisedDueDate) : "—"}
                            </td>
                            <td className="py-3 px-3 whitespace-nowrap">
                              {c.completedDate ? formatFechaEs(c.completedDate) : "Pendiente"}
                            </td>
                            <td className="py-3 px-3 whitespace-nowrap">
                              {c.completedDate ? (
                                <span className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-800 font-bold">
                                  Cerrado (+{c.slipDays || 0}d desfase)
                                </span>
                              ) : (c.daysOverdue || 0) > 0 ? (
                                <span className="px-2 py-0.5 rounded bg-rose-50 text-rose-700 font-extrabold">
                                  Vencido (+{c.daysOverdue} días)
                                </span>
                              ) : c.status === "due_today" ? (
                                <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-900 font-extrabold">
                                  Vence hoy ({cutoffDateFormatted})
                                </span>
                              ) : (
                                <span className="px-2 py-0.5 rounded bg-blue-50 text-blue-800 font-bold">
                                  Reprogramado
                                </span>
                              )}
                            </td>
                            <td className="py-3 px-3 text-slate-600 max-w-xs">{c.reasonForChange}</td>
                            <td className="py-3 px-3">
                              {ev ? (
                                <button
                                  onClick={() => setSelectedEvidenceModal(ev)}
                                  className="px-2 py-1 rounded bg-stone-100 hover:bg-orange-50 text-[#173B59] hover:text-[#FF6500] font-bold text-[11px]"
                                >
                                  {ev.id}
                                </button>
                              ) : (
                                "—"
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </section>

              {/* Inteligencia de Evidencia */}
              <section className="bg-white rounded-2xl border border-stone-200 p-5 shadow-2xs space-y-4">
                <div>
                  <div className="text-[10px] font-extrabold uppercase tracking-wider text-[#FF6500]">
                    INTELIGENCIA DE EVIDENCIA · EXTRACTOS APROBADOS Y METADATOS
                  </div>
                  <h2 className="text-base font-extrabold text-[#173B59]">
                    Registro Auditable de Correos (Gmail IDs), Minutas y Observaciones ({filteredEvidence.length})
                  </h2>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                  {filteredEvidence.map((ev) => {
                    const conf = CONFIDENCE_LABELS_ES[ev.confidence] || CONFIDENCE_LABELS_ES.verified_email_document;
                    const init = initiatives.find((i) => i.id === ev.initiativeId);
                    return (
                      <div
                        key={ev.id}
                        onClick={() => setSelectedEvidenceModal(ev)}
                        className="p-4 rounded-xl border border-stone-200 hover:border-[#FF6500] bg-[#FAF8F5]/60 cursor-pointer transition space-y-2 text-xs"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-extrabold text-[#FF6500]">
                            {formatFechaEs(ev.date)} · {EVIDENCE_TYPE_LABELS_ES[ev.sourceType] || ev.sourceType}
                          </span>
                          <span
                            className="px-2 py-0.5 rounded text-[10px] font-bold"
                            style={{ backgroundColor: conf.bg, color: conf.text }}
                          >
                            {conf.label}
                          </span>
                        </div>
                        <div className="font-extrabold text-[#173B59] text-sm">{ev.subject}</div>
                        <p className="text-slate-700 leading-relaxed">{ev.summary}</p>
                        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px] text-slate-500">
                          <span>
                            Iniciativa: <strong className="text-slate-700">{init?.shortName || ev.initiativeId}</strong> · Autor: {ev.author}
                          </span>
                          {ev.messageId && (
                            <span className="font-mono bg-white border border-stone-200 px-2 py-0.5 rounded text-slate-800">
                              Gmail ID: {ev.messageId}
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            </div>
          )}

          {/* =====================================================================
              VISTA 5: RESPONSABILIDAD DE IMPLEMENTACIÓN, ROL PROPUESTO Y CANDIDATA INTERNA
             ===================================================================== */}
          {isAdmin && activeRoom === "ownership" && roleProposal && (
            <div className="space-y-6">
              {/* Cuantificación Objetiva de Carga de Implementación */}
              <section className="bg-white rounded-2xl border border-stone-200 p-5 shadow-2xs space-y-4">
                <div>
                  <div className="text-[10px] font-extrabold uppercase tracking-wider text-[#FF6500]">
                    SECCIÓN RESTRINGIDA DIRECCIÓN / ADMIN · RESPONSABILIDAD DE IMPLEMENTACIÓN
                  </div>
                  <h2 className="text-lg font-extrabold text-[#173B59]">
                    {roleProposal.roleTitle}
                  </h2>
                  <p className="text-xs text-slate-600 mt-1 max-w-4xl leading-relaxed">
                    {roleProposal.positioningNote}
                  </p>
                </div>

                {/* Indicadores Objetivos de Carga Operativa Recurrente */}
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3.5 text-xs">
                  <div className="p-3.5 rounded-xl bg-stone-50 border border-stone-200">
                    <div className="text-slate-500 font-semibold">Implementaciones activas / en riesgo</div>
                    <div className="text-xl font-extrabold text-[#173B59] mt-1">
                      {initiatives.length} activas · {(executiveSummary?.stalledCount || 2) + (executiveSummary?.atRiskCount || 3)} requieren destrabe
                    </div>
                  </div>
                  <div className="p-3.5 rounded-xl bg-stone-50 border border-stone-200">
                    <div className="text-slate-500 font-semibold">Compromisos abiertos y seguimiento</div>
                    <div className="text-xl font-extrabold text-rose-700 mt-1">
                      {openCommitments.length} abiertos ({overdueCommitments.length} vencidos)
                    </div>
                  </div>
                  <div className="p-3.5 rounded-xl bg-stone-50 border border-stone-200">
                    <div className="text-slate-500 font-semibold">Auditorías BIM y QA/QC por proyecto</div>
                    <div className="text-xl font-extrabold text-[#173B59] mt-1">
                      {modelChecks.length} criterios · {modelAudits.length} casos iniciales
                    </div>
                  </div>
                  <div className="p-3.5 rounded-xl bg-stone-50 border border-stone-200">
                    <div className="text-slate-500 font-semibold">Horas estimadas (sólo con registros reales)</div>
                    <div className="text-sm font-extrabold text-[#173B59] mt-1">
                      {(roleProposal.manualWorkloadHoursEntries || []).length > 0
                        ? `${roleProposal.manualWorkloadHoursEntries.reduce(
                            (acc, r) => acc + (Number(r.hoursPerWeek) || 0),
                            0
                          )} h/semana registradas`
                        : "Sin registros de horas aún (no se fabrica cálculo de FTE)"}
                    </div>
                  </div>
                </div>

                {/* Captura opcional de entradas reales de tiempo si Dirección desea cuantificar horas */}
                <form onSubmit={handleAddWorkloadEntry} className="flex flex-wrap items-center gap-2 pt-2 text-xs">
                  <input
                    type="text"
                    value={newWorkloadActivity}
                    onChange={(e) => setNewWorkloadActivity(e.target.value)}
                    placeholder="Registrar actividad recurrente real (ej. Auditoría semanal Template 2.0 en proyectos nuevos)"
                    className="flex-1 min-w-[260px] px-3 py-1.5 rounded-lg border border-stone-300"
                  />
                  <input
                    type="number"
                    step="0.5"
                    min="0.5"
                    value={newWorkloadHours}
                    onChange={(e) => setNewWorkloadHours(e.target.value)}
                    placeholder="Horas/sem"
                    className="w-28 px-3 py-1.5 rounded-lg border border-stone-300"
                  />
                  <button
                    type="submit"
                    className="px-3 py-1.5 rounded-lg bg-[#173B59] text-white font-bold"
                  >
                    + Agregar registro de tiempo real
                  </button>
                </form>

                {/* Ciclo Operativo Core -> Implementación Diseño -> Usuarios -> Datos */}
                <div className="grid grid-cols-1 md:grid-cols-4 gap-3.5 pt-2">
                  {roleProposal.operatingLoop.map((step, i) => (
                    <div
                      key={step.step}
                      className={`p-4 rounded-xl border ${
                        i === 1 ? "bg-[#FFF3EB] border-[#FF6500]" : "bg-[#FAF8F5] border-stone-200"
                      }`}
                    >
                      <div className="text-[10px] font-extrabold text-[#FF6500]">PASO 0{step.step}</div>
                      <div className="text-sm font-extrabold text-[#173B59] mt-0.5">{step.actor}</div>
                      <div className="text-xs font-bold text-slate-600 mb-2">{step.subtitle}</div>
                      <ul className="space-y-1.5 text-[11px] text-slate-700">
                        {step.responsibilities.map((r, idx) => (
                          <li key={idx}>• {r}</li>
                        ))}
                      </ul>
                    </div>
                  ))}
                </div>

                {/* Tabla Comparativa: ¿Qué cambia con un responsable dedicado? */}
                <div className="border border-stone-200 rounded-xl overflow-hidden">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-[#173B59] text-white text-[10px] font-extrabold uppercase">
                        <th className="py-2.5 px-4">Dimensión</th>
                        <th className="py-2.5 px-4">Estado Actual (Sin responsable dedicado en Ejecutivo)</th>
                        <th className="py-2.5 px-4">Con Coordinador(a) de Implementación y Calidad Digital</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-stone-200">
                      {roleProposal.whatChangesComparison.map((r, i) => (
                        <tr key={i}>
                          <td className="py-3 px-4 font-bold text-[#173B59]">{r.dimension}</td>
                          <td className="py-3 px-4 text-rose-900 bg-rose-50/25">{r.currentWithoutOwner}</td>
                          <td className="py-3 px-4 text-emerald-950 bg-emerald-50/25 font-medium">
                            {r.withDedicatedOwner}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>

              {/* Contexto Confidencial de Candidata Interna: Mónica Ponce Zárate */}
              {roleProposal.candidateContext && (
              <section className="bg-white rounded-2xl border border-stone-200 p-5 shadow-2xs space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-stone-200 pb-3">
                  <div>
                    <div className="text-[10px] font-extrabold uppercase tracking-wider text-[#FF6500]">
                      NOTA CONFIDENCIAL DIRECCIÓN / ADMIN · POSIBLE CANDIDATA INTERNA
                    </div>
                    <h3 className="text-base font-extrabold text-[#173B59] mt-0.5">
                      {roleProposal.candidateContext.name}
                    </h3>
                    <div className="text-xs font-bold text-amber-800 mt-0.5">
                      Estatus: {roleProposal.candidateContext.statusLabel}
                    </div>
                  </div>
                  <span className="px-3 py-1 rounded-full bg-stone-100 border border-stone-300 text-xs font-bold text-[#173B59]">
                    Decisión actual: {candDecision}
                  </span>
                </div>

                <p className="text-xs text-slate-600 bg-stone-50 p-3 rounded-lg border border-stone-200">
                  {roleProposal.candidateContext.disclaimer}
                </p>

                {/* Evidencia Documentada Disponible */}
                <div className="space-y-2">
                  <div className="text-xs font-extrabold uppercase text-slate-500">
                    Evidencia Documentada Actualmente Disponible (Sin inferir alcances no verificados)
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {roleProposal.candidateContext.documentedEvidence.map((item, idx) => (
                      <div key={idx} className="p-3.5 rounded-xl bg-[#FAF8F5] border border-stone-200 text-xs space-y-1">
                        <div className="font-bold text-[#FF6500]">
                          {formatFechaEs(item.date)} · Evidencia {item.evidenceId}
                        </div>
                        <p className="text-slate-800 font-medium">{item.description}</p>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Matriz Manual de Evaluación de Ajuste al Perfil (Para Víctor Avilés) */}
                <form onSubmit={handleSaveCandidateEvaluation} className="space-y-4 pt-2">
                  <div className="text-xs font-extrabold uppercase text-[#173B59]">
                    Evaluación Manual de Ajuste al Perfil por Dirección (1 = Bajo · 5 = Alto)
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                    {roleProposal.requiredCompetencies.map((comp) => {
                      const val = candScores[comp.id] ?? null;
                      return (
                        <div
                          key={comp.id}
                          className="p-3 rounded-xl border border-stone-200 flex items-center justify-between gap-3"
                        >
                          <span className="font-semibold text-slate-800">{comp.label}</span>
                          <div className="flex items-center gap-1 shrink-0">
                            {[1, 2, 3, 4, 5].map((n) => (
                              <button
                                key={n}
                                type="button"
                                onClick={() =>
                                  setCandScores((prev) => ({
                                    ...prev,
                                    [comp.id]: prev[comp.id] === n ? null : n
                                  }))
                                }
                                className={`w-6 h-6 rounded font-bold text-xs transition ${
                                  val === n
                                    ? "bg-[#FF6500] text-white"
                                    : "bg-stone-100 text-slate-600 hover:bg-stone-200"
                                }`}
                              >
                                {n}
                              </button>
                            ))}
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">Dictamen / Estado de Evaluación</label>
                      <select
                        value={candDecision}
                        onChange={(e) => setCandDecision(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg border border-stone-300"
                      >
                        <option value="Por evaluar por Dirección">Por evaluar por Dirección</option>
                        <option value="En evaluación con Víctor Avilés">En evaluación con Víctor Avilés</option>
                        <option value="Candidata viable para entrevista de rol">
                          Candidata viable para entrevista de rol
                        </option>
                        <option value="Requiere validación adicional de alcance">
                          Requiere validación adicional de alcance
                        </option>
                      </select>
                    </div>
                    <div className="md:col-span-2">
                      <label className="block font-bold text-slate-700 mb-1">
                        Comentarios y Evidencia Adicional de Dirección
                      </label>
                      <input
                        type="text"
                        value={candComments}
                        onChange={(e) => setCandComments(e.target.value)}
                        placeholder="Observaciones de Víctor Avilés / Dirección..."
                        className="w-full px-3 py-2 rounded-lg border border-stone-300"
                      />
                    </div>
                  </div>

                  <div className="flex items-center justify-between pt-2">
                    <div className="text-[11px] text-slate-500">
                      {roleProposal.candidateContext.modifiedBy && (
                        <span>
                          Última evaluación guardada por{" "}
                          <strong>{roleProposal.candidateContext.modifiedBy}</strong> el{" "}
                          {formatFechaEs(roleProposal.candidateContext.modifiedAt?.slice(0, 10))}
                        </span>
                      )}
                    </div>
                    <button
                      type="submit"
                      disabled={savingCandidate}
                      className="px-4 py-2 rounded-lg bg-[#FF6500] hover:bg-[#e05800] text-white text-xs font-bold flex items-center gap-1.5"
                    >
                      <Save className="w-3.5 h-3.5" />
                      {savingCandidate ? "Guardando..." : "Guardar Evaluación de Rol"}
                    </button>
                  </div>
                </form>
              </section>
              )}
            </div>
          )}
      </div>

      {/* ─── Expediente Lateral de Iniciativa (Dossier) ─── */}
      <AdoptionDossierDrawer
        initiative={activeDossierInitiative}
        commitments={commitments}
        evidenceItems={evidenceItems}
        canEdit={isAdmin}
        onClose={() => setDossierInitiativeId(null)}
        onSaveInitiative={handleSaveInitiative}
        onSaveCommitment={handleSaveCommitment}
        onSaveEvidence={handleSaveEvidence}
        onSelectEvidenceItem={(ev) => setSelectedEvidenceModal(ev)}
      />

      {/* ─── Modal de Detalle de Evidencia Verificada ─── */}
      {selectedEvidenceModal && (
        <div className="fixed inset-0 z-[130] bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-stone-200 max-w-xl w-full p-6 shadow-2xl space-y-4 text-xs">
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="text-[10px] font-extrabold uppercase tracking-wider text-[#FF6500]">
                  REGISTRO DE EVIDENCIA TRAZABLE · {selectedEvidenceModal.id}
                </div>
                <h3 className="text-base font-extrabold text-[#173B59] mt-0.5">
                  {selectedEvidenceModal.subject}
                </h3>
              </div>
              <button
                onClick={() => setSelectedEvidenceModal(null)}
                className="p-1 rounded-lg hover:bg-stone-100 text-slate-500"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3 p-3 rounded-xl bg-stone-50 border border-stone-200">
              <div>
                <span className="text-slate-400 block text-[10px] font-bold uppercase">Fecha Documentada</span>
                <span className="font-bold text-[#173B59]">{formatFechaEs(selectedEvidenceModal.date)}</span>
              </div>
              <div>
                <span className="text-slate-400 block text-[10px] font-bold uppercase">Fuente y Autor</span>
                <span className="font-bold text-[#173B59]">
                  {EVIDENCE_TYPE_LABELS_ES[selectedEvidenceModal.sourceType]} · {selectedEvidenceModal.author}
                </span>
              </div>
              <div>
                <span className="text-slate-400 block text-[10px] font-bold uppercase">Nivel de Confianza</span>
                <span className="font-bold text-emerald-800">
                  {CONFIDENCE_LABELS_ES[selectedEvidenceModal.confidence]?.label}
                </span>
              </div>
              <div>
                <span className="text-slate-400 block text-[10px] font-bold uppercase">ID de Mensaje / Referencia</span>
                <span className="font-mono font-bold text-slate-800">
                  {selectedEvidenceModal.messageId || "Registro en minuta / Hub"}
                </span>
              </div>
            </div>

            <div className="space-y-1">
              <div className="font-bold text-slate-600 uppercase text-[10px]">
                Resumen Aprobado de Evidencia (No expone cuerpos completos de correo)
              </div>
              <p className="text-slate-800 leading-relaxed bg-[#FAF8F5] p-3.5 rounded-xl border border-stone-200">
                {selectedEvidenceModal.summary}
              </p>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                onClick={() => {
                  const initId = selectedEvidenceModal.initiativeId;
                  setSelectedEvidenceModal(null);
                  setDossierInitiativeId(initId);
                }}
                className="px-3.5 py-1.5 rounded-lg bg-[#173B59] text-white font-bold"
              >
                Abrir expediente de la iniciativa
              </button>
              <button
                onClick={() => setSelectedEvidenceModal(null)}
                className="px-3.5 py-1.5 rounded-lg border border-stone-300 text-slate-700 font-bold"
              >
                Cerrar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ─── Modal para Registrar Nueva Auditoría de Modelo ─── */}
      {isAdmin && showNewAuditModal && (
        <div className="fixed inset-0 z-[130] bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleCreateModelAudit}
            className="bg-white rounded-2xl border border-stone-200 max-w-lg w-full p-6 shadow-2xl space-y-4 text-xs"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-extrabold text-[#173B59]">
                Registrar Auditoría de Salud del Modelo
              </h3>
              <button
                type="button"
                onClick={() => setShowNewAuditModal(false)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div>
              <label className="block font-bold text-slate-700 mb-1">Nombre del Proyecto</label>
              <input
                type="text"
                required
                value={newAuditProject}
                onChange={(e) => setNewAuditProject(e.target.value)}
                placeholder="Ej. SampleClient / Proyecto Ejecutivo..."
                className="w-full px-3 py-2 rounded-lg border border-stone-300"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block font-bold text-slate-700 mb-1">Disciplina</label>
                <input
                  type="text"
                  value={newAuditDiscipline}
                  onChange={(e) => setNewAuditDiscipline(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-stone-300"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">Versión de Template Detectada</label>
                <input
                  type="text"
                  value={newAuditTemplateVer}
                  onChange={(e) => setNewAuditTemplateVer(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-stone-300"
                />
              </div>
            </div>
            <div>
              <label className="block font-bold text-slate-700 mb-1">Estado General</label>
              <input
                type="text"
                value={newAuditStatusLabel}
                onChange={(e) => setNewAuditStatusLabel(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-stone-300"
              />
            </div>
            <div>
              <label className="block font-bold text-slate-700 mb-1">Observaciones de Auditoría</label>
              <textarea
                rows={3}
                value={newAuditNotes}
                onChange={(e) => setNewAuditNotes(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-stone-300"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowNewAuditModal(false)}
                className="px-3.5 py-1.5 rounded-lg border border-stone-300"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="px-4 py-1.5 rounded-lg bg-[#FF6500] text-white font-bold"
              >
                Guardar Auditoría
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ─── Modal para Registrar Nueva Iniciativa ─── */}
      {isAdmin && showNewInitiativeModal && (
        <div className="fixed inset-0 z-[130] bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleCreateNewInitiative}
            className="bg-white rounded-2xl border border-stone-200 max-w-lg w-full p-6 shadow-2xl space-y-4 text-xs"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-extrabold text-[#173B59]">
                Registrar Nueva Iniciativa de Diseño Ejecutivo
              </h3>
              <button
                type="button"
                onClick={() => setShowNewInitiativeModal(false)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-3 gap-3">
              <div>
                <label className="block font-bold text-slate-700 mb-1">Código</label>
                <input
                  type="text"
                  value={newInitCode}
                  onChange={(e) => setNewInitCode(e.target.value)}
                  placeholder="Ej. ADDIN-02"
                  className="w-full px-3 py-2 rounded-lg border border-stone-300"
                />
              </div>
              <div className="col-span-2">
                <label className="block font-bold text-slate-700 mb-1">Nombre de la Iniciativa</label>
                <input
                  type="text"
                  required
                  value={newInitName}
                  onChange={(e) => setNewInitName(e.target.value)}
                  placeholder="Ej. Nueva herramienta Revit solicitada por Ejecutivo"
                  className="w-full px-3 py-2 rounded-lg border border-stone-300"
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block font-bold text-slate-700 mb-1">Categoría</label>
                <input
                  type="text"
                  value={newInitCategory}
                  onChange={(e) => setNewInitCategory(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-stone-300"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">Responsable en Ejecutivo</label>
                <input
                  type="text"
                  value={newInitOwner}
                  onChange={(e) => setNewInitOwner(e.target.value)}
                  placeholder="Por asignar / Nombre"
                  className="w-full px-3 py-2 rounded-lg border border-stone-300"
                />
              </div>
            </div>
            <div>
              <label className="block font-bold text-slate-700 mb-1">Problema que resuelve</label>
              <textarea
                rows={3}
                value={newInitProblem}
                onChange={(e) => setNewInitProblem(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-stone-300"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowNewInitiativeModal(false)}
                className="px-3.5 py-1.5 rounded-lg border border-stone-300"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="px-4 py-1.5 rounded-lg bg-[#FF6500] text-white font-bold"
              >
                Crear Iniciativa
              </button>
            </div>
          </form>
        </div>
      )}
    </LeanModuleShell>
  );
};

export default ExecutiveAdoptionKPIs;

