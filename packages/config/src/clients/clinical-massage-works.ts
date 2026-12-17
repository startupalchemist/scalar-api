import type { ClientConfig } from "../types";
import { reignServicesConfig } from "./reign-services";

// Clinical workspace uses its own database and the clinical router. Generic
// contractor modules remain disabled until their clinical workflows are ready.
export const clinicalMassageWorksConfig: ClientConfig = {
  ...reignServicesConfig,
  key: "clinical-massage-works",
  displayName: "Clinical Massage Works",
  vertical: "wellness",
  theme: {
    mode: "light",
    primaryColor: "#306C70",
    secondaryColor: "#193B40",
    accentColor: "#E8C8A0",
    backgroundColor: "#F7F3EC",
    textColor: "#193B40",
  },
  modules: {
    cms: false, auth: true, leads: false, blog: false, services: false,
    gallery: false, ratings: false, webhooks: false, seo: false,
    notifications: false, marketingAutomation: false, ecommerce: false,
    artCommissions: false, contractorPortal: false, crm: false, calendar: false,
    pricing: false, chat: false,
  },
  leadPipeline: { vertical: "wellness", statuses: ["new", "contacted", "closed"] },
  leadForm: [
    { key: "name", label: "Name", required: true, input: "text" },
    { key: "email", label: "Email", required: true, input: "email" },
    { key: "phone", label: "Phone", required: false, input: "phone" },
  ],
  serviceSlugs: [],
  seoFocus: ["massage services"],
  frontend: { ...reignServicesConfig.frontend, notes: ["Clinical staging; use clinical API routes."] },
  cms: {
    ...reignServicesConfig.cms,
    collections: [], enabledKinds: [], publishChannels: [],
    blogIndexKinds: [], subscriberUpdateKinds: [],
    newsletter: { ...reignServicesConfig.cms.newsletter, enabled: false },
    seo: { aiAssistedMetadata: false, aiAssistedInternalLinking: false, aiAssistedSchemaMarkup: false },
  },
  deployment: { backendNamespace: "clinical-massage-works", frontendAppName: "clinical-massage-works" },
};
