// The directions (lib/labels.ts FUNCTION) in four groups, so they are read at a glance: on the onboarding page and, in the same groups, in
// the cards the user's AI asks with (.agents/skills/oj-start/cards.md; scripts/cards.test.mjs checks that the two match). No imports.
export const ROLE_GROUPS: { key: string; zh: string; en: string; roles: string[] }[] = [
  { key: "tech", zh: "技术和数据", en: "Tech and data", roles: ["software_engineering", "data_analytics", "data_science_ml", "solutions_engineering", "it_security", "research_science"] },
  { key: "product", zh: "产品、设计、市场", en: "Product, design, marketing", roles: ["product_management", "program_project_management", "design", "user_research", "marketing", "communications_content", "sales", "customer_success"] },
  { key: "business", zh: "商科和职能", en: "Business and corporate", roles: ["finance_accounting", "consulting", "operations", "people_hr", "legal_compliance", "supply_chain_logistics"] },
  { key: "engineering", zh: "工程、医疗、教育", en: "Engineering, health, education", roles: ["hardware_engineering", "civil_engineering", "healthcare_clinical", "life_sciences", "education_training"] },
];
