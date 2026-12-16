/* =========================================================================
   CDP-Limpiar — borra los datos de prueba del Excel de producción. UN SOLO USO.
   =========================================================================
   Cómo usarlo:
   1. Guarda una copia del Excel (Archivo › Guardar una copia).
   2. Ejecuta el script tal cual: MODO = 'revisar'. NO cambia nada; solo dice
      cuántas filas borraría de cada tabla.
   3. Si el resumen está bien, cambia MODO a 'borrar' y ejecútalo otra vez,
      en un momento en que nadie esté usando el portal.

   Qué hace en modo 'borrar' (acordado el 16-12-2026):
   - Personas: se quedan solo los administradores activos, sin líder ni equipo.
     Si su cargo no es del modelo V6, queda sin cargo.
   - Borra la hoja Equipos (el portal ya no la usa).
   - Vacía: Pares, Nivelacion, Evaluaciones, Cierres, Prioridades,
     SugerenciasIA, RondaAreas, Codigos y Sesiones. Todos tienen que volver
     a entrar al portal.
   - Catálogo: borra los cargos y las habilidades que no son del modelo V6
     (las áreas de prueba), con sus niveles esperados. Lo del V6 no se toca:
     si algún nivel del V6 cambió, solo lo informa.
   - Auditoría: no se borra. Se agrega una fila que marca la limpieza.
   - No toca Config (la ronda), Modelo (fórmulas) ni Administradores.

   No escribe nombres ni correos en el resultado: solo cantidades y nombres
   de áreas y cargos del catálogo.
   ========================================================================= */

const MODO: string = 'revisar';   // 'revisar' o 'borrar'

const VACIAR: string[] = [
  'Pares', 'Nivelacion', 'Evaluaciones', 'Cierres', 'Prioridades',
  'SugerenciasIA', 'RondaAreas', 'Codigos', 'Sesiones',
];

