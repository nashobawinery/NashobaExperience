import { Router } from "express";
import fs from "fs";
import path from "path";
import { randomBytes, randomUUID } from "crypto";
import multer from "multer";
import sgMail from "@sendgrid/mail";
import { sql } from "drizzle-orm";
import { db } from "./db";
import { objectStorageClient } from "./objectStorage";
import { getGablesQuickBooksStatus, postQuickBooks, queryQuickBooks, uploadQuickBooksAttachment } from "./quickbooks-routes";
import { postAndPayGablesHealthcare } from "./gables-healthcare";
import { requirePlatformRole } from "./platformAuth";
import { registerUsFoodsRoutes } from "./us-foods-sync";
import { markPayableIfAlreadyPosted } from "./payable-posted";
import { sendStatementResult } from "./accounting-notice";
import { registerReconcileRoutes } from "./bank-reconcile";
import { registerCardSpendRoutes } from "./card-spend";
import { registerFarmCreditRoutes } from "./farm-credit";
import { registerBusinessTaxRoutes } from "./business-tax";
import { registerDepartmentRoutes } from "./department-statements";
import { registerAccountingTaskRoutes } from "./accounting-tasks";
import { registerFinancialAnalysisRoutes } from "./financial-analysis";
import { registerToastSalesRoutes } from "./toast-books";
import { registerFallIncentiveRoutes } from "./fall-incentive";
import { registerLaborRoutes } from "./labor-sync";
import { registerLaborReportRoutes } from "./labor-reports";
import { registerLaborFlagRoutes } from "./labor-flags";
import {
  cellarTraksQuickBooksBlock,
  ensureCellartraksBridgeColumns,
  listCellarTraksProductionVendors,
  maybeRoutePayableToCellarTraks,
  sendPayableToCellarTraks,
  setCellarTraksProductionVendor,
} from "./cellartraks-bridge";

const router = Router();
const isAdmin = requirePlatformRole(["super_admin"]);
let prepared = false;

const billDir = path.join(process.cwd(), "uploads", "accounting-bills");
const payableDir = path.join(process.cwd(), "uploads", "accounting-payables");

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const allowed = /^(application\/pdf|image\/(jpeg|png|webp|gif|heic|heif))$/i.test(file.mimetype)
      || /\.(pdf|jpe?g|png|webp|gif|heic|heif)$/i.test(file.originalname);
    if (!allowed) {
      cb(new Error("Upload a PDF or an image of the bill."));
      return;
    }
    cb(null, true);
  },
});

const documentUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const allowed = /^(application\/pdf|application\/msword|application\/vnd\.openxmlformats-officedocument\.wordprocessingml\.document|image\/(jpeg|png|webp))$/i.test(file.mimetype)
      || /\.(pdf|docx?|jpe?g|png|webp)$/i.test(file.originalname);
    if (!allowed) {
      cb(new Error("Upload a PDF, Word document, or image."));
      return;
    }
    cb(null, true);
  },
});

const renewalThrough = "2027-04-30";

const unitedPrograms = [
  {
    category: "medical",
    planCode: "NavE2500i100LX21B",
    planName: "Navigate $2,500",
    network: "Navigate",
    sortOrder: 1,
    notes: "2026-27 enrollment package. Renewal medical premiums run May 1, 2026 through April 30, 2027. Employee + child is the same monthly premium as single + spouse. The October 2026 UnitedHealthcare census bills single coverage at $884.62.",
    benefits: {
      deductibleIn: "$2,500",
      deductibleOut: "Not covered",
      outOfPocketIn: "$5,000",
      outOfPocketOut: "Not covered",
      coinsuranceIn: "100%",
      coinsuranceOut: "Not covered",
      copayPcp: "$25",
      copaySpecialist: "$75",
      pharmacy: "RX4 ADVB",
    },
    rates: {
      effectiveThrough: renewalThrough,
      tiers: [
        { tier: "Employee", enrollment: null, current: 777.27, renewal: 884.62 },
        { tier: "Employee & Spouse", enrollment: null, current: 1524.55, renewal: 1739.26 },
        { tier: "Employee & Child", enrollment: null, current: null, renewal: 1739.26 },
        { tier: "Family", enrollment: null, current: null, renewal: 2593.88 },
      ],
    },
  },
  {
    category: "medical",
    planCode: "NavE3000i80LX21B",
    planName: "Navigate $3,000",
    network: "Navigate",
    sortOrder: 2,
    notes: "2026-27 enrollment package, plan NavE3000. Renewal single coverage is $764.63, which matches the October 2026 UnitedHealthcare census. Employee + child is the same monthly premium as single + spouse.",
    benefits: {
      deductibleIn: "$3,000",
      deductibleOut: "Not covered",
      outOfPocketIn: "$8,150",
      outOfPocketOut: "Not covered",
      coinsuranceIn: "80%",
      coinsuranceOut: "Not covered",
      copayPcp: "$25",
      copaySpecialist: "$75",
      pharmacy: "RX4 ADVB",
    },
    rates: {
      effectiveThrough: renewalThrough,
      tiers: [
        { tier: "Employee", enrollment: null, current: 663.63, renewal: 764.63 },
        { tier: "Employee & Spouse", enrollment: null, current: 1297.28, renewal: 1499.29 },
        { tier: "Employee & Child", enrollment: null, current: null, renewal: 1499.29 },
        { tier: "Family", enrollment: null, current: null, renewal: 2233.93 },
      ],
    },
  },
  {
    category: "medical",
    planCode: "P3000i100LX21B",
    planName: "Choice Plus $3,000",
    network: "Choice Plus",
    sortOrder: 3,
    notes: "2026-27 enrollment package, Choice Plus PPO. Renewal single coverage is $930.48 and single + spouse is $1,830.94, matching the October 2026 UnitedHealthcare census. Employee + child uses the single + spouse premium. Family is $2,731.45.",
    benefits: {
      deductibleIn: "$3,000",
      deductibleOut: "$6,000",
      outOfPocketIn: "$5,500",
      outOfPocketOut: "$11,000",
      coinsuranceIn: "100%",
      coinsuranceOut: "50%",
      copayPcp: "$25",
      copaySpecialist: "$75",
      pharmacy: "RX4 ADVB",
    },
    rates: {
      effectiveThrough: renewalThrough,
      tiers: [
        { tier: "Employee", enrollment: null, current: 813.10, renewal: 930.48 },
        { tier: "Employee & Spouse", enrollment: null, current: 1596.19, renewal: 1830.94 },
        { tier: "Employee & Child", enrollment: null, current: null, renewal: 1830.94 },
        { tier: "Family", enrollment: null, current: null, renewal: 2731.45 },
      ],
    },
  },
  {
    category: "dental",
    planCode: "37331",
    planName: "Passive PPO",
    network: "Passive PPO",
    sortOrder: 4,
    notes: "2026-27 enrollment package, dental 7331. Employee and employee + spouse renewal rates match the October 2026 UnitedHealthcare census ($41.80 and $83.58). Employee + child and family are the package rates. The company contribution is a flat monthly amount by tenure, not a percent of premium.",
    benefits: {
      planType: "100/80/50/50 PASSIVE PPO $50/$100/$1,000",
      annualMaxIn: "$1,000",
      annualMaxOut: "$1,000",
      orthoLifetime: "N/A",
      deductibleIndividual: "$50",
      deductibleFamily: "$100",
      waitingPeriod: "None",
      services: [
        { name: "Preventive", inNetwork: "100%", outOfNetwork: "100%" },
        { name: "Basic", inNetwork: "80%", outOfNetwork: "80%" },
        { name: "Endodontics", inNetwork: "80%", outOfNetwork: "80%" },
        { name: "Periodontics", inNetwork: "80%", outOfNetwork: "80%" },
        { name: "Oral surgery", inNetwork: "80%", outOfNetwork: "80%" },
        { name: "Major", inNetwork: "50%", outOfNetwork: "50%" },
        { name: "Orthodontia", inNetwork: "N/A", outOfNetwork: "N/A" },
      ],
    },
    rates: {
      effectiveThrough: renewalThrough,
      rateGuarantee: "12 months",
      changePercent: 5,
      monthlyPremiumCurrent: 437.89,
      monthlyPremiumRenewal: 459.78,
      tiers: [
        { tier: "Employee", enrollment: 10, current: 39.81, renewal: 41.80 },
        { tier: "Employee & Spouse", enrollment: 1, current: 79.60, renewal: 83.58 },
        { tier: "Employee & Child", enrollment: 0, current: 82.58, renewal: 94.74 },
        { tier: "Employee & Family", enrollment: 0, current: 138.73, renewal: 143.60 },
      ],
    },
  },
  {
    category: "vision",
    planCode: "S1006",
    planName: "Vision S1006",
    network: "UnitedHealthcare Vision",
    sortOrder: 5,
    notes: "2026-27 enrollment package, vision S1006. Employees pay the full premium. The company does not contribute. Employee and employee + spouse match the October 2026 census ($6.27 and $11.90). Employee + child is $13.96 in the package.",
    benefits: {
      planType: "12/12/10/8/10/$25/s/$30/$105",
      examCopay: "$10",
      materialsCopay: "$25",
      frameAllowance: "$130",
      electiveContacts: "$105",
      contactFitEval: "$30",
      necessaryContacts: "$210",
      frequency: "Exam, lenses, frame, and contact lens fit each once per 12 months",
      outOfNetwork: [
        { name: "Exam", amount: "Up to $40" },
        { name: "Eyeglass lenses", amount: "Up to $40" },
        { name: "Frame", amount: "Up to $45" },
        { name: "Elective contact lens", amount: "Up to $80" },
        { name: "Necessary contact lens", amount: "Up to $210" },
      ],
    },
    rates: {
      effectiveThrough: renewalThrough,
      rateGuarantee: "24 months",
      changePercent: 0,
      monthlyPremiumCurrent: 48.88,
      monthlyPremiumRenewal: 48.88,
      tiers: [
        { tier: "Employee", enrollment: 6, current: 6.27, renewal: 6.27 },
        { tier: "Employee & Spouse", enrollment: 2, current: 11.90, renewal: 11.90 },
        { tier: "Employee & Child", enrollment: 0, current: 13.96, renewal: 13.96 },
        { tier: "Employee & Family", enrollment: 0, current: 19.65, renewal: 19.65 },
      ],
    },
  },
];

const contributionBands = [
  { category: "medical", minMonths: 3, maxMonths: 59, employerAmount: 450 },
  { category: "medical", minMonths: 60, maxMonths: 119, employerAmount: 625 },
  { category: "medical", minMonths: 120, maxMonths: null, employerAmount: 700 },
  { category: "dental", minMonths: 3, maxMonths: 59, employerAmount: 10.45 },
  { category: "dental", minMonths: 60, maxMonths: 119, employerAmount: 20.9 },
  { category: "dental", minMonths: 120, maxMonths: null, employerAmount: 41.8 },
  { category: "vision", minMonths: 0, maxMonths: null, employerAmount: 0 },
];

