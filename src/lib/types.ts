export type UserType = "internal" | "external";
export type Locale = "en" | "fr";
export type ThemePref = "light" | "dark";

export type User = {
  id: number;
  name: string;
  email: string;
  password: string;
  user_type: UserType;
  title: string | null;
  phone: string | null;
  is_active: number;
  is_admin: number;
  avatar_initials: string | null;
  locale: Locale;
  theme: ThemePref;
  all_clients: number;
  must_change_password: number;
  tutorial_done: number;
  created_at: Date;
  /** Set on a test account (a staff member's own client login): the id of that staff member. */
  test_of?: number | null;
};

export type ViewAsMode = "admin" | "staff" | "client";

export type SessionUser = Omit<User, "password"> & {
  view_as?: ViewAsMode;
};

export type Client = {
  id: number;
  name: string;
  company_name: string;
  email: string | null;
  phone: string | null;
  address: string | null;
  city: string | null;
  state: string | null;
  zip: string | null;
  notes: string | null;
  status: string;
  created_at: Date;
};

export type Project = {
  id: number;
  client_id: number;
  name: string;
  project_number: string;
  description: string | null;
  status: string;
  phase: string;
  project_type: string | null;
  address: string | null;
  city: string | null;
  start_date: string | null;
  end_date: string | null;
  budget: number;
  spent: number;
  sort_order: number;
  geo_lat: number | null;
  geo_lng: number | null;
  geo_radius_m: number | null;
  require_geofence: number;
  /** Hex color owned by this project while it is running (see project-colors.ts). */
  color: string | null;
  /** 1 = visible to the client; 0 = unpublished (staff only). */
  published: number;
  /** 1 = the phase was set by hand and holds until the schedule reaches its next phase. */
  phase_manual?: number;
  phase_manual_key?: string | null;
  created_at: Date;
  /** Added by withProjectMoney: real cost kept apart (budget = accepted quotes, spent = paid invoices). */
  cost?: number;
  invoiced?: number;
  paid?: number;
};

export type TimePunch = {
  id: number;
  user_id: number;
  project_id: number;
  kind: "in" | "out";
  punched_at: string;
  lat: number | null;
  lng: number | null;
  accuracy: number | null;
  distance_m: number | null;
  status: string;
  note: string | null;
  created_at: Date;
};

export type BoardColumn = {
  id: number;
  slug: string;
  label: string;
  sort_order: number;
  is_system: number;
  color: string;
  created_at: Date;
};

export type Permission = {
  id: number;
  user_id: number;
  module: string;
  scope_type: string;
  scope_id: number;
  can_view: number;
  can_create: number;
  can_edit: number;
  can_delete: number;
};

export type AccessGroupAudience = "internal" | "external" | "both";

export type AccessGroup = {
  id: number;
  name: string;
  description: string | null;
  audience: AccessGroupAudience;
  all_clients: number;
  /** The company a client group belongs to. */
  client_id?: number | null;
  created_at: Date;
};

export type AccessGroupPermission = {
  id: number;
  group_id: number;
  module: string;
  can_view: number;
  can_create: number;
  can_edit: number;
  can_delete: number;
};

export type AccessGroupClient = {
  id: number;
  group_id: number;
  client_id: number;
};

export type GroupProject = {
  id: number;
  group_id: number;
  project_id: number;
};

export type UserAccessGroup = {
  id: number;
  user_id: number;
  group_id: number;
};

export type UserClient = {
  id: number;
  user_id: number;
  client_id: number;
};

export type BillingKind = "invoice" | "quote";

export type InvoiceLine = {
  description: string;
  quantity: number;
  unit: string;
  unit_price: number;
};

export type BillingDocument = {
  id: number;
  client_id: number;
  project_id: number | null;
  kind: BillingKind;
  number: string;
  title: string;
  description: string | null;
  amount: number;
  status: string;
  issued_on: string | null;
  due_on: string | null;
  notes: string | null;
  source_quote_id: number | null;
  line_items: string | null;
  subtotal: number | null;
  tax_gst: number | null;
  tax_qst: number | null;
  po_number: string | null;
  sent_at: string | null;
  sent_to: string | null;
  signed_by: string | null;
  signed_at: string | null;
  signature: string | null;
  created_at: Date;
};

export type CompanyProfile = {
  legal_name: string;
  address: string;
  city: string;
  province: string;
  postal: string;
  phone: string;
  email: string;
  gst: string;
  qst: string;
};

export type SmtpSettings = {
  host: string;
  port: string;
  username: string;
  password: string;
  from_name: string;
  from_email: string;
  secure: boolean;
  /** Public address of the portal, used to build links in emails (e.g. password reset). */
  portal_url?: string;
};

/** Text messages go out through a Twilio account. The auth token is kept under api_key so the server redacts it like other secrets. */
export type SmsSettings = {
  enabled: boolean;
  account_sid: string;
  api_key: string;
  /** The Twilio number (or sender id) messages come from, e.g. +15145550100. */
  from: string;
};

export type AiSettings = {
  enabled: boolean;
  /** gemini (free tier available) or anthropic (Claude). The server's .env overrides this. */
  provider: "gemini" | "anthropic";
  /** API key. Stored on the server; the browser only ever sees a masked value. */
  api_key: string;
  /** Empty = the provider's default model. */
  model: string;
};