/* Catálogo del modelo V6 (excel/CDP-Datos-inicial.xlsx). */
const V6_CARGOS: string[] = [
  'hr-business-partner', 'app-support-jr-engr-l1', 'app-support-adv-engr-l1',
  'app-support-sr-engr-l1', 'app-support-jr-engr-l2', 'app-support-adv-engr-l2',
  'app-support-sr-engr-l2', 'qa-ic1', 'qa-ic2',
  'qa-ic3', 'qa-ic4', 'qa-ic5',
  'junior-technical-writer', 'intermediate-technical-writer', 'senior-technical-writer',
  'manager-training-documentation', 'l1-analyst', 'l1-leader',
  'l2-analyst', 'l2-leader', 'gfc-lead',
  'gfc-manager', 'jr-cloud-engineer', 'cloud-engineer',
  'sr-cloud-engineer', 'manager-cloud-engineering', 'software-engineer-ic1',
  'software-engineer-ic2', 'software-engineer-ic3', 'staff-software-engineer-ic4',
];
const V6_HABILIDADES: string[] = [
  'f-cloud-stakeholder-management', 'f-cloud-design-and-deployment-solution-cloud',
  'f-cloud-process-optimization', 'f-cloud-technical-problem-solving',
  'f-cloud-risk-operations', 'f-cloud-customer-focus',
  'f-cloud-project-planning', 'f-cloud-technical-writing',
  'f-cloud-cost-optimization', 'f-cloud-design-architect',
  'f-cloud-automation-and-orchestration', 'f-cloud-risk-management',
  'f-cloud-cloud-strategy-and-roadmap', 'f-cloud-people-and-talent-management',
  'f-cloud-capacity-and-resource-management', 'f-cloud-portfolio-and-delivery-governance',
  'f-cloud-internal-teams-and-partner-management', 'f-customersuccess-product-and-service-knowledge',
  'f-customersuccess-competitive-insight', 'f-customersuccess-upselling-and-cross-selling',
  'f-customersuccess-customer-outreach', 'f-customersuccess-customer-focus',
  'f-devops-ci-cd-pipeline-automation', 'f-devops-infrastructure-as-code-iac',
  'f-devops-container-orchestration-kubernetes', 'f-devops-cloud-infrastructure-management',
  'f-devops-observability-monitoring', 'f-devops-release-deployment-gitops',
  'f-devops-networking-connectivity', 'f-devops-reliability-slo-management',
  'f-devops-incident-response-on-call', 'f-devops-system-server-administration',
  'f-devops-database-operations', 'f-devops-capacity-performance-management',
  'f-devops-backup-disaster-recovery', 'f-devops-certificate-access-management',
  'f-devops-application-pipeline-security', 'f-devops-secrets-identity-management-iam',
  'f-devops-compliance-audit', 'f-devops-ml-operations-mlops',
  'f-devops-messaging-event-streaming', 'f-documentation-technical-documentation-development',
  'f-documentation-knowledge-management', 'f-documentation-information-gathering-validation',
  'f-documentation-documentation-lifecycle-management', 'f-documentation-content-strategy-information-architecture',
  'f-documentation-documentation-standards-quality', 'f-documentation-ai-governance-content-enablement',
  'f-documentation-documentation-process-automation', 'f-documentation-documentation-analytics-continuous-improvement',
  'f-documentation-cross-functional-technical-collaboration', 'f-documentation-mentoring-peer-review',
  'f-documentation-people-leadership-talent-development', 'f-documentation-resource-delivery-management',
  'f-documentation-stakeholder-business-alignment', 'f-documentation-team-building-hiring',
  'f-documentation-documentation-roadmap-strategy-definition', 'f-documentation-tooling-vendor-budget-management',
  'f-documentation-organizational-documentation-advocacy', 'f-engineering-quality-strategy-testing-governance',
  'f-engineering-test-design-quality-validation', 'f-engineering-automated-test-development-execution',
  'f-engineering-automation-framework-architecture-maintenance', 'f-engineering-ci-cd-test-integration',
  'f-engineering-release-quality-assurance', 'f-engineering-security-reliability-testing',
  'f-engineering-performance-testing', 'f-engineering-quality-metrics-continuous-improvement',
  'f-engineering-cross-team-quality-collaboration', 'f-engineering-feature-implementation-software-craftsmanship',
  'f-engineering-software-architecture-technical-design', 'f-engineering-quality-attributes-non-functional-engineering',
  'f-engineering-testing-verification-ownership', 'f-engineering-ci-cd-continuous-delivery',
  'f-engineering-problem-diagnosis-production-support', 'f-engineering-delivery-commitment-technical-debt-management',
  'f-engineering-cross-team-integration-stakeholder-collaboration', 'f-engineering-technical-mentorship-engineering-practice-leadership',
  'f-finance-budgeting', 'f-finance-financial-analysis',
  'f-finance-financial-planning', 'f-finance-taxation',
  'f-gfc-monitoring', 'f-gfc-threat-detection',
  'f-gfc-threat-analysis-and-management', 'f-gfc-customer-focus',
  'f-gfc-incident-update', 'f-gfc-process-optimization',
  'f-gfc-product-knowledge', 'f-gfc-stakeholder-management',
  'f-gfc-code-analysis', 'f-gfc-team-management-and-escalation',
  'f-gfc-quality-assurance', 'f-gfc-metrics-and-analytics',
  'f-gfc-research', 'f-gfc-poc-and-prospecting',
  'f-gfc-people-management', 'f-gfc-operational-governance',
  'f-gfc-strategy-innovation', 'f-gfc-financial-resource-management',
  'f-gfc-business-customer-management', 'f-gfc-service-delivery-management',
  'f-gfc-operational-escalation-management', 'f-hr-evaluation-and-selection-process',
  'f-hr-sourcing-recuitment-marketing-and-networking', 'f-hr-onboarding',
  'f-hr-employee-relations', 'f-hr-audit-and-internal-control',
  'f-hr-collect-and-verify-payroll-process', 'f-hr-analyze-payroll-process',
  'f-hr-importing-data-into-payroll-system', 'f-hr-hr-metrics-and-reporting',
  'f-hr-compliance-and-risk-management', 'f-hr-talent-management-and-development',
  'f-hr-strategic-hr-leadership', 'f-hr-compensation-and-benefits-administration',
  'f-hr-strategic-hr-partneship', 'f-hr-culture-and-enviroment-management',
  'f-hr-employee-engagement-and-wellness', 'f-hr-occupational-health-and-safety-compliance',
  'f-hr-health-and-safety-policies-and-procedures', 'f-hr-incident-accidents-and-occupational-diseases',
  'f-hr-emergency-preparedness-and-response', 'f-it-on-site-technical-support',
  'f-it-problem-diagnosis-and-resolution', 'f-it-local-infrastructure-management',
  'f-it-policy-compliance-and-best-practices', 'f-it-user-relationship-and-communication',
  'f-legal-creativity-and-innovation', 'f-legal-design-thinking',
  'f-legal-user-interface-ui-and-user-experience-ux-principles', 'f-legal-brand-understanding',
  'f-legal-user-research', 'f-malware-documentation',
  'f-malware-innovation', 'f-malware-team-collaboration',
  'f-malware-malware-analysis', 'f-malware-threat-intelligence',
  'f-malware-report-generation-and-documentation', 'f-malware-tool-and-script-development',
  'f-malware-team-management', 'f-marketing-creativity-and-innovation',
  'f-marketing-brand-strategy-and-positioning', 'f-marketing-content-strategy',
  'f-marketing-copywriting', 'f-marketing-social-media-marketing',
  'f-marketing-paid-search', 'f-marketing-email-marketing',
  'f-marketing-sales-enablement', 'f-sales-pipeline-management-and-account-planning',
  'f-sales-lead-generation', 'f-sales-prospecting-and-cold-calling',
  'f-sales-sales-closing-techniques', 'f-sales-product-knowledge',
  'f-sales-market-knowledge', 'f-sales-negotiation',
  'f-support-incident-management', 'f-support-problem-analysis-and-resolution',
  'f-support-customer-support', 'f-support-continuous-improvement-and-documentation',
  'f-support-team-collaboration', 'f-support-training-and-development',
  'f-support-product-updating', 'f-support-slas-and-internal-policies-adhering',
  'f-support-follow-up-and-escalation', 'f-support-assistance',
  'f-support-case-management', 'f-support-team-and-resource-management',
  'f-support-strategy-and-planning', 'f-support-analysis-and-report',
  'f-support-metrics-and-goal-achievement', 's-adaptation-to-change',
  's-analytical-thinking', 's-commercial-awareness',
  's-commercial-spirit', 's-continuous-improvement',
  's-continuous-learning', 's-control-and-monitoring',
  's-creativity-and-innovation', 's-decision-making',
  's-decision-making-facilitation', 's-discipline',
  's-effective-communication', 's-information-management',
  's-initiative', 's-knowledge-transfer',
  's-leadership', 's-negotiation',
  's-organizational-commitment', 's-personnel-management-and-development',
  's-problem-solving', 's-professional-expertise',
  's-project-management', 's-recursiveness',
  's-relationship-building', 's-resilience',
  's-responsibility', 's-result-orientation',
  's-self-confidence', 's-self-control',
  's-self-management', 's-strategic-vision',
  's-systems-thinking', 's-teamwork',
  's-user-orientation', 'h-cloud-cloud-fundamentals',
  'h-cloud-cloud-security', 'h-cloud-automation-ci-cd',
  'h-cloud-system-administration', 'h-cloud-networking-and-connectivity',
  'h-cloud-infraestructure-as-a-code', 'h-cloud-scripting-and-programming',
  'h-cloud-database-management', 'h-cloud-containers-and-orchestration',
  'h-cloud-agile-methodologies', 'h-cloud-monitoring-and-observability',
  'h-customersuccess-customer-success-systems', 'h-customersuccess-customer-feedback-and-survey-tools',
  'h-customersuccess-customer-success-analytics', 'h-customersuccess-customer-journey-mapping',
  'h-customersuccess-customer-success-automation-tools', 'h-devops-software-delivery-automation',
  'h-devops-infrastructure-as-code-configuration', 'h-devops-cloud-infrastructure-engineering',
  'h-devops-container-platform-engineering', 'h-devops-observability-instrumentation',
  'h-devops-reliability-performance-incident-response', 'h-devops-network-connectivity-engineering',
  'h-devops-systems-os-administration', 'h-devops-database-data-stores',
  'h-devops-messaging-event-streaming', 'h-devops-backup-disaster-recovery',
  'h-devops-application-pipeline-security', 'h-devops-identity-secrets-certificates',
  'h-devops-mlops-workflow-orchestration', 'h-documentation-structured-authoring-markup-languages',
  'h-documentation-version-control-docs-as-code-workflows', 'h-documentation-content-management-publishing-platforms',
  'h-documentation-api-developer-documentation-standards', 'h-documentation-ai-tooling-prompt-engineering-for-documentation',
  'h-documentation-information-architecture-taxonomy-principles', 'h-documentation-editorial-standards-terminology-management',
  'h-documentation-localization-translation-technology', 'h-documentation-visual-communication-diagramming-tools',
  'h-documentation-product-cybersecurity-domain-knowledge', 'h-documentation-people-management-performance-frameworks',
  'h-documentation-talent-acquisition-structured-interviewing', 'h-documentation-budget-licensing-vendor-management',
  'h-documentation-capacity-planning-delivery-frameworks', 'h-documentation-business-case-development-executive-communication',
  'h-engineering-software-testing-fundamentals', 'h-engineering-test-automation-engineering-architecture',
  'h-engineering-programming-scripting', 'h-engineering-ci-cd-devops-integration',
  'h-engineering-api-integration-data-testing', 'h-engineering-performance-testing-engineering',
  'h-engineering-tools-testing-ecosystem', 'h-engineering-ai-assisted-test-engineering',
  'h-engineering-agile-delivery-practices', 'h-engineering-programming-languages-development-platforms',
  'h-engineering-object-oriented-design-patterns-clean-code', 'h-engineering-software-architecture-system-design',
  'h-engineering-non-functional-requirements-technical-risk-security', 'h-engineering-software-testing-test-driven-development',
  'h-engineering-version-control-ci-cd-devops-practice', 'h-engineering-debugging-root-cause-analysis',
  'h-engineering-agile-scrum-practice', 'h-finance-financial-planning-and-analysis-systems',
  'h-finance-accounting-systems', 'h-gfc-security-operations-technology',
  'h-gfc-security-infrastructure', 'h-gfc-threat-fraud-knowledge',
  'h-gfc-technical-analysis-programming', 'h-gfc-office-data-analysis-tools',
  'h-gfc-digital-investigation-osint', 'h-hr-payroll-software-erp-operation',
  'h-hr-colombian-labor-legislation-social-security-compliance', 'h-hr-payroll-calculation-cost-structure',
  'h-hr-data-management-payroll-analytics', 'h-hr-knowledge-of-it-roles',
  'h-hr-recruitment-methodologies', 'h-hr-talent-sourcing-advanced-search',
  'h-it-hardware-knowledge', 'h-it-database-management',
  'h-it-operating-systems', 'h-it-network-systems',
  'h-it-debugging', 'h-legal-knowledge-of-laws-and-regulations',
  'h-legal-legal-document-drafting-and-review', 'h-legal-litigation-and-legal-defense',
  'h-malware-programming-languages', 'h-malware-security-practices',
  'h-malware-problem-solving-and-debugging', 'h-malware-malware-analysis',
  'h-malware-threat-intelligence', 'h-malware-security-tools-software',
  'h-malware-reporting-and-documentation', 'h-malware-sandbox-analysis',
  'h-marketing-marketing-analytics', 'h-marketing-search-engine-optimization-seo',
  'h-marketing-technical-seo', 'h-marketing-content-management-systems',
  'h-marketing-customer-relationship-management-crm-tools', 'h-marketing-generative-ai',
  'h-marketing-digital-ethics-and-privacy', 'h-marketing-artificial-intelligence-and-machine-learning',
  'h-marketing-prototyping-and-wireframing-tools', 'h-marketing-design-tools',
  'h-marketing-usability-testing', 'h-sales-customer-relationship-management-crm',
  'h-sales-sales-process-automation', 'h-sales-presentation-software',
  'h-sales-artificial-intelligence-and-machine-learning', 'h-support-database-fundamentals',
  'h-support-technical-support-tools', 'h-support-itil-and-service-management',
  'h-support-application-troubleshooting', 'h-support-api-support',
  'h-support-security-and-compliance',
];
/* cargo_id|skill_id|nivel_esperado */
const V6_NIVELES: string[] = [
  'hr-business-partner|f-hr-onboarding|Intermediate', 'hr-business-partner|f-hr-employee-relations|Intermediate',
  'hr-business-partner|f-hr-audit-and-internal-control|Intermediate', 'hr-business-partner|f-hr-hr-metrics-and-reporting|Advanced',
  'hr-business-partner|f-hr-talent-management-and-development|Advanced', 'hr-business-partner|f-hr-compensation-and-benefits-administration|Advanced',
  'hr-business-partner|f-hr-culture-and-enviroment-management|Intermediate', 'hr-business-partner|f-hr-employee-engagement-and-wellness|Advanced',
  'hr-business-partner|s-initiative|Advanced', 'hr-business-partner|s-creativity-and-innovation|Intermediate',
  'hr-business-partner|s-relationship-building|Advanced', 'hr-business-partner|s-analytical-thinking|Intermediate',
  'app-support-jr-engr-l1|f-support-case-management|Basic', 'app-support-jr-engr-l1|f-support-incident-management|Basic',
  'app-support-jr-engr-l1|f-support-customer-support|Basic', 'app-support-jr-engr-l1|f-support-team-collaboration|Intermediate',
  'app-support-jr-engr-l1|f-support-product-updating|Basic', 'app-support-jr-engr-l1|f-support-follow-up-and-escalation|Basic',
  'app-support-jr-engr-l1|f-support-training-and-development|Basic', 'app-support-jr-engr-l1|f-support-continuous-improvement-and-documentation|Basic',
  'app-support-jr-engr-l1|s-recursiveness|Intermediate', 'app-support-jr-engr-l1|s-self-management|Basic',
  'app-support-jr-engr-l1|s-teamwork|Intermediate', 'app-support-jr-engr-l1|s-project-management|Basic',
  'app-support-jr-engr-l1|s-effective-communication|Basic', 'app-support-jr-engr-l1|h-support-technical-support-tools|Basic',
  'app-support-jr-engr-l1|h-support-database-fundamentals|Basic', 'app-support-jr-engr-l1|h-support-itil-and-service-management|Basic',
  'app-support-jr-engr-l1|h-support-application-troubleshooting|Basic', 'app-support-jr-engr-l1|h-support-api-support|Basic',
  'app-support-adv-engr-l1|f-support-case-management|Intermediate', 'app-support-adv-engr-l1|f-support-incident-management|Intermediate',
  'app-support-adv-engr-l1|f-support-customer-support|Intermediate', 'app-support-adv-engr-l1|f-support-team-collaboration|Intermediate',
  'app-support-adv-engr-l1|f-support-product-updating|Intermediate', 'app-support-adv-engr-l1|f-support-follow-up-and-escalation|Intermediate',
  'app-support-adv-engr-l1|f-support-training-and-development|Intermediate', 'app-support-adv-engr-l1|f-support-continuous-improvement-and-documentation|Intermediate',
  'app-support-adv-engr-l1|s-recursiveness|Advanced', 'app-support-adv-engr-l1|s-self-management|Intermediate',
  'app-support-adv-engr-l1|s-teamwork|Advanced', 'app-support-adv-engr-l1|s-project-management|Intermediate',
  'app-support-adv-engr-l1|s-effective-communication|Intermediate', 'app-support-adv-engr-l1|h-support-technical-support-tools|Intermediate',
  'app-support-adv-engr-l1|h-support-database-fundamentals|Intermediate', 'app-support-adv-engr-l1|h-support-itil-and-service-management|Intermediate',
  'app-support-adv-engr-l1|h-support-application-troubleshooting|Intermediate', 'app-support-adv-engr-l1|h-support-api-support|Intermediate',
  'app-support-sr-engr-l1|f-support-case-management|Advanced', 'app-support-sr-engr-l1|f-support-incident-management|Advanced',
  'app-support-sr-engr-l1|f-support-customer-support|Advanced', 'app-support-sr-engr-l1|f-support-team-collaboration|Expert',
  'app-support-sr-engr-l1|f-support-product-updating|Advanced', 'app-support-sr-engr-l1|f-support-follow-up-and-escalation|Advanced',
  'app-support-sr-engr-l1|f-support-training-and-development|Advanced', 'app-support-sr-engr-l1|f-support-continuous-improvement-and-documentation|Advanced',
  'app-support-sr-engr-l1|s-recursiveness|Expert', 'app-support-sr-engr-l1|s-self-management|Advanced',
  'app-support-sr-engr-l1|s-teamwork|Expert', 'app-support-sr-engr-l1|s-project-management|Advanced',
  'app-support-sr-engr-l1|s-effective-communication|Advanced', 'app-support-sr-engr-l1|h-support-technical-support-tools|Expert',
  'app-support-sr-engr-l1|h-support-database-fundamentals|Advanced', 'app-support-sr-engr-l1|h-support-itil-and-service-management|Advanced',
  'app-support-sr-engr-l1|h-support-application-troubleshooting|Expert', 'app-support-sr-engr-l1|h-support-api-support|Advanced',
  'app-support-jr-engr-l2|f-support-case-management|Advanced', 'app-support-jr-engr-l2|f-support-incident-management|Intermediate',
  'app-support-jr-engr-l2|f-support-customer-support|Intermediate', 'app-support-jr-engr-l2|f-support-team-collaboration|Advanced',
  'app-support-jr-engr-l2|f-support-problem-analysis-and-resolution|Intermediate', 'app-support-jr-engr-l2|f-support-follow-up-and-escalation|Intermediate',
  'app-support-jr-engr-l2|f-support-training-and-development|Intermediate', 'app-support-jr-engr-l2|f-support-continuous-improvement-and-documentation|Advanced',
  'app-support-jr-engr-l2|s-recursiveness|Intermediate', 'app-support-jr-engr-l2|s-self-management|Intermediate',
  'app-support-jr-engr-l2|s-teamwork|Intermediate', 'app-support-jr-engr-l2|s-project-management|Intermediate',
  'app-support-jr-engr-l2|s-effective-communication|Intermediate', 'app-support-jr-engr-l2|h-support-technical-support-tools|Intermediate',
  'app-support-jr-engr-l2|h-support-database-fundamentals|Intermediate', 'app-support-jr-engr-l2|h-support-itil-and-service-management|Intermediate',
  'app-support-jr-engr-l2|h-support-application-troubleshooting|Intermediate', 'app-support-jr-engr-l2|h-support-api-support|Intermediate',
  'app-support-adv-engr-l2|f-support-case-management|Advanced', 'app-support-adv-engr-l2|f-support-incident-management|Advanced',
  'app-support-adv-engr-l2|f-support-customer-support|Advanced', 'app-support-adv-engr-l2|f-support-team-collaboration|Advanced',
  'app-support-adv-engr-l2|f-support-problem-analysis-and-resolution|Advanced', 'app-support-adv-engr-l2|f-support-follow-up-and-escalation|Advanced',
  'app-support-adv-engr-l2|f-support-training-and-development|Advanced', 'app-support-adv-engr-l2|f-support-continuous-improvement-and-documentation|Advanced',
  'app-support-adv-engr-l2|s-recursiveness|Advanced', 'app-support-adv-engr-l2|s-self-management|Advanced',
  'app-support-adv-engr-l2|s-teamwork|Advanced', 'app-support-adv-engr-l2|s-project-management|Intermediate',
  'app-support-adv-engr-l2|s-effective-communication|Advanced', 'app-support-adv-engr-l2|h-support-technical-support-tools|Advanced',
  'app-support-adv-engr-l2|h-support-database-fundamentals|Advanced', 'app-support-adv-engr-l2|h-support-itil-and-service-management|Intermediate',
  'app-support-adv-engr-l2|h-support-application-troubleshooting|Advanced', 'app-support-adv-engr-l2|h-support-api-support|Advanced',
  'app-support-sr-engr-l2|f-support-case-management|Expert', 'app-support-sr-engr-l2|f-support-incident-management|Advanced',
  'app-support-sr-engr-l2|f-support-customer-support|Expert', 'app-support-sr-engr-l2|f-support-team-collaboration|Advanced',
  'app-support-sr-engr-l2|f-support-problem-analysis-and-resolution|Expert', 'app-support-sr-engr-l2|f-support-follow-up-and-escalation|Expert',
  'app-support-sr-engr-l2|f-support-training-and-development|Advanced', 'app-support-sr-engr-l2|f-support-continuous-improvement-and-documentation|Expert',
  'app-support-sr-engr-l2|s-recursiveness|Expert', 'app-support-sr-engr-l2|s-self-management|Expert',
  'app-support-sr-engr-l2|s-teamwork|Expert', 'app-support-sr-engr-l2|s-project-management|Advanced',
  'app-support-sr-engr-l2|s-effective-communication|Expert', 'app-support-sr-engr-l2|h-support-technical-support-tools|Expert',
  'app-support-sr-engr-l2|h-support-database-fundamentals|Advanced', 'app-support-sr-engr-l2|h-support-itil-and-service-management|Advanced',
  'app-support-sr-engr-l2|h-support-application-troubleshooting|Expert', 'app-support-sr-engr-l2|h-support-api-support|Expert',
  'qa-ic1|f-engineering-quality-strategy-testing-governance|Basic', 'qa-ic1|f-engineering-quality-metrics-continuous-improvement|Basic',
  'qa-ic1|f-engineering-test-design-quality-validation|Basic', 'qa-ic1|f-engineering-automated-test-development-execution|Basic',
  'qa-ic1|f-engineering-automation-framework-architecture-maintenance|Basic', 'qa-ic1|f-engineering-ci-cd-test-integration|Basic',
  'qa-ic1|f-engineering-release-quality-assurance|Advanced', 'qa-ic1|f-engineering-security-reliability-testing|Basic',
  'qa-ic1|f-engineering-performance-testing|Basic', 'qa-ic1|f-engineering-cross-team-quality-collaboration|Intermediate',
  'qa-ic1|s-analytical-thinking|Intermediate', 'qa-ic1|s-creativity-and-innovation|Expert',
  'qa-ic1|s-leadership|Basic', 'qa-ic1|s-effective-communication|Basic',
  'qa-ic1|s-decision-making-facilitation|Basic', 'qa-ic1|s-negotiation|Basic',
  'qa-ic1|s-continuous-improvement|Basic', 'qa-ic1|s-continuous-learning|Basic',
  'qa-ic1|h-engineering-software-testing-fundamentals|Expert', 'qa-ic1|h-engineering-test-automation-engineering-architecture|Basic',
  'qa-ic1|h-engineering-programming-scripting|Basic', 'qa-ic1|h-engineering-ci-cd-devops-integration|Basic',
  'qa-ic1|h-engineering-api-integration-data-testing|Basic', 'qa-ic1|h-engineering-performance-testing-engineering|Basic',
  'qa-ic1|h-engineering-tools-testing-ecosystem|Basic', 'qa-ic1|h-engineering-ai-assisted-test-engineering|Basic',
  'qa-ic1|h-engineering-agile-delivery-practices|Basic', 'qa-ic2|f-engineering-quality-strategy-testing-governance|Intermediate',
  'qa-ic2|f-engineering-quality-metrics-continuous-improvement|Intermediate', 'qa-ic2|f-engineering-test-design-quality-validation|Intermediate',
  'qa-ic2|f-engineering-automated-test-development-execution|Intermediate', 'qa-ic2|f-engineering-automation-framework-architecture-maintenance|Intermediate',
  'qa-ic2|f-engineering-ci-cd-test-integration|Intermediate', 'qa-ic2|f-engineering-release-quality-assurance|Intermediate',
  'qa-ic2|f-engineering-security-reliability-testing|Basic', 'qa-ic2|f-engineering-performance-testing|Intermediate',
  'qa-ic2|f-engineering-cross-team-quality-collaboration|Advanced', 'qa-ic2|s-analytical-thinking|Intermediate',
  'qa-ic2|s-creativity-and-innovation|Intermediate', 'qa-ic2|s-leadership|Intermediate',
  'qa-ic2|s-effective-communication|Intermediate', 'qa-ic2|s-decision-making-facilitation|Intermediate',
  'qa-ic2|s-negotiation|Intermediate', 'qa-ic2|s-continuous-improvement|Intermediate',
  'qa-ic2|s-continuous-learning|Intermediate', 'qa-ic2|h-engineering-software-testing-fundamentals|Intermediate',
  'qa-ic2|h-engineering-test-automation-engineering-architecture|Intermediate', 'qa-ic2|h-engineering-programming-scripting|Intermediate',
  'qa-ic2|h-engineering-ci-cd-devops-integration|Basic', 'qa-ic2|h-engineering-api-integration-data-testing|Intermediate',
  'qa-ic2|h-engineering-performance-testing-engineering|Basic', 'qa-ic2|h-engineering-tools-testing-ecosystem|Intermediate',
  'qa-ic2|h-engineering-ai-assisted-test-engineering|Intermediate', 'qa-ic2|h-engineering-agile-delivery-practices|Intermediate',
  'qa-ic3|f-engineering-quality-strategy-testing-governance|Advanced', 'qa-ic3|f-engineering-quality-metrics-continuous-improvement|Intermediate',
  'qa-ic3|f-engineering-test-design-quality-validation|Advanced', 'qa-ic3|f-engineering-automated-test-development-execution|Advanced',
  'qa-ic3|f-engineering-automation-framework-architecture-maintenance|Intermediate', 'qa-ic3|f-engineering-ci-cd-test-integration|Intermediate',
  'qa-ic3|f-engineering-release-quality-assurance|Intermediate', 'qa-ic3|f-engineering-security-reliability-testing|Basic',
  'qa-ic3|f-engineering-performance-testing|Intermediate', 'qa-ic3|f-engineering-cross-team-quality-collaboration|Expert',
  'qa-ic3|s-analytical-thinking|Advanced', 'qa-ic3|s-creativity-and-innovation|Intermediate',
  'qa-ic3|s-leadership|Advanced', 'qa-ic3|s-effective-communication|Advanced',
  'qa-ic3|s-decision-making-facilitation|Intermediate', 'qa-ic3|s-negotiation|Intermediate',
  'qa-ic3|s-continuous-improvement|Intermediate', 'qa-ic3|s-continuous-learning|Advanced',
  'qa-ic3|h-engineering-software-testing-fundamentals|Advanced', 'qa-ic3|h-engineering-test-automation-engineering-architecture|Advanced',
  'qa-ic3|h-engineering-programming-scripting|Advanced', 'qa-ic3|h-engineering-ci-cd-devops-integration|Intermediate',
  'qa-ic3|h-engineering-api-integration-data-testing|Advanced', 'qa-ic3|h-engineering-performance-testing-engineering|Intermediate',
  'qa-ic3|h-engineering-tools-testing-ecosystem|Advanced', 'qa-ic3|h-engineering-ai-assisted-test-engineering|Advanced',
  'qa-ic3|h-engineering-agile-delivery-practices|Advanced', 'qa-ic4|f-engineering-quality-strategy-testing-governance|Expert',
  'qa-ic4|f-engineering-quality-metrics-continuous-improvement|Advanced', 'qa-ic4|f-engineering-test-design-quality-validation|Advanced',
  'qa-ic4|f-engineering-automated-test-development-execution|Advanced', 'qa-ic4|f-engineering-automation-framework-architecture-maintenance|Advanced',
  'qa-ic4|f-engineering-ci-cd-test-integration|Advanced', 'qa-ic4|f-engineering-release-quality-assurance|Advanced',
  'qa-ic4|f-engineering-security-reliability-testing|Intermediate', 'qa-ic4|f-engineering-performance-testing|Advanced',
  'qa-ic4|f-engineering-cross-team-quality-collaboration|Expert', 'qa-ic4|s-analytical-thinking|Expert',
  'qa-ic4|s-creativity-and-innovation|Advanced', 'qa-ic4|s-leadership|Advanced',
  'qa-ic4|s-effective-communication|Expert', 'qa-ic4|s-decision-making-facilitation|Advanced',
  'qa-ic4|s-negotiation|Advanced', 'qa-ic4|s-continuous-improvement|Advanced',
  'qa-ic4|s-continuous-learning|Advanced', 'qa-ic4|h-engineering-software-testing-fundamentals|Expert',
  'qa-ic4|h-engineering-test-automation-engineering-architecture|Expert', 'qa-ic4|h-engineering-programming-scripting|Advanced',
  'qa-ic4|h-engineering-ci-cd-devops-integration|Intermediate', 'qa-ic4|h-engineering-api-integration-data-testing|Advanced',
  'qa-ic4|h-engineering-performance-testing-engineering|Intermediate', 'qa-ic4|h-engineering-tools-testing-ecosystem|Expert',
  'qa-ic4|h-engineering-ai-assisted-test-engineering|Advanced', 'qa-ic4|h-engineering-agile-delivery-practices|Advanced',
  'qa-ic5|f-engineering-quality-strategy-testing-governance|Expert', 'qa-ic5|f-engineering-quality-metrics-continuous-improvement|Expert',
  'qa-ic5|f-engineering-test-design-quality-validation|Expert', 'qa-ic5|f-engineering-automated-test-development-execution|Expert',
  'qa-ic5|f-engineering-automation-framework-architecture-maintenance|Advanced', 'qa-ic5|f-engineering-ci-cd-test-integration|Advanced',
  'qa-ic5|f-engineering-release-quality-assurance|Advanced', 'qa-ic5|f-engineering-security-reliability-testing|Intermediate',
  'qa-ic5|f-engineering-performance-testing|Advanced', 'qa-ic5|f-engineering-cross-team-quality-collaboration|Expert',
  'qa-ic5|s-analytical-thinking|Expert', 'qa-ic5|s-creativity-and-innovation|Expert',
  'qa-ic5|s-leadership|Expert', 'qa-ic5|s-effective-communication|Expert',
  'qa-ic5|s-decision-making-facilitation|Expert', 'qa-ic5|s-negotiation|Advanced',
  'qa-ic5|s-continuous-improvement|Expert', 'qa-ic5|s-continuous-learning|Advanced',
  'qa-ic5|h-engineering-software-testing-fundamentals|Expert', 'qa-ic5|h-engineering-test-automation-engineering-architecture|Expert',
  'qa-ic5|h-engineering-programming-scripting|Expert', 'qa-ic5|h-engineering-ci-cd-devops-integration|Intermediate',
  'qa-ic5|h-engineering-api-integration-data-testing|Expert', 'qa-ic5|h-engineering-performance-testing-engineering|Advanced',
  'qa-ic5|h-engineering-tools-testing-ecosystem|Expert', 'qa-ic5|h-engineering-ai-assisted-test-engineering|Expert',
  'qa-ic5|h-engineering-agile-delivery-practices|Expert', 'junior-technical-writer|f-documentation-technical-documentation-development|Basic',
  'junior-technical-writer|f-documentation-knowledge-management|Basic', 'junior-technical-writer|f-documentation-information-gathering-validation|Basic',
  'junior-technical-writer|f-documentation-documentation-lifecycle-management|Basic', 'junior-technical-writer|f-documentation-content-strategy-information-architecture|Basic',
  'junior-technical-writer|f-documentation-documentation-standards-quality|Basic', 'junior-technical-writer|f-documentation-ai-governance-content-enablement|Basic',
  'junior-technical-writer|f-documentation-documentation-process-automation|Basic', 'junior-technical-writer|f-documentation-cross-functional-technical-collaboration|Basic',
  'junior-technical-writer|f-documentation-mentoring-peer-review|Basic', 'junior-technical-writer|f-documentation-resource-delivery-management|Basic',
  'junior-technical-writer|f-documentation-stakeholder-business-alignment|Basic', 'junior-technical-writer|s-effective-communication|Intermediate',
  'junior-technical-writer|s-user-orientation|Intermediate', 'junior-technical-writer|s-analytical-thinking|Basic',
  'junior-technical-writer|s-knowledge-transfer|Basic', 'junior-technical-writer|s-continuous-learning|Intermediate',
  'junior-technical-writer|h-documentation-structured-authoring-markup-languages|Basic', 'junior-technical-writer|h-documentation-version-control-docs-as-code-workflows|Basic',
  'junior-technical-writer|h-documentation-content-management-publishing-platforms|Basic', 'junior-technical-writer|h-documentation-api-developer-documentation-standards|Basic',
  'junior-technical-writer|h-documentation-ai-tooling-prompt-engineering-for-documentation|Intermediate', 'junior-technical-writer|h-documentation-information-architecture-taxonomy-principles|Basic',
  'junior-technical-writer|h-documentation-editorial-standards-terminology-management|Intermediate', 'junior-technical-writer|h-documentation-localization-translation-technology|Basic',
  'junior-technical-writer|h-documentation-visual-communication-diagramming-tools|Basic', 'junior-technical-writer|h-documentation-product-cybersecurity-domain-knowledge|Basic',
  'intermediate-technical-writer|f-documentation-technical-documentation-development|Intermediate', 'intermediate-technical-writer|f-documentation-knowledge-management|Intermediate',
  'intermediate-technical-writer|f-documentation-information-gathering-validation|Intermediate', 'intermediate-technical-writer|f-documentation-documentation-lifecycle-management|Intermediate',
  'intermediate-technical-writer|f-documentation-content-strategy-information-architecture|Intermediate', 'intermediate-technical-writer|f-documentation-documentation-standards-quality|Intermediate',
  'intermediate-technical-writer|f-documentation-ai-governance-content-enablement|Intermediate', 'intermediate-technical-writer|f-documentation-documentation-process-automation|Basic',
  'intermediate-technical-writer|f-documentation-cross-functional-technical-collaboration|Advanced', 'intermediate-technical-writer|f-documentation-mentoring-peer-review|Intermediate',
  'intermediate-technical-writer|f-documentation-resource-delivery-management|Intermediate', 'intermediate-technical-writer|f-documentation-stakeholder-business-alignment|Intermediate',
  'intermediate-technical-writer|s-effective-communication|Advanced', 'intermediate-technical-writer|s-user-orientation|Advanced',
  'intermediate-technical-writer|s-analytical-thinking|Intermediate', 'intermediate-technical-writer|s-knowledge-transfer|Intermediate',
  'intermediate-technical-writer|s-continuous-learning|Advanced', 'intermediate-technical-writer|h-documentation-structured-authoring-markup-languages|Advanced',
  'intermediate-technical-writer|h-documentation-version-control-docs-as-code-workflows|Intermediate', 'intermediate-technical-writer|h-documentation-content-management-publishing-platforms|Intermediate',
  'intermediate-technical-writer|h-documentation-api-developer-documentation-standards|Intermediate', 'intermediate-technical-writer|h-documentation-ai-tooling-prompt-engineering-for-documentation|Advanced',
  'intermediate-technical-writer|h-documentation-information-architecture-taxonomy-principles|Intermediate', 'intermediate-technical-writer|h-documentation-editorial-standards-terminology-management|Advanced',
  'intermediate-technical-writer|h-documentation-localization-translation-technology|Intermediate', 'intermediate-technical-writer|h-documentation-visual-communication-diagramming-tools|Intermediate',
  'intermediate-technical-writer|h-documentation-product-cybersecurity-domain-knowledge|Intermediate', 'senior-technical-writer|f-documentation-technical-documentation-development|Advanced',
  'senior-technical-writer|f-documentation-knowledge-management|Advanced', 'senior-technical-writer|f-documentation-information-gathering-validation|Expert',
  'senior-technical-writer|f-documentation-documentation-lifecycle-management|Advanced', 'senior-technical-writer|f-documentation-content-strategy-information-architecture|Advanced',
  'senior-technical-writer|f-documentation-documentation-standards-quality|Advanced', 'senior-technical-writer|f-documentation-ai-governance-content-enablement|Advanced',
  'senior-technical-writer|f-documentation-documentation-process-automation|Advanced', 'senior-technical-writer|f-documentation-documentation-analytics-continuous-improvement|Advanced',
  'senior-technical-writer|f-documentation-cross-functional-technical-collaboration|Advanced', 'senior-technical-writer|f-documentation-mentoring-peer-review|Advanced',
  'senior-technical-writer|f-documentation-stakeholder-business-alignment|Advanced', 'senior-technical-writer|s-effective-communication|Expert',
  'senior-technical-writer|s-user-orientation|Expert', 'senior-technical-writer|s-analytical-thinking|Expert',
  'senior-technical-writer|s-knowledge-transfer|Advanced', 'senior-technical-writer|s-continuous-learning|Expert',
  'senior-technical-writer|h-documentation-structured-authoring-markup-languages|Expert', 'senior-technical-writer|h-documentation-version-control-docs-as-code-workflows|Advanced',
  'senior-technical-writer|h-documentation-content-management-publishing-platforms|Advanced', 'senior-technical-writer|h-documentation-api-developer-documentation-standards|Expert',
  'senior-technical-writer|h-documentation-ai-tooling-prompt-engineering-for-documentation|Advanced', 'senior-technical-writer|h-documentation-information-architecture-taxonomy-principles|Advanced',
  'senior-technical-writer|h-documentation-editorial-standards-terminology-management|Expert', 'senior-technical-writer|h-documentation-localization-translation-technology|Advanced',
  'senior-technical-writer|h-documentation-visual-communication-diagramming-tools|Advanced', 'senior-technical-writer|h-documentation-product-cybersecurity-domain-knowledge|Expert',
  'senior-technical-writer|h-documentation-people-management-performance-frameworks|Basic', 'senior-technical-writer|h-documentation-talent-acquisition-structured-interviewing|Basic',
  'senior-technical-writer|h-documentation-capacity-planning-delivery-frameworks|Intermediate', 'senior-technical-writer|h-documentation-business-case-development-executive-communication|Basic',
  'manager-training-documentation|f-documentation-technical-documentation-development|Advanced', 'manager-training-documentation|f-documentation-documentation-lifecycle-management|Advanced',
  'manager-training-documentation|f-documentation-documentation-standards-quality|Advanced', 'manager-training-documentation|f-documentation-ai-governance-content-enablement|Advanced',
  'manager-training-documentation|f-documentation-documentation-analytics-continuous-improvement|Advanced', 'manager-training-documentation|f-documentation-people-leadership-talent-development|Expert',
  'manager-training-documentation|f-documentation-resource-delivery-management|Advanced', 'manager-training-documentation|f-documentation-stakeholder-business-alignment|Advanced',
  'manager-training-documentation|f-documentation-team-building-hiring|Advanced', 'manager-training-documentation|f-documentation-documentation-roadmap-strategy-definition|Expert',
  'manager-training-documentation|f-documentation-tooling-vendor-budget-management|Advanced', 'manager-training-documentation|f-documentation-organizational-documentation-advocacy|Advanced',
  'manager-training-documentation|s-effective-communication|Expert', 'manager-training-documentation|s-user-orientation|Advanced',
  'manager-training-documentation|s-analytical-thinking|Advanced', 'manager-training-documentation|s-knowledge-transfer|Expert',
  'manager-training-documentation|s-continuous-learning|Advanced', 'manager-training-documentation|s-leadership|Advanced',
  'manager-training-documentation|s-decision-making|Advanced', 'manager-training-documentation|s-strategic-vision|Intermediate',
  'manager-training-documentation|h-documentation-structured-authoring-markup-languages|Intermediate', 'manager-training-documentation|h-documentation-version-control-docs-as-code-workflows|Intermediate',
  'manager-training-documentation|h-documentation-content-management-publishing-platforms|Advanced', 'manager-training-documentation|h-documentation-api-developer-documentation-standards|Intermediate',
  'manager-training-documentation|h-documentation-ai-tooling-prompt-engineering-for-documentation|Advanced', 'manager-training-documentation|h-documentation-information-architecture-taxonomy-principles|Advanced',
  'manager-training-documentation|h-documentation-editorial-standards-terminology-management|Advanced', 'manager-training-documentation|h-documentation-localization-translation-technology|Intermediate',
  'manager-training-documentation|h-documentation-business-case-development-executive-communication|Advanced', 'manager-training-documentation|h-documentation-product-cybersecurity-domain-knowledge|Advanced',
  'manager-training-documentation|h-documentation-people-management-performance-frameworks|Expert', 'manager-training-documentation|h-documentation-talent-acquisition-structured-interviewing|Advanced',
  'manager-training-documentation|h-documentation-budget-licensing-vendor-management|Advanced', 'manager-training-documentation|h-documentation-capacity-planning-delivery-frameworks|Advanced',
  'l1-analyst|f-gfc-monitoring|Intermediate', 'l1-analyst|f-gfc-threat-detection|Intermediate',
  'l1-analyst|f-gfc-threat-analysis-and-management|Intermediate', 'l1-analyst|f-gfc-customer-focus|Intermediate',
  'l1-analyst|f-gfc-incident-update|Intermediate', 'l1-analyst|f-gfc-process-optimization|Basic',
  'l1-analyst|f-gfc-product-knowledge|Intermediate', 'l1-analyst|f-gfc-stakeholder-management|Intermediate',
  'l1-analyst|f-gfc-operational-escalation-management|Basic', 'l1-analyst|f-gfc-quality-assurance|Intermediate',
  'l1-analyst|f-gfc-metrics-and-analytics|Basic', 'l1-analyst|f-gfc-research|Basic',
  'l1-analyst|f-gfc-poc-and-prospecting|Basic', 'l1-analyst|f-gfc-strategy-innovation|Basic',
  'l1-analyst|h-gfc-security-operations-technology|Intermediate', 'l1-analyst|h-gfc-security-infrastructure|Basic',
  'l1-analyst|h-gfc-threat-fraud-knowledge|Intermediate', 'l1-analyst|h-gfc-technical-analysis-programming|Basic',
  'l1-analyst|h-gfc-office-data-analysis-tools|Intermediate', 'l1-analyst|h-gfc-digital-investigation-osint|Basic',
  'l1-leader|f-gfc-monitoring|Advanced', 'l1-leader|f-gfc-threat-detection|Advanced',
  'l1-leader|f-gfc-threat-analysis-and-management|Advanced', 'l1-leader|f-gfc-customer-focus|Advanced',
  'l1-leader|f-gfc-incident-update|Advanced', 'l1-leader|f-gfc-process-optimization|Advanced',
  'l1-leader|f-gfc-product-knowledge|Advanced', 'l1-leader|f-gfc-stakeholder-management|Advanced',
  'l1-leader|f-gfc-operational-escalation-management|Advanced', 'l1-leader|f-gfc-quality-assurance|Advanced',
  'l1-leader|f-gfc-metrics-and-analytics|Intermediate', 'l1-leader|f-gfc-research|Intermediate',
  'l1-leader|f-gfc-poc-and-prospecting|Intermediate', 'l1-leader|f-gfc-people-management|Basic',
  'l1-leader|f-gfc-operational-governance|Intermediate', 'l1-leader|f-gfc-strategy-innovation|Intermediate',
  'l1-leader|f-gfc-financial-resource-management|Basic', 'l1-leader|f-gfc-business-customer-management|Intermediate',
  'l1-leader|f-gfc-service-delivery-management|Intermediate', 'l1-leader|f-gfc-team-management-and-escalation|Basic',
  'l1-leader|h-gfc-security-operations-technology|Advanced', 'l1-leader|h-gfc-security-infrastructure|Intermediate',
  'l1-leader|h-gfc-threat-fraud-knowledge|Advanced', 'l1-leader|h-gfc-technical-analysis-programming|Intermediate',
  'l1-leader|h-gfc-office-data-analysis-tools|Advanced', 'l1-leader|h-gfc-digital-investigation-osint|Intermediate',
  'l2-analyst|f-gfc-monitoring|Advanced', 'l2-analyst|f-gfc-threat-detection|Advanced',
  'l2-analyst|f-gfc-threat-analysis-and-management|Advanced', 'l2-analyst|f-gfc-customer-focus|Advanced',
  'l2-analyst|f-gfc-incident-update|Advanced', 'l2-analyst|f-gfc-process-optimization|Advanced',
  'l2-analyst|f-gfc-product-knowledge|Advanced', 'l2-analyst|f-gfc-stakeholder-management|Advanced',
  'l2-analyst|f-gfc-code-analysis|Advanced', 'l2-analyst|f-gfc-operational-escalation-management|Advanced',
  'l2-analyst|f-gfc-quality-assurance|Advanced', 'l2-analyst|f-gfc-metrics-and-analytics|Advanced',
  'l2-analyst|f-gfc-research|Advanced', 'l2-analyst|f-gfc-poc-and-prospecting|Advanced',
  'l2-analyst|f-gfc-strategy-innovation|Advanced', 'l2-analyst|h-gfc-security-operations-technology|Advanced',
  'l2-analyst|h-gfc-security-infrastructure|Advanced', 'l2-analyst|h-gfc-threat-fraud-knowledge|Advanced',
  'l2-analyst|h-gfc-technical-analysis-programming|Advanced', 'l2-analyst|h-gfc-office-data-analysis-tools|Advanced',
  'l2-analyst|h-gfc-digital-investigation-osint|Advanced', 'l2-leader|f-gfc-monitoring|Expert',
  'l2-leader|f-gfc-threat-detection|Expert', 'l2-leader|f-gfc-threat-analysis-and-management|Expert',
  'l2-leader|f-gfc-customer-focus|Advanced', 'l2-leader|f-gfc-incident-update|Expert',
  'l2-leader|f-gfc-process-optimization|Advanced', 'l2-leader|f-gfc-product-knowledge|Expert',
  'l2-leader|f-gfc-stakeholder-management|Advanced', 'l2-leader|f-gfc-code-analysis|Advanced',
  'l2-leader|f-gfc-operational-escalation-management|Expert', 'l2-leader|f-gfc-quality-assurance|Advanced',
  'l2-leader|f-gfc-metrics-and-analytics|Advanced', 'l2-leader|f-gfc-research|Advanced',
  'l2-leader|f-gfc-poc-and-prospecting|Advanced', 'l2-leader|f-gfc-people-management|Intermediate',
  'l2-leader|f-gfc-operational-governance|Advanced', 'l2-leader|f-gfc-strategy-innovation|Advanced',
  'l2-leader|f-gfc-financial-resource-management|Intermediate', 'l2-leader|f-gfc-business-customer-management|Advanced',
  'l2-leader|f-gfc-service-delivery-management|Advanced', 'l2-leader|f-gfc-team-management-and-escalation|Intermediate',
  'l2-leader|h-gfc-security-operations-technology|Advanced', 'l2-leader|h-gfc-security-infrastructure|Advanced',
  'l2-leader|h-gfc-threat-fraud-knowledge|Expert', 'l2-leader|h-gfc-technical-analysis-programming|Advanced',
  'l2-leader|h-gfc-office-data-analysis-tools|Advanced', 'l2-leader|h-gfc-digital-investigation-osint|Advanced',
  'gfc-lead|f-gfc-customer-focus|Advanced', 'gfc-lead|f-gfc-process-optimization|Advanced',
  'gfc-lead|f-gfc-product-knowledge|Advanced', 'gfc-lead|f-gfc-stakeholder-management|Advanced',
  'gfc-lead|f-gfc-code-analysis|Advanced', 'gfc-lead|f-gfc-operational-escalation-management|Expert',
  'gfc-lead|f-gfc-quality-assurance|Advanced', 'gfc-lead|f-gfc-metrics-and-analytics|Advanced',
  'gfc-lead|f-gfc-research|Advanced', 'gfc-lead|f-gfc-people-management|Advanced',
  'gfc-lead|f-gfc-operational-governance|Advanced', 'gfc-lead|f-gfc-strategy-innovation|Advanced',
  'gfc-lead|f-gfc-financial-resource-management|Advanced', 'gfc-lead|f-gfc-business-customer-management|Advanced',
  'gfc-lead|f-gfc-service-delivery-management|Expert', 'gfc-lead|f-gfc-team-management-and-escalation|Advanced',
  'gfc-lead|h-gfc-security-operations-technology|Expert', 'gfc-lead|h-gfc-security-infrastructure|Advanced',
  'gfc-lead|h-gfc-threat-fraud-knowledge|Advanced', 'gfc-lead|h-gfc-technical-analysis-programming|Advanced',
  'gfc-lead|h-gfc-office-data-analysis-tools|Advanced', 'gfc-lead|h-gfc-digital-investigation-osint|Expert',
  'gfc-manager|f-gfc-customer-focus|Advanced', 'gfc-manager|f-gfc-process-optimization|Advanced',
  'gfc-manager|f-gfc-product-knowledge|Advanced', 'gfc-manager|f-gfc-stakeholder-management|Advanced',
  'gfc-manager|f-gfc-code-analysis|Advanced', 'gfc-manager|f-gfc-operational-escalation-management|Expert',
  'gfc-manager|f-gfc-quality-assurance|Advanced', 'gfc-manager|f-gfc-metrics-and-analytics|Advanced',
  'gfc-manager|f-gfc-research|Advanced', 'gfc-manager|f-gfc-poc-and-prospecting|Advanced',
  'gfc-manager|f-gfc-people-management|Expert', 'gfc-manager|f-gfc-operational-governance|Expert',
  'gfc-manager|f-gfc-strategy-innovation|Advanced', 'gfc-manager|f-gfc-financial-resource-management|Advanced',
  'gfc-manager|f-gfc-business-customer-management|Advanced', 'gfc-manager|f-gfc-service-delivery-management|Expert',
  'gfc-manager|f-gfc-team-management-and-escalation|Advanced', 'gfc-manager|h-gfc-security-operations-technology|Advanced',
  'gfc-manager|h-gfc-security-infrastructure|Advanced', 'gfc-manager|h-gfc-threat-fraud-knowledge|Advanced',
  'gfc-manager|h-gfc-technical-analysis-programming|Intermediate', 'gfc-manager|h-gfc-office-data-analysis-tools|Advanced',
  'gfc-manager|h-gfc-digital-investigation-osint|Expert', 'jr-cloud-engineer|f-cloud-stakeholder-management|Basic',
  'jr-cloud-engineer|f-cloud-design-and-deployment-solution-cloud|Basic', 'jr-cloud-engineer|f-cloud-process-optimization|Basic',
  'jr-cloud-engineer|f-cloud-technical-problem-solving|Basic', 'jr-cloud-engineer|f-cloud-customer-focus|Basic',
  'jr-cloud-engineer|f-cloud-project-planning|Basic', 'jr-cloud-engineer|f-cloud-technical-writing|Basic',
  'jr-cloud-engineer|f-cloud-cost-optimization|Basic', 'jr-cloud-engineer|f-cloud-design-architect|Basic',
  'jr-cloud-engineer|f-cloud-automation-and-orchestration|Basic', 'jr-cloud-engineer|f-cloud-risk-operations|Basic',
  'jr-cloud-engineer|s-control-and-monitoring|Basic', 'jr-cloud-engineer|s-decision-making-facilitation|Basic',
  'jr-cloud-engineer|s-initiative|Basic', 'jr-cloud-engineer|s-leadership|Basic',
  'jr-cloud-engineer|s-project-management|Basic', 'jr-cloud-engineer|s-negotiation|Basic',
  'jr-cloud-engineer|s-problem-solving|Basic', 'jr-cloud-engineer|s-result-orientation|Basic',
  'jr-cloud-engineer|h-cloud-cloud-fundamentals|Basic', 'jr-cloud-engineer|h-cloud-cloud-security|Basic',
  'jr-cloud-engineer|h-cloud-automation-ci-cd|Basic', 'jr-cloud-engineer|h-cloud-system-administration|Basic',
  'jr-cloud-engineer|h-cloud-networking-and-connectivity|Basic', 'jr-cloud-engineer|h-cloud-infraestructure-as-a-code|Basic',
  'jr-cloud-engineer|h-cloud-scripting-and-programming|Basic', 'jr-cloud-engineer|h-cloud-database-management|Basic',
  'jr-cloud-engineer|h-cloud-containers-and-orchestration|Basic', 'jr-cloud-engineer|h-cloud-agile-methodologies|Basic',
  'jr-cloud-engineer|h-cloud-monitoring-and-observability|Basic', 'cloud-engineer|f-cloud-stakeholder-management|Intermediate',
  'cloud-engineer|f-cloud-design-and-deployment-solution-cloud|Intermediate', 'cloud-engineer|f-cloud-process-optimization|Intermediate',
  'cloud-engineer|f-cloud-technical-problem-solving|Intermediate', 'cloud-engineer|f-cloud-customer-focus|Intermediate',
  'cloud-engineer|f-cloud-project-planning|Intermediate', 'cloud-engineer|f-cloud-technical-writing|Intermediate',
  'cloud-engineer|f-cloud-cost-optimization|Intermediate', 'cloud-engineer|f-cloud-design-architect|Intermediate',
  'cloud-engineer|f-cloud-automation-and-orchestration|Intermediate', 'cloud-engineer|f-cloud-risk-operations|Intermediate',
  'cloud-engineer|s-control-and-monitoring|Intermediate', 'cloud-engineer|s-decision-making-facilitation|Basic',
  'cloud-engineer|s-initiative|Intermediate', 'cloud-engineer|s-leadership|Intermediate',
  'cloud-engineer|s-project-management|Intermediate', 'cloud-engineer|s-negotiation|Intermediate',
  'cloud-engineer|s-problem-solving|Intermediate', 'cloud-engineer|s-result-orientation|Intermediate',
  'cloud-engineer|h-cloud-cloud-fundamentals|Intermediate', 'cloud-engineer|h-cloud-cloud-security|Intermediate',
  'cloud-engineer|h-cloud-automation-ci-cd|Intermediate', 'cloud-engineer|h-cloud-system-administration|Intermediate',
  'cloud-engineer|h-cloud-networking-and-connectivity|Intermediate', 'cloud-engineer|h-cloud-infraestructure-as-a-code|Intermediate',
  'cloud-engineer|h-cloud-scripting-and-programming|Intermediate', 'cloud-engineer|h-cloud-database-management|Intermediate',
  'cloud-engineer|h-cloud-containers-and-orchestration|Intermediate', 'cloud-engineer|h-cloud-agile-methodologies|Intermediate',
  'cloud-engineer|h-cloud-monitoring-and-observability|Intermediate', 'sr-cloud-engineer|f-cloud-stakeholder-management|Advanced',
  'sr-cloud-engineer|f-cloud-design-and-deployment-solution-cloud|Advanced', 'sr-cloud-engineer|f-cloud-process-optimization|Intermediate',
  'sr-cloud-engineer|f-cloud-technical-problem-solving|Advanced', 'sr-cloud-engineer|f-cloud-risk-management|Intermediate',
  'sr-cloud-engineer|f-cloud-customer-focus|Advanced', 'sr-cloud-engineer|f-cloud-project-planning|Advanced',
  'sr-cloud-engineer|f-cloud-technical-writing|Advanced', 'sr-cloud-engineer|f-cloud-cost-optimization|Advanced',
  'sr-cloud-engineer|f-cloud-design-architect|Expert', 'sr-cloud-engineer|f-cloud-automation-and-orchestration|Advanced',
  'sr-cloud-engineer|f-cloud-cloud-strategy-and-roadmap|Intermediate', 'sr-cloud-engineer|f-cloud-risk-operations|Intermediate',
  'sr-cloud-engineer|s-control-and-monitoring|Advanced', 'sr-cloud-engineer|s-decision-making-facilitation|Intermediate',
  'sr-cloud-engineer|s-initiative|Advanced', 'sr-cloud-engineer|s-leadership|Advanced',
  'sr-cloud-engineer|s-project-management|Advanced', 'sr-cloud-engineer|s-negotiation|Intermediate',
  'sr-cloud-engineer|s-problem-solving|Expert', 'sr-cloud-engineer|s-result-orientation|Advanced',
  'sr-cloud-engineer|h-cloud-cloud-fundamentals|Advanced', 'sr-cloud-engineer|h-cloud-cloud-security|Advanced',
  'sr-cloud-engineer|h-cloud-automation-ci-cd|Advanced', 'sr-cloud-engineer|h-cloud-system-administration|Advanced',
  'sr-cloud-engineer|h-cloud-networking-and-connectivity|Advanced', 'sr-cloud-engineer|h-cloud-infraestructure-as-a-code|Advanced',
  'sr-cloud-engineer|h-cloud-scripting-and-programming|Advanced', 'sr-cloud-engineer|h-cloud-database-management|Intermediate',
  'sr-cloud-engineer|h-cloud-containers-and-orchestration|Advanced', 'sr-cloud-engineer|h-cloud-agile-methodologies|Intermediate',
  'sr-cloud-engineer|h-cloud-monitoring-and-observability|Intermediate', 'manager-cloud-engineering|f-cloud-stakeholder-management|Advanced',
  'manager-cloud-engineering|f-cloud-process-optimization|Advanced', 'manager-cloud-engineering|f-cloud-technical-problem-solving|Intermediate',
  'manager-cloud-engineering|f-cloud-risk-management|Basic', 'manager-cloud-engineering|f-cloud-customer-focus|Advanced',
  'manager-cloud-engineering|f-cloud-project-planning|Advanced', 'manager-cloud-engineering|f-cloud-cost-optimization|Advanced',
  'manager-cloud-engineering|f-cloud-cloud-strategy-and-roadmap|Advanced', 'manager-cloud-engineering|f-cloud-people-and-talent-management|Advanced',
  'manager-cloud-engineering|f-cloud-capacity-and-resource-management|Advanced', 'manager-cloud-engineering|f-cloud-portfolio-and-delivery-governance|Advanced',
  'manager-cloud-engineering|f-cloud-internal-teams-and-partner-management|Advanced', 'manager-cloud-engineering|s-control-and-monitoring|Advanced',
  'manager-cloud-engineering|s-decision-making-facilitation|Advanced', 'manager-cloud-engineering|s-initiative|Advanced',
  'manager-cloud-engineering|s-leadership|Advanced', 'manager-cloud-engineering|s-project-management|Expert',
  'manager-cloud-engineering|s-negotiation|Expert', 'manager-cloud-engineering|s-problem-solving|Advanced',
  'manager-cloud-engineering|s-result-orientation|Advanced', 'manager-cloud-engineering|h-cloud-cloud-fundamentals|Advanced',
  'manager-cloud-engineering|h-cloud-cloud-security|Advanced', 'manager-cloud-engineering|h-cloud-automation-ci-cd|Intermediate',
  'manager-cloud-engineering|h-cloud-system-administration|Advanced', 'manager-cloud-engineering|h-cloud-networking-and-connectivity|Intermediate',
  'manager-cloud-engineering|h-cloud-infraestructure-as-a-code|Intermediate', 'manager-cloud-engineering|h-cloud-agile-methodologies|Advanced',
  'manager-cloud-engineering|h-cloud-monitoring-and-observability|Advanced', 'software-engineer-ic1|f-engineering-feature-implementation-software-craftsmanship|Basic',
  'software-engineer-ic1|f-engineering-software-architecture-technical-design|Basic', 'software-engineer-ic1|f-engineering-quality-metrics-continuous-improvement|Basic',
  'software-engineer-ic1|f-engineering-testing-verification-ownership|Basic', 'software-engineer-ic1|f-engineering-ci-cd-continuous-delivery|Basic',
  'software-engineer-ic1|f-engineering-delivery-commitment-technical-debt-management|Basic', 'software-engineer-ic1|f-engineering-cross-team-integration-stakeholder-collaboration|Basic',
  'software-engineer-ic1|f-engineering-technical-mentorship-engineering-practice-leadership|Basic', 'software-engineer-ic1|s-problem-solving|Basic',
  'software-engineer-ic1|s-decision-making|Basic', 'software-engineer-ic1|s-effective-communication|Basic',
  'software-engineer-ic1|s-knowledge-transfer|Basic', 'software-engineer-ic1|s-teamwork|Basic',
  'software-engineer-ic1|s-continuous-learning|Basic', 'software-engineer-ic1|s-self-management|Basic',
  'software-engineer-ic1|h-engineering-programming-languages-development-platforms|Basic', 'software-engineer-ic1|h-engineering-object-oriented-design-patterns-clean-code|Basic',
  'software-engineer-ic1|h-engineering-software-architecture-system-design|Basic', 'software-engineer-ic1|h-engineering-non-functional-requirements-technical-risk-security|Basic',
  'software-engineer-ic1|h-engineering-software-testing-test-driven-development|Basic', 'software-engineer-ic1|h-engineering-version-control-ci-cd-devops-practice|Basic',
  'software-engineer-ic1|h-engineering-debugging-root-cause-analysis|Basic', 'software-engineer-ic1|h-engineering-agile-scrum-practice|Basic',
  'software-engineer-ic2|f-engineering-feature-implementation-software-craftsmanship|Intermediate', 'software-engineer-ic2|f-engineering-software-architecture-technical-design|Intermediate',
  'software-engineer-ic2|f-engineering-quality-metrics-continuous-improvement|Intermediate', 'software-engineer-ic2|f-engineering-testing-verification-ownership|Intermediate',
  'software-engineer-ic2|f-engineering-ci-cd-continuous-delivery|Intermediate', 'software-engineer-ic2|f-engineering-delivery-commitment-technical-debt-management|Intermediate',
  'software-engineer-ic2|f-engineering-cross-team-integration-stakeholder-collaboration|Intermediate', 'software-engineer-ic2|f-engineering-technical-mentorship-engineering-practice-leadership|Intermediate',
  'software-engineer-ic2|s-problem-solving|Intermediate', 'software-engineer-ic2|s-decision-making|Intermediate',
  'software-engineer-ic2|s-effective-communication|Intermediate', 'software-engineer-ic2|s-knowledge-transfer|Intermediate',
  'software-engineer-ic2|s-teamwork|Intermediate', 'software-engineer-ic2|s-continuous-learning|Intermediate',
  'software-engineer-ic2|s-self-management|Intermediate', 'software-engineer-ic2|h-engineering-programming-languages-development-platforms|Intermediate',
  'software-engineer-ic2|h-engineering-object-oriented-design-patterns-clean-code|Intermediate', 'software-engineer-ic2|h-engineering-software-architecture-system-design|Intermediate',
  'software-engineer-ic2|h-engineering-non-functional-requirements-technical-risk-security|Intermediate', 'software-engineer-ic2|h-engineering-software-testing-test-driven-development|Intermediate',
  'software-engineer-ic2|h-engineering-version-control-ci-cd-devops-practice|Intermediate', 'software-engineer-ic2|h-engineering-debugging-root-cause-analysis|Intermediate',
  'software-engineer-ic2|h-engineering-agile-scrum-practice|Intermediate', 'software-engineer-ic3|f-engineering-feature-implementation-software-craftsmanship|Advanced',
  'software-engineer-ic3|f-engineering-software-architecture-technical-design|Advanced', 'software-engineer-ic3|f-engineering-quality-metrics-continuous-improvement|Advanced',
  'software-engineer-ic3|f-engineering-testing-verification-ownership|Advanced', 'software-engineer-ic3|f-engineering-ci-cd-continuous-delivery|Advanced',
  'software-engineer-ic3|f-engineering-delivery-commitment-technical-debt-management|Advanced', 'software-engineer-ic3|f-engineering-cross-team-integration-stakeholder-collaboration|Advanced',
  'software-engineer-ic3|f-engineering-technical-mentorship-engineering-practice-leadership|Advanced', 'software-engineer-ic3|s-problem-solving|Advanced',
  'software-engineer-ic3|s-decision-making|Advanced', 'software-engineer-ic3|s-effective-communication|Advanced',
  'software-engineer-ic3|s-knowledge-transfer|Advanced', 'software-engineer-ic3|s-teamwork|Advanced',
  'software-engineer-ic3|s-continuous-learning|Advanced', 'software-engineer-ic3|s-self-management|Advanced',
  'software-engineer-ic3|h-engineering-programming-languages-development-platforms|Advanced', 'software-engineer-ic3|h-engineering-object-oriented-design-patterns-clean-code|Advanced',
  'software-engineer-ic3|h-engineering-software-architecture-system-design|Advanced', 'software-engineer-ic3|h-engineering-non-functional-requirements-technical-risk-security|Advanced',
  'software-engineer-ic3|h-engineering-software-testing-test-driven-development|Advanced', 'software-engineer-ic3|h-engineering-version-control-ci-cd-devops-practice|Advanced',
  'software-engineer-ic3|h-engineering-debugging-root-cause-analysis|Advanced', 'software-engineer-ic3|h-engineering-agile-scrum-practice|Advanced',
  'staff-software-engineer-ic4|f-engineering-feature-implementation-software-craftsmanship|Expert', 'staff-software-engineer-ic4|f-engineering-software-architecture-technical-design|Expert',
  'staff-software-engineer-ic4|f-engineering-quality-metrics-continuous-improvement|Expert', 'staff-software-engineer-ic4|f-engineering-testing-verification-ownership|Expert',
  'staff-software-engineer-ic4|f-engineering-ci-cd-continuous-delivery|Expert', 'staff-software-engineer-ic4|f-engineering-delivery-commitment-technical-debt-management|Expert',
  'staff-software-engineer-ic4|f-engineering-cross-team-integration-stakeholder-collaboration|Expert', 'staff-software-engineer-ic4|f-engineering-technical-mentorship-engineering-practice-leadership|Expert',
  'staff-software-engineer-ic4|s-problem-solving|Expert', 'staff-software-engineer-ic4|s-decision-making|Expert',
  'staff-software-engineer-ic4|s-effective-communication|Expert', 'staff-software-engineer-ic4|s-knowledge-transfer|Expert',
  'staff-software-engineer-ic4|s-teamwork|Expert', 'staff-software-engineer-ic4|s-continuous-learning|Expert',
  'staff-software-engineer-ic4|s-self-management|Expert', 'staff-software-engineer-ic4|s-negotiation|Advanced',
  'staff-software-engineer-ic4|h-engineering-programming-languages-development-platforms|Expert', 'staff-software-engineer-ic4|h-engineering-object-oriented-design-patterns-clean-code|Expert',
  'staff-software-engineer-ic4|h-engineering-software-architecture-system-design|Expert', 'staff-software-engineer-ic4|h-engineering-non-functional-requirements-technical-risk-security|Expert',
  'staff-software-engineer-ic4|h-engineering-software-testing-test-driven-development|Expert', 'staff-software-engineer-ic4|h-engineering-version-control-ci-cd-devops-practice|Expert',
  'staff-software-engineer-ic4|h-engineering-debugging-root-cause-analysis|Expert', 'staff-software-engineer-ic4|h-engineering-agile-scrum-practice|Expert',
];