export async function ensureAccountingTables() {
  if (prepared) return;
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS accounting_companies (
      id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
      name varchar NOT NULL UNIQUE,
      legal_name varchar,
      notes text,
      sort_order integer NOT NULL DEFAULT 0,
      created_at timestamp NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS accounting_benefit_providers (
      id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
      name varchar NOT NULL,
      group_number varchar,
      policy_holder varchar,
      plan_year_start date,
      rate_guarantee_through date,
      is_current boolean NOT NULL DEFAULT true,
      notes text,
      created_at timestamp NOT NULL DEFAULT now(),
      updated_at timestamp NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS accounting_benefit_programs (
      id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
      provider_id varchar NOT NULL REFERENCES accounting_benefit_providers(id) ON DELETE CASCADE,
      category varchar(20) NOT NULL,
      plan_code varchar NOT NULL,
      plan_name varchar NOT NULL,
      network varchar,
      benefits jsonb NOT NULL DEFAULT '{}'::jsonb,
      rates jsonb NOT NULL DEFAULT '{}'::jsonb,
      notes text,
      sort_order integer NOT NULL DEFAULT 0,
      active boolean NOT NULL DEFAULT true,
      created_at timestamp NOT NULL DEFAULT now(),
      CONSTRAINT uq_accounting_program_code UNIQUE (provider_id, plan_code)
    );
    CREATE TABLE IF NOT EXISTS accounting_benefit_bills (
      id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
      provider_id varchar NOT NULL REFERENCES accounting_benefit_providers(id) ON DELETE CASCADE,
      program_id varchar REFERENCES accounting_benefit_programs(id) ON DELETE SET NULL,
      billing_month date NOT NULL,
      total_amount numeric(12, 2),
      allocations jsonb NOT NULL DEFAULT '[]'::jsonb,
      original_filename text NOT NULL,
      stored_filename varchar NOT NULL,
      mime_type varchar,
      file_size integer,
      notes text,
      uploaded_by_id varchar,
      created_at timestamp NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS idx_accounting_bills_month ON accounting_benefit_bills(billing_month DESC);
  `);

  await db.execute(sql`
    INSERT INTO accounting_companies (name, legal_name, notes, sort_order)
    VALUES
      ('Nashoba Valley', 'Nashoba Valley Spirits LTD', 'Brother-sister corporation. Policy holder on the UnitedHealthcare bill.', 1),
      ('The Gables', NULL, 'Brother-sister corporation sharing the Nashoba Valley health, dental, and vision policy.', 2)
    ON CONFLICT (name) DO NOTHING
  `);

  const existing = await db.execute(sql`
    SELECT id FROM accounting_benefit_providers
    WHERE group_number = '1481121' AND name = 'UnitedHealthcare'
    LIMIT 1
  `);

  let providerId = (existing.rows[0] as { id?: string } | undefined)?.id;
  if (!providerId) {
    const inserted = await db.execute(sql`
      INSERT INTO accounting_benefit_providers (
        name, group_number, policy_holder, plan_year_start, rate_guarantee_through, is_current, notes
      ) VALUES (
        'UnitedHealthcare',
        '1481121',
        'Nashoba Valley Spirits LTD',
        '2026-05-01',
        '2027-04-30',
        true,
        'Current carrier for the shared medical, dental, and vision policy. Nashoba Valley and The Gables are covered together. Renewal package dated May 1, 2026.'
      )
      RETURNING id
    `);
    providerId = (inserted.rows[0] as { id: string }).id;
  }

  for (const program of unitedPrograms) {
    await db.execute(sql`
      INSERT INTO accounting_benefit_programs (
        provider_id, category, plan_code, plan_name, network, benefits, rates, notes, sort_order
      ) VALUES (
        ${providerId},
        ${program.category},
        ${program.planCode},
        ${program.planName},
        ${program.network},
        CAST(${JSON.stringify(program.benefits)} AS jsonb),
        CAST(${JSON.stringify(program.rates)} AS jsonb),
        ${program.notes},
        ${program.sortOrder}
      )
      ON CONFLICT (provider_id, plan_code) DO UPDATE SET
        plan_name = EXCLUDED.plan_name,
        network = EXCLUDED.network,
        benefits = EXCLUDED.benefits,
        rates = EXCLUDED.rates,
        notes = EXCLUDED.notes,
        sort_order = EXCLUDED.sort_order
    `);
  }

  await db.execute(sql`
    ALTER TABLE accounting_companies ADD COLUMN IF NOT EXISTS billing_email varchar;
    ALTER TABLE accounting_companies ADD COLUMN IF NOT EXISTS pays_carrier boolean NOT NULL DEFAULT false;
    CREATE TABLE IF NOT EXISTS accounting_contribution_rules (
      id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
      company_id varchar NOT NULL REFERENCES accounting_companies(id) ON DELETE CASCADE,
      category varchar(20) NOT NULL,
      basis varchar(40) NOT NULL DEFAULT 'percent_of_employee_only',
      employer_percent numeric(5, 2) NOT NULL,
      created_at timestamp NOT NULL DEFAULT now(),
      updated_at timestamp NOT NULL DEFAULT now(),
      CONSTRAINT uq_accounting_contribution_rule UNIQUE (company_id, category)
    );
    CREATE TABLE IF NOT EXISTS accounting_contribution_bands (
      id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
      company_id varchar NOT NULL REFERENCES accounting_companies(id) ON DELETE CASCADE,
      category varchar(20) NOT NULL,
      min_months integer NOT NULL,
      max_months integer,
      employer_amount numeric(12, 2) NOT NULL,
      created_at timestamp NOT NULL DEFAULT now(),
      updated_at timestamp NOT NULL DEFAULT now(),
      CONSTRAINT uq_accounting_contribution_band UNIQUE (company_id, category, min_months)
    );
    CREATE TABLE IF NOT EXISTS accounting_account_mappings (
      id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
      company_id varchar NOT NULL REFERENCES accounting_companies(id) ON DELETE CASCADE,
      role varchar(40) NOT NULL,
      account_name varchar NOT NULL,
      account_type varchar(40) NOT NULL,
      created_at timestamp NOT NULL DEFAULT now(),
      updated_at timestamp NOT NULL DEFAULT now(),
      CONSTRAINT uq_accounting_account_mapping UNIQUE (company_id, role)
    );
    CREATE TABLE IF NOT EXISTS accounting_payroll_deductions (
      id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
      participant_id varchar NOT NULL REFERENCES accounting_participants(id) ON DELETE CASCADE,
      period_end date NOT NULL,
      coverage_month date NOT NULL,
      monthly_employee_amount numeric(12, 2) NOT NULL,
      deduction_amount numeric(12, 2) NOT NULL,
      logged_at timestamp NOT NULL DEFAULT now(),
      CONSTRAINT uq_accounting_payroll_deduction UNIQUE (participant_id, period_end)
    );
    CREATE TABLE IF NOT EXISTS accounting_participants (
      id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
      company_id varchar NOT NULL REFERENCES accounting_companies(id) ON DELETE CASCADE,
      full_name varchar NOT NULL,
      hire_date date NOT NULL,
      coverage_end date,
      active boolean NOT NULL DEFAULT true,
      notes text,
      created_at timestamp NOT NULL DEFAULT now(),
      updated_at timestamp NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS accounting_participant_elections (
      id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
      participant_id varchar NOT NULL REFERENCES accounting_participants(id) ON DELETE CASCADE,
      program_id varchar NOT NULL REFERENCES accounting_benefit_programs(id) ON DELETE CASCADE,
      tier varchar NOT NULL,
      CONSTRAINT uq_accounting_participant_program UNIQUE (participant_id, program_id)
    );
    CREATE TABLE IF NOT EXISTS accounting_benefit_documents (
      id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
      provider_id varchar NOT NULL REFERENCES accounting_benefit_providers(id) ON DELETE CASCADE,
      title varchar NOT NULL,
      original_filename text NOT NULL,
      mime_type varchar,
      file_size integer NOT NULL,
      file_data bytea NOT NULL,
      attach_to_inquiries boolean NOT NULL DEFAULT true,
      created_at timestamp NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS accounting_benefit_upload_links (
      id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
      provider_id varchar NOT NULL REFERENCES accounting_benefit_providers(id) ON DELETE CASCADE,
      billing_month date NOT NULL,
      token varchar NOT NULL UNIQUE,
      recipient_email varchar NOT NULL,
      expires_at timestamp NOT NULL,
      sent_at timestamp,
      created_at timestamp NOT NULL DEFAULT now(),
      CONSTRAINT uq_accounting_upload_link_month UNIQUE (provider_id, billing_month)
    );
    CREATE TABLE IF NOT EXISTS accounting_benefit_inquiries (
      id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
      provider_id varchar NOT NULL REFERENCES accounting_benefit_providers(id) ON DELETE CASCADE,
      full_name varchar NOT NULL,
      email varchar NOT NULL,
      hire_date date NOT NULL,
      event_type varchar NOT NULL,
      event_detail text,
      attachment_names jsonb NOT NULL DEFAULT '[]'::jsonb,
      explanation text NOT NULL,
      status varchar NOT NULL DEFAULT 'sent',
      email_error text,
      sent_at timestamp,
      created_at timestamp NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS accounting_benefit_statements (
      id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
      provider_id varchar REFERENCES accounting_benefit_providers(id) ON DELETE SET NULL,
      billing_month date NOT NULL,
      kind varchar NOT NULL,
      invoice_number varchar NOT NULL,
      recipient_email varchar NOT NULL,
      recipient_name varchar NOT NULL,
      total_amount numeric(12, 2) NOT NULL,
      employer_amount numeric(12, 2) NOT NULL,
      employee_amount numeric(12, 2) NOT NULL,
      line_items jsonb NOT NULL DEFAULT '[]'::jsonb,
      status varchar NOT NULL DEFAULT 'recorded',
      sent_at timestamp,
      email_error text,
      created_at timestamp NOT NULL DEFAULT now(),
      updated_at timestamp NOT NULL DEFAULT now(),
      CONSTRAINT uq_accounting_statement_month UNIQUE (billing_month, kind)
    );
    ALTER TABLE accounting_benefit_statements ADD COLUMN IF NOT EXISTS qb_bill_id varchar;
    ALTER TABLE accounting_benefit_statements ADD COLUMN IF NOT EXISTS qb_payment_id varchar;
    ALTER TABLE accounting_benefit_statements ADD COLUMN IF NOT EXISTS post_note text;
  `);

  await db.execute(sql`
    UPDATE accounting_companies
    SET billing_email = 'ap@nashobawinery.com', pays_carrier = true
    WHERE name = 'Nashoba Valley' AND billing_email IS NULL
  `);
  await db.execute(sql`
    UPDATE accounting_companies
    SET billing_email = 'gap@gablesal.com'
    WHERE name = 'The Gables' AND (billing_email IS NULL OR billing_email = 'gap@gableal.com')
  `);

  const mappingSeed = [
    { company: "Nashoba Valley", role: "employee_contribution", accountName: "Employee Contribution to Health", accountType: "balance_sheet" },
    { company: "Nashoba Valley", role: "employer_expense", accountName: "Health Care Expense", accountType: "expense" },
    { company: "Nashoba Valley", role: "intercompany_receivable", accountName: "Accounts Receivable - Gables Healthcare Reimbursement", accountType: "balance_sheet" },
    { company: "The Gables", role: "employee_contribution", accountName: "Employee Contribution to Health", accountType: "balance_sheet" },
    { company: "The Gables", role: "employer_expense", accountName: "Salaries:Health Insurance:Medical - Er Contribution", accountType: "expense" },
  ];
  for (const mapping of mappingSeed) {
    await db.execute(sql`
      INSERT INTO accounting_account_mappings (company_id, role, account_name, account_type)
      SELECT id, ${mapping.role}, ${mapping.accountName}, ${mapping.accountType}
      FROM accounting_companies
      WHERE name = ${mapping.company}
      ON CONFLICT (company_id, role) DO NOTHING
    `);
  }
  await db.execute(sql`DELETE FROM accounting_account_mappings WHERE role = 'intercompany_payable'`);
  await db.execute(sql`
    UPDATE accounting_account_mappings AS mapping
    SET account_name = 'Salaries:Health Insurance:Medical - Er Contribution', account_type = 'expense', updated_at = now()
    FROM accounting_companies AS company
    WHERE mapping.company_id = company.id
      AND company.name = 'The Gables'
      AND mapping.role = 'employer_expense'
      AND mapping.account_name = 'Health Care Expense'
  `);

  const companyRows = await db.execute(sql`SELECT id FROM accounting_companies`);
  for (const company of companyRows.rows as { id: string }[]) {
    for (const band of contributionBands) {
      await db.execute(sql`
        INSERT INTO accounting_contribution_bands (company_id, category, min_months, max_months, employer_amount)
        VALUES (${company.id}, ${band.category}, ${band.minMonths}, ${band.maxMonths}, ${band.employerAmount})
        ON CONFLICT (company_id, category, min_months) DO NOTHING
      `);
    }
  }

  await db.execute(sql`
    ALTER TABLE accounting_payroll_deductions ADD COLUMN IF NOT EXISTS monthly_employer_amount numeric(12, 2);
    ALTER TABLE accounting_payroll_deductions ADD COLUMN IF NOT EXISTS employer_deduction numeric(12, 2);
    CREATE TABLE IF NOT EXISTS accounting_qb_vendors (
      id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
      qb_id varchar NOT NULL UNIQUE,
      display_name varchar NOT NULL,
      company_name varchar,
      active boolean NOT NULL DEFAULT true,
      synced_at timestamp NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS accounting_qb_accounts (
      id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
      qb_id varchar NOT NULL UNIQUE,
      name varchar NOT NULL,
      fully_qualified_name varchar NOT NULL,
      account_type varchar,
      account_number varchar,
      active boolean NOT NULL DEFAULT true,
      synced_at timestamp NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS accounting_payables (
      id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
      company_id varchar REFERENCES accounting_companies(id) ON DELETE SET NULL,
      vendor_name varchar,
      document_kind varchar NOT NULL DEFAULT 'unreviewed',
      invoice_number varchar,
      bill_date date,
      amount numeric(12, 2),
          gl_account varchar,
          qb_vendor_id varchar,
          qb_account_id varchar,
          original_filename text NOT NULL,
      stored_filename varchar NOT NULL,
      mime_type varchar,
      file_size integer,
      created_at timestamp NOT NULL DEFAULT now()
    );
    ALTER TABLE accounting_payables ADD COLUMN IF NOT EXISTS qb_vendor_id varchar;
    ALTER TABLE accounting_payables ADD COLUMN IF NOT EXISTS qb_account_id varchar;
    ALTER TABLE accounting_payables ADD COLUMN IF NOT EXISTS source varchar NOT NULL DEFAULT 'upload';
    ALTER TABLE accounting_payables ADD COLUMN IF NOT EXISTS from_email varchar;
    ALTER TABLE accounting_payables ADD COLUMN IF NOT EXISTS subject text;
    ALTER TABLE accounting_payables ADD COLUMN IF NOT EXISTS message_id text;
    ALTER TABLE accounting_payables ADD COLUMN IF NOT EXISTS due_date date;
    ALTER TABLE accounting_payables ADD COLUMN IF NOT EXISTS qb_bill_id varchar;
    ALTER TABLE accounting_payables ADD COLUMN IF NOT EXISTS account_reason text;
    ALTER TABLE accounting_payables ADD COLUMN IF NOT EXISTS storage_key text;
    ALTER TABLE accounting_payables ADD COLUMN IF NOT EXISTS analysis jsonb;
    ALTER TABLE accounting_payables ADD COLUMN IF NOT EXISTS read_at timestamp;
    ALTER TABLE accounting_payables ADD COLUMN IF NOT EXISTS coding_note text;
    ALTER TABLE accounting_payables ADD COLUMN IF NOT EXISTS post_note text;
    CREATE TABLE IF NOT EXISTS accounting_vendor_analyses (
      id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
      qb_vendor_id varchar NOT NULL,
      vendor_name varchar NOT NULL,
      original_filename text NOT NULL,
      stored_filename varchar NOT NULL,
      storage_key text,
      mime_type varchar,
      file_size integer,
      statement_date date,
      statement_balance numeric(12, 2),
      qb_balance numeric(12, 2),
      analysis jsonb NOT NULL DEFAULT '{}'::jsonb,
      created_at timestamp NOT NULL DEFAULT now()
    );
    ALTER TABLE accounting_vendor_analyses ADD COLUMN IF NOT EXISTS reviewed_at timestamp;
    ALTER TABLE accounting_vendor_analyses ADD COLUMN IF NOT EXISTS payable_id varchar;
    CREATE TABLE IF NOT EXISTS accounting_statement_recipients (
      id varchar PRIMARY KEY,
      emails text NOT NULL DEFAULT ''
    );
    INSERT INTO accounting_statement_recipients (id, emails)
    VALUES ('default', 'email@nashobawinery.com')
    ON CONFLICT (id) DO NOTHING;
    CREATE UNIQUE INDEX IF NOT EXISTS accounting_payables_message_id_key
      ON accounting_payables (message_id)
      WHERE message_id IS NOT NULL AND message_id <> '';
    ALTER TABLE accounting_benefit_providers ADD COLUMN IF NOT EXISTS bill_request_email varchar;
    UPDATE accounting_benefit_providers
    SET bill_request_email = 'aparrow@nashobawinery.com'
    WHERE bill_request_email IS NULL;
  `);

  prepared = true;
}

function mapProvider(row: Record<string, unknown>) {
  return {
    id: row.id,
    name: row.name,
    groupNumber: row.groupNumber,
    policyHolder: row.policyHolder,
    planYearStart: row.planYearStart,
    rateGuaranteeThrough: row.rateGuaranteeThrough,
    billRequestEmail: row.billRequestEmail,
    isCurrent: row.isCurrent,
    notes: row.notes,
  };
}

function mapProgram(row: Record<string, unknown>) {
  return {
    id: row.id,
    providerId: row.providerId,
    category: row.category,
    planCode: row.planCode,
    planName: row.planName,
    network: row.network,
    benefits: row.benefits ?? {},
    rates: row.rates ?? {},
    notes: row.notes,
    sortOrder: row.sortOrder,
  };
}

function cents(value: number) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function monthDate(billingMonth: string) {
  return `${billingMonth}-01`;
}

function usesRenewalRates(billingMonth: string, planYearStart: string | null) {
  if (!planYearStart) return true;
  return billingMonth >= String(planYearStart).slice(0, 7);
}

function tierRate(program: { rates?: { tiers?: { tier: string; current: number | null; renewal: number | null }[] } }, tier: string, renewal: boolean) {
  const match = (program.rates?.tiers ?? []).find((row) => row.tier.toLowerCase() === tier.toLowerCase());
  if (!match) return null;
  const value = renewal ? match.renewal : match.current;
  return value === null || value === undefined ? null : Number(value);
}

function monthsOfService(hireDate: string, billingMonth: string) {
  const hire = String(hireDate).slice(0, 10);
  const [hireYear, hireMonth, hireDay] = hire.split("-").map(Number);
  const [year, month] = billingMonth.split("-").map(Number);
  let months = (year - hireYear) * 12 + (month - hireMonth);
  if (1 < hireDay) months -= 1;
  return Math.max(0, months);
}

function bandAmount(
  category: string,
  months: number,
  bands: { category: string; minMonths: number; maxMonths: number | null; employerAmount: number }[],
) {
  const band = bands.find((item) => item.category === category && months >= item.minMonths && (item.maxMonths === null || months <= item.maxMonths));
  return band ? band.employerAmount : 0;
}

function rateShareLabel(amount: number, employeeOnlyPremium: number | null) {
  const dollars = moneyText(amount);
  if (!employeeOnlyPremium || employeeOnlyPremium <= 0 || amount <= 0) return dollars;
  const percent = (amount / employeeOnlyPremium) * 100;
  const rounded = Math.round(percent);
  if (Math.abs(percent - rounded) > 0.05) return dollars;
  return `${dollars} (${rounded}% of employee-only)`;
}

function nextServiceMonth(hireDate: string, targetMonths: number) {
  const start = String(hireDate).slice(0, 7);
  for (let i = 0; i < 480; i += 1) {
    const month = shiftMonth(start, i);
    if (monthsOfService(hireDate, month) >= targetMonths) return month;
  }
  return null;
}

export async function contributionAnniversaryLedger(billingMonth: string) {
  const company = await db.execute(sql`SELECT id FROM accounting_companies ORDER BY sort_order, name LIMIT 1`);
  const companyId = (company.rows[0] as { id?: string } | undefined)?.id;
  const bandRows = await db.execute(sql`
    SELECT category, min_months as "minMonths", max_months as "maxMonths", employer_amount as "employerAmount"
    FROM accounting_contribution_bands
    WHERE company_id = ${companyId}
  `);
  const bands = (bandRows.rows as { category: string; minMonths: number; maxMonths: number | null; employerAmount: string }[]).map((band) => ({
    category: band.category,
    minMonths: Number(band.minMonths),
    maxMonths: band.maxMonths === null ? null : Number(band.maxMonths),
    employerAmount: Number(band.employerAmount),
  }));
  const steps = Array.from(new Set(bands.filter((band) => band.minMonths > 0).map((band) => band.minMonths))).sort((a, b) => a - b);
  const dental = await db.execute(sql`
    SELECT rates FROM accounting_benefit_programs
    WHERE category = 'dental' AND active = true
    ORDER BY sort_order LIMIT 1
  `);
  const dentalRates = (dental.rows[0] as { rates?: { tiers?: { tier: string; renewal: number | null }[] } } | undefined)?.rates;
  const dentalEmployeeOnly = dentalRates?.tiers?.find((tier) => tier.tier === "Employee")?.renewal ?? null;

  const people = await db.execute(sql`
    SELECT p.full_name as "fullName", p.hire_date as "hireDate", c.name as "companyName"
    FROM accounting_participants p
    JOIN accounting_companies c ON c.id = p.company_id
    WHERE p.active = true
      AND p.hire_date <= (${monthDate(billingMonth)}::date + interval '1 month' - interval '1 day')
      AND (p.coverage_end IS NULL OR p.coverage_end >= ${monthDate(billingMonth)}::date)
    ORDER BY p.full_name
  `);

  const rows = (people.rows as { fullName: string; hireDate: string; companyName: string }[]).map((person) => {
    const hireDate = String(person.hireDate).slice(0, 10);
    const serviceMonths = monthsOfService(hireDate, billingMonth);
    const nextStep = steps.find((step) => serviceMonths < step) ?? null;
    const nextMonth = nextStep === null ? null : nextServiceMonth(hireDate, nextStep);
    const current = {
      medical: bandAmount("medical", serviceMonths, bands),
      dental: bandAmount("dental", serviceMonths, bands),
    };
    const upcoming = nextStep === null ? null : {
      medical: bandAmount("medical", nextStep, bands),
      dental: bandAmount("dental", nextStep, bands),
    };
    return {
      fullName: person.fullName,
      companyName: person.companyName,
      hireDate,
      serviceMonths,
      currentMedical: rateShareLabel(current.medical, null),
      currentDental: rateShareLabel(current.dental, dentalEmployeeOnly),
      nextMonth,
      nextServiceMonths: nextStep,
      nextMedical: upcoming ? rateShareLabel(upcoming.medical, null) : null,
      nextDental: upcoming ? rateShareLabel(upcoming.dental, dentalEmployeeOnly) : null,
    };
  });
  rows.sort((a, b) => {
    if (a.nextMonth && b.nextMonth) return a.nextMonth.localeCompare(b.nextMonth) || a.fullName.localeCompare(b.fullName);
    if (a.nextMonth) return -1;
    if (b.nextMonth) return 1;
    return a.fullName.localeCompare(b.fullName);
  });
  return { month: billingMonth, dentalEmployeeOnly, rows };
}

function employerShare(
  premium: number,
  category: string,
  months: number,
  bands: { category: string; minMonths: number; maxMonths: number | null; employerAmount: number }[],
) {
  const band = bands.find((item) => item.category === category && months >= item.minMonths && (item.maxMonths === null || months <= item.maxMonths));
  if (!band) {
    return {
      employer: 0,
      employee: cents(premium),
      warning: `Tenure is ${months} months, before the published ${category} contribution starts.`,
    };
  }
  const employer = cents(Math.min(premium, band.employerAmount));
  return { employer, employee: cents(premium - employer), warning: null as string | null };
}

function esc(value: string) {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function moneyText(value: number) {
  return value.toLocaleString("en-US", { style: "currency", currency: "USD" });
}

type AllocationLine = {
  participantId: string;
  fullName: string;
      hireDate: string;
      serviceMonths: number;
      companyId: string;
  companyName: string;
  paysCarrier: boolean;
  elections: {
    programId: string;
    programName: string;
    category: string;
    tier: string;
    premium: number | null;
    employer: number | null;
    employee: number | null;
    warning: string | null;
  }[];
  premium: number;
  employer: number;
  employee: number;
};

export async function calculateHealthcareAllocation(billingMonth: string, providerId: string) {
  const providerResult = await db.execute(sql`
    SELECT id, name, plan_year_start as "planYearStart"
    FROM accounting_benefit_providers WHERE id = ${providerId}
  `);
  const provider = providerResult.rows[0] as { id: string; name: string; planYearStart: string | null } | undefined;
  if (!provider) throw new Error("Provider not found");

  const renewal = usesRenewalRates(billingMonth, provider.planYearStart);
  const companies = await db.execute(sql`
    SELECT id, name, billing_email as "billingEmail", pays_carrier as "paysCarrier"
    FROM accounting_companies ORDER BY sort_order, name
  `);
  const programs = await db.execute(sql`
    SELECT id, category, plan_name as "planName", rates
    FROM accounting_benefit_programs
    WHERE provider_id = ${providerId} AND active = true
  `);
  const bands = await db.execute(sql`
    SELECT company_id as "companyId", category, min_months as "minMonths", max_months as "maxMonths",
           employer_amount as "employerAmount"
    FROM accounting_contribution_bands
  `);
  const people = await db.execute(sql`
    SELECT p.id, p.full_name as "fullName", p.hire_date as "hireDate", p.company_id as "companyId",
           c.name as "companyName", c.pays_carrier as "paysCarrier"
    FROM accounting_participants p
    JOIN accounting_companies c ON c.id = p.company_id
    WHERE p.active = true
      AND p.hire_date <= (${monthDate(billingMonth)}::date + interval '1 month' - interval '1 day')
      AND (p.coverage_end IS NULL OR p.coverage_end >= ${monthDate(billingMonth)}::date)
    ORDER BY c.sort_order, p.full_name
  `);
  const elections = await db.execute(sql`
    SELECT participant_id as "participantId", program_id as "programId", tier
    FROM accounting_participant_elections
  `);

  const programById = new Map((programs.rows as { id: string; category: string; planName: string; rates: { tiers?: { tier: string; current: number | null; renewal: number | null }[] } }[]).map((program) => [program.id, program]));
  const bandsByCompany = new Map<string, { category: string; minMonths: number; maxMonths: number | null; employerAmount: number }[]>();
  for (const band of bands.rows as { companyId: string; category: string; minMonths: number; maxMonths: number | null; employerAmount: string }[]) {
    const list = bandsByCompany.get(band.companyId) ?? [];
    list.push({
      category: band.category,
      minMonths: Number(band.minMonths),
      maxMonths: band.maxMonths === null ? null : Number(band.maxMonths),
      employerAmount: Number(band.employerAmount),
    });
    bandsByCompany.set(band.companyId, list);
  }
  const electionsByPerson = new Map<string, { programId: string; tier: string }[]>();
  for (const election of elections.rows as { participantId: string; programId: string; tier: string }[]) {
    const list = electionsByPerson.get(election.participantId) ?? [];
    list.push(election);
    electionsByPerson.set(election.participantId, list);
  }

  const warnings: string[] = [];
  const lines: AllocationLine[] = (people.rows as { id: string; fullName: string; hireDate: string; companyId: string; companyName: string; paysCarrier: boolean }[]).map((person) => {
    const elected = (electionsByPerson.get(person.id) ?? []).flatMap((election) => {
      const program = programById.get(election.programId) as { id: string; category: string; planName: string; rates: any } | undefined;
      if (!program) return [];
      const premium = tierRate(program, election.tier, renewal);
      const months = monthsOfService(person.hireDate, billingMonth);
      const split = premium === null
        ? { employer: null, employee: null, warning: `No ${renewal ? "renewal" : "current"} rate for ${program.planName}, ${election.tier}.` }
        : employerShare(premium, program.category, months, bandsByCompany.get(person.companyId) ?? []);
      if (split.warning) warnings.push(`${person.fullName}: ${split.warning}`);
      return [{
        programId: program.id,
        programName: program.planName,
        category: program.category,
        tier: election.tier,
        premium,
        employer: split.employer,
        employee: split.employee,
        warning: split.warning,
      }];
    });
    const sum = (key: "premium" | "employer" | "employee") => cents(elected.reduce((total, row) => total + (row[key] ?? 0), 0));
    return {
      participantId: person.id,
      fullName: person.fullName,
      hireDate: String(person.hireDate).slice(0, 10),
      serviceMonths: monthsOfService(person.hireDate, billingMonth),
      companyId: person.companyId,
      companyName: person.companyName,
      paysCarrier: person.paysCarrier,
      elections: elected,
      premium: sum("premium"),
      employer: sum("employer"),
      employee: sum("employee"),
    };
  });

  if (lines.length === 0) warnings.push("No employees are covered for this month.");
  if (lines.some((line) => line.elections.length === 0)) warnings.push("One or more employees have no program selected.");

  const companyRows = (companies.rows as { id: string; name: string; billingEmail: string | null; paysCarrier: boolean }[]).map((company) => {
    const members = lines.filter((line) => line.companyId === company.id);
    return {
      companyId: company.id,
      companyName: company.name,
      billingEmail: company.billingEmail,
      paysCarrier: company.paysCarrier,
      premium: cents(members.reduce((total, line) => total + line.premium, 0)),
      employer: cents(members.reduce((total, line) => total + line.employer, 0)),
      employee: cents(members.reduce((total, line) => total + line.employee, 0)),
      participants: members,
    };
  });

  const ready = warnings.length === 0 && lines.every((line) => line.elections.length > 0 && line.elections.every((row) => row.warning === null && row.premium !== null));
  return {
    month: billingMonth,
    providerName: provider.name,
    rateBasis: renewal ? "renewal" : "current",
    ready,
    warnings: Array.from(new Set(warnings)),
    companies: companyRows,
    total: cents(lines.reduce((sum, line) => sum + line.premium, 0)),
    employer: cents(lines.reduce((sum, line) => sum + line.employer, 0)),
    employee: cents(lines.reduce((sum, line) => sum + line.employee, 0)),
  };
}

router.get("/healthcare", isAdmin, async (_req, res) => {
  try {
    await ensureAccountingTables();
    const companies = await db.execute(sql`
      SELECT id, name, legal_name as "legalName", notes, sort_order as "sortOrder",
             billing_email as "billingEmail", pays_carrier as "paysCarrier"
      FROM accounting_companies
      ORDER BY sort_order, name
    `);
    const providers = await db.execute(sql`
      SELECT id, name, group_number as "groupNumber", policy_holder as "policyHolder",
             plan_year_start as "planYearStart", rate_guarantee_through as "rateGuaranteeThrough",
             bill_request_email as "billRequestEmail",
             is_current as "isCurrent", notes
      FROM accounting_benefit_providers
      ORDER BY is_current DESC, name
    `);
    const programs = await db.execute(sql`
      SELECT id, provider_id as "providerId", category, plan_code as "planCode",
             plan_name as "planName", network, benefits, rates, notes, sort_order as "sortOrder"
      FROM accounting_benefit_programs
      WHERE active = true
      ORDER BY sort_order, plan_name
    `);
    const bills = await db.execute(sql`
      SELECT b.id, b.provider_id as "providerId", b.program_id as "programId",
             b.billing_month as "billingMonth", b.total_amount as "totalAmount",
             b.allocations, b.original_filename as "originalFilename",
             b.mime_type as "mimeType", b.file_size as "fileSize", b.notes,
             b.created_at as "createdAt",
             p.plan_name as "programName", p.category as "programCategory"
      FROM accounting_benefit_bills b
      LEFT JOIN accounting_benefit_programs p ON p.id = b.program_id
      ORDER BY b.billing_month DESC, b.created_at DESC
    `);

    const participants = await db.execute(sql`
      SELECT id, company_id as "companyId", full_name as "fullName", hire_date as "hireDate",
             coverage_end as "coverageEnd", active
      FROM accounting_participants
      ORDER BY full_name
    `);
    const elections = await db.execute(sql`
      SELECT id, participant_id as "participantId", program_id as "programId", tier
      FROM accounting_participant_elections
    `);
    const contributionRules = await db.execute(sql`
      SELECT id, company_id as "companyId", category, basis, employer_percent as "employerPercent"
      FROM accounting_contribution_rules
    `);
    const contributionBandsResult = await db.execute(sql`
      SELECT id, company_id as "companyId", category, min_months as "minMonths",
             max_months as "maxMonths", employer_amount as "employerAmount"
      FROM accounting_contribution_bands
      ORDER BY category, min_months
    `);
    const accountMappings = await db.execute(sql`
      SELECT id, company_id as "companyId", role, account_name as "accountName", account_type as "accountType"
      FROM accounting_account_mappings
      ORDER BY company_id, role
    `);
    const documents = await db.execute(sql`
      SELECT id, provider_id as "providerId", title, original_filename as "originalFilename",
             mime_type as "mimeType", file_size as "fileSize",
             attach_to_inquiries as "attachToInquiries", created_at as "createdAt"
      FROM accounting_benefit_documents
      ORDER BY created_at DESC
    `);
    const inquiries = await db.execute(sql`
      SELECT id, provider_id as "providerId", full_name as "fullName", email,
             hire_date as "hireDate", event_type as "eventType", event_detail as "eventDetail",
             attachment_names as "attachmentNames", status, email_error as "emailError",
             sent_at as "sentAt", created_at as "createdAt"
      FROM accounting_benefit_inquiries
      ORDER BY created_at DESC
      LIMIT 20
    `);
    const uploadRequests = await db.execute(sql`
      SELECT l.id, l.provider_id as "providerId", l.billing_month as "billingMonth",
             l.recipient_email as "recipientEmail", l.sent_at as "sentAt",
             (
               SELECT b.original_filename
               FROM accounting_benefit_bills b
               WHERE b.provider_id = l.provider_id AND b.billing_month = l.billing_month
               ORDER BY b.created_at DESC
               LIMIT 1
             ) as "uploadedFilename"
      FROM accounting_benefit_upload_links l
      ORDER BY l.billing_month DESC
    `);
    const statements = await db.execute(sql`
      SELECT id, billing_month as "billingMonth", kind, invoice_number as "invoiceNumber",
             recipient_email as "recipientEmail", recipient_name as "recipientName",
             total_amount as "totalAmount", employer_amount as "employerAmount",
             employee_amount as "employeeAmount", line_items as "lineItems",
             status, sent_at as "sentAt", email_error as "emailError",
             qb_bill_id as "qbBillId", qb_payment_id as "qbPaymentId", post_note as "postNote"
      FROM accounting_benefit_statements
      ORDER BY billing_month DESC, kind
    `);
    const electionsByParticipant = new Map<string, Record<string, unknown>[]>();
    for (const election of elections.rows as Record<string, unknown>[]) {
      const key = String(election.participantId);
      const list = electionsByParticipant.get(key) ?? [];
      list.push(election);
      electionsByParticipant.set(key, list);
    }

    const programsByProvider = new Map<string, Record<string, unknown>[]>();
    for (const program of programs.rows as Record<string, unknown>[]) {
      const key = String(program.providerId);
      const list = programsByProvider.get(key) ?? [];
      list.push(mapProgram(program));
      programsByProvider.set(key, list);
    }

    res.json({
      companies: companies.rows,
      providers: (providers.rows as Record<string, unknown>[]).map((provider) => ({
        ...mapProvider(provider),
        programs: programsByProvider.get(String(provider.id)) ?? [],
      })),
      bills: bills.rows,
      participants: (participants.rows as Record<string, unknown>[]).map((participant) => ({
        ...participant,
        elections: electionsByParticipant.get(String(participant.id)) ?? [],
      })),
      contributionRules: contributionRules.rows,
      contributionBands: contributionBandsResult.rows,
      accountMappings: accountMappings.rows,
      documents: documents.rows,
      uploadRequests: uploadRequests.rows,
      inquiries: inquiries.rows,
      statements: statements.rows,
      gablesQuickBooks: await getGablesQuickBooksStatus(),
    });
  } catch (error) {
    console.error("Error loading healthcare allocation:", error);
    res.status(500).json({ message: "Failed to load health care insurance allocation" });
  }
});

router.post("/healthcare/providers", isAdmin, async (req, res) => {
  try {
    await ensureAccountingTables();
    const name = String(req.body?.name ?? "").trim();
    if (!name) return res.status(400).json({ message: "Provider name is required" });

    const groupNumber = String(req.body?.groupNumber ?? "").trim() || null;
    const policyHolder = String(req.body?.policyHolder ?? "").trim() || null;
    const planYearStart = String(req.body?.planYearStart ?? "").trim() || null;
    const notes = String(req.body?.notes ?? "").trim() || null;

    await db.execute(sql`UPDATE accounting_benefit_providers SET is_current = false, updated_at = now()`);
    const inserted = await db.execute(sql`
      INSERT INTO accounting_benefit_providers (name, group_number, policy_holder, plan_year_start, is_current, notes)
      VALUES (${name}, ${groupNumber}, ${policyHolder}, ${planYearStart}, true, ${notes})
      RETURNING id
    `);
    res.status(201).json({ id: (inserted.rows[0] as { id: string }).id });
  } catch (error) {
    console.error("Error adding benefit provider:", error);
    res.status(500).json({ message: "Failed to add provider" });
  }
});

router.post("/healthcare/programs", isAdmin, async (req, res) => {
  try {
    await ensureAccountingTables();
    const providerId = String(req.body?.providerId ?? "").trim();
    const planName = String(req.body?.planName ?? "").trim();
    const planCode = String(req.body?.planCode ?? "").trim();
    const category = String(req.body?.category ?? "").trim();
    if (!providerId || !planName || !planCode || !["medical", "dental", "vision"].includes(category)) {
      return res.status(400).json({ message: "Provider, category, plan name, and plan code are required" });
    }
    const network = String(req.body?.network ?? "").trim() || null;
    const notes = String(req.body?.notes ?? "").trim() || null;
    const inserted = await db.execute(sql`
      INSERT INTO accounting_benefit_programs (provider_id, category, plan_code, plan_name, network, notes, sort_order)
      VALUES (${providerId}, ${category}, ${planCode}, ${planName}, ${network}, ${notes}, 100)
      RETURNING id
    `);
    res.status(201).json({ id: (inserted.rows[0] as { id: string }).id });
  } catch (error: any) {
    if (String(error?.message ?? "").includes("uq_accounting_program_code")) {
      return res.status(409).json({ message: "That plan code is already on this provider" });
    }
    console.error("Error adding benefit program:", error);
    res.status(500).json({ message: "Failed to add program" });
  }
});

router.post("/healthcare/bills", isAdmin, (req, res) => {
  upload.single("file")(req, res, async (err) => {
    if (err) return res.status(400).json({ message: err.message || "Upload failed" });
    try {
      await ensureAccountingTables();
      const file = req.file;
      if (!file) return res.status(400).json({ message: "Choose a bill to upload or scan" });

      const providerId = String(req.body?.providerId ?? "").trim();
      const billingMonth = String(req.body?.billingMonth ?? "").trim();
      if (!providerId || !/^\d{4}-\d{2}$/.test(billingMonth)) {
        return res.status(400).json({ message: "Provider and billing month are required" });
      }

      const programId = String(req.body?.programId ?? "").trim() || null;
      const notes = String(req.body?.notes ?? "").trim() || null;
      const totalRaw = String(req.body?.totalAmount ?? "").trim();
      const totalAmount = totalRaw ? Number(totalRaw) : null;
      if (totalRaw && Number.isNaN(totalAmount)) {
        return res.status(400).json({ message: "Bill total must be a number" });
      }

      let allocations: { companyId: string; amount: number | null }[] = [];
      if (req.body?.allocations) {
        const parsed = JSON.parse(String(req.body.allocations));
        if (Array.isArray(parsed)) {
          allocations = parsed
            .filter((row) => row && typeof row.companyId === "string")
            .map((row) => ({
              companyId: row.companyId,
              amount: row.amount === "" || row.amount === null || row.amount === undefined ? null : Number(row.amount),
            }));
        }
      }

      fs.mkdirSync(billDir, { recursive: true });
      const ext = path.extname(file.originalname).toLowerCase().slice(0, 12);
      const storedFilename = `${randomUUID()}${ext}`;
      fs.writeFileSync(path.join(billDir, storedFilename), file.buffer);

      const uploadedById = (req.session as any)?.platformAuth?.platformUserId ?? null;
      const inserted = await db.execute(sql`
        INSERT INTO accounting_benefit_bills (
          provider_id, program_id, billing_month, total_amount, allocations,
          original_filename, stored_filename, mime_type, file_size, notes, uploaded_by_id
        ) VALUES (
          ${providerId},
          ${programId},
          ${`${billingMonth}-01`},
          ${totalAmount},
          CAST(${JSON.stringify(allocations)} AS jsonb),
          ${file.originalname},
          ${storedFilename},
          ${file.mimetype},
          ${file.size},
          ${notes},
          ${uploadedById}
        )
        RETURNING id
      `);
      res.status(201).json({ id: (inserted.rows[0] as { id: string }).id });
    } catch (error) {
      console.error("Error saving benefit bill:", error);
      res.status(500).json({ message: "Failed to save the bill" });
    }
  });
});

router.get("/healthcare/bills/:id/file", isAdmin, async (req, res) => {
  try {
    await ensureAccountingTables();
    const result = await db.execute(sql`
      SELECT original_filename as "originalFilename", stored_filename as "storedFilename", mime_type as "mimeType"
      FROM accounting_benefit_bills
      WHERE id = ${req.params.id}
    `);
    const bill = result.rows[0] as { originalFilename: string; storedFilename: string; mimeType: string | null } | undefined;
    if (!bill) return res.status(404).json({ message: "Bill not found" });

    const stored = path.basename(bill.storedFilename);
    const fullPath = path.join(billDir, stored);
    if (!fs.existsSync(fullPath)) return res.status(404).json({ message: "Bill file is missing" });

    const downloadName = bill.originalFilename.replace(/[^\w.\- ()]/g, "_");
    res.setHeader("Content-Type", bill.mimeType || "application/octet-stream");
    res.setHeader("Content-Disposition", `inline; filename="${downloadName}"`);
    fs.createReadStream(fullPath).pipe(res);
  } catch (error) {
    console.error("Error reading benefit bill:", error);
    res.status(500).json({ message: "Failed to open the bill" });
  }
});

router.delete("/healthcare/bills/:id", isAdmin, async (req, res) => {
  try {
    await ensureAccountingTables();
    const result = await db.execute(sql`
      DELETE FROM accounting_benefit_bills
      WHERE id = ${req.params.id}
      RETURNING stored_filename as "storedFilename"
    `);
    const bill = result.rows[0] as { storedFilename: string } | undefined;
    if (!bill) return res.status(404).json({ message: "Bill not found" });
    const fullPath = path.join(billDir, path.basename(bill.storedFilename));
    if (fs.existsSync(fullPath)) fs.unlinkSync(fullPath);
    res.json({ ok: true });
  } catch (error) {
    console.error("Error deleting benefit bill:", error);
    res.status(500).json({ message: "Failed to delete the bill" });
  }
});

router.get("/healthcare/allocation", isAdmin, async (req, res) => {
  try {
    await ensureAccountingTables();
    const billingMonth = String(req.query.month ?? "");
    const providerId = String(req.query.providerId ?? "");
    if (!/^\d{4}-\d{2}$/.test(billingMonth) || !providerId) {
      return res.status(400).json({ message: "Month and provider are required" });
    }
    const allocation = await calculateHealthcareAllocation(billingMonth, providerId);
    const anniversaries = await contributionAnniversaryLedger(billingMonth);
    res.json({ ...allocation, anniversaries });
  } catch (error) {
    console.error("Error calculating healthcare allocation:", error);
    res.status(500).json({ message: error instanceof Error ? error.message : "Failed to calculate allocation" });
  }
});

router.put("/healthcare/contribution-rules", isAdmin, async (req, res) => {
  try {
    await ensureAccountingTables();
    const companies = Array.isArray(req.body?.companies) ? req.body.companies : [];
    const rules = Array.isArray(req.body?.rules) ? req.body.rules : [];
    for (const company of companies) {
      const email = String(company.billingEmail ?? "").trim();
      if (!company.id) continue;
      await db.execute(sql`
        UPDATE accounting_companies
        SET billing_email = ${email || null}
        WHERE id = ${company.id}
      `);
    }
    for (const rule of rules) {
      const percent = Number(rule.employerPercent);
      const basis = rule.basis === "percent_of_elected" ? "percent_of_elected" : "percent_of_employee_only";
      if (!rule.companyId || !["medical", "dental", "vision"].includes(rule.category) || Number.isNaN(percent) || percent < 0 || percent > 100) {
        return res.status(400).json({ message: "Each contribution needs a company, a benefit, and a percent from 0 to 100." });
      }
      await db.execute(sql`
        INSERT INTO accounting_contribution_rules (company_id, category, basis, employer_percent)
        VALUES (${rule.companyId}, ${rule.category}, ${basis}, ${percent})
        ON CONFLICT (company_id, category) DO UPDATE SET
          basis = EXCLUDED.basis,
          employer_percent = EXCLUDED.employer_percent,
          updated_at = now()
      `);
    }
    const bands = Array.isArray(req.body?.bands) ? req.body.bands : [];
    for (const band of bands) {
      const amount = Number(band.employerAmount);
      const minMonths = Number(band.minMonths);
      const maxMonths = band.maxMonths === null || band.maxMonths === "" ? null : Number(band.maxMonths);
      if (!band.companyId || !["medical", "dental", "vision"].includes(band.category) || Number.isNaN(amount) || amount < 0 || Number.isNaN(minMonths)) {
        return res.status(400).json({ message: "Each contribution band needs a company, a benefit, a starting month, and a monthly amount." });
      }
      await db.execute(sql`
        UPDATE accounting_contribution_bands
        SET employer_amount = ${amount}, max_months = ${maxMonths}, updated_at = now()
        WHERE company_id = ${band.companyId} AND category = ${band.category} AND min_months = ${minMonths}
      `);
    }
    res.json({ ok: true });
  } catch (error) {
    console.error("Error saving contribution rules:", error);
    res.status(500).json({ message: "Failed to save contribution rules" });
  }
});

router.put("/healthcare/account-mappings", isAdmin, async (req, res) => {
  try {
    await ensureAccountingTables();
    const mappings = Array.isArray(req.body?.mappings) ? req.body.mappings : [];
    for (const mapping of mappings) {
      const accountName = String(mapping.accountName ?? "").trim();
      const accountType = mapping.accountType === "expense" ? "expense" : "balance_sheet";
      if (!mapping.companyId || !mapping.role || !accountName) {
        return res.status(400).json({ message: "Each account mapping needs a company, a role, and an account name." });
      }
      await db.execute(sql`
        UPDATE accounting_account_mappings
        SET account_name = ${accountName}, account_type = ${accountType}, updated_at = now()
        WHERE company_id = ${mapping.companyId} AND role = ${mapping.role}
      `);
    }
    res.json({ ok: true });
  } catch (error) {
    console.error("Error saving account mappings:", error);
    res.status(500).json({ message: "Failed to save account mappings" });
  }
});

function cleanElections(value: unknown) {
  if (!Array.isArray(value)) return [];
  return value
    .filter((row) => row && typeof row.programId === "string" && typeof row.tier === "string" && row.programId && row.tier)
    .map((row) => ({ programId: String(row.programId), tier: String(row.tier).trim() }));
}

router.post("/healthcare/participants", isAdmin, async (req, res) => {
  try {
    await ensureAccountingTables();
    const fullName = String(req.body?.fullName ?? "").trim();
    const hireDate = String(req.body?.hireDate ?? "").trim();
    const companyId = String(req.body?.companyId ?? "").trim();
    const coverageEnd = String(req.body?.coverageEnd ?? "").trim() || null;
    const elections = cleanElections(req.body?.elections);
    if (!fullName || !companyId || !/^\d{4}-\d{2}-\d{2}$/.test(hireDate)) {
      return res.status(400).json({ message: "Name, company, and hire date are required" });
    }
    if (elections.length === 0) {
      return res.status(400).json({ message: "Select at least one program" });
    }
    const inserted = await db.execute(sql`
      INSERT INTO accounting_participants (company_id, full_name, hire_date, coverage_end)
      VALUES (${companyId}, ${fullName}, ${hireDate}, ${coverageEnd})
      RETURNING id
    `);
    const id = (inserted.rows[0] as { id: string }).id;
    for (const election of elections) {
      await db.execute(sql`
        INSERT INTO accounting_participant_elections (participant_id, program_id, tier)
        VALUES (${id}, ${election.programId}, ${election.tier})
      `);
    }
    res.status(201).json({ id });
  } catch (error) {
    console.error("Error adding participant:", error);
    res.status(500).json({ message: "Failed to add participant" });
  }
});

router.put("/healthcare/participants/:id", isAdmin, async (req, res) => {
  try {
    await ensureAccountingTables();
    const fullName = String(req.body?.fullName ?? "").trim();
    const hireDate = String(req.body?.hireDate ?? "").trim();
    const companyId = String(req.body?.companyId ?? "").trim();
    const coverageEnd = String(req.body?.coverageEnd ?? "").trim() || null;
    const elections = cleanElections(req.body?.elections);
    if (!fullName || !companyId || !/^\d{4}-\d{2}-\d{2}$/.test(hireDate) || elections.length === 0) {
      return res.status(400).json({ message: "Name, company, hire date, and at least one program are required" });
    }
    await db.execute(sql`
      UPDATE accounting_participants
      SET company_id = ${companyId}, full_name = ${fullName}, hire_date = ${hireDate},
          coverage_end = ${coverageEnd}, updated_at = now()
      WHERE id = ${req.params.id}
    `);
    await db.execute(sql`DELETE FROM accounting_participant_elections WHERE participant_id = ${req.params.id}`);
    for (const election of elections) {
      await db.execute(sql`
        INSERT INTO accounting_participant_elections (participant_id, program_id, tier)
        VALUES (${req.params.id}, ${election.programId}, ${election.tier})
      `);
    }
    res.json({ ok: true });
  } catch (error) {
    console.error("Error updating participant:", error);
    res.status(500).json({ message: "Failed to update participant" });
  }
});

router.delete("/healthcare/participants/:id", isAdmin, async (req, res) => {
  try {
    await ensureAccountingTables();
    await db.execute(sql`DELETE FROM accounting_participants WHERE id = ${req.params.id}`);
    res.json({ ok: true });
  } catch (error) {
    console.error("Error deleting participant:", error);
    res.status(500).json({ message: "Failed to delete participant" });
  }
});

const payrollAnchor = "2026-09-27";
const payPeriodsPerYear = 26;

function paycheckDeduction(monthlyEmployee: number) {
  return cents((monthlyEmployee * 12) / payPeriodsPerYear);
}

router.get("/healthcare/payroll", isAdmin, async (req, res) => {
  try {
    await ensureAccountingTables();
    const periodEnd = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.periodEnd ?? "")) ? String(req.query.periodEnd) : payrollAnchor;
    const coverageMonth = periodEnd.slice(0, 7);
    const providerResult = await db.execute(sql`
      SELECT id FROM accounting_benefit_providers WHERE is_current = true ORDER BY name LIMIT 1
    `);
    const providerId = (providerResult.rows[0] as { id?: string } | undefined)?.id;
    if (!providerId) return res.status(400).json({ message: "Add the current health insurance provider first." });

    const allocation = await calculateHealthcareAllocation(coverageMonth, providerId);
    const logged = await db.execute(sql`
      SELECT participant_id as "participantId", deduction_amount as "deductionAmount", logged_at as "loggedAt"
      FROM accounting_payroll_deductions
      WHERE period_end = ${periodEnd}::date
    `);
    const loggedByPerson = new Map((logged.rows as { participantId: string; deductionAmount: string; loggedAt: string }[]).map((row) => [row.participantId, row]));
    const lines = allocation.companies.flatMap((company) => company.participants.map((person) => {
      const prior = loggedByPerson.get(person.participantId);
      return {
        participantId: person.participantId,
        fullName: person.fullName,
        companyName: person.companyName,
        monthlyEmployee: person.employee,
        deduction: prior ? Number(prior.deductionAmount) : paycheckDeduction(person.employee),
        loggedAt: prior?.loggedAt ?? null,
      };
    }));
    res.json({
      periodEnd,
      coverageMonth,
      payPeriodsPerYear,
      anchor: payrollAnchor,
      lines,
      warnings: allocation.warnings,
    });
  } catch (error) {
    console.error("Error calculating payroll deductions:", error);
    res.status(500).json({ message: error instanceof Error ? error.message : "Failed to calculate payroll deductions" });
  }
});

router.post("/healthcare/payroll", isAdmin, async (req, res) => {
  try {
    await ensureAccountingTables();
    const periodEnd = String(req.body?.periodEnd ?? "");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(periodEnd)) {
      return res.status(400).json({ message: "A payroll period end date is required." });
    }
    const coverageMonth = periodEnd.slice(0, 7);
    const providerResult = await db.execute(sql`
      SELECT id FROM accounting_benefit_providers WHERE is_current = true ORDER BY name LIMIT 1
    `);
    const providerId = (providerResult.rows[0] as { id?: string } | undefined)?.id;
    if (!providerId) return res.status(400).json({ message: "Add the current health insurance provider first." });
    const allocation = await calculateHealthcareAllocation(coverageMonth, providerId);
    let count = 0;
    for (const company of allocation.companies) {
      for (const person of company.participants) {
        const deduction = paycheckDeduction(person.employee);
        const employerDeduction = paycheckDeduction(person.employer);
        await db.execute(sql`
          INSERT INTO accounting_payroll_deductions (
            participant_id, period_end, coverage_month, monthly_employee_amount, deduction_amount,
            monthly_employer_amount, employer_deduction
          ) VALUES (
            ${person.participantId}, ${periodEnd}::date, ${monthDate(coverageMonth)}::date, ${person.employee}, ${deduction},
            ${person.employer}, ${employerDeduction}
          )
          ON CONFLICT (participant_id, period_end) DO NOTHING
        `);
        count += 1;
      }
    }
    res.json({ ok: true, count, periodEnd });
  } catch (error) {
    console.error("Error logging payroll deductions:", error);
    res.status(500).json({ message: "Failed to log the payroll deductions" });
  }
});

function isoDate(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function payPeriodEnds(anchor: string, earliest: string) {
  const ends: string[] = [];
  const cursor = new Date(`${anchor}T00:00:00`);
  const floor = new Date(`${earliest}T00:00:00`);
  while (cursor >= floor) {
    ends.push(isoDate(cursor));
    cursor.setDate(cursor.getDate() - 14);
  }
  return ends.reverse();
}

router.get("/healthcare/participants/:id/ledger", isAdmin, async (req, res) => {
  try {
    await ensureAccountingTables();
    const personResult = await db.execute(sql`
      SELECT id, full_name as "fullName", hire_date as "hireDate", coverage_end as "coverageEnd"
      FROM accounting_participants WHERE id = ${req.params.id}
    `);
    const person = personResult.rows[0] as { id: string; fullName: string; hireDate: string; coverageEnd: string | null } | undefined;
    if (!person) return res.status(404).json({ message: "Employee not found" });

    const providerResult = await db.execute(sql`
      SELECT id, plan_year_start as "planYearStart"
      FROM accounting_benefit_providers WHERE is_current = true ORDER BY name LIMIT 1
    `);
    const provider = providerResult.rows[0] as { id: string; planYearStart: string | null } | undefined;
    if (!provider) return res.status(400).json({ message: "Add the current health insurance provider first." });

    const hireDate = String(person.hireDate).slice(0, 10);
    const planStart = String(provider.planYearStart ?? "2026-05-01").slice(0, 10);
    const earliest = hireDate > planStart ? hireDate : planStart;
    const periods = payPeriodEnds(payrollAnchor, earliest).filter((periodEnd) => {
      if (periodEnd < hireDate) return false;
      if (!person.coverageEnd) return true;
      return String(person.coverageEnd).slice(0, 10) >= periodEnd;
    });

    const months = Array.from(new Set(periods.map((periodEnd) => periodEnd.slice(0, 7))));
    const byMonth = new Map<string, { employer: number; employee: number }>();
    for (const month of months) {
      const allocation = await calculateHealthcareAllocation(month, provider.id);
      const match = allocation.companies.flatMap((company) => company.participants).find((row) => row.participantId === person.id);
      if (match) byMonth.set(month, { employer: match.employer, employee: match.employee });
    }

    const existing = await db.execute(sql`
      SELECT period_end as "periodEnd"
      FROM accounting_payroll_deductions
      WHERE participant_id = ${person.id}
    `);
    const saved = new Set((existing.rows as { periodEnd: string }[]).map((row) => String(row.periodEnd).slice(0, 10)));

    const lines = periods.flatMap((periodEnd) => {
      const amounts = byMonth.get(periodEnd.slice(0, 7));
      if (!amounts) return [];
      const employeePay = paycheckDeduction(amounts.employee);
      const employerPay = paycheckDeduction(amounts.employer);
      return [{
        periodEnd,
        coverageMonth: periodEnd.slice(0, 7),
        monthlyEmployer: amounts.employer,
        monthlyEmployee: amounts.employee,
        employerPay,
        employeePay,
        recorded: saved.has(periodEnd),
      }];
    });

    for (const line of lines) {
      if (line.recorded) continue;
      await db.execute(sql`
        INSERT INTO accounting_payroll_deductions (
          participant_id, period_end, coverage_month, monthly_employee_amount, deduction_amount,
          monthly_employer_amount, employer_deduction
        ) VALUES (
          ${person.id}, ${line.periodEnd}::date, ${monthDate(line.coverageMonth)}::date,
          ${line.monthlyEmployee}, ${line.employeePay}, ${line.monthlyEmployer}, ${line.employerPay}
        )
        ON CONFLICT (participant_id, period_end) DO NOTHING
      `);
    }

    res.json({
      participantId: person.id,
      fullName: person.fullName,
      hireDate,
      planYearStart: planStart,
      anchor: payrollAnchor,
      payPeriodsPerYear,
      lines: lines.slice().reverse(),
    });
  } catch (error) {
    console.error("Error building contribution ledger:", error);
    res.status(500).json({ message: "Failed to build the contribution ledger" });
  }
});

function monthLabel(billingMonth: string) {
  const [year, month] = billingMonth.split("-");
  return new Date(Number(year), Number(month) - 1, 1).toLocaleDateString("en-US", { month: "long", year: "numeric" });
}

function statementHtml(title: string, intro: string, rows: AllocationLine[], total: number, employer: number, employee: number, accountLines: { accountName: string; amount: number }[] = []) {
  const body = rows.map((row) => {
    const plans = row.elections.map((election) => `${esc(election.programName)} (${esc(election.tier)})`).join("<br>");
    return `<tr>
      <td style="padding:8px;border-bottom:1px solid #e5e5e5;">${esc(row.fullName)}<br><span style="color:#666;font-size:12px;">Hired ${esc(row.hireDate)}</span></td>
      <td style="padding:8px;border-bottom:1px solid #e5e5e5;">${plans}</td>
      <td style="padding:8px;border-bottom:1px solid #e5e5e5;text-align:right;">${moneyText(row.premium)}</td>
      <td style="padding:8px;border-bottom:1px solid #e5e5e5;text-align:right;">${moneyText(row.employer)}</td>
      <td style="padding:8px;border-bottom:1px solid #e5e5e5;text-align:right;">${moneyText(row.employee)}</td>
    </tr>`;
  }).join("");
  return `<div style="font-family:Georgia,serif;color:#222;max-width:760px;">
    <h2 style="margin-bottom:4px;">${esc(title)}</h2>
    <p>${intro}</p>
    <table style="width:100%;border-collapse:collapse;font-size:14px;">
      <thead><tr style="text-align:left;background:#f6f3ee;">
        <th style="padding:8px;">Employee</th><th style="padding:8px;">Programs</th>
        <th style="padding:8px;text-align:right;">Premium</th>
        <th style="padding:8px;text-align:right;">Employer</th>
        <th style="padding:8px;text-align:right;">Employee</th>
      </tr></thead>
      <tbody>${body}</tbody>
      <tfoot><tr>
        <td colspan="2" style="padding:8px;font-weight:bold;">Total</td>
        <td style="padding:8px;text-align:right;font-weight:bold;">${moneyText(total)}</td>
        <td style="padding:8px;text-align:right;font-weight:bold;">${moneyText(employer)}</td>
        <td style="padding:8px;text-align:right;font-weight:bold;">${moneyText(employee)}</td>
      </tr></tfoot>
    </table>
    ${accountLines.length ? `<h3 style="margin-top:24px;">Bill lines</h3><p>The bill total posts to general Accounts Payable. Code each line to the account shown.</p><table style="width:100%;border-collapse:collapse;font-size:14px;"><tbody>${accountLines.map((line) => `<tr><td style="padding:8px;border-bottom:1px solid #e5e5e5;">${esc(line.accountName)}</td><td style="padding:8px;border-bottom:1px solid #e5e5e5;text-align:right;">${moneyText(line.amount)}</td></tr>`).join("")}</tbody></table>` : ""}
  </div>`;
}

async function sendStatementEmail(to: string, subject: string, html: string, text: string, attachments?: { filename: string; type: string; content: string }[]) {
  const apiKey = process.env.SENDGRID_API_KEY;
  if (!apiKey) throw new Error("Email is not configured");
  sgMail.setApiKey(apiKey);
  await sgMail.send({
    to,
    from: process.env.SENDGRID_FROM_EMAIL || "email@nashobawinery.com",
    subject,
    html,
    text,
    attachments: attachments?.length
      ? attachments.map((file) => ({ content: file.content, filename: file.filename, type: file.type, disposition: "attachment" as const }))
      : undefined,
  });
}

router.post("/healthcare/statements", isAdmin, async (req, res) => {
  try {
    await ensureAccountingTables();
    const billingMonth = String(req.body?.billingMonth ?? "");
    const providerId = String(req.body?.providerId ?? "");
    if (!/^\d{4}-\d{2}$/.test(billingMonth) || !providerId) {
      return res.status(400).json({ message: "Month and provider are required" });
    }
    const allocation = await calculateHealthcareAllocation(billingMonth, providerId);
    if (!allocation.ready) {
      return res.status(400).json({ message: allocation.warnings[0] || "Allocation is not ready to send", warnings: allocation.warnings });
    }

    const billFile = await db.execute(sql`
      SELECT original_filename as "originalFilename", stored_filename as "storedFilename", mime_type as "mimeType"
      FROM accounting_benefit_bills
      WHERE provider_id = ${providerId} AND billing_month = ${monthDate(billingMonth)}::date
      ORDER BY created_at DESC
      LIMIT 1
    `);
    const uploaded = billFile.rows[0] as { originalFilename: string; storedFilename: string; mimeType: string | null } | undefined;
    let attachment: { filename: string; type: string; content: string } | undefined;
    if (uploaded) {
      const fullPath = path.join(billDir, path.basename(uploaded.storedFilename));
      if (fs.existsSync(fullPath)) {
        attachment = {
          filename: uploaded.originalFilename,
          type: uploaded.mimeType || "application/octet-stream",
          content: fs.readFileSync(fullPath).toString("base64"),
        };
      }
    }

    const label = monthLabel(billingMonth);
    const stamp = billingMonth.replace("-", "");
    const saved = [];
    const payer = allocation.companies.find((company) => company.paysCarrier);
    const billed = allocation.companies.filter((company) => !company.paysCarrier && company.participants.length > 0);

    const documents: {
      kind: string;
      invoiceNumber: string;
      email: string;
      name: string;
      rows: AllocationLine[];
      total: number;
      employer: number;
      employee: number;
      subject: string;
      intro: string;
      attach: boolean;
      accountLines: { accountName: string; amount: number }[];
    }[] = [];
    const mappingRows = await db.execute(sql`
      SELECT company_id as "companyId", role, account_name as "accountName"
      FROM accounting_account_mappings
    `);
    const accountName = (companyId: string, role: string, fallback: string) => {
      const match = (mappingRows.rows as { companyId: string; role: string; accountName: string }[]).find((row) => row.companyId === companyId && row.role === role);
      return match?.accountName || fallback;
    };

    if (!payer?.billingEmail) {
      return res.status(400).json({ message: "Nashoba Valley needs a billing email before the carrier bill can be sent." });
    }
    documents.push({
      kind: "carrier_payment",
      invoiceNumber: `NV-BEN-${stamp}`,
      email: payer.billingEmail,
      name: payer.companyName,
      rows: allocation.companies.flatMap((company) => company.participants),
      total: allocation.total,
      employer: allocation.employer,
      employee: allocation.employee,
      subject: `${allocation.providerName} bill for ${label} — pay in full`,
      intro: `Please pay the full ${moneyText(allocation.total)} ${esc(allocation.providerName)} bill for ${label}. The bill total posts to general Accounts Payable. Split the lines below.`,
      attach: true,
      accountLines: [
        { accountName: accountName(payer.companyId, "employee_contribution", "Employee Contribution to Health"), amount: payer.employee },
        { accountName: accountName(payer.companyId, "employer_expense", "Health Care Expense"), amount: payer.employer },
        ...billed.map((company) => ({
          accountName: accountName(payer.companyId, "intercompany_receivable", "Accounts Receivable - Gables Healthcare Reimbursement"),
          amount: company.premium,
        })),
      ],
    });

    for (const company of billed) {
      if (!company.billingEmail) {
        return res.status(400).json({ message: `${company.companyName} needs a billing email before its invoice can be sent.` });
      }
      documents.push({
        kind: `intercompany:${company.companyId}`,
        invoiceNumber: `NV-GBL-${stamp}`,
        email: company.billingEmail,
        name: company.companyName,
        rows: company.participants,
        total: company.premium,
        employer: company.employer,
        employee: company.employee,
        subject: `Nashoba Valley health insurance invoice for ${label}`,
        intro: `Nashoba Valley pays ${allocation.providerName} for the shared policy and bills ${esc(company.companyName)} ${moneyText(company.premium)} for its employees. The bill total posts to general Accounts Payable. Split the lines below.`,
        attach: false,
        accountLines: [
          { accountName: accountName(company.companyId, "employee_contribution", "Employee Contribution to Health"), amount: company.employee },
          { accountName: accountName(company.companyId, "employer_expense", "Health Care Expense"), amount: company.employer },
        ],
      });
    }

    for (const document of documents) {
      const html = statementHtml(document.subject, document.intro, document.rows, document.total, document.employer, document.employee, document.accountLines);
      const text = `${document.subject}\nAmount due ${moneyText(document.total)}. Employer ${moneyText(document.employer)}. Employee ${moneyText(document.employee)}.`;
      const recorded = await db.execute(sql`
        INSERT INTO accounting_benefit_statements (
          provider_id, billing_month, kind, invoice_number, recipient_email, recipient_name,
          total_amount, employer_amount, employee_amount, line_items, status
        ) VALUES (
          ${providerId}, ${monthDate(billingMonth)}::date, ${document.kind}, ${document.invoiceNumber},
          ${document.email}, ${document.name}, ${document.total}, ${document.employer}, ${document.employee},
          CAST(${JSON.stringify(document.rows)} AS jsonb), 'recorded'
        )
        ON CONFLICT (billing_month, kind) DO UPDATE SET
          provider_id = EXCLUDED.provider_id,
          recipient_email = EXCLUDED.recipient_email,
          recipient_name = EXCLUDED.recipient_name,
          total_amount = EXCLUDED.total_amount,
          employer_amount = EXCLUDED.employer_amount,
          employee_amount = EXCLUDED.employee_amount,
          line_items = EXCLUDED.line_items,
          status = 'recorded',
          email_error = NULL,
          updated_at = now()
        RETURNING id
      `);
      const id = (recorded.rows[0] as { id: string }).id;
      try {
        await sendStatementEmail(document.email, document.subject, html, text, document.attach && attachment ? [attachment] : undefined);
        await db.execute(sql`
          UPDATE accounting_benefit_statements
          SET status = 'sent', sent_at = now(), email_error = NULL, updated_at = now()
          WHERE id = ${id}
        `);
        saved.push({ id, invoiceNumber: document.invoiceNumber, email: document.email, status: "sent" });
      } catch (error) {
        const message = error instanceof Error ? error.message : "Email failed";
        await db.execute(sql`
          UPDATE accounting_benefit_statements
          SET status = 'failed', email_error = ${message}, updated_at = now()
          WHERE id = ${id}
        `);
        saved.push({ id, invoiceNumber: document.invoiceNumber, email: document.email, status: "failed", error: message });
      }
    }

    const gablesDocument = documents.find((document) => document.kind.startsWith("intercompany:"));
    let gablesQuickBooks: { posted: boolean; paid: boolean; billId?: string; paymentId?: string; note: string } | null = null;
    if (gablesDocument) {
      const txnDate = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date());
      gablesQuickBooks = await postAndPayGablesHealthcare({
        invoiceNumber: gablesDocument.invoiceNumber,
        amount: gablesDocument.total,
        billingMonth,
        employer: gablesDocument.employer,
        employee: gablesDocument.employee,
        txnDate,
      });
      await db.execute(sql`
        UPDATE accounting_benefit_statements
        SET qb_bill_id = ${gablesQuickBooks.billId ?? null},
            qb_payment_id = ${gablesQuickBooks.paymentId ?? null},
            post_note = ${gablesQuickBooks.note},
            updated_at = now()
        WHERE billing_month = ${monthDate(billingMonth)}::date
          AND kind = ${gablesDocument.kind}
      `);
    }

    res.json({ statements: saved, gablesQuickBooks });
  } catch (error) {
    console.error("Error recording healthcare statements:", error);
    res.status(500).json({ message: "Failed to record the bill and invoice" });
  }
});

function shiftMonth(billingMonth: string, delta: number) {
  const [year, month] = billingMonth.split("-").map(Number);
  const date = new Date(year, month - 1 + delta, 1);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

function firstContributionMonth(hireDate: string) {
  const start = String(hireDate).slice(0, 7);
  for (let i = 0; i < 240; i += 1) {
    const month = shiftMonth(start, i);
    if (monthsOfService(hireDate, month) >= 3) return month;
  }
  return shiftMonth(start, 3);
}

function upcomingCoverageMonth(today = new Date()) {
  const date = new Date(today.getFullYear(), today.getMonth() + 1, 1);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

type EnrollmentRequest = {
  fullName: string;
  email: string;
  hireDate: string;
  eventType: string;
  eventDetail: string;
};

export async function buildEnrollmentPacket(providerId: string, request: EnrollmentRequest) {
  const providerResult = await db.execute(sql`
    SELECT id, name, group_number as "groupNumber", policy_holder as "policyHolder",
           plan_year_start as "planYearStart", rate_guarantee_through as "rateGuaranteeThrough"
    FROM accounting_benefit_providers WHERE id = ${providerId}
  `);
  const provider = providerResult.rows[0] as {
    id: string; name: string; groupNumber: string | null; policyHolder: string | null;
    planYearStart: string | null; rateGuaranteeThrough: string | null;
  } | undefined;
  if (!provider) throw new Error("Provider not found");

  const company = await db.execute(sql`SELECT id FROM accounting_companies ORDER BY sort_order, name LIMIT 1`);
  const companyId = (company.rows[0] as { id?: string } | undefined)?.id;
  const bandsResult = await db.execute(sql`
    SELECT category, min_months as "minMonths", max_months as "maxMonths", employer_amount as "employerAmount"
    FROM accounting_contribution_bands
    WHERE company_id = ${companyId}
  `);
  const bands = (bandsResult.rows as { category: string; minMonths: number; maxMonths: number | null; employerAmount: string }[]).map((band) => ({
    category: band.category,
    minMonths: Number(band.minMonths),
    maxMonths: band.maxMonths === null ? null : Number(band.maxMonths),
    employerAmount: Number(band.employerAmount),
  }));
  const programsResult = await db.execute(sql`
    SELECT category, plan_name as "planName", rates
    FROM accounting_benefit_programs
    WHERE provider_id = ${providerId} AND active = true
    ORDER BY sort_order, plan_name
  `);

  const hireDate = request.hireDate.slice(0, 10);
  const contributionMonth = firstContributionMonth(hireDate);
  const nextMonth = upcomingCoverageMonth();
  const asOfMonth = contributionMonth > nextMonth ? contributionMonth : nextMonth;
  const serviceMonths = monthsOfService(hireDate, asOfMonth);
  const renewal = usesRenewalRates(asOfMonth, provider.planYearStart);
  const contributionStarted = contributionMonth <= nextMonth;

  const plans = (programsResult.rows as { category: string; planName: string; rates: any }[]).map((program) => {
    const tiers = (program.rates?.tiers ?? []).flatMap((row: { tier: string }) => {
      const premium = tierRate(program, row.tier, renewal);
      if (premium === null) return [];
      const split = employerShare(premium, program.category, serviceMonths, bands);
      return [{ tier: row.tier, premium, employer: split.employer ?? 0, employee: split.employee ?? premium }];
    });
    return { category: program.category, planName: program.planName, tiers };
  }).filter((program) => program.tiers.length > 0);

  const contributionFor = (category: string) => {
    const sample = plans.find((program) => program.category === category)?.tiers[0];
    return sample ? sample.employer : 0;
  };

  const eventSentence = request.eventType === "annual"
    ? `This packet is for annual enrollment. The plan year runs ${monthLabel(String(provider.planYearStart ?? "2026-05").slice(0, 7))} through ${monthLabel(String(provider.rateGuaranteeThrough ?? "2027-04").slice(0, 7))}.`
    : request.eventType === "qualifying_event"
      ? `This packet is for this enrollment event: ${request.eventDetail.trim()}.`
      : contributionStarted
        ? `This packet is for your new-hire enrollment. You already have enough service for the company contribution.`
        : `This packet is for your new-hire enrollment. Sign up so coverage is in place for ${monthLabel(contributionMonth)}.`;

  const tenureSentence = contributionStarted
    ? `You were hired ${hireDate}. As of ${monthLabel(asOfMonth)} you have ${serviceMonths} completed months of service. A hire date after the 1st does not count as a full month.`
    : `You were hired ${hireDate}. The company contribution for medical and dental begins ${monthLabel(contributionMonth)}, the first coverage month with 3 completed months of service. Until then you may enroll and you pay the full premium. A hire date after the 1st does not count as a full month.`;

  const paragraphs = [
    `Hello ${request.fullName.trim()},`,
    eventSentence,
    tenureSentence,
    `For ${monthLabel(asOfMonth)} the company pays ${moneyText(contributionFor("medical"))} toward medical, ${moneyText(contributionFor("dental"))} toward dental, and ${moneyText(contributionFor("vision"))} toward vision. You pay the rest of the premium for the plan and tier you choose. The company contribution is a flat monthly amount, and it is recalculated each coverage month from your hire date.`,
    `${provider.name} group ${provider.groupNumber ?? "1481121"}, policy holder ${provider.policyHolder ?? "Nashoba Valley Spirits LTD"}. The attached documents describe the plans. This note is not an enrollment form.`,
  ];

  const subject = `${provider.name} enrollment information`;
  const planRows = plans.map((program) => {
    const body = program.tiers.map((tier) => `<tr>
      <td style="padding:6px 8px;border-bottom:1px solid #e5e5e5;">${esc(tier.tier)}</td>
      <td style="padding:6px 8px;border-bottom:1px solid #e5e5e5;text-align:right;">${moneyText(tier.premium)}</td>
      <td style="padding:6px 8px;border-bottom:1px solid #e5e5e5;text-align:right;">${moneyText(tier.employer)}</td>
      <td style="padding:6px 8px;border-bottom:1px solid #e5e5e5;text-align:right;">${moneyText(tier.employee)}</td>
    </tr>`).join("");
    return `<h3 style="margin:20px 0 8px;">${esc(program.planName)}</h3>
      <table style="width:100%;border-collapse:collapse;font-size:14px;">
        <thead><tr style="text-align:left;background:#f6f3ee;">
          <th style="padding:6px 8px;">Tier</th>
          <th style="padding:6px 8px;text-align:right;">Premium</th>
          <th style="padding:6px 8px;text-align:right;">Company pays</th>
          <th style="padding:6px 8px;text-align:right;">You pay</th>
        </tr></thead><tbody>${body}</tbody>
      </table>`;
  }).join("");
  const html = `<div style="font-family:Georgia,serif;color:#222;max-width:720px;">
    ${paragraphs.map((paragraph) => `<p>${esc(paragraph)}</p>`).join("")}
    ${planRows}
  </div>`;
  const text = [
    ...paragraphs,
    "",
    ...plans.flatMap((program) => [
      program.planName,
      ...program.tiers.map((tier) => `${tier.tier}: premium ${moneyText(tier.premium)}, company ${moneyText(tier.employer)}, you pay ${moneyText(tier.employee)}`),
    ]),
  ].join("\n");

  return {
    subject,
    paragraphs,
    html,
    text,
    asOfMonth,
    serviceMonths,
    contributionMonth,
    contributionStarted,
    plans,
  };
}

function readEnrollmentRequest(body: Record<string, unknown>) {
  const fullName = String(body.fullName ?? "").trim();
  const email = String(body.email ?? "").trim();
  const hireDate = String(body.hireDate ?? "").trim();
  const eventType = String(body.eventType ?? "new_hire").trim();
  const eventDetail = String(body.eventDetail ?? "").trim();
  if (!fullName || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !/^\d{4}-\d{2}-\d{2}$/.test(hireDate)) {
    return { error: "Name, a valid email address, and hire date are required." };
  }
  if (!["new_hire", "annual", "qualifying_event"].includes(eventType)) {
    return { error: "Choose a new hire, annual enrollment, or a qualifying event." };
  }
  if (eventType === "qualifying_event" && !eventDetail) {
    return { error: "Describe the enrollment event." };
  }
  return { request: { fullName, email, hireDate, eventType, eventDetail } };
}

router.post("/healthcare/documents", isAdmin, (req, res) => {
  documentUpload.single("file")(req, res, async (err) => {
    if (err) return res.status(400).json({ message: err.message || "Upload failed" });
    try {
      await ensureAccountingTables();
      const file = req.file;
      const providerId = String(req.body?.providerId ?? "").trim();
      if (!file || !providerId) return res.status(400).json({ message: "Choose a document and a provider." });
      const title = String(req.body?.title ?? "").trim() || path.basename(file.originalname, path.extname(file.originalname));
      const inserted = await db.execute(sql`
        INSERT INTO accounting_benefit_documents (
          provider_id, title, original_filename, mime_type, file_size, file_data
        ) VALUES (
          ${providerId}, ${title}, ${file.originalname}, ${file.mimetype}, ${file.size},
          decode(${file.buffer.toString("base64")}, 'base64')
        )
        RETURNING id
      `);
      res.status(201).json({ id: (inserted.rows[0] as { id: string }).id });
    } catch (error) {
      console.error("Error saving benefit document:", error);
      res.status(500).json({ message: "Failed to save the document" });
    }
  });
});

router.get("/healthcare/documents/:id/file", isAdmin, async (req, res) => {
  try {
    await ensureAccountingTables();
    const result = await db.execute(sql`
      SELECT original_filename as "originalFilename", mime_type as "mimeType",
             encode(file_data, 'base64') as "fileData"
      FROM accounting_benefit_documents
      WHERE id = ${req.params.id}
    `);
    const document = result.rows[0] as { originalFilename: string; mimeType: string | null; fileData: string } | undefined;
    if (!document) return res.status(404).json({ message: "Document not found" });
    const downloadName = document.originalFilename.replace(/[^\w.\- ()]/g, "_");
    res.setHeader("Content-Type", document.mimeType || "application/octet-stream");
    res.setHeader("Content-Disposition", `inline; filename="${downloadName}"`);
    res.send(Buffer.from(document.fileData, "base64"));
  } catch (error) {
    console.error("Error reading benefit document:", error);
    res.status(500).json({ message: "Failed to open the document" });
  }
});

router.put("/healthcare/documents/:id", isAdmin, async (req, res) => {
  try {
    await ensureAccountingTables();
    const attach = Boolean(req.body?.attachToInquiries);
    const result = await db.execute(sql`
      UPDATE accounting_benefit_documents
      SET attach_to_inquiries = ${attach}
      WHERE id = ${req.params.id}
      RETURNING id
    `);
    if (!result.rows[0]) return res.status(404).json({ message: "Document not found" });
    res.json({ ok: true });
  } catch (error) {
    console.error("Error updating benefit document:", error);
    res.status(500).json({ message: "Failed to update the document" });
  }
});

router.delete("/healthcare/documents/:id", isAdmin, async (req, res) => {
  try {
    await ensureAccountingTables();
    const result = await db.execute(sql`
      DELETE FROM accounting_benefit_documents WHERE id = ${req.params.id} RETURNING id
    `);
    if (!result.rows[0]) return res.status(404).json({ message: "Document not found" });
    res.json({ ok: true });
  } catch (error) {
    console.error("Error deleting benefit document:", error);
    res.status(500).json({ message: "Failed to delete the document" });
  }
});

router.post("/healthcare/enrollment-preview", isAdmin, async (req, res) => {
  try {
    await ensureAccountingTables();
    const parsed = readEnrollmentRequest(req.body ?? {});
    if ("error" in parsed) return res.status(400).json({ message: parsed.error });
    const providerId = String(req.body?.providerId ?? "").trim();
    if (!providerId) return res.status(400).json({ message: "Provider is required" });
    const packet = await buildEnrollmentPacket(providerId, parsed.request);
    const files = await db.execute(sql`
      SELECT title, original_filename as "originalFilename"
      FROM accounting_benefit_documents
      WHERE provider_id = ${providerId} AND attach_to_inquiries = true
      ORDER BY created_at
    `);
    res.json({
      subject: packet.subject,
      paragraphs: packet.paragraphs,
      asOfMonth: packet.asOfMonth,
      serviceMonths: packet.serviceMonths,
      contributionMonth: packet.contributionMonth,
      plans: packet.plans,
      attachments: files.rows,
    });
  } catch (error) {
    console.error("Error previewing enrollment email:", error);
    res.status(500).json({ message: error instanceof Error ? error.message : "Failed to preview the email" });
  }
});

router.post("/healthcare/enrollment-inquiries", isAdmin, async (req, res) => {
  try {
    await ensureAccountingTables();
    const parsed = readEnrollmentRequest(req.body ?? {});
    if ("error" in parsed) return res.status(400).json({ message: parsed.error });
    const providerId = String(req.body?.providerId ?? "").trim();
    if (!providerId) return res.status(400).json({ message: "Provider is required" });
    const files = await db.execute(sql`
      SELECT title, original_filename as "originalFilename", mime_type as "mimeType",
             encode(file_data, 'base64') as "fileData"
      FROM accounting_benefit_documents
      WHERE provider_id = ${providerId} AND attach_to_inquiries = true
      ORDER BY created_at
    `);
    const attachments = files.rows as { title: string; originalFilename: string; mimeType: string | null; fileData: string }[];
    if (attachments.length === 0) {
      return res.status(400).json({ message: "Upload a UnitedHealthcare document and leave it marked to attach." });
    }
    const packet = await buildEnrollmentPacket(providerId, parsed.request);
    const names = attachments.map((file) => file.originalFilename);
    const recorded = await db.execute(sql`
      INSERT INTO accounting_benefit_inquiries (
        provider_id, full_name, email, hire_date, event_type, event_detail, attachment_names, explanation, status
      ) VALUES (
        ${providerId}, ${parsed.request.fullName}, ${parsed.request.email}, ${parsed.request.hireDate}::date,
        ${parsed.request.eventType}, ${parsed.request.eventDetail || null},
        CAST(${JSON.stringify(names)} AS jsonb), ${packet.text}, 'recorded'
      )
      RETURNING id
    `);
    const id = (recorded.rows[0] as { id: string }).id;
    try {
      await sendStatementEmail(
        parsed.request.email,
        packet.subject,
        packet.html,
        packet.text,
        attachments.map((file) => ({
          filename: file.originalFilename,
          type: file.mimeType || "application/octet-stream",
          content: file.fileData,
        })),
      );
      await db.execute(sql`
        UPDATE accounting_benefit_inquiries
        SET status = 'sent', sent_at = now(), email_error = NULL
        WHERE id = ${id}
      `);
      res.json({ id, status: "sent" });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Email failed";
      await db.execute(sql`
        UPDATE accounting_benefit_inquiries SET status = 'failed', email_error = ${message} WHERE id = ${id}
      `);
      res.status(502).json({ message });
    }
  } catch (error) {
    console.error("Error sending enrollment email:", error);
    res.status(500).json({ message: "Failed to send the enrollment email" });
  }
});

function portalBaseUrl() {
  if (process.env.NODE_ENV === "production") return "https://nashobawinery.org";
  return process.env.APP_URL || "https://nashobawinery.org";
}

async function billUploadLinkForMonth(billingMonth: string, recipientOverride?: string) {
  await ensureAccountingTables();
  const providerResult = await db.execute(sql`
    SELECT id, name, bill_request_email as "billRequestEmail"
    FROM accounting_benefit_providers WHERE is_current = true ORDER BY name LIMIT 1
  `);
  const provider = providerResult.rows[0] as { id: string; name: string; billRequestEmail: string | null } | undefined;
  if (!provider) throw new Error("Add the current health insurance provider first.");
  const recipient = (recipientOverride || provider.billRequestEmail || "aparrow@nashobawinery.com").trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient)) throw new Error("Enter a valid email address for the invoice request.");
  await db.execute(sql`
    UPDATE accounting_benefit_providers SET bill_request_email = ${recipient} WHERE id = ${provider.id}
  `);

  const existing = await db.execute(sql`
    SELECT token FROM accounting_benefit_upload_links
    WHERE provider_id = ${provider.id} AND billing_month = ${monthDate(billingMonth)}::date AND expires_at > now()
  `);
  let token = (existing.rows[0] as { token?: string } | undefined)?.token;
  if (!token) {
    token = randomBytes(24).toString("hex");
    await db.execute(sql`
      INSERT INTO accounting_benefit_upload_links (provider_id, billing_month, token, recipient_email, expires_at)
      VALUES (
        ${provider.id}, ${monthDate(billingMonth)}::date, ${token}, ${recipient}, now() + interval '45 days'
      )
      ON CONFLICT (provider_id, billing_month) DO UPDATE SET
        token = EXCLUDED.token,
        recipient_email = EXCLUDED.recipient_email,
        expires_at = EXCLUDED.expires_at
      RETURNING token
    `);
  }
  const url = `${portalBaseUrl()}/api/accounting/healthcare/bill-upload/${token}`;
  return { provider, recipient, token, url, label: monthLabel(billingMonth) };
}

export async function emailBillUploadLink(billingMonth: string, recipient?: string) {
  const link = await billUploadLinkForMonth(billingMonth, recipient);
  const subject = `Upload the ${link.provider.name} bill for ${link.label}`;
  const ledger = await contributionAnniversaryLedger(billingMonth);
  const ledgerRows = ledger.rows.map((row) => `<tr>
    <td style="padding:6px 8px;border-bottom:1px solid #e5e5e5;">${esc(row.fullName)}<br><span style="color:#666;font-size:12px;">${esc(row.companyName)} · hired ${esc(row.hireDate)}</span></td>
    <td style="padding:6px 8px;border-bottom:1px solid #e5e5e5;">${row.serviceMonths} months<br>Medical ${esc(row.currentMedical)}<br>Dental ${esc(row.currentDental)}</td>
    <td style="padding:6px 8px;border-bottom:1px solid #e5e5e5;">${row.nextMonth ? `${esc(monthLabel(row.nextMonth))}<br>${row.nextServiceMonths} months of service<br>Medical ${esc(row.nextMedical ?? "")}<br>Dental ${esc(row.nextDental ?? "")}` : "Highest rate is already in effect"}</td>
  </tr>`).join("");
  const html = `<div style="font-family:Georgia,serif;color:#222;max-width:760px;">
    <p>The ${esc(link.provider.name)} bill for ${esc(link.label)} can be added without signing in.</p>
    <p><a href="${esc(link.url)}">Upload the PDF</a></p>
    <p>The file is saved on Monthly Bills for that month. This link works for 45 days.</p>
    <h3>Contribution anniversaries</h3>
    <p>Dental is a percent of the employee-only premium: 25% from 3 to 59 months, 50% from 60 to 119 months, and 100% at 120 months. Medical is a flat monthly amount at those same anniversaries. Vision stays at $0. A hire date after the 1st does not count as a full month.</p>
    <table style="width:100%;border-collapse:collapse;font-size:14px;">
      <thead><tr style="text-align:left;background:#f6f3ee;">
        <th style="padding:6px 8px;">Employee</th>
        <th style="padding:6px 8px;">As of ${esc(link.label)}</th>
        <th style="padding:6px 8px;">Next rate change</th>
      </tr></thead>
      <tbody>${ledgerRows}</tbody>
    </table>
  </div>`;
  const text = [
    `Upload the ${link.provider.name} bill for ${link.label}: ${link.url}`,
    "The file is saved on Monthly Bills. This link works for 45 days.",
    "",
    "Contribution anniversaries",
    "Dental is 25% of the employee-only premium from 3 to 59 months, 50% from 60 to 119 months, and 100% at 120 months. Medical changes to a flat monthly amount at those same anniversaries.",
    ...ledger.rows.map((row) => row.nextMonth
      ? `${row.fullName} (${row.companyName}), hired ${row.hireDate}: ${row.serviceMonths} months, medical ${row.currentMedical}, dental ${row.currentDental}. Next change ${monthLabel(row.nextMonth)} at ${row.nextServiceMonths} months: medical ${row.nextMedical}, dental ${row.nextDental}.`
      : `${row.fullName} (${row.companyName}), hired ${row.hireDate}: ${row.serviceMonths} months, medical ${row.currentMedical}, dental ${row.currentDental}. Highest rate is already in effect.`),
  ].join("\n");
  await sendStatementEmail(link.recipient, subject, html, text);
  await db.execute(sql`
    UPDATE accounting_benefit_upload_links SET sent_at = now(), recipient_email = ${link.recipient}
    WHERE token = ${link.token}
  `);
  return { email: link.recipient, url: link.url, month: billingMonth };
}

export async function sendMonthlyBillUploadLink() {
  const today = new Date();
  if (today.getDate() > 7) return { skipped: true };
  const billingMonth = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}`;
  await ensureAccountingTables();
  const already = await db.execute(sql`
    SELECT id FROM accounting_benefit_upload_links
    WHERE billing_month = ${monthDate(billingMonth)}::date AND sent_at IS NOT NULL
    LIMIT 1
  `);
  if (already.rows[0]) return { skipped: true };
  const bill = await db.execute(sql`
    SELECT id FROM accounting_benefit_bills WHERE billing_month = ${monthDate(billingMonth)}::date LIMIT 1
  `);
  if (bill.rows[0]) return { skipped: true };
  return emailBillUploadLink(billingMonth);
}

function uploadPage(title: string, body: string) {
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title></head>
    <body style="margin:0;font-family:Georgia,serif;background:#f6f3ee;color:#222;">
      <main style="max-width:520px;margin:48px auto;background:#fff;padding:28px;border-radius:12px;">
        <h1 style="font-size:22px;margin-top:0;">${esc(title)}</h1>
        ${body}
      </main>
    </body></html>`;
}

router.get("/healthcare/bill-upload/:token", async (req, res) => {
  try {
    await ensureAccountingTables();
    const link = await db.execute(sql`
      SELECT billing_month as "billingMonth", p.name as "providerName"
      FROM accounting_benefit_upload_links l
      JOIN accounting_benefit_providers p ON p.id = l.provider_id
      WHERE l.token = ${req.params.token} AND l.expires_at > now()
    `);
    const row = link.rows[0] as { billingMonth: string; providerName: string } | undefined;
    if (!row) {
      res.status(404).type("html").send(uploadPage("Link expired", "<p>This upload link is no longer active. Ask for a new monthly email.</p>"));
      return;
    }
    const label = monthLabel(String(row.billingMonth).slice(0, 7));
    res.type("html").send(uploadPage(`Upload the ${row.providerName} bill`, `
      <p>This file is the ${esc(label)} invoice. It is saved for processing. No sign-in is required.</p>
      <form method="post" enctype="multipart/form-data">
        <input type="file" name="file" accept="application/pdf,image/*" required style="margin:16px 0;">
        <div><button type="submit" style="background:#6b2d3c;color:#fff;border:0;border-radius:8px;padding:10px 16px;">Save bill</button></div>
      </form>
    `));
  } catch (error) {
    console.error("Error opening bill upload link:", error);
    res.status(500).type("html").send(uploadPage("Upload unavailable", "<p>The upload page could not be opened. Try the link again.</p>"));
  }
});

router.post("/healthcare/bill-upload/:token", (req, res) => {
  upload.single("file")(req, res, async (err) => {
    if (err) {
      res.status(400).type("html").send(uploadPage("Upload failed", `<p>${esc(err.message || "Upload failed")}</p>`));
      return;
    }
    try {
      await ensureAccountingTables();
      const file = req.file;
      if (!file) {
        res.status(400).type("html").send(uploadPage("Choose a file", "<p>Choose the PDF or a photo of the bill.</p>"));
        return;
      }
      const link = await db.execute(sql`
        SELECT provider_id as "providerId", billing_month as "billingMonth"
        FROM accounting_benefit_upload_links
        WHERE token = ${req.params.token} AND expires_at > now()
      `);
      const row = link.rows[0] as { providerId: string; billingMonth: string } | undefined;
      if (!row) {
        res.status(404).type("html").send(uploadPage("Link expired", "<p>This upload link is no longer active.</p>"));
        return;
      }
      fs.mkdirSync(billDir, { recursive: true });
      const ext = path.extname(file.originalname).toLowerCase().slice(0, 12);
      const storedFilename = `${randomUUID()}${ext}`;
      fs.writeFileSync(path.join(billDir, storedFilename), file.buffer);
      const billingMonth = String(row.billingMonth).slice(0, 10);
      await db.execute(sql`
        INSERT INTO accounting_benefit_bills (
          provider_id, billing_month, allocations, original_filename, stored_filename, mime_type, file_size, notes
        ) VALUES (
          ${row.providerId}, ${billingMonth}::date, '[]'::jsonb, ${file.originalname}, ${storedFilename},
          ${file.mimetype}, ${file.size}, 'Uploaded from the monthly email link'
        )
      `);
      res.type("html").send(uploadPage("Bill saved", `<p>${esc(file.originalname)} is in Monthly Bills for ${esc(monthLabel(billingMonth.slice(0, 7)))}.</p>`));
    } catch (error) {
      console.error("Error saving emailed bill upload:", error);
      res.status(500).type("html").send(uploadPage("Upload failed", "<p>The bill could not be saved. Try the link again.</p>"));
    }
  });
});

router.post("/healthcare/bill-upload-link", isAdmin, async (req, res) => {
  try {
    const billingMonth = String(req.body?.billingMonth ?? "");
    const email = String(req.body?.email ?? "").trim();
    if (!/^\d{4}-\d{2}$/.test(billingMonth)) return res.status(400).json({ message: "Billing month is required" });
    res.json(await emailBillUploadLink(billingMonth, email || undefined));
  } catch (error) {
    console.error("Error emailing bill upload link:", error);
    res.status(500).json({ message: error instanceof Error ? error.message : "Failed to email the upload link" });
  }
});

async function fetchQuickBooksRows(entity: "Vendor" | "Account") {
  const rows: Record<string, any>[] = [];
  let start = 1;
  let companyName = "QuickBooks";
  for (;;) {
    const result = await queryQuickBooks(`SELECT * FROM ${entity} STARTPOSITION ${start} MAXRESULTS 1000`);
    companyName = result.companyName;
    const batch = (result.data?.QueryResponse?.[entity] ?? []) as Record<string, any>[];
    rows.push(...batch);
    if (batch.length < 1000) return { companyName, rows };
    start += 1000;
  }
}

function plainEmailText(text: string, html: string) {
  if (text.trim()) return text;
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function moneyDate(value: string) {
  const match = value.trim().match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})$/);
  if (!match) return null;
  const month = match[1].padStart(2, "0");
  const day = match[2].padStart(2, "0");
  const year = match[3].length === 2 ? `20${match[3]}` : match[3];
  const iso = `${year}-${month}-${day}`;
  return /^\d{4}-\d{2}-\d{2}$/.test(iso) ? iso : null;
}

function readInvoiceFields(text: string) {
  const invoiceMatch = text.match(/\binvoice\s*(?:number|no\.?|#)\s*[:#]?\s*([A-Z0-9-]*\d[A-Z0-9-]*)/i);
  const billMatch = text.match(/\b(?:invoice\s+date|inv\s+date|bill\s+date)\s*[:\s]*(\d{1,2}[/-]\d{1,2}[/-]\d{2,4})/i);
  const dueMatch = text.match(/(?:due\s+date)\s*[:\s]*(\d{1,2}[/-]\d{1,2}[/-]\d{2,4})/i);
  const totalMatches: RegExpExecArray[] = [];
  const totalPattern = /(?:invoice\s+total|amount\s+due|total\s+due|balance\s+due|total)\s*[:\s]*\$?\s*([0-9,]+\.\d{2})/gi;
  let totalMatch: RegExpExecArray | null;
  while ((totalMatch = totalPattern.exec(text)) !== null) totalMatches.push(totalMatch);
  const total = totalMatches[totalMatches.length - 1]?.[1]?.replace(/,/g, "");
  return {
    invoiceNumber: invoiceMatch?.[1] ?? null,
    billDate: billMatch ? moneyDate(billMatch[1]) : null,
    dueDate: dueMatch ? moneyDate(dueMatch[1]) : null,
    amount: total && !Number.isNaN(Number(total)) ? Number(total) : null,
  };
}

function suggestVendor(text: string, vendors: { qbId: string; displayName: string; companyName?: string | null }[]) {
  const haystack = text.toLowerCase().replace(/[^a-z0-9]+/g, " ");
  const skip = new Set(["inc", "llc", "ltd", "co", "company", "corp", "the"]);
  let best: { qbId: string; displayName: string; score: number } | null = null;
  for (const vendor of vendors) {
    const names = [vendor.displayName, vendor.companyName || ""];
    for (const name of names) {
      const words = name.toLowerCase().replace(/[^a-z0-9]+/g, " ").split(" ").filter((word) => word.length > 2 && !skip.has(word));
      if (words.length < 2 && !(words.length === 1 && words[0].length >= 6)) continue;
      if (!words.every((word) => haystack.includes(word))) continue;
      const score = words.join(" ").length;
      if (!best || score > best.score) best = { qbId: vendor.qbId, displayName: vendor.displayName, score };
    }
  }
  return best;
}

async function pdfText(buffer: Buffer) {
  try {
    const mod = await import("pdf-parse");
    const ParseClass = (mod as { PDFParse?: new (data: Uint8Array) => { getText: () => Promise<{ text?: string }> } }).PDFParse;
    if (ParseClass) {
      const bytes = new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
      const result = await new ParseClass(bytes).getText();
      return result.text || "";
    }
    const fallback = (mod as { default?: (data: Buffer) => Promise<{ text?: string } | string> }).default || (mod as unknown as (data: Buffer) => Promise<{ text?: string } | string>);
    const result = await fallback(buffer);
    return typeof result === "string" ? result : result.text || "";
  } catch (error) {
    console.error("[Payables] Could not read the PDF:", error);
    return "";
  }
}

function documentKindFromReading(text: string, aiKind: string) {
  const lower = text.toLowerCase();
  const strongStatement = /\b(statement of account|account statement|monthly statement|customer statement)\b/.test(lower);
  const mentionsStatement = /\bstatement\b/.test(lower);
  const invoiceLabels = lower.match(/\binvoice\s*(?:number|no\.?|#)\s*[:#]?\s*[a-z0-9-]{0,12}\d/g) || [];
  if (strongStatement) return "statement" as const;
  if (aiKind === "statement" && (mentionsStatement || invoiceLabels.length !== 1)) return "statement" as const;
  if (aiKind === "invoice" || invoiceLabels.length === 1) return "invoice" as const;
  if (invoiceLabels.length >= 3) return "statement" as const;
  return "unreviewed" as const;
}

async function readBill(input: { text: string; filename: string; mime: string; content: Buffer | null; purpose?: string }) {
  const vendorRows = await db.execute(sql`
    SELECT qb_id as "qbId", display_name as "displayName", company_name as "companyName"
    FROM accounting_qb_vendors WHERE active = true ORDER BY display_name
  `);
  const accountRows = await db.execute(sql`
    SELECT qb_id as "qbId", fully_qualified_name as "fullyQualifiedName", account_number as "accountNumber", account_type as "accountType"
    FROM accounting_qb_accounts
    WHERE active = true
      AND (account_type ILIKE '%expense%' OR account_type ILIKE '%cost of goods%')
    ORDER BY fully_qualified_name
  `);
  const vendors = vendorRows.rows as { qbId: string; displayName: string; companyName: string | null }[];
  const accounts = accountRows.rows as { qbId: string; fullyQualifiedName: string; accountNumber: string | null; accountType: string | null }[];
  const historyRows = await db.execute(sql`
    SELECT vendor_name as "vendorName", gl_account as "glAccount", COUNT(*)::int as uses
    FROM accounting_payables
    WHERE vendor_name IS NOT NULL AND gl_account IS NOT NULL AND qb_account_id IS NOT NULL
    GROUP BY vendor_name, gl_account
    ORDER BY COUNT(*) DESC
    LIMIT 80
  `);
  const parsed = readInvoiceFields(input.text);
  const guessed = suggestVendor(input.text, vendors);
  const prior = guessed
    ? await db.execute(sql`
        SELECT qb_account_id as "qbAccountId", gl_account as "glAccount"
        FROM accounting_payables
        WHERE qb_vendor_id = ${guessed.qbId} AND qb_account_id IS NOT NULL
        ORDER BY created_at DESC LIMIT 1
      `)
    : null;
  const priorAccount = prior?.rows[0] as { qbAccountId?: string; glAccount?: string } | undefined;
  const fallback = {
    vendorName: guessed?.displayName ?? null,
    qbVendorId: guessed?.qbId ?? null,
    invoiceNumber: parsed.invoiceNumber,
    billDate: parsed.billDate,
    dueDate: parsed.dueDate,
    amount: parsed.amount,
    glAccount: priorAccount?.glAccount ?? null,
    qbAccountId: priorAccount?.qbAccountId ?? null,
    documentKind: documentKindFromReading(input.text, ""),
    reason: guessed
      ? `The vendor name on the bill matches ${guessed.displayName}. ${priorAccount?.glAccount ? `The last bill for this vendor used ${priorAccount.glAccount}.` : "No earlier bill for this vendor has an account yet."}`
      : "The vendor and account lists are saved, and this bill did not match a vendor name closely enough to choose an account.",
  };
  if (!vendors.length || !accounts.length) {
    return { ...fallback, reason: "Sync vendors and the chart of accounts from QuickBooks before a bill can be associated with an account." };
  }
  try {
    const OpenAI = (await import("openai")).default;
    const openai = new OpenAI();
    const haystack = `${input.text}\n${input.purpose || ""}`.toLowerCase();
    const vendorList = vendors.filter((vendor) => {
      const words = `${vendor.displayName} ${vendor.companyName || ""}`.toLowerCase().split(/[^a-z0-9]+/).filter((word) => word.length > 3);
      return words.some((word) => haystack.includes(word));
    });
    const chosenVendors = (vendorList.length >= 5 ? vendorList : vendors).slice(0, 160);
    const vendorLines = chosenVendors
      .map((vendor) => `${vendor.qbId}\t${vendor.displayName}${vendor.companyName && vendor.companyName !== vendor.displayName ? `\t${vendor.companyName}` : ""}`).join("\n");
    const accountLines = accounts.slice(0, 400)
      .map((account) => `${account.qbId}\t${account.accountNumber || ""}\t${account.fullyQualifiedName}`).join("\n");
    const history = (historyRows.rows as { vendorName: string; glAccount: string; uses: number }[])
      .map((row) => `${row.vendorName}\t${row.glAccount}\t${row.uses}`).join("\n");
    const content: { type: "text" | "image_url"; text?: string; image_url?: { url: string } }[] = [{
      type: "text",
      text: `File: ${input.filename}\n\nWhat the bookkeeper says this invoice is for:\n${input.purpose?.trim() || "Not provided"}\n\nBill text:\n${input.text.slice(0, 14000)}\n\nVendors (id, name, company):\n${vendorLines}\n\nExpense accounts (id, number, name):\n${accountLines}\n\nAccounts used before (vendor, account, times used):\n${history || "none"}`,
    }];
    if (input.content && /^image\//i.test(input.mime)) {
      content.push({ type: "image_url", image_url: { url: `data:${input.mime};base64,${input.content.toString("base64")}` } });
    }
    const response = await openai.chat.completions.create({
      model: "gpt-4o",
      temperature: 0,
      response_format: { type: "json_object" },
      messages: [
        {
          role: "system",
          content: "You read a vendor document for Nashoba Valley Spirits. Decide whether it is one invoice or a statement of account. Recommend one vendor from the supplied ids by the name printed on the invoice. For an invoice, recommend one expense account from the supplied ids. Use the account this vendor has been coded to most often when this purchase is the same kind. When the bookkeeper says what the invoice is for, choose the account that matches that description, even if it differs from the usual account, and say that you followed the note. Return JSON with documentKind, vendorId, invoiceNumber, billDate, dueDate, amount, accountId, and reason. documentKind is invoice or statement. Use statement for a statement of account, a monthly account summary, or a list of several invoices with payments, credits, and a balance. Use invoice for a single bill asking to be paid. Use null when a value is not on the document or not in the lists. Dates are YYYY-MM-DD. amount is a number, the invoice total or the statement balance. For a statement, invoiceNumber is null. reason names the recommended vendor, the recommended account, and why, in two to four sentences.",
        },
        { role: "user", content },
      ],
    });
    const raw = JSON.parse(response.choices[0]?.message?.content || "{}") as Record<string, unknown>;
    const vendor = vendors.find((item) => item.qbId === String(raw.vendorId || ""));
    const account = accounts.find((item) => item.qbId === String(raw.accountId || ""));
    const billDate = /^\d{4}-\d{2}-\d{2}$/.test(String(raw.billDate || "")) ? String(raw.billDate) : parsed.billDate;
    const dueDate = /^\d{4}-\d{2}-\d{2}$/.test(String(raw.dueDate || "")) ? String(raw.dueDate) : parsed.dueDate;
    const amount = Number(raw.amount);
    const reason = String(raw.reason || "").trim().slice(0, 1200) || fallback.reason;
    const documentKind = documentKindFromReading(input.text, String(raw.documentKind || ""));
    return {
      vendorName: vendor?.displayName ?? fallback.vendorName,
      qbVendorId: vendor?.qbId ?? fallback.qbVendorId,
      documentKind,
      invoiceNumber: documentKind === "statement" ? null : (String(raw.invoiceNumber || "").trim().slice(0, 40) || parsed.invoiceNumber),
      billDate,
      dueDate,
      amount: Number.isFinite(amount) && amount > 0 ? amount : parsed.amount,
      glAccount: documentKind === "statement" ? null : (account?.fullyQualifiedName ?? fallback.glAccount),
      qbAccountId: documentKind === "statement" ? null : (account?.qbId ?? fallback.qbAccountId),
      reason,
    };
  } catch (error) {
    console.error("[Payables] Bill reading failed:", error);
    return fallback;
  }
}

const missingPayableFile = "The invoice file is no longer on the server. Forward the same email again or upload the file.";

function payableBucket() {
  const bucketId = process.env.REPLIT_DEFAULT_BUCKET_ID || process.env.DEFAULT_OBJECT_STORAGE_BUCKET_ID;
  return bucketId ? objectStorageClient.bucket(bucketId) : null;
}

function localPayablePath(storedFilename?: string | null) {
  const name = path.basename(storedFilename || "");
  return name ? path.join(payableDir, name) : "";
}

async function payableFileReady(storedFilename?: string | null, storageKey?: string | null) {
  const local = localPayablePath(storedFilename);
  if (local && fs.existsSync(local)) return true;
  if (!storageKey) return false;
  const bucket = payableBucket();
  if (!bucket) return false;
  const [exists] = await bucket.file(`.private/${storageKey}`).exists();
  return exists;
}

async function loadPayableBytes(storedFilename?: string | null, storageKey?: string | null) {
  const local = localPayablePath(storedFilename);
  if (local && fs.existsSync(local)) return fs.readFileSync(local);
  if (!storageKey) return null;
  const bucket = payableBucket();
  if (!bucket) return null;
  const remote = bucket.file(`.private/${storageKey}`);
  const [exists] = await remote.exists();
  if (!exists) return null;
  const [contents] = await remote.download();
  return contents;
}

async function storePayableCopy(originalFilename: string, mime: string, contents: Buffer) {
  const ext = path.extname(originalFilename).toLowerCase().slice(0, 12)
    || (/pdf/i.test(mime) ? ".pdf" : /png/i.test(mime) ? ".png" : /jpe?g/i.test(mime) ? ".jpg" : ".bin");
  const storedFilename = `${randomUUID()}${ext}`;
  fs.mkdirSync(payableDir, { recursive: true });
  fs.writeFileSync(path.join(payableDir, storedFilename), contents);
  let storageKey: string | null = null;
  const bucket = payableBucket();
  if (!bucket) {
    console.error("[Payables] Object storage is not configured, so this invoice file will not survive the next deploy");
  } else {
    storageKey = `payables/${storedFilename}`;
    try {
      await bucket.file(`.private/${storageKey}`).save(contents, {
        contentType: mime || "application/octet-stream",
        metadata: { originalFilename },
      });
    } catch (error) {
      console.error("[Payables] Could not copy the invoice into object storage:", error);
      storageKey = null;
    }
  }
  return { storedFilename, storageKey, size: contents.length };
}

function billAttachment(item: { filename: string; type: string; content: Buffer }) {
  const name = item.filename.toLowerCase();
  const type = item.type.toLowerCase();
  if (/pdf/.test(type) || name.endsWith(".pdf")) return true;
  const image = /^image\//.test(type) || /\.(png|jpe?g|webp|gif|heic|heif)$/.test(name);
  if (!image) return false;
  if (item.content.length < 30_000) return false;
  if (/^(image\d+|logo|signature|icon)/.test(name)) return false;
  return true;
}

function payableKind(reading: { documentKind: "invoice" | "statement" | "unreviewed"; qbVendorId: string | null; qbAccountId: string | null; billDate: string | null; amount: number | null }) {
  if (reading.documentKind === "statement") return "statement";
  if (reading.documentKind === "invoice" && reading.qbVendorId && reading.qbAccountId && reading.billDate && reading.amount) return "invoice";
  return "unreviewed";
}

export async function receivePayableEmail(input: {
  fromEmail: string;
  fromName: string;
  subject: string;
  textBody: string;
  htmlBody: string;
  messageId: string;
  attachments: { filename: string; type: string; content: Buffer }[];
}) {
  await ensureAccountingTables();
  const messageId = input.messageId.trim();
  const emailText = plainEmailText(input.textBody, input.htmlBody);
  const files = input.attachments.filter(billAttachment);
  const batch = files.length
    ? files
    : [{ filename: `${input.subject || "vendor-bill"}.txt`, type: "text/plain", content: Buffer.from(emailText || input.subject || "Vendor bill") }];
  const company = await db.execute(sql`SELECT id FROM accounting_companies WHERE name = 'Nashoba Valley' LIMIT 1`);
  const companyId = (company.rows[0] as { id?: string } | undefined)?.id ?? null;
  const saved: { id: string; duplicate: boolean }[] = [];

  for (let index = 0; index < batch.length; index += 1) {
    const file = batch[index];
    const fileMessageId = messageId ? (index === 0 ? messageId : `${messageId}#${index}:${file.filename}`.slice(0, 500)) : null;
    if (fileMessageId) {
      const existing = await db.execute(sql`
        SELECT id, stored_filename as "storedFilename", storage_key as "storageKey"
        FROM accounting_payables WHERE message_id = ${fileMessageId} LIMIT 1
      `);
      const prior = existing.rows[0] as { id?: string; storedFilename?: string | null; storageKey?: string | null } | undefined;
      if (prior?.id) {
        const ready = await payableFileReady(prior.storedFilename, prior.storageKey);
        if (ready) {
          saved.push({ id: prior.id, duplicate: true });
          continue;
        }
        const stored = await storePayableCopy(file.filename || "invoice.pdf", file.type || "application/pdf", file.content);
        await db.execute(sql`
          UPDATE accounting_payables
          SET original_filename = ${file.filename || "invoice.pdf"},
              stored_filename = ${stored.storedFilename},
              storage_key = ${stored.storageKey},
              mime_type = ${file.type || "application/pdf"},
              file_size = ${stored.size}
          WHERE id = ${prior.id}
        `);
        try {
          await applyBillReading(prior.id);
        } catch (error) {
          console.error("[Payables] Restored the invoice file and could not read it:", error);
        }
        saved.push({ id: prior.id, duplicate: false });
        continue;
      }
    }

    const attachmentText = /pdf/i.test(`${file.type} ${file.filename}`) ? (await pdfText(file.content)).slice(0, 20000) : "";
    const readable = `${input.fromName}\n${input.subject}\n${emailText}\n${attachmentText}`;
    const reading = await readBill({
      text: readable,
      filename: file.filename || input.subject || "vendor-bill",
      mime: file.type || "text/plain",
      content: file.content,
    });
    const stored = await storePayableCopy(file.filename || "vendor-bill.txt", file.type || "text/plain", file.content);
    const kind = payableKind(reading);
    try {
      const inserted = await db.execute(sql`
        INSERT INTO accounting_payables (
          company_id, vendor_name, document_kind, invoice_number, bill_date, due_date, amount,
          gl_account, qb_vendor_id, qb_account_id, account_reason, original_filename, stored_filename, storage_key, mime_type, file_size,
          source, from_email, subject, message_id, read_at
        ) VALUES (
          ${companyId}, ${reading.vendorName}, ${kind},
          ${reading.invoiceNumber}, ${reading.billDate}, ${reading.dueDate}, ${reading.amount},
          ${reading.glAccount}, ${reading.qbVendorId}, ${reading.qbAccountId}, ${reading.reason},
          ${file.filename || "vendor-bill.txt"}, ${stored.storedFilename}, ${stored.storageKey}, ${file.type || "text/plain"}, ${stored.size},
          'email', ${input.fromEmail || null}, ${input.subject || null}, ${fileMessageId}, now()
        )
        RETURNING id
      `);
      const id = (inserted.rows[0] as { id: string }).id;
      if (kind === "statement") {
        try {
          await analyzePayableStatement(id);
        } catch (error) {
          console.error("[Payables] Statement saved and the comparison failed:", error);
        }
      } else {
        await markPayableIfAlreadyPosted(id);
        await maybeRoutePayableToCellarTraks(id);
        const { isUnitedHealthcareBill, bookUnitedHealthcareBill } = await import("./uhc-healthcare-post");
        if (isUnitedHealthcareBill({ text: readable, vendorName: reading.vendorName, filename: file.filename })) {
          const posted = await db.execute(sql`SELECT qb_bill_id as "qbBillId" FROM accounting_payables WHERE id = ${id}`);
          if (!(posted.rows[0] as { qbBillId?: string | null } | undefined)?.qbBillId) {
            try {
              await bookUnitedHealthcareBill({
                payableId: id,
                text: readable,
                filename: file.filename || "unitedhealthcare.pdf",
                mime: file.type || "application/pdf",
                content: file.content,
              });
            } catch (error) {
              console.error("[Payables] UnitedHealthcare bill was saved and could not be booked:", error instanceof Error ? error.message : "booking failed");
            }
          }
        }
      }
      saved.push({ id, duplicate: false });
    } catch (error) {
      if (fileMessageId && /duplicate|unique/i.test(String(error))) {
        const again = await db.execute(sql`SELECT id FROM accounting_payables WHERE message_id = ${fileMessageId} LIMIT 1`);
        const id = (again.rows[0] as { id?: string } | undefined)?.id;
        if (id) {
          saved.push({ id, duplicate: true });
          continue;
        }
      }
      throw error;
    }
  }

  return { id: saved[0]?.id || "", duplicate: saved.length > 0 && saved.every((item) => item.duplicate), count: saved.length };
}

router.get("/payables/production-vendors", isAdmin, async (_req, res) => {
  try {
    const result = await listCellarTraksProductionVendors();
    if (!result.ok) return res.status(result.status).json({ message: result.error });
    res.json({
      vendors: result.vendors.map((vendor) => ({
        qbVendorId: vendor.qbVendorId,
        name: vendor.name,
        status: vendor.status,
        production: vendor.production,
      })),
    });
  } catch (error) {
    console.error("Error reading CellarTraks production vendors:", error);
    res.status(500).json({ message: "Failed to read CellarTraks production vendors" });
  }
});

router.put("/payables/production-vendors", isAdmin, async (req, res) => {
  try {
    await ensureAccountingTables();
    const vendorName = String(req.body?.vendorName ?? "").trim() || null;
    const result = await setCellarTraksProductionVendor(req.body, vendorName);
    if (!result.ok) return res.status(result.status).json({ message: result.error });
    res.json({
      vendor: {
        qbVendorId: result.vendor.qbVendorId,
        name: result.vendor.name,
        status: result.vendor.status,
        production: result.vendor.production,
      },
    });
  } catch (error) {
    console.error("Error updating CellarTraks production vendor:", error);
    res.status(500).json({ message: "Failed to update the CellarTraks production vendor" });
  }
});

router.get("/payables/reference", isAdmin, async (_req, res) => {
  try {
    await ensureAccountingTables();
    const vendors = await db.execute(sql`
      SELECT qb_id as "qbId", display_name as "displayName", company_name as "companyName", active, synced_at as "syncedAt"
      FROM accounting_qb_vendors
      ORDER BY display_name
    `);
    const accounts = await db.execute(sql`
      SELECT qb_id as "qbId", name, fully_qualified_name as "fullyQualifiedName",
             account_type as "accountType", account_number as "accountNumber", active, synced_at as "syncedAt"
      FROM accounting_qb_accounts
      ORDER BY fully_qualified_name
    `);
    const syncedAt = (vendors.rows[0] as { syncedAt?: string } | undefined)?.syncedAt
      ?? (accounts.rows[0] as { syncedAt?: string } | undefined)?.syncedAt
      ?? null;
    res.json({ vendors: vendors.rows, accounts: accounts.rows, syncedAt });
  } catch (error) {
    console.error("Error loading QuickBooks reference:", error);
    res.status(500).json({ message: "Failed to load vendors and accounts" });
  }
});

async function syncQuickBooksCatalog() {
  await ensureAccountingTables();
  const vendors = await fetchQuickBooksRows("Vendor");
  for (const vendor of vendors.rows) {
    const qbId = String(vendor.Id);
    const displayName = String(vendor.DisplayName || vendor.CompanyName || qbId);
    await db.execute(sql`
      INSERT INTO accounting_qb_vendors (qb_id, display_name, company_name, active, synced_at)
      VALUES (${qbId}, ${displayName}, ${vendor.CompanyName || null}, ${vendor.Active !== false}, now())
      ON CONFLICT (qb_id) DO UPDATE SET
        display_name = EXCLUDED.display_name,
        company_name = EXCLUDED.company_name,
        active = EXCLUDED.active,
        synced_at = now()
    `);
  }
  const accounts = await fetchQuickBooksRows("Account");
  for (const account of accounts.rows) {
    const qbId = String(account.Id);
    const name = String(account.Name || qbId);
    const fullName = String(account.FullyQualifiedName || name);
    await db.execute(sql`
      INSERT INTO accounting_qb_accounts (qb_id, name, fully_qualified_name, account_type, account_number, active, synced_at)
      VALUES (
        ${qbId}, ${name}, ${fullName}, ${account.AccountType || null}, ${account.AcctNum || null}, ${account.Active !== false}, now()
      )
      ON CONFLICT (qb_id) DO UPDATE SET
        name = EXCLUDED.name,
        fully_qualified_name = EXCLUDED.fully_qualified_name,
        account_type = EXCLUDED.account_type,
        account_number = EXCLUDED.account_number,
        active = EXCLUDED.active,
        synced_at = now()
    `);
  }
  return { companyName: accounts.companyName, vendors: vendors.rows.length, accounts: accounts.rows.length };
}

async function applyBillReading(id: string, purpose?: string) {
  const result = await db.execute(sql`
    SELECT qb_bill_id as "qbBillId", stored_filename as "storedFilename", storage_key as "storageKey",
           original_filename as "originalFilename", mime_type as "mimeType", subject,
           coding_note as "codingNote"
    FROM accounting_payables WHERE id = ${id}
  `);
  const document = result.rows[0] as { qbBillId?: string | null; storedFilename?: string | null; storageKey?: string | null; originalFilename?: string; mimeType?: string | null; subject?: string | null; codingNote?: string | null } | undefined;
  if (!document) throw new Error("Document not found");
  if (document.qbBillId) return "This invoice is already in QuickBooks.";
  const content = await loadPayableBytes(document.storedFilename, document.storageKey);
  if (!content) throw new Error(missingPayableFile);
  const mime = document.mimeType || "";
  const name = document.originalFilename || "";
  const text = /pdf/i.test(`${mime} ${name}`)
    ? await pdfText(content)
    : /^text\//i.test(mime) || /\.txt$/i.test(name)
      ? content.toString("utf8")
      : String(document.subject || "");
  const note = (purpose !== undefined ? purpose : document.codingNote || "").trim().slice(0, 500);
  const reading = await readBill({ text, filename: name || "invoice", mime: mime || "application/pdf", content, purpose: note });
  const kind = payableKind(reading);
  await db.execute(sql`
    UPDATE accounting_payables
    SET vendor_name = ${reading.vendorName},
        document_kind = ${kind},
        invoice_number = ${reading.invoiceNumber},
        bill_date = ${reading.billDate},
        due_date = ${reading.dueDate},
        amount = ${reading.amount},
        gl_account = ${reading.glAccount},
        qb_vendor_id = ${reading.qbVendorId},
        qb_account_id = ${reading.qbAccountId},
        account_reason = ${reading.reason},
        coding_note = ${note || null},
        read_at = now()
    WHERE id = ${id}
  `);
  if (kind === "statement") await analyzePayableStatement(id);
  else {
    await markPayableIfAlreadyPosted(id);
    await maybeRoutePayableToCellarTraks(id);
  }
  return reading.reason;
}

router.post("/payables/prepare", isAdmin, async (_req, res) => {
  try {
    await ensureAccountingTables();
    const counted = await db.execute(sql`SELECT COUNT(*)::int as count FROM accounting_qb_vendors`);
    const haveVendors = Number((counted.rows[0] as { count?: number } | undefined)?.count || 0) > 0;
    const catalog = haveVendors ? null : await syncQuickBooksCatalog();
    const pending = await db.execute(sql`
      SELECT id FROM accounting_payables
      WHERE qb_bill_id IS NULL AND (
        read_at IS NULL
        OR (document_kind = 'statement' AND analysis IS NULL)
      )
      ORDER BY created_at DESC
      LIMIT 4
    `);
    let read = 0;
    for (const row of pending.rows as { id: string }[]) {
      try {
        await applyBillReading(row.id);
        read += 1;
      } catch (error) {
        console.error("[Payables] Could not read bill", row.id, error);
        await db.execute(sql`UPDATE accounting_payables SET read_at = now() WHERE id = ${row.id}`);
      }
    }
    await ensureCellartraksBridgeColumns();
    const readyToRoute = await db.execute(sql`
      SELECT id FROM accounting_payables
      WHERE qb_bill_id IS NULL
        AND document_kind <> 'statement'
        AND qb_vendor_id IS NOT NULL
        AND COALESCE(cellartraks_routed, false) = false
        AND COALESCE(cellartraks_status, '') NOT IN ('sent', 'posted')
      ORDER BY created_at DESC
      LIMIT 8
    `);
    for (const row of readyToRoute.rows as { id: string }[]) {
      try {
        await maybeRoutePayableToCellarTraks(row.id);
      } catch (error) {
        console.error("[Payables] Could not route bill to CellarTraks", row.id, error);
      }
    }
    res.json({ vendors: catalog?.vendors ?? null, accounts: catalog?.accounts ?? null, read });
  } catch (error) {
    console.error("Error preparing payables:", error);
    res.status(500).json({ message: error instanceof Error ? error.message : "Failed to prepare the bill inbox" });
  }
});

router.post("/payables/sync", isAdmin, async (_req, res) => {
  try {
    res.json(await syncQuickBooksCatalog());
  } catch (error) {
    console.error("Error syncing QuickBooks vendors and accounts:", error);
    res.status(500).json({ message: error instanceof Error ? error.message : "Failed to sync QuickBooks" });
  }
});

type StatementLine = { kind: "invoice" | "payment" | "credit"; reference: string; date: string | null; amount: number | null; paid: boolean };
type AnalysisIssue = { severity: "high" | "medium" | "low"; title: string; detail: string };
type ComparedLine = {
  reference: string;
  kind: string;
  statementAmount: number | null;
  booksAmount: number | null;
  booksBalance: number | null;
  status: "matched" | "amount" | "missing-in-books" | "received-here" | "open-not-on-statement" | "paid-in-books" | "paid-on-statement";
  note: string;
};

function referenceKey(value: string) {
  return value.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

function roundedMoney(value: unknown) {
  const amount = Number(String(value ?? "").replace(/[$,]/g, ""));
  return Number.isFinite(amount) ? Math.round(amount * 100) / 100 : null;
}

function isoOrNull(value: unknown) {
  const text = String(value || "").slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : null;
}

async function quickBooksVendorRows(entity: string, where: string) {
  try {
    const page = await queryQuickBooks(`SELECT * FROM ${entity} WHERE ${where} MAXRESULTS 400`);
    return (page.data?.QueryResponse?.[entity] ?? []) as Record<string, unknown>[];
  } catch (error) {
    console.error(`[Vendor analysis] ${entity} query failed:`, error);
    return [];
  }
}

async function readStatementLines(input: { text: string; filename: string; mime: string; content: Buffer; books: string }) {
  const empty = { statementDate: null as string | null, statementBalance: null as number | null, summary: "", lines: [] as StatementLine[], recommendations: [] as { title: string; detail: string }[] };
  if (!input.text.trim() && !/^image\//i.test(input.mime)) return empty;
  try {
    const OpenAI = (await import("openai")).default;
    const openai = new OpenAI();
    const content: Array<{ type: "text"; text: string } | { type: "image_url"; image_url: { url: string } }> = [{
      type: "text",
      text: `File: ${input.filename}\n\nStatement text:\n${input.text.slice(0, 16000)}\n\nQuickBooks activity for this vendor:\n${input.books}`,
    }];
    if (/^image\//i.test(input.mime)) {
      content.push({ type: "image_url", image_url: { url: `data:${input.mime};base64,${input.content.toString("base64")}` } });
    }
    const response = await openai.chat.completions.create({
      model: "gpt-4o",
      temperature: 0,
      response_format: { type: "json_object" },
      messages: [
        {
          role: "system",
          content: "You reconcile a vendor statement to the QuickBooks vendor activity supplied with it. Return JSON with statementDate, statementBalance, summary, statementLines, and recommendations. statementDate is YYYY-MM-DD or null. statementBalance is the amount the vendor says is owed, or null. summary is two to four sentences. statementLines is an array of {kind, reference, date, amount, paid}. kind is invoice, payment, or credit. reference for an invoice is the invoice number. paid is true when the statement shows that invoice as paid, settled, credited, or with nothing left open. recommendations is an array of {title, detail} telling a bookkeeper which invoices are missing and which are already paid. Use a reference only when it appears in the statement or in the QuickBooks activity. Do not say a transaction was posted.",
        },
        { role: "user", content },
      ],
    });
    const raw = JSON.parse(response.choices[0]?.message?.content || "{}") as Record<string, unknown>;
    const lines = Array.isArray(raw.statementLines) ? raw.statementLines : [];
    const recommendations = Array.isArray(raw.recommendations) ? raw.recommendations : [];
    return {
      statementDate: isoOrNull(raw.statementDate),
      statementBalance: roundedMoney(raw.statementBalance),
      summary: String(raw.summary || "").trim().slice(0, 1600),
      lines: lines.slice(0, 80).map((line) => {
        const item = line as Record<string, unknown>;
        const kind = String(item.kind || "invoice");
        return {
          kind: (kind === "payment" || kind === "credit" ? kind : "invoice") as StatementLine["kind"],
          reference: String(item.reference || "").trim().slice(0, 40),
          date: isoOrNull(item.date),
          amount: roundedMoney(item.amount),
          paid: item.paid === true || String(item.paid || "").toLowerCase() === "true",
        };
      }).filter((line) => line.reference),
      recommendations: recommendations.slice(0, 6).map((item) => {
        const row = item as Record<string, unknown>;
        return { title: String(row.title || "Check this item").slice(0, 140), detail: String(row.detail || "").slice(0, 800) };
      }).filter((item) => item.detail),
    };
  } catch (error) {
    console.error("[Vendor analysis] Reading failed:", error);
    return empty;
  }
}

function compareStatement(input: {
  text: string;
  statementBalance: number | null;
  qbBalance: number | null;
  lines: StatementLine[];
  books: { kind: string; reference: string; date: string; total: number | null; balance: number | null }[];
  receivedKeys?: Set<string>;
}) {
  const textKey = referenceKey(input.text);
  const readable = input.text.trim().length > 40;
  const trusted = input.lines.filter((line) => {
    const key = referenceKey(line.reference);
    if (key.length < 3) return false;
    if (!readable) return true;
    return textKey.includes(key) || input.books.some((row) => referenceKey(row.reference) === key);
  });
  const byReference = new Map<string, { kind: string; reference: string; date: string; total: number | null; balance: number | null }>();
  for (const row of input.books) {
    const key = referenceKey(row.reference);
    if (key && !byReference.has(key)) byReference.set(key, row);
  }
  const seen = new Set<string>();
  const lines: ComparedLine[] = [];
  const paidReferences = new Set(input.lines.filter((line) => line.kind === "payment" || line.paid).map((line) => referenceKey(line.reference)));
  for (const line of trusted) {
    const key = referenceKey(line.reference);
    seen.add(key);
    const book = byReference.get(key);
    const statementSaysPaid = line.kind === "invoice" && (line.paid || paidReferences.has(key));
    const receivedHere = Boolean(input.receivedKeys?.has(key));
    if (!book) {
      const paidOnlyOnStatement = statementSaysPaid;
      lines.push({
        reference: line.reference,
        kind: line.kind,
        statementAmount: line.amount,
        booksAmount: null,
        booksBalance: null,
        status: paidOnlyOnStatement ? "paid-on-statement" : receivedHere && line.kind === "invoice" ? "received-here" : "missing-in-books",
        note: paidOnlyOnStatement
          ? "The statement shows this invoice as paid. It is not on a QuickBooks bill for this vendor."
          : receivedHere && line.kind === "invoice"
            ? "This invoice was received for approval and has not been sent to QuickBooks."
            : "This reference is on the statement and is not on a QuickBooks bill, credit, payment, or expense for this vendor.",
      });
      continue;
    }
    const booksAmount = book.total;
    const amountDiffers = line.amount != null && booksAmount != null && Math.abs(line.amount - booksAmount) > 0.02 && !statementSaysPaid;
    const paidInBooks = line.kind === "invoice" && ((book.balance ?? 0) === 0 && (line.amount ?? 0) > 0.02 || statementSaysPaid && (book.balance ?? 0) === 0);
    lines.push({
      reference: line.reference,
      kind: line.kind,
      statementAmount: line.amount,
      booksAmount,
      booksBalance: book.balance,
      status: paidInBooks ? "paid-in-books" : statementSaysPaid ? "paid-on-statement" : amountDiffers ? "amount" : "matched",
      note: paidInBooks
        ? "This invoice is already paid in QuickBooks."
        : statementSaysPaid
          ? "The statement shows this invoice as paid, and QuickBooks still has it open."
          : amountDiffers
            ? "The statement amount and the QuickBooks amount are different."
            : receivedHere
              ? "The invoice is in the approval queue and in QuickBooks."
              : "The reference is in both places.",
    });
  }
  for (const row of input.books) {
    if (row.kind !== "bill" || (row.balance ?? 0) <= 0.02) continue;
    const key = referenceKey(row.reference);
    if (!key || seen.has(key) || (input.text && textKey.includes(key))) continue;
    lines.push({
      reference: row.reference,
      kind: "invoice",
      statementAmount: null,
      booksAmount: row.total,
      booksBalance: row.balance,
      status: "open-not-on-statement",
      note: "This bill is open in QuickBooks and its number is not on the statement.",
    });
  }
  const issues: AnalysisIssue[] = [];
  if (input.statementBalance != null && input.qbBalance != null && Math.abs(input.statementBalance - input.qbBalance) > 0.02) {
    const gap = Math.round((input.statementBalance - input.qbBalance) * 100) / 100;
    issues.push({
      severity: "high",
      title: "The balances do not match",
      detail: `The statement says ${input.statementBalance.toFixed(2)} is owed. QuickBooks says ${input.qbBalance.toFixed(2)}. The difference is ${gap.toFixed(2)}.`,
    });
  }
  const missing = lines.filter((line) => line.kind === "invoice" && line.status === "missing-in-books");
  const received = lines.filter((line) => line.status === "received-here");
  const amounts = lines.filter((line) => line.status === "amount");
  const paid = lines.filter((line) => line.kind === "invoice" && (line.status === "paid-in-books" || line.status === "paid-on-statement"));
  const absent = lines.filter((line) => line.status === "open-not-on-statement");
  if (missing.length) issues.push({ severity: "high", title: "Invoices on the statement we do not have", detail: missing.slice(0, 12).map((line) => line.reference).join(", ") });
  if (received.length) issues.push({ severity: "medium", title: "Received for approval, not in QuickBooks yet", detail: received.slice(0, 12).map((line) => line.reference).join(", ") });
  if (amounts.length) issues.push({ severity: "high", title: "Amounts do not match", detail: amounts.slice(0, 12).map((line) => `${line.reference}: statement ${line.statementAmount ?? "—"}, books ${line.booksAmount ?? "—"}`).join("; ") });
  if (paid.length) issues.push({ severity: "medium", title: "Already paid", detail: paid.slice(0, 12).map((line) => `${line.reference} (${line.status === "paid-in-books" ? "paid in QuickBooks" : "shown paid on the statement"})`).join(", ") });
  if (absent.length) issues.push({ severity: "medium", title: "Open in QuickBooks and not on the statement", detail: absent.slice(0, 12).map((line) => line.reference).join(", ") });
  if (!issues.length) issues.push({ severity: "low", title: "No difference stood out", detail: "The references and amounts that could be read agree. Confirm the statement date is the same date as the QuickBooks balance." });
  return { lines, issues };
}

function parseNoticeEmails(raw: string) {
  const emails: string[] = [];
  const seen = new Set<string>();
  for (const part of raw.split(/[,;\n]/)) {
    const email = part.trim().toLowerCase();
    if (!email) continue;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error(`${part.trim()} is not an email address.`);
    if (seen.has(email)) continue;
    seen.add(email);
    emails.push(email);
  }
  return emails;
}

function readStoredAnalysis(value: unknown) {
  const body = typeof value === "string" ? JSON.parse(value) : (value || {});
  const analysis = body as {
    summary?: string;
    inBalance?: boolean;
    recommendations?: { title?: string; detail?: string }[];
    lines?: ComparedLine[];
  };
  return {
    summary: String(analysis.summary || ""),
    inBalance: analysis.inBalance === true,
    recommendations: Array.isArray(analysis.recommendations)
      ? analysis.recommendations.map((item) => ({ title: String(item.title || ""), detail: String(item.detail || "") })).filter((item) => item.detail)
      : [],
    lines: Array.isArray(analysis.lines) ? analysis.lines : [],
  };
}

router.get("/statement-notice", isAdmin, async (_req, res) => {
  try {
    const emails = (await statementRecipients()).join(", ");
    res.json({ emails });
  } catch (error) {
    console.error("Error reading statement notice:", error);
    res.status(500).json({ message: "The recipient could not be read." });
  }
});

router.put("/statement-notice", isAdmin, async (req, res) => {
  try {
    await ensureAccountingTables();
    const emails = parseNoticeEmails(String(req.body?.emails || "")).join(", ");
    if (!emails) return res.status(400).json({ message: "Enter the email address that should receive statement notices." });
    await db.execute(sql`
      INSERT INTO accounting_statement_recipients (id, emails)
      VALUES ('default', ${emails})
      ON CONFLICT (id) DO UPDATE SET emails = ${emails}
    `);
    res.json({ emails });
  } catch (error) {
    const message = error instanceof Error ? error.message : "The recipient was not saved.";
    res.status(400).json({ message });
  }
});

router.put("/vendor-analyses/:id/reviewed", isAdmin, async (req, res) => {
  try {
    await ensureAccountingTables();
    const reviewed = req.body?.reviewed !== false;
    const updated = await db.execute(sql`
      UPDATE accounting_vendor_analyses
      SET reviewed_at = CASE WHEN ${reviewed} THEN now() ELSE NULL END
      WHERE id = ${req.params.id}
      RETURNING id, reviewed_at as "reviewedAt"
    `);
    if (!updated.rows[0]) return res.status(404).json({ message: "Statement not found" });
    res.json(updated.rows[0]);
  } catch (error) {
    console.error("Error updating statement review:", error);
    res.status(500).json({ message: "The statement was not updated." });
  }
});

router.get("/statement-queue", isAdmin, async (_req, res) => {
  try {
    await ensureAccountingTables();
    const stored = await db.execute(sql`
      SELECT id, qb_vendor_id as "qbVendorId", vendor_name as "vendorName",
             original_filename as "originalFilename", payable_id as "payableId",
             statement_date::text as "statementDate", statement_balance as "statementBalance",
             qb_balance as "qbBalance", analysis, reviewed_at as "reviewedAt", created_at as "createdAt"
      FROM accounting_vendor_analyses
      ORDER BY created_at ASC
      LIMIT 300
    `);
    const loose = await db.execute(sql`
      SELECT p.id, p.vendor_name as "vendorName", p.original_filename as "originalFilename",
             p.bill_date::text as "statementDate", p.amount as "statementBalance",
             p.analysis, p.created_at as "createdAt"
      FROM accounting_payables p
      WHERE p.document_kind = 'statement'
        AND NOT EXISTS (
          SELECT 1 FROM accounting_vendor_analyses a
          WHERE a.payable_id = p.id OR a.stored_filename = p.stored_filename
        )
      ORDER BY p.created_at ASC
      LIMIT 100
    `);
    type QueueItem = {
      id: string;
      source: "analysis" | "payable";
      payableId: string | null;
      vendorId: string | null;
      vendorName: string;
      filename: string;
      statementDate: string | null;
      statementBalance: string | number | null;
      qbBalance: string | number | null;
      inBalance: boolean | null;
      reviewedAt: string | null;
      createdAt: string;
      summary: string;
      recommendations: { title: string; detail: string }[];
    };
    const items: QueueItem[] = [];
    for (const row of stored.rows as Record<string, unknown>[]) {
      let parsed = { summary: "", inBalance: false, recommendations: [] as { title: string; detail: string }[] };
      try {
        parsed = readStoredAnalysis(row.analysis);
      } catch {
        parsed = { summary: "", inBalance: false, recommendations: [] };
      }
      items.push({
        id: String(row.id),
        source: "analysis",
        payableId: row.payableId ? String(row.payableId) : null,
        vendorId: String(row.qbVendorId || ""),
        vendorName: String(row.vendorName || "Vendor"),
        filename: String(row.originalFilename || ""),
        statementDate: row.statementDate ? String(row.statementDate).slice(0, 10) : null,
        statementBalance: row.statementBalance as string | number | null,
        qbBalance: row.qbBalance as string | number | null,
        inBalance: parsed.recommendations.length ? parsed.inBalance : null,
        reviewedAt: row.reviewedAt ? String(row.reviewedAt) : null,
        createdAt: String(row.createdAt || ""),
        summary: parsed.summary,
        recommendations: parsed.recommendations,
      });
    }
    for (const row of loose.rows as Record<string, unknown>[]) {
      items.push({
        id: String(row.id),
        source: "payable",
        payableId: String(row.id),
        vendorId: null,
        vendorName: String(row.vendorName || "Needs a vendor"),
        filename: String(row.originalFilename || ""),
        statementDate: row.statementDate ? String(row.statementDate).slice(0, 10) : null,
        statementBalance: row.statementBalance as string | number | null,
        qbBalance: null,
        inBalance: null,
        reviewedAt: null,
        createdAt: String(row.createdAt || ""),
        summary: "Choose the vendor on this statement, then compare it again.",
        recommendations: [{ title: "Choose the vendor", detail: "This statement is filed, and it has not been compared with QuickBooks yet." }],
      });
    }
    const groups = new Map<string, { vendorId: string | null; vendorName: string; statements: QueueItem[] }>();
    for (const item of items) {
      const key = item.vendorId || `name:${item.vendorName}`;
      const group = groups.get(key) || { vendorId: item.vendorId, vendorName: item.vendorName, statements: [] };
      group.statements.push(item);
      groups.set(key, group);
    }
    const queues = [...groups.values()].map((group) => {
      const statements = group.statements.sort((a, b) => (a.statementDate || a.createdAt).localeCompare(b.statementDate || b.createdAt) || a.createdAt.localeCompare(b.createdAt));
      const latest = [...statements].reverse().find((item) => !item.reviewedAt) || statements[statements.length - 1];
      const open = statements.some((item) => !item.reviewedAt && item.inBalance !== true);
      return { ...group, statements, open, latestBalance: latest?.inBalance ?? null };
    }).sort((a, b) => Number(b.open) - Number(a.open) || a.vendorName.localeCompare(b.vendorName));
    res.json({ emails: (await statementRecipients()).join(", "), queues });
  } catch (error) {
    console.error("Error loading statement queue:", error);
    res.status(500).json({ message: "Statements could not be read." });
  }
});

router.get("/vendor-analyses", isAdmin, async (_req, res) => {
  try {
    await ensureAccountingTables();
    const rows = await db.execute(sql`
      SELECT id, qb_vendor_id as "qbVendorId", vendor_name as "vendorName",
             original_filename as "originalFilename", mime_type as "mimeType",
             statement_date as "statementDate", statement_balance as "statementBalance",
             qb_balance as "qbBalance", analysis, created_at as "createdAt"
      FROM accounting_vendor_analyses
      ORDER BY created_at DESC
      LIMIT 20
    `);
    res.json({ analyses: rows.rows });
  } catch (error) {
    console.error("Error loading vendor analyses:", error);
    res.status(500).json({ message: "Failed to load vendor analyses" });
  }
});

router.get("/vendor-analyses/:id/file", isAdmin, async (req, res) => {
  try {
    await ensureAccountingTables();
    const result = await db.execute(sql`
      SELECT original_filename as "originalFilename", stored_filename as "storedFilename",
             storage_key as "storageKey", mime_type as "mimeType"
      FROM accounting_vendor_analyses WHERE id = ${req.params.id}
    `);
    const document = result.rows[0] as { originalFilename: string; storedFilename: string; storageKey: string | null; mimeType: string | null } | undefined;
    if (!document) return res.status(404).json({ message: "Statement not found" });
    const content = await loadPayableBytes(document.storedFilename, document.storageKey);
    if (!content) return res.status(404).json({ message: missingPayableFile });
    const downloadName = document.originalFilename.replace(/[^\w.\- ()]/g, "_");
    res.setHeader("Content-Type", document.mimeType || "application/octet-stream");
    res.setHeader("Content-Disposition", `inline; filename="${downloadName}"`);
    res.send(content);
  } catch (error) {
    console.error("Error opening vendor statement:", error);
    res.status(500).json({ message: "Failed to open the statement" });
  }
});

async function receivedInvoiceKeys(vendorId: string) {
  const rows = await db.execute(sql`
    SELECT invoice_number as "invoiceNumber"
    FROM accounting_payables
    WHERE document_kind = 'invoice' AND qb_vendor_id = ${vendorId} AND invoice_number IS NOT NULL
  `);
  const keys = new Set<string>();
  for (const row of rows.rows as { invoiceNumber?: string }[]) {
    const key = referenceKey(String(row.invoiceNumber || ""));
    if (key) keys.add(key);
  }
  return keys;
}

function statementMoney(value: number | null) {
  if (value == null) return "—";
  return value.toLocaleString("en-US", { style: "currency", currency: "USD" });
}

function statementAdvice(vendorName: string, statementBalance: number | null, qbBalance: number | null, lines: ComparedLine[]) {
  const missing = lines.filter((line) => line.kind === "invoice" && line.status === "missing-in-books");
  const misapplied = lines.filter((line) => line.status === "paid-on-statement" || ((line.kind === "payment" || line.kind === "credit") && (line.status === "missing-in-books" || line.status === "amount")));
  const amounts = lines.filter((line) => line.kind === "invoice" && line.status === "amount");
  const balancesKnown = statementBalance != null && qbBalance != null;
  const balancesMatch = balancesKnown && Math.abs((statementBalance ?? 0) - (qbBalance ?? 0)) <= 0.02;
  const inBalance = balancesMatch && missing.length === 0 && misapplied.length === 0 && amounts.length === 0;
  const recommendations: { title: string; detail: string }[] = [];
  if (missing.length) {
    recommendations.push({
      title: "Email the vendor",
      detail: `Email ${vendorName} that we are missing these invoices: ${missing.map((line) => `${line.reference} (${statementMoney(line.statementAmount)})`).join(", ")}.`,
    });
  }
  if (misapplied.length) {
    recommendations.push({
      title: "A payment was not properly applied",
      detail: `A payment was not properly applied. ${misapplied.map((line) => `${line.reference}: ${line.note}`).join(" ")}`,
    });
  }
  if (amounts.length) {
    recommendations.push({
      title: "Amounts do not match",
      detail: amounts.map((line) => `${line.reference}: statement ${statementMoney(line.statementAmount)}, QuickBooks ${statementMoney(line.booksAmount)}`).join("; "),
    });
  }
  if (!balancesKnown) {
    recommendations.push({
      title: "Balance could not be read",
      detail: "The statement balance or the QuickBooks balance could not be read, so this statement is not treated as in balance.",
    });
  } else if (!balancesMatch) {
    const gap = Math.round(((statementBalance ?? 0) - (qbBalance ?? 0)) * 100) / 100;
    recommendations.push({
      title: "Balances do not match",
      detail: `The statement says ${statementMoney(statementBalance)} is owed. QuickBooks says ${statementMoney(qbBalance)}. The difference is ${statementMoney(gap)}.`,
    });
  }
  if (inBalance) {
    recommendations.push({
      title: "In balance",
      detail: `${vendorName} is in balance. The statement and QuickBooks both show ${statementMoney(statementBalance)} owed, and no invoice is missing.`,
    });
  }
  return { inBalance, recommendations };
}

async function statementRecipients() {
  await ensureAccountingTables();
  const saved = await db.execute(sql`SELECT emails FROM accounting_statement_recipients WHERE id = 'default'`);
  return String((saved.rows[0] as { emails?: string } | undefined)?.emails || "")
    .split(/[,;\n]/)
    .map((email) => email.trim().toLowerCase())
    .filter((email, index, all) => email && all.indexOf(email) === index);
}

async function notifyStatement(analysisId: string, vendorName: string, built: {
  statementDate: string | null;
  statementBalance: number | null;
  qbBalance: number | null;
  analysis: { inBalance?: boolean; recommendations?: { title: string; detail: string }[] };
}) {
  await sendStatementResult({
    analysisId,
    to: await statementRecipients(),
    vendorName,
    inBalance: built.analysis.inBalance === true,
    statementDate: built.statementDate,
    statementBalance: built.statementBalance,
    qbBalance: built.qbBalance,
    recommendations: built.analysis.recommendations || [],
  });
}

async function buildStatementAnalysis(input: { vendorId: string; vendorName: string; filename: string; mime: string; content: Buffer }) {
  const since = new Date();
  since.setMonth(since.getMonth() - 18);
  const sinceIso = since.toISOString().slice(0, 10);
  const vendor = await quickBooksVendorRows("Vendor", `Id = '${input.vendorId}'`);
  const qbBalance = roundedMoney((vendor[0] as { Balance?: unknown } | undefined)?.Balance);
  const [openBills, recentBills, payments, credits, purchases, receivedKeys] = await Promise.all([
    quickBooksVendorRows("Bill", `VendorRef = '${input.vendorId}' AND Balance > '0'`),
    quickBooksVendorRows("Bill", `VendorRef = '${input.vendorId}' AND TxnDate >= '${sinceIso}'`),
    quickBooksVendorRows("BillPayment", `VendorRef = '${input.vendorId}' AND TxnDate >= '${sinceIso}'`),
    quickBooksVendorRows("VendorCredit", `VendorRef = '${input.vendorId}' AND TxnDate >= '${sinceIso}'`),
    quickBooksVendorRows("Purchase", `EntityRef = '${input.vendorId}' AND TxnDate >= '${sinceIso}'`),
    receivedInvoiceKeys(input.vendorId),
  ]);
  const books = new Map<string, { kind: string; reference: string; date: string; total: number | null; balance: number | null }>();
  const addBook = (kind: string, row: Record<string, unknown>, balance: number | null) => {
    const reference = String(row.DocNumber || row.Id || "").trim();
    if (!reference || books.has(`${kind}:${reference}`)) return;
    books.set(`${kind}:${reference}`, {
      kind,
      reference,
      date: String(row.TxnDate || "").slice(0, 10),
      total: roundedMoney(row.TotalAmt),
      balance,
    });
  };
  for (const row of openBills) addBook("bill", row, roundedMoney(row.Balance));
  for (const row of recentBills) addBook("bill", row, roundedMoney(row.Balance));
  for (const row of payments) addBook("payment", row, 0);
  for (const row of credits) addBook("credit", row, roundedMoney(row.Balance));
  for (const row of purchases) addBook("expense", row, 0);
  const bookRows: { kind: string; reference: string; date: string; total: number | null; balance: number | null }[] = [];
  books.forEach((row) => bookRows.push(row));
  const booksText = bookRows.slice(0, 180).map((row) => `${row.kind}\t${row.reference}\t${row.date}\t${row.total ?? ""}\t${row.balance ?? ""}`).join("\n");
  const text = /pdf/i.test(`${input.mime} ${input.filename}`) ? await pdfText(input.content) : "";
  const reading = await readStatementLines({ text, filename: input.filename, mime: input.mime, content: input.content, books: `Vendor balance: ${qbBalance ?? "unknown"}\n${booksText}` });
  const compared = compareStatement({ text, statementBalance: reading.statementBalance, qbBalance, lines: reading.lines, books: bookRows, receivedKeys });
  const advice = statementAdvice(input.vendorName, reading.statementBalance, qbBalance, compared.lines);
  return {
    statementDate: reading.statementDate,
    statementBalance: reading.statementBalance,
    qbBalance,
    analysis: {
      summary: reading.summary || "The statement was compared with invoices received here and with this vendor's QuickBooks bills and payments.",
      issues: compared.issues,
      recommendations: advice.recommendations,
      lines: compared.lines,
      inBalance: advice.inBalance,
    },
  };
}

async function saveVendorAnalysis(input: {
  vendorId: string;
  vendorName: string;
  filename: string;
  mime: string;
  storedFilename: string;
  storageKey: string | null;
  size: number;
  statementDate: string | null;
  statementBalance: number | null;
  qbBalance: number | null;
  analysis: unknown;
  payableId?: string | null;
}) {
  const existing = await db.execute(sql`
    SELECT id FROM accounting_vendor_analyses WHERE stored_filename = ${input.storedFilename} LIMIT 1
  `);
  const analysis = JSON.stringify(input.analysis);
  const current = existing.rows[0] as { id?: string } | undefined;
  if (current?.id) {
    await db.execute(sql`
      UPDATE accounting_vendor_analyses
      SET qb_vendor_id = ${input.vendorId},
          vendor_name = ${input.vendorName},
          original_filename = ${input.filename},
          storage_key = ${input.storageKey},
          mime_type = ${input.mime},
          file_size = ${input.size},
          statement_date = ${input.statementDate},
          statement_balance = ${input.statementBalance},
          qb_balance = ${input.qbBalance},
          analysis = ${analysis}::jsonb,
          payable_id = COALESCE(${input.payableId ?? null}, payable_id)
      WHERE id = ${current.id}
    `);
    return String(current.id);
  }
  const inserted = await db.execute(sql`
    INSERT INTO accounting_vendor_analyses (
      qb_vendor_id, vendor_name, original_filename, stored_filename, storage_key, mime_type, file_size,
      statement_date, statement_balance, qb_balance, analysis, payable_id
    ) VALUES (
      ${input.vendorId}, ${input.vendorName}, ${input.filename}, ${input.storedFilename}, ${input.storageKey},
      ${input.mime}, ${input.size}, ${input.statementDate}, ${input.statementBalance}, ${input.qbBalance},
      ${analysis}::jsonb, ${input.payableId ?? null}
    )
    RETURNING id
  `);
  return (inserted.rows[0] as { id: string }).id;
}

export async function analyzePayableStatement(id: string) {
  await ensureAccountingTables();
  const result = await db.execute(sql`
    SELECT vendor_name as "vendorName", qb_vendor_id as "qbVendorId",
           original_filename as "originalFilename", stored_filename as "storedFilename",
           storage_key as "storageKey", mime_type as "mimeType", file_size as "fileSize"
    FROM accounting_payables WHERE id = ${id}
  `);
  const document = result.rows[0] as {
    vendorName?: string | null;
    qbVendorId?: string | null;
    originalFilename?: string;
    storedFilename?: string | null;
    storageKey?: string | null;
    mimeType?: string | null;
    fileSize?: number | null;
  } | undefined;
  if (!document) return;
  if (!document.qbVendorId) {
    await db.execute(sql`
      UPDATE accounting_payables
      SET analysis = ${JSON.stringify({
        summary: "This is a statement. Choose the vendor, then read it again so the invoices can be compared.",
        issues: [],
        recommendations: [],
        lines: [],
      })}::jsonb
      WHERE id = ${id}
    `);
    return;
  }
  const content = await loadPayableBytes(document.storedFilename, document.storageKey);
  if (!content) throw new Error(missingPayableFile);
  const vendorName = document.vendorName || "Vendor";
  const built = await buildStatementAnalysis({
    vendorId: document.qbVendorId,
    vendorName,
    filename: document.originalFilename || "statement.pdf",
    mime: document.mimeType || "application/pdf",
    content,
  });
  await db.execute(sql`
    UPDATE accounting_payables
    SET analysis = ${JSON.stringify(built.analysis)}::jsonb,
        amount = COALESCE(${built.statementBalance}, amount),
        bill_date = COALESCE(${built.statementDate}, bill_date)
    WHERE id = ${id}
  `);
  const analysisId = await saveVendorAnalysis({
    vendorId: document.qbVendorId,
    vendorName,
    filename: document.originalFilename || "statement.pdf",
    mime: document.mimeType || "application/pdf",
    storedFilename: document.storedFilename || "",
    storageKey: document.storageKey ?? null,
    size: document.fileSize || content.length,
    statementDate: built.statementDate,
    statementBalance: built.statementBalance,
    qbBalance: built.qbBalance,
    analysis: built.analysis,
    payableId: id,
  });
  await notifyStatement(analysisId, vendorName, built);
}

router.post("/vendor-analyses", isAdmin, (req, res) => {
  upload.single("file")(req, res, async (err) => {
    if (err) return res.status(400).json({ message: err.message || "Upload failed" });
    try {
      await ensureAccountingTables();
      const file = req.file;
      const vendorId = String(req.body?.qbVendorId ?? "").trim();
      if (!file) return res.status(400).json({ message: "Choose a vendor statement" });
      if (!/^\d+$/.test(vendorId)) return res.status(400).json({ message: "Choose a vendor from the stored list" });
      const vendorRow = await db.execute(sql`
        SELECT display_name as "displayName" FROM accounting_qb_vendors WHERE qb_id = ${vendorId} LIMIT 1
      `);
      const vendorName = (vendorRow.rows[0] as { displayName?: string } | undefined)?.displayName;
      if (!vendorName) return res.status(400).json({ message: "Store vendors from QuickBooks before comparing a statement" });

      const built = await buildStatementAnalysis({
        vendorId,
        vendorName,
        filename: file.originalname,
        mime: file.mimetype,
        content: file.buffer,
      });
      const { statementDate, statementBalance, qbBalance, analysis } = built;
      const stored = await storePayableCopy(file.originalname, file.mimetype, file.buffer);
      const inserted = await db.execute(sql`
        INSERT INTO accounting_vendor_analyses (
          qb_vendor_id, vendor_name, original_filename, stored_filename, storage_key, mime_type, file_size,
          statement_date, statement_balance, qb_balance, analysis
        ) VALUES (
          ${vendorId}, ${vendorName}, ${file.originalname}, ${stored.storedFilename}, ${stored.storageKey},
          ${file.mimetype}, ${stored.size}, ${statementDate}, ${statementBalance}, ${qbBalance},
          ${JSON.stringify(analysis)}::jsonb
        )
        RETURNING id, created_at as "createdAt"
      `);
      const saved = inserted.rows[0] as { id: string; createdAt: string };
      await notifyStatement(saved.id, vendorName, built);
      res.status(201).json({
        id: saved.id,
        qbVendorId: vendorId,
        vendorName,
        originalFilename: file.originalname,
        mimeType: file.mimetype,
        statementDate,
        statementBalance,
        qbBalance,
        analysis,
        createdAt: saved.createdAt,
      });
    } catch (error) {
      console.error("Error comparing vendor statement:", error);
      res.status(500).json({ message: error instanceof Error ? error.message : "Failed to compare the statement" });
    }
  });
});

function qbFaultMessage(error: unknown) {
  const err = error as { response?: { data?: { Fault?: { Error?: { Detail?: string; Message?: string }[] } } }; message?: string };
  const item = err.response?.data?.Fault?.Error?.[0];
  return item?.Detail || item?.Message || err.message || "QuickBooks request failed";
}

function refField(ref: unknown, field: "name" | "value") {
  if (!ref || typeof ref !== "object") return "";
  const value = (ref as Record<string, unknown>)[field];
  return value == null ? "" : String(value);
}

function qbEntityRows(data: { QueryResponse?: Record<string, unknown> } | undefined, entity: string) {
  const rows = data?.QueryResponse?.[entity];
  return Array.isArray(rows) ? rows as Record<string, unknown>[] : [];
}

function easternToday() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date());
}

function daysPastDue(dueDate: string | null, asOf: string) {
  if (!dueDate) return 0;
  const ms = Date.parse(`${asOf}T00:00:00Z`) - Date.parse(`${dueDate}T00:00:00Z`);
  return Math.round(ms / 86400000);
}

function agingBucket(days: number) {
  if (days <= 0) return "current";
  if (days <= 30) return "1-30";
  if (days <= 60) return "31-60";
  if (days <= 90) return "61-90";
  return "91+";
}

function sinceDate(value: unknown) {
  const text = String(value || "").slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
  const since = new Date();
  since.setDate(since.getDate() - 90);
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(since);
}

function purchaseAccounts(row: Record<string, unknown>) {
  const lines = Array.isArray(row.Line) ? row.Line as Record<string, unknown>[] : [];
  const names = new Set<string>();
  for (const line of lines) {
    const detail = (line.AccountBasedExpenseLineDetail || line.ItemBasedExpenseLineDetail) as { AccountRef?: unknown; ItemRef?: unknown } | undefined;
    const name = refField(detail?.AccountRef, "name") || refField(detail?.ItemRef, "name");
    if (name) names.add(name);
  }
  return Array.from(names).slice(0, 4).join(", ");
}

router.get("/payables/open", isAdmin, async (_req, res) => {
  try {
    await ensureAccountingTables();
    const asOf = easternToday();
    const rows: Record<string, unknown>[] = [];
    let start = 1;
    let companyName = "QuickBooks";
    for (;;) {
      const result = await queryQuickBooks(`SELECT * FROM Bill WHERE Balance > '0' STARTPOSITION ${start} MAXRESULTS 1000`);
      companyName = result.companyName;
      const batch = qbEntityRows(result.data, "Bill");
      rows.push(...batch);
      if (batch.length < 1000 || rows.length >= 3000) break;
      start += 1000;
    }
    const banks = await db.execute(sql`
      SELECT qb_id as "qbId", fully_qualified_name as "name", account_type as "accountType"
      FROM accounting_qb_accounts
      WHERE active = true AND (account_type ILIKE 'bank' OR account_type ILIKE '%credit card%' OR account_type ILIKE 'creditcard')
      ORDER BY fully_qualified_name
    `);
    const bills = rows.map((row) => {
      const dueDate = isoOrNull(row.DueDate);
      const pastDue = daysPastDue(dueDate, asOf);
      return {
        id: String(row.Id),
        vendorId: refField(row.VendorRef, "value"),
        vendorName: refField(row.VendorRef, "name") || "Vendor",
        docNumber: String(row.DocNumber || ""),
        txnDate: isoOrNull(row.TxnDate),
        dueDate,
        total: roundedMoney(row.TotalAmt) ?? 0,
        balance: roundedMoney(row.Balance) ?? 0,
        daysPastDue: pastDue,
        bucket: agingBucket(pastDue),
      };
    }).sort((left, right) => (left.dueDate || "9999").localeCompare(right.dueDate || "9999") || left.vendorName.localeCompare(right.vendorName));
    const balance = Math.round(bills.reduce((sum, bill) => sum + bill.balance, 0) * 100) / 100;
    const overdue = Math.round(bills.filter((bill) => bill.daysPastDue > 0).reduce((sum, bill) => sum + bill.balance, 0) * 100) / 100;
    res.json({
      companyName,
      asOf,
      bills,
      banks: banks.rows,
      totals: { count: bills.length, balance, overdue },
    });
  } catch (error) {
    console.error("Error loading open bills:", error);
    res.status(500).json({ message: qbFaultMessage(error) });
  }
});

router.get("/payables/payments", isAdmin, async (req, res) => {
  try {
    const since = sinceDate(req.query.since);
    const result = await queryQuickBooks(`SELECT * FROM BillPayment WHERE TxnDate >= '${since}' ORDERBY TxnDate DESC MAXRESULTS 200`);
    const payments = qbEntityRows(result.data, "BillPayment").map((row) => {
      const check = row.CheckPayment as { BankAccountRef?: unknown } | undefined;
      const card = row.CreditCardPayment as { CCAccountRef?: unknown } | undefined;
      return {
        id: String(row.Id),
        txnDate: isoOrNull(row.TxnDate),
        vendorName: refField(row.VendorRef, "name") || "Vendor",
        vendorId: refField(row.VendorRef, "value"),
        total: roundedMoney(row.TotalAmt) ?? 0,
        payType: String(row.PayType || ""),
        docNumber: String(row.DocNumber || ""),
        accountName: refField(check?.BankAccountRef, "name") || refField(card?.CCAccountRef, "name"),
        billCount: Array.isArray(row.Line) ? row.Line.length : 0,
      };
    });
    res.json({ companyName: result.companyName, since, payments });
  } catch (error) {
    console.error("Error loading bill payments:", error);
    res.status(500).json({ message: qbFaultMessage(error) });
  }
});

router.post("/payables/payments", isAdmin, async (req, res) => {
  try {
    await ensureAccountingTables();
    const vendorId = String(req.body?.vendorId ?? "").trim();
    const accountId = String(req.body?.accountId ?? "").trim();
    const txnDate = String(req.body?.txnDate ?? "").trim();
    const docNumber = String(req.body?.docNumber ?? "").trim().slice(0, 21);
    const linesIn = Array.isArray(req.body?.lines) ? req.body.lines as { billId?: unknown; amount?: unknown }[] : [];
    if (!/^\d+$/.test(vendorId)) return res.status(400).json({ message: "Choose bills from one vendor." });
    if (!/^\d+$/.test(accountId)) return res.status(400).json({ message: "Choose the bank account." });
    if (!/^\d{4}-\d{2}-\d{2}$/.test(txnDate)) return res.status(400).json({ message: "Enter the payment date." });
    const requested = linesIn.map((line) => ({
      billId: String(line?.billId ?? "").trim(),
      amount: Math.round(Number(String(line?.amount ?? "").replace(/[$,]/g, "")) * 100) / 100,
    })).filter((line) => line.billId);
    if (!requested.length) return res.status(400).json({ message: "Choose at least one bill." });
    if (requested.some((line) => !/^\d+$/.test(line.billId) || !Number.isFinite(line.amount) || line.amount <= 0)) {
      return res.status(400).json({ message: "Each bill needs an amount greater than zero." });
    }
    const account = await db.execute(sql`
      SELECT account_type as "accountType", fully_qualified_name as "name"
      FROM accounting_qb_accounts
      WHERE qb_id = ${accountId} AND active = true
      LIMIT 1
    `);
    const bank = account.rows[0] as { accountType?: string; name?: string } | undefined;
    if (!bank) return res.status(400).json({ message: "Store accounts from QuickBooks, then choose the bank account again." });
    const creditCard = /credit card/i.test(bank.accountType || "");
    const bankAccount = /^bank$/i.test(bank.accountType || "");
    if (!creditCard && !bankAccount) return res.status(400).json({ message: "Choose a bank account or a credit card." });

    const ids = requested.map((line) => `'${line.billId}'`).join(", ");
    const current = await queryQuickBooks(`SELECT * FROM Bill WHERE Id IN (${ids})`);
    const bills = qbEntityRows(current.data, "Bill");
    if (bills.length !== requested.length) return res.status(400).json({ message: "One of the bills is no longer open in QuickBooks. Refresh the list and try again." });
    const byId = new Map(bills.map((bill) => [String(bill.Id), bill]));
    for (const line of requested) {
      const bill = byId.get(line.billId);
      if (refField(bill?.VendorRef, "value") !== vendorId) return res.status(400).json({ message: "A payment can cover bills from one vendor." });
      const balance = roundedMoney(bill?.Balance) ?? 0;
      if (line.amount - balance > 0.001) {
        return res.status(400).json({ message: `The payment is more than the open balance on invoice ${bill?.DocNumber || line.billId}.` });
      }
    }
    const total = Math.round(requested.reduce((sum, line) => sum + line.amount, 0) * 100) / 100;
    const created = await postQuickBooks("/billpayment", {
      VendorRef: { value: vendorId },
      TxnDate: txnDate,
      TotalAmt: total,
      PayType: creditCard ? "CreditCard" : "Check",
      DocNumber: docNumber || undefined,
      PrivateNote: "Paid from Nashoba Experience accounts payable.",
      ...(creditCard
        ? { CreditCardPayment: { CCAccountRef: { value: accountId } } }
        : { CheckPayment: { BankAccountRef: { value: accountId }, PrintStatus: "PrintComplete" } }),
      Line: requested.map((line) => ({
        Amount: line.amount,
        LinkedTxn: [{ TxnId: line.billId, TxnType: "Bill" }],
      })),
    });
    const paymentId = created?.BillPayment?.Id as string | undefined;
    if (!paymentId) return res.status(502).json({ message: "QuickBooks did not return the payment." });
    res.json({ qbPaymentId: paymentId, total, accountName: bank.name || "" });
  } catch (error) {
    console.error("Error paying bills:", error);
    res.status(500).json({ message: qbFaultMessage(error) });
  }
});

router.get("/payables/expenses", isAdmin, async (req, res) => {
  try {
    const since = sinceDate(req.query.since);
    const result = await queryQuickBooks(`SELECT * FROM Purchase WHERE TxnDate >= '${since}' ORDERBY TxnDate DESC MAXRESULTS 200`);
    const expenses = qbEntityRows(result.data, "Purchase").map((row) => ({
      id: String(row.Id),
      txnDate: isoOrNull(row.TxnDate),
      vendorName: refField(row.EntityRef, "name") || "No vendor",
      total: roundedMoney(row.TotalAmt) ?? 0,
      paymentType: String(row.PaymentType || ""),
      docNumber: String(row.DocNumber || ""),
      accountName: refField(row.AccountRef, "name"),
      expenseAccount: purchaseAccounts(row),
      memo: String(row.PrivateNote || ""),
      credit: row.Credit === true,
    }));
    res.json({ companyName: result.companyName, since, expenses });
  } catch (error) {
    console.error("Error loading expenses:", error);
    res.status(500).json({ message: qbFaultMessage(error) });
  }
});

router.get("/payables", isAdmin, async (_req, res) => {
  try {
    await ensureAccountingTables();
    await ensureCellartraksBridgeColumns();
    const rows = await db.execute(sql`
      SELECT p.id, p.company_id as "companyId", c.name as "companyName",
             p.vendor_name as "vendorName", p.document_kind as "documentKind",
             p.invoice_number as "invoiceNumber", p.bill_date as "billDate", p.due_date as "dueDate",
             p.amount, p.gl_account as "glAccount", p.qb_vendor_id as "qbVendorId",
             p.qb_account_id as "qbAccountId", p.qb_bill_id as "qbBillId", p.account_reason as "accountReason",
             p.original_filename as "originalFilename", p.stored_filename as "storedFilename",
             p.storage_key as "storageKey", p.source, p.from_email as "fromEmail",
             p.subject, p.analysis, p.read_at as "readAt", p.coding_note as "codingNote",
             p.post_note as "postNote", p.created_at as "createdAt",
             p.cellartraks_invoice_id as "cellartraksInvoiceId",
             p.cellartraks_status as "cellartraksStatus",
             p.cellartraks_routed as "cellartraksRouted"
      FROM accounting_payables p
      LEFT JOIN accounting_companies c ON c.id = p.company_id
      ORDER BY p.created_at DESC
    `);
    const documents = [];
    for (const row of rows.rows as Array<Record<string, unknown>>) {
      const hasFile = await payableFileReady(row.storedFilename as string | null, row.storageKey as string | null);
      documents.push({
        id: row.id,
        companyId: row.companyId,
        companyName: row.companyName,
        vendorName: row.vendorName,
        documentKind: row.documentKind,
        invoiceNumber: row.invoiceNumber,
        billDate: row.billDate,
        dueDate: row.dueDate,
        amount: row.amount,
        glAccount: row.glAccount,
        qbVendorId: row.qbVendorId,
        qbAccountId: row.qbAccountId,
        qbBillId: row.qbBillId,
        accountReason: row.accountReason,
        originalFilename: row.originalFilename,
        source: row.source,
        fromEmail: row.fromEmail,
        subject: row.subject,
        analysis: row.analysis,
        readAt: row.readAt,
        codingNote: row.codingNote,
        postNote: row.postNote,
        createdAt: row.createdAt,
        cellartraksInvoiceId: row.cellartraksInvoiceId ?? null,
        cellartraksStatus: row.cellartraksStatus ?? null,
        cellartraksRouted: row.cellartraksRouted === true || row.cellartraksRouted === "t" || row.cellartraksRouted === "true",
        hasFile,
      });
    }
    res.json({
      inboxEmail: "bills@nashobawinery.com",
      documents,
    });
  } catch (error) {
    console.error("Error loading payables:", error);
    res.status(500).json({ message: "Failed to load bill pay" });
  }
});

router.post("/payables", isAdmin, (req, res) => {
  upload.single("file")(req, res, async (err) => {
    if (err) return res.status(400).json({ message: err.message || "Upload failed" });
    try {
      await ensureAccountingTables();
      const file = req.file;
      if (!file) return res.status(400).json({ message: "Choose a bill or statement" });
      const companyId = String(req.body?.companyId ?? "").trim() || null;
      const stored = await storePayableCopy(file.originalname, file.mimetype, file.buffer);
      const text = /pdf/i.test(`${file.mimetype} ${file.originalname}`) ? await pdfText(file.buffer) : "";
      const reading = await readBill({ text, filename: file.originalname, mime: file.mimetype, content: file.buffer });
      const kind = payableKind(reading);
      const inserted = await db.execute(sql`
        INSERT INTO accounting_payables (
          company_id, vendor_name, document_kind, invoice_number, bill_date, due_date, amount,
          gl_account, qb_vendor_id, qb_account_id, account_reason,
          original_filename, stored_filename, storage_key, mime_type, file_size, source, read_at
        ) VALUES (
          ${companyId}, ${reading.vendorName}, ${kind},
          ${reading.invoiceNumber}, ${reading.billDate}, ${reading.dueDate}, ${reading.amount},
          ${reading.glAccount}, ${reading.qbVendorId}, ${reading.qbAccountId}, ${reading.reason},
          ${file.originalname}, ${stored.storedFilename}, ${stored.storageKey}, ${file.mimetype}, ${stored.size}, 'upload', now()
        )
        RETURNING id
      `);
      const id = (inserted.rows[0] as { id: string }).id;
      if (kind === "statement") {
        try {
          await analyzePayableStatement(id);
        } catch (error) {
          console.error("[Payables] Statement saved and the comparison failed:", error);
        }
      } else {
        await markPayableIfAlreadyPosted(id);
        await maybeRoutePayableToCellarTraks(id);
      }
      res.status(201).json({ id });
    } catch (error) {
      console.error("Error saving payable:", error);
      res.status(500).json({ message: "Failed to save the document" });
    }
  });
});

router.post("/payables/:id/file", isAdmin, (req, res) => {
  upload.single("file")(req, res, async (err) => {
    if (err) return res.status(400).json({ message: err.message || "Upload failed" });
    try {
      await ensureAccountingTables();
      const file = req.file;
      if (!file) return res.status(400).json({ message: "Choose a bill or statement" });
      const current = await db.execute(sql`SELECT id, qb_bill_id as "qbBillId" FROM accounting_payables WHERE id = ${req.params.id}`);
      const existing = current.rows[0] as { id?: string; qbBillId?: string | null } | undefined;
      if (!existing?.id) return res.status(404).json({ message: "Document not found" });
      if (existing.qbBillId) return res.status(400).json({ message: "This invoice is already in QuickBooks." });
      const stored = await storePayableCopy(file.originalname, file.mimetype, file.buffer);
      await db.execute(sql`
        UPDATE accounting_payables
        SET original_filename = ${file.originalname},
            stored_filename = ${stored.storedFilename},
            storage_key = ${stored.storageKey},
            mime_type = ${file.mimetype},
            file_size = ${stored.size}
        WHERE id = ${existing.id}
      `);
      const reason = await applyBillReading(existing.id);
      res.json({ ok: true, reason });
    } catch (error) {
      console.error("Error replacing payable file:", error);
      res.status(500).json({ message: error instanceof Error ? error.message : "Failed to save the document" });
    }
  });
});

router.get("/payables/:id/file", isAdmin, async (req, res) => {
  try {
    await ensureAccountingTables();
    const result = await db.execute(sql`
      SELECT original_filename as "originalFilename", stored_filename as "storedFilename",
             storage_key as "storageKey", mime_type as "mimeType"
      FROM accounting_payables WHERE id = ${req.params.id}
    `);
    const document = result.rows[0] as { originalFilename: string; storedFilename: string; storageKey: string | null; mimeType: string | null } | undefined;
    if (!document) return res.status(404).json({ message: "Document not found" });
    const downloadName = document.originalFilename.replace(/[^\w.\- ()]/g, "_");
    res.setHeader("Content-Type", document.mimeType || "application/octet-stream");
    res.setHeader("Content-Disposition", `inline; filename="${downloadName}"`);
    const local = localPayablePath(document.storedFilename);
    if (local && fs.existsSync(local)) {
      fs.createReadStream(local).pipe(res);
      return;
    }
    const bucket = document.storageKey ? payableBucket() : null;
    const remote = bucket && document.storageKey ? bucket.file(`.private/${document.storageKey}`) : null;
    const remoteReady = remote ? (await remote.exists())[0] : false;
    if (remote && remoteReady) {
      remote.createReadStream().pipe(res);
      return;
    }
    return res.status(404).json({ message: missingPayableFile });
  } catch (error) {
    console.error("Error opening payable:", error);
    res.status(500).json({ message: "Failed to open the document" });
  }
});

router.put("/payables/:id", isAdmin, async (req, res) => {
  try {
    await ensureAccountingTables();
    const kind = String(req.body?.documentKind ?? "unreviewed");
    if (!["unreviewed", "invoice", "statement"].includes(kind)) {
      return res.status(400).json({ message: "Choose an invoice, a statement, or leave it for review" });
    }
    const vendorName = String(req.body?.vendorName ?? "").trim() || null;
    const invoiceNumber = String(req.body?.invoiceNumber ?? "").trim() || null;
    const billDate = String(req.body?.billDate ?? "").trim();
    const glAccount = String(req.body?.glAccount ?? "").trim() || null;
    const qbVendorId = String(req.body?.qbVendorId ?? "").trim() || null;
    const qbAccountId = String(req.body?.qbAccountId ?? "").trim() || null;
    const dueDate = String(req.body?.dueDate ?? "").trim();
    const amountRaw = String(req.body?.amount ?? "").trim();
    const amount = amountRaw ? Number(amountRaw) : null;
    if (amountRaw && Number.isNaN(amount)) return res.status(400).json({ message: "Amount must be a number" });
    const companyId = String(req.body?.companyId ?? "").trim() || null;
    const result = await db.execute(sql`
      UPDATE accounting_payables
      SET company_id = ${companyId},
          vendor_name = ${vendorName},
          document_kind = ${kind},
          invoice_number = ${invoiceNumber},
          bill_date = ${/^\d{4}-\d{2}-\d{2}$/.test(billDate) ? billDate : null},
          due_date = ${/^\d{4}-\d{2}-\d{2}$/.test(dueDate) ? dueDate : null},
          amount = ${amount},
          gl_account = ${glAccount},
          qb_vendor_id = ${qbVendorId},
          qb_account_id = ${qbAccountId}
      WHERE id = ${req.params.id}
      RETURNING id
    `);
    if (!result.rows[0]) return res.status(404).json({ message: "Document not found" });
    if (kind === "statement") {
      try {
        await analyzePayableStatement(req.params.id);
      } catch (error) {
        console.error("[Payables] Statement saved and the comparison failed:", error);
      }
    } else {
      await maybeRoutePayableToCellarTraks(req.params.id);
    }
    res.json({ ok: true });
  } catch (error) {
    console.error("Error updating payable:", error);
    res.status(500).json({ message: "Failed to update the document" });
  }
});

router.post("/payables/:id/united-healthcare", isAdmin, async (req, res) => {
  try {
    await ensureAccountingTables();
    const result = await db.execute(sql`
      SELECT qb_bill_id as "qbBillId", stored_filename as "storedFilename", storage_key as "storageKey",
             original_filename as "originalFilename", mime_type as "mimeType", subject, vendor_name as "vendorName"
      FROM accounting_payables WHERE id = ${req.params.id}
    `);
    const document = result.rows[0] as {
      qbBillId?: string | null;
      storedFilename?: string | null;
      storageKey?: string | null;
      originalFilename?: string;
      mimeType?: string | null;
      subject?: string | null;
      vendorName?: string | null;
    } | undefined;
    if (!document) return res.status(404).json({ message: "Document not found" });
    if (document.qbBillId) return res.status(400).json({ message: "This invoice is already in QuickBooks." });
    const content = await loadPayableBytes(document.storedFilename, document.storageKey);
    if (!content) return res.status(400).json({ message: "The invoice file is missing." });
    const mime = document.mimeType || "";
    const name = document.originalFilename || "";
    const text = /pdf/i.test(`${mime} ${name}`)
      ? await pdfText(content)
      : /^text\//i.test(mime) || /\.txt$/i.test(name)
        ? content.toString("utf8")
        : String(document.subject || "");
    const { isUnitedHealthcareBill, bookUnitedHealthcareBill } = await import("./uhc-healthcare-post");
    if (!isUnitedHealthcareBill({ text, vendorName: document.vendorName, filename: name })) {
      return res.status(400).json({ message: "This bill is not a UnitedHealthcare invoice." });
    }
    const booked = await bookUnitedHealthcareBill({
      payableId: req.params.id,
      text,
      filename: name || "unitedhealthcare.pdf",
      mime: mime || "application/pdf",
      content,
    });
    if (!booked.posted) return res.status(400).json({ message: booked.note });
    res.json({ ok: true, note: booked.note });
  } catch (error) {
    console.error("Error booking UnitedHealthcare bill:", error instanceof Error ? error.message : "booking failed");
    res.status(500).json({ message: error instanceof Error ? error.message : "Failed to book the UnitedHealthcare bill" });
  }
});

router.post("/payables/:id/read", isAdmin, async (req, res) => {
  try {
    await ensureAccountingTables();
    const result = await db.execute(sql`
      SELECT qb_bill_id as "qbBillId", stored_filename as "storedFilename",
             original_filename as "originalFilename", mime_type as "mimeType", subject
      FROM accounting_payables WHERE id = ${req.params.id}
    `);
    const document = result.rows[0] as { qbBillId?: string | null } | undefined;
    if (!document) return res.status(404).json({ message: "Document not found" });
    if (document.qbBillId) return res.status(400).json({ message: "This invoice is already in QuickBooks." });
    const purpose = req.body?.purpose === undefined ? undefined : String(req.body.purpose);
    const reason = await applyBillReading(req.params.id, purpose);
    res.json({ ok: true, reason });
  } catch (error) {
    console.error("Error reading payable:", error);
    res.status(500).json({ message: error instanceof Error ? error.message : "Failed to read the bill" });
  }
});

router.post("/payables/:id/cellartraks", isAdmin, async (req, res) => {
  try {
    await ensureAccountingTables();
    await ensureCellartraksBridgeColumns();
    const result = await sendPayableToCellarTraks(req.params.id);
    if (!result.ok) return res.status(result.status).json({ message: result.error });
    res.json({
      ok: true,
      payableId: result.payableId,
      cellartraksInvoiceId: result.cellartraksInvoiceId,
      cellartraksRouted: true,
      cellartraksStatus: "sent",
    });
  } catch (error) {
    console.error("Error sending payable to CellarTraks:", error);
    res.status(500).json({ message: error instanceof Error ? error.message : "Failed to send the invoice to CellarTraks" });
  }
});

router.post("/payables/:id/quickbooks", isAdmin, async (req, res) => {
  try {
    await ensureAccountingTables();
    const current = await db.execute(sql`
      SELECT qb_bill_id as "qbBillId", stored_filename as "storedFilename", storage_key as "storageKey",
             original_filename as "originalFilename", mime_type as "mimeType",
             account_reason as "accountReason"
      FROM accounting_payables WHERE id = ${req.params.id}
    `);
    const existing = current.rows[0] as { qbBillId?: string | null; storedFilename?: string | null; storageKey?: string | null; originalFilename?: string; mimeType?: string | null; accountReason?: string | null } | undefined;
    if (!existing) return res.status(404).json({ message: "Document not found" });
    if (existing.qbBillId) return res.status(400).json({ message: "This invoice is already in QuickBooks." });
    const cellarTraksBlock = await cellarTraksQuickBooksBlock(req.params.id);
    if (cellarTraksBlock) return res.status(400).json({ message: cellarTraksBlock });

    const vendorId = String(req.body?.qbVendorId ?? "").trim();
    const accountId = String(req.body?.qbAccountId ?? "").trim();
    const vendorName = String(req.body?.vendorName ?? "").trim();
    const invoiceNumber = String(req.body?.invoiceNumber ?? "").trim();
    const billDate = String(req.body?.billDate ?? "").trim();
    const dueDate = String(req.body?.dueDate ?? "").trim();
    const glAccount = String(req.body?.glAccount ?? "").trim();
    const amount = Number(String(req.body?.amount ?? "").replace(/[$,]/g, ""));
    if (!vendorId || !accountId) return res.status(400).json({ message: "Choose the vendor and the account." });
    if (!/^\d{4}-\d{2}-\d{2}$/.test(billDate)) return res.status(400).json({ message: "Enter the invoice date." });
    if (!Number.isFinite(amount) || amount <= 0) return res.status(400).json({ message: "Enter the invoice amount." });

    const created = await postQuickBooks("/bill", {
      VendorRef: { value: vendorId },
      TxnDate: billDate,
      DueDate: /^\d{4}-\d{2}-\d{2}$/.test(dueDate) ? dueDate : undefined,
      DocNumber: invoiceNumber.slice(0, 21) || undefined,
      PrivateNote: `Entered from the Nashoba Experience bill inbox. ${(existing.accountReason || "").slice(0, 3500)}`.trim(),
      Line: [{
        Amount: amount,
        DetailType: "AccountBasedExpenseLineDetail",
        Description: invoiceNumber ? `Invoice ${invoiceNumber}` : "Vendor invoice",
        AccountBasedExpenseLineDetail: { AccountRef: { value: accountId } },
      }],
    });
    const billId = created?.Bill?.Id as string | undefined;
    if (!billId) return res.status(502).json({ message: "QuickBooks did not return the bill." });
    let attachmentMessage = "The bill is in QuickBooks. The invoice file was not attached.";
    const content = await loadPayableBytes(existing.storedFilename, existing.storageKey);
    if (content && !/text\/plain/i.test(existing.mimeType || "")) {
      attachmentMessage = "The invoice file is attached in QuickBooks.";
      try {
        await uploadQuickBooksAttachment({
          entityType: "Bill",
          entityId: billId,
          filename: existing.originalFilename || "invoice.pdf",
          mimeType: existing.mimeType || "application/pdf",
          content,
        });
      } catch (attachError) {
        console.error("[Payables] Bill was created and the file was not attached:", attachError);
        attachmentMessage = "The bill is in QuickBooks. The invoice file was not attached.";
      }
    }

    await db.execute(sql`
      UPDATE accounting_payables
      SET vendor_name = ${vendorName || null},
          document_kind = 'invoice',
          invoice_number = ${invoiceNumber || null},
          bill_date = ${billDate},
          due_date = ${/^\d{4}-\d{2}-\d{2}$/.test(dueDate) ? dueDate : null},
          amount = ${amount},
          gl_account = ${glAccount || null},
          qb_vendor_id = ${vendorId},
          qb_account_id = ${accountId},
          qb_bill_id = ${billId},
          post_note = 'Posted from this inbox.'
      WHERE id = ${req.params.id}
    `);
    res.json({ qbBillId: billId, attachmentMessage });
  } catch (error) {
    const data = (error as { response?: { data?: unknown } })?.response?.data;
    console.error("Error posting payable to QuickBooks:", data || error);
    res.status(500).json({ message: data ? "QuickBooks rejected the bill. Check the vendor, account, and invoice number." : "Failed to send the bill to QuickBooks" });
  }
});

export function initHealthcareBillUploadReminders() {
  const run = () => {
    sendMonthlyBillUploadLink().catch((error) => console.error("[Healthcare] Monthly upload email failed:", error));
  };
  setTimeout(run, 20_000);
  setInterval(run, 24 * 60 * 60 * 1000);
}

registerUsFoodsRoutes(router);
registerToastSalesRoutes(router);
registerFallIncentiveRoutes(router);
registerLaborRoutes(router);
registerLaborReportRoutes(router);
registerLaborFlagRoutes(router);
registerReconcileRoutes(router);
registerCardSpendRoutes(router);
registerFarmCreditRoutes(router);
registerBusinessTaxRoutes(router);
registerDepartmentRoutes(router);
registerFinancialAnalysisRoutes(router);
registerAccountingTaskRoutes(router);

export default router;