export type EmailTemplateKey = "send_invoice" | "send_quote" | "follow_up" | "password_reset" | "project_access";

export type EmailTemplate = {
  key: EmailTemplateKey;
  /** The French text (the default language of the portal). */
  subject: string;
  body: string;
  /** English version, for the templates that are sent in the recipient's own language. */
  subject_en?: string;
  body_en?: string;
};

export type EmailTemplates = Record<EmailTemplateKey, EmailTemplate>;

export type QuickBooksSettings = {
  client_id: string;
  client_secret: string;
  realm_id: string;
  environment: "sandbox" | "production";
  connected: boolean;
  last_sync: string | null;
};

export type SharePointSettings = {
  tenant_id: string;
  client_id: string;
  client_secret: string;
  site_url: string;
  drive_id: string;
  library_name: string;
  connected: boolean;
};

export type SharePointFolder = {
  id: number;
  project_id: number;
  name: string;
  sp_item_id: string;
  sp_drive_id: string;
  path: string;
  created_at: Date;
};

export type SharePointShare = {
  id: number;
  folder_id: number;
  client_id: number;
  item_id: string;
  /** null = the whole company; otherwise a right for this one client user. */
  user_id: number | null;
  /** Set when the right belongs to an access group (client_id is then -1). */
  group_id?: number | null;
  can_view: number;
  can_upload: number;
  can_edit: number;
  created_at: Date;
};

export type Action = "view" | "create" | "edit" | "delete";

export type ModuleId =
  | "dashboard"
  | "calendar"
  | "budget"
  | "tasks"
  | "documents"
  | "rfis"
  | "change_orders"
  | "daily_logs"
  | "punch"
  | "safety"
  | "team"
  | "reports"
  | "clients"
  | "users"
  | "billing"
  | "notes"
  | "forms"
  | "qrt"
  | "project_billing"
  | "tasks_bulk"
  | "app_overview"
  | "app_dashboard"
  | "app_all_projects"
  | "app_reports"
  | "app_client"
  | "app_client_projects"
  | "app_client_documents"
  | "app_notebook"
  | "app_calendar"
  | "app_punch"
  | "app_timesheets"
  | "app_expenses"
  | "app_finance"
  | "app_billing_mgmt"
  | "app_client_acct"
  | "app_client_billing"
  /** Marks that a client user's pages and actions were set (by their own rights or a group's); without it a client has the standard set. */
  | "client_rights";

export type QuoteChangeStatus = "requested" | "proposed" | "approved" | "rejected" | "cancelled";

/** A client change request on a quote, or an add-on annex priced by FRX. */
export type QuoteChange = {
  id: number;
  quote_id: number;
  client_id: number;
  number: string;
  origin: "client" | "staff";
  status: QuoteChangeStatus;
  title: string;
  description: string | null;
  line_items: string | null;
  subtotal: number | null;
  tax_gst: number | null;
  tax_qst: number | null;
  amount: number;
  requested_by: number | null;
  requested_at: string | null;
  proposed_by: number | null;
  proposed_at: string | null;
  decided_by: number | null;
  decided_at: string | null;
  signed_by: string | null;
  signature: string | null;
  staff_seen: number;
  created_at: Date;
};

/** An invoice or quote uploaded as a file. A row with parent_id is an annex of that quote. */
export type BillingFile = {
  id: number;
  /** "supplier" = a supplier invoice kept as a private cost document (never shown to clients). */
  kind: "invoice" | "quote" | "supplier";
  client_id: number;
  project_id: number | null;
  parent_id: number | null;
  request_id: number | null;
  number: string;
  title: string;
  description: string | null;
  subtotal: number | null;
  tax_gst: number | null;
  tax_qst: number | null;
  amount: number;
  issued_on: string | null;
  due_on: string | null;
  /** The day the invoice was paid; null while it is not paid. */
  paid_on: string | null;
  status: string;
  published: number;
  /** The final approved version of a quote (no more versions after it). */
  is_final: number;
  /** An add-on to the final quote. */
  is_addon: number;
  /** 1 = time and material: no fixed amount. */
  time_material: number;
  file_name: string | null;
  file_type: string | null;
  file_size: number | null;
  ai_status: string;
  ai_notes: string | null;
  uploaded_by: number | null;
  accepted_by: string | null;
  accepted_at: string | null;
  /** Address the acceptance came from (reference only; staff see it). */
  accepted_ip: string | null;
  /** JSON list of the boxes where the client signs and dates the PDF. */
  sign_fields: string | null;
  signature: string | null;
  staff_seen: number;
  created_at: Date;
};

export type BillingRequest = {
  id: number;
  file_id: number;
  client_id: number;
  number: string;
  title: string;
  description: string | null;
  status: string;
  requested_by: number | null;
  requested_at: string | null;
  staff_seen: number;
  created_at: Date;
};

/** What the AI read from an uploaded document (a suggestion only). */
export type ExtractedDocument = {
  number?: string;
  title?: string;
  client_name?: string;
  issued_on?: string;
  due_on?: string;
  subtotal?: number;
  tax_gst?: number;
  tax_qst?: number;
  total?: number;
  confidence?: "high" | "medium" | "low";
  notes?: string;
};