function main(workbook: ExcelScript.Workbook): string {
  const borrar = MODO === 'borrar';
  const salida: string[] = [];
  // Lo que hay que cambiar se anota primero y se aplica al final, todo escrito
  // aquí en `main`: Office Scripts solo espera las llamadas a Excel que ve
  // directamente en `main` (la misma regla que CDP-Motor). Desde otra función,
  // los borrados se perdían.
  const borrados: Borrado[] = [];
  const celdas: Celda[] = [];
  salida.push(borrar ? 'MODO BORRAR: se aplican los cambios.' : 'MODO REVISAR: no se cambia nada.');

  const cargosV6 = indice(V6_CARGOS);
  const habV6 = indice(V6_HABILIDADES);
  const nivelV6: { [par: string]: string } = {};
  for (let i = 0; i < V6_NIVELES.length; i += 1) {
    const partes = V6_NIVELES[i].split('|');
    nivelV6[partes[0] + '|' + partes[1]] = partes[2];
  }

  /* ---- Administradores: quiénes se quedan ---- */
  const admins = leer(workbook, 'Administradores');
  const quedan: { [id: string]: boolean } = {};
  let nAdmins = 0;
  if (admins) {
    const cPersona = admins.columnas.indexOf('persona_id');
    const cActivo = admins.columnas.indexOf('activo');
    for (let i = 0; i < admins.filas.length; i += 1) {
      const id = String(admins.filas[i][cPersona]);
      if (id && (cActivo < 0 || esVerdad(admins.filas[i][cActivo]))) { quedan[id] = true; nAdmins += 1; }
    }
  }
  if (!nAdmins) {
    salida.push('ALTO: no hay administradores activos. No se borra nada: nadie podría entrar después.');
    return terminar(salida);
  }

  /* ---- Personas ---- */
  const personas = leer(workbook, 'Personas');
  if (personas) {
    const cId = personas.columnas.indexOf('id');
    const cCargo = personas.columnas.indexOf('cargo_id');
    const borrarFilas: number[] = [];
    const ajustar: number[] = [];
    for (let i = 0; i < personas.filas.length; i += 1) {
      if (quedan[String(personas.filas[i][cId])]) ajustar.push(i); else borrarFilas.push(i);
    }
    salida.push('Personas: se quedan ' + ajustar.length + ' (administradores); se borran ' + borrarFilas.length + '.');
    if (ajustar.length < nAdmins) salida.push('  Aviso: ' + (nAdmins - ajustar.length) + ' administrador(es) no están en Personas.');
    if (borrar) {
      for (let k = 0; k < ajustar.length; k += 1) {
        const i = ajustar[k];
        anotarCelda(celdas, personas, i, 'lider_id', '');
        anotarCelda(celdas, personas, i, 'equipo_id', '');
        anotarCelda(celdas, personas, i, 'activo', true);
        if (cCargo >= 0 && !cargosV6[String(personas.filas[i][cCargo])]) anotarCelda(celdas, personas, i, 'cargo_id', '');
      }
      borrados.push(nuevoBorrado('Personas', borrarFilas));
    }
  }

  /* ---- Tablas que se vacían ---- */
  for (let t = 0; t < VACIAR.length; t += 1) {
    const datos = leer(workbook, VACIAR[t]);
    if (!datos) { salida.push(VACIAR[t] + ': no existe (nada que hacer).'); continue; }
    salida.push(VACIAR[t] + ': se borran ' + datos.filas.length + ' filas.');
    if (datos.filas.length) borrados.push(nuevoBorrado(VACIAR[t], rango(datos.filas.length)));
  }

  /* ---- Catálogo: cargos y habilidades fuera del V6 ---- */
  const cargos = leer(workbook, 'Cargos');
  const cargosFuera: { [id: string]: boolean } = {};
  if (cargos) {
    const cId = cargos.columnas.indexOf('id');
    const cNombre = cargos.columnas.indexOf('nombre');
    const cArea = cargos.columnas.indexOf('area');
    const filas: number[] = [];
    for (let i = 0; i < cargos.filas.length; i += 1) {
      const id = String(cargos.filas[i][cId]);
      if (cargosV6[id]) continue;
      cargosFuera[id] = true;
      filas.push(i);
      salida.push('  Cargo fuera del V6: ' + String(cargos.filas[i][cNombre]) + ' (área ' + String(cargos.filas[i][cArea]) + ')');
    }
    salida.push('Cargos: se borran ' + filas.length + ' que no son del modelo V6.');
    borrados.push(nuevoBorrado('Cargos', filas));
  }

  const habilidades = leer(workbook, 'Habilidades');
  const habFuera: { [id: string]: boolean } = {};
  if (habilidades) {
    const cId = habilidades.columnas.indexOf('id');
    const cDep = habilidades.columnas.indexOf('departamento');
    const porArea: { [area: string]: number } = {};
    const filas: number[] = [];
    for (let i = 0; i < habilidades.filas.length; i += 1) {
      const id = String(habilidades.filas[i][cId]);
      if (habV6[id]) continue;
      habFuera[id] = true;
      filas.push(i);
      const area = String(habilidades.filas[i][cDep] || '(sin área)');
      porArea[area] = (porArea[area] || 0) + 1;
    }
    const areas = Object.keys(porArea);
    for (let a = 0; a < areas.length; a += 1) salida.push('  Habilidades fuera del V6 en ' + areas[a] + ': ' + porArea[areas[a]]);
    salida.push('Habilidades: se borran ' + filas.length + ' que no son del modelo V6.');
    borrados.push(nuevoBorrado('Habilidades', filas));
  }

  const niveles = leer(workbook, 'CargoHabilidades');
  if (niveles) {
    const cCargo = niveles.columnas.indexOf('cargo_id');
    const cSkill = niveles.columnas.indexOf('skill_id');
    const cNivel = niveles.columnas.indexOf('nivel_esperado');
    const filas: number[] = [];
    let distintos = 0;
    let agregados = 0;
    const vistos: { [par: string]: boolean } = {};
    for (let i = 0; i < niveles.filas.length; i += 1) {
      const cargo = String(niveles.filas[i][cCargo]);
      const skill = String(niveles.filas[i][cSkill]);
      if (cargosFuera[cargo] || habFuera[skill] || !cargosV6[cargo] || !habV6[skill]) { filas.push(i); continue; }
      const par = cargo + '|' + skill;
      vistos[par] = true;
      const v6 = nivelV6[par];
      if (v6 === undefined) agregados += 1;
      else if (String(niveles.filas[i][cNivel]) !== v6) distintos += 1;
    }
    let faltan = 0;
    const paresV6 = Object.keys(nivelV6);
    for (let k = 0; k < paresV6.length; k += 1) if (!vistos[paresV6[k]]) faltan += 1;
    salida.push('Niveles esperados: se borran ' + filas.length + ' de cargos o habilidades fuera del V6.');
    salida.push('  En cargos del V6 (no se tocan): ' + distintos + ' con otro nivel, ' + agregados + ' agregados y ' + faltan + ' quitados respecto al V6.');
    borrados.push(nuevoBorrado('CargoHabilidades', filas));
  }

  /* ---- Equipos: ya no se usan; la hoja se borra entera ---- */
  const hojaEquipos = workbook.getWorksheet('Equipos');
  salida.push(hojaEquipos ? 'Equipos: se borra la hoja (el portal ya no usa equipos).' : 'Equipos: la hoja ya no existe.');

  /* ---- Aplicar: celdas primero, después los borrados de abajo hacia arriba ---- */
  if (borrar) {
    for (let k = 0; k < celdas.length; k += 1) {
      const tabla = workbook.getTable(celdas[k].tabla);
      if (tabla) tabla.getRangeBetweenHeaderAndTotal().getCell(celdas[k].fila, celdas[k].columna).setValue(celdas[k].valor);
    }
    for (let b = 0; b < borrados.length; b += 1) {
      const tabla = workbook.getTable(borrados[b].tabla);
      if (!tabla) continue;
      const bloques = bloquesDeAbajoArriba(borrados[b].indices);
      for (let k = 0; k < bloques.length; k += 1) tabla.deleteRowsAt(bloques[k][0], bloques[k][1]);
    }
    if (hojaEquipos) hojaEquipos.delete();
  }

  /* ---- Auditoría: una fila que marca la limpieza ---- */
  const auditoria = workbook.getTable('Auditoria');
  if (auditoria) {
    salida.push('Auditoría: se conserva; se agrega una fila que marca la limpieza.');
    if (borrar) {
      const columnas = auditoria.getHeaderRowRange().getValues()[0].map((c) => String(c));
      const ahora = Date.now();
      const fila: (string | number | boolean)[] = [];
      for (let c = 0; c < columnas.length; c += 1) fila.push(valorAuditoria(columnas[c], ahora, salida));
      auditoria.addRows(-1, [fila]);
    }
  }

  salida.push(borrar ? 'Listo. Los administradores ya pueden cargar los datos nuevos.' : 'Si esto está bien, cambia MODO a \'borrar\' y ejecútalo otra vez.');
  return terminar(salida);
}

/* ---- Ayudas ---- */

interface Datos {
  nombre: string;
  columnas: string[];
  filas: (string | number | boolean)[][];
}

function leer(workbook: ExcelScript.Workbook, nombre: string): Datos | null {
  const tabla = workbook.getTable(nombre);
  if (!tabla) return null;
  const columnas = tabla.getHeaderRowRange().getValues()[0].map((c) => String(c));
  const n = tabla.getRowCount();
  const filas = n > 0 ? tabla.getRangeBetweenHeaderAndTotal().getValues() : [];
  const datos: Datos = { nombre: nombre, columnas: columnas, filas: filas };
  return datos;
}

interface Borrado { tabla: string; indices: number[]; }
interface Celda { tabla: string; fila: number; columna: number; valor: string | boolean; }

function nuevoBorrado(tabla: string, indices: number[]): Borrado {
  const b: Borrado = { tabla: tabla, indices: indices };
  return b;
}

function anotarCelda(celdas: Celda[], datos: Datos, fila: number, columna: string, valor: string | boolean): void {
  const c = datos.columnas.indexOf(columna);
  if (c < 0) return;
  const celda: Celda = { tabla: datos.nombre, fila: fila, columna: c, valor: valor };
  celdas.push(celda);
}

/** [inicio, cantidad] de cada bloque de filas seguidas, del último al primero. */
function bloquesDeAbajoArriba(indices: number[]): number[][] {
  const orden = indices.slice().sort((a, b) => a - b);
  const bloques: number[][] = [];
  let fin = orden.length - 1;
  while (fin >= 0) {
    let ini = fin;
    while (ini > 0 && orden[ini - 1] === orden[ini] - 1) ini -= 1;
    bloques.push([orden[ini], orden[fin] - orden[ini] + 1]);
    fin = ini - 1;
  }
  return bloques;
}

function rango(n: number): number[] {
  const r: number[] = [];
  for (let i = 0; i < n; i += 1) r.push(i);
  return r;
}

function indice(lista: string[]): { [id: string]: boolean } {
  const r: { [id: string]: boolean } = {};
  for (let i = 0; i < lista.length; i += 1) r[lista[i]] = true;
  return r;
}

function esVerdad(v: string | number | boolean): boolean {
  if (typeof v === 'boolean') return v;
  if (typeof v === 'number') return v !== 0;
  const t = String(v).trim().toLowerCase();
  return t === 'true' || t === 'verdadero' || t === '1' || t === 'sí' || t === 'si';
}

function valorAuditoria(columna: string, ahora: number, salida: string[]): string | number {
  if (columna === 'ts') return ahora;
  if (columna === 'fecha') return new Date(ahora).toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
  if (columna === 'actor_id') return 'sistema';
  if (columna === 'actor_nombre') return 'Limpieza de datos de prueba';
  if (columna === 'accion') return 'limpieza';
  if (columna === 'entidad') return 'config';
  if (columna === 'entidad_nombre') return 'Datos de prueba';
  if (columna === 'detalle') return salida.slice(1).join(' / ').slice(0, 1000);
  return '';
}

function terminar(salida: string[]): string {
  const texto = salida.join('\n');
  console.log(texto);
  return texto;
}
