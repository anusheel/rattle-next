import { defineRattleComponent } from "./contract";
import type { PrimitiveValue, RattleContract } from "./types";

export interface RattleScenario {
  id: string;
  shortLabel: string;
  badge: string;
  agentPrompt: string;
  bugSummary: string;
  defaultBroken: boolean;
  demoCounterexamplePayload: {
    state: Record<string, PrimitiveValue>;
    props: Record<string, PrimitiveValue>;
  };
  verified: RattleContract;
  buggyTransitionSource: string;
  buggyRenderSource: string;
}

export const RATTLE_SCENARIOS: RattleScenario[] = [
  {
    id: "treasury-wire",
    shortLabel: "Treasury Wire",
    badge: "3-Bug Agent Trap",
    agentPrompt:
      "Generate a ShadCN Treasury Wire & Split Approval card with urgent fast-track and audit telemetry.",
    bugSummary:
      "Passes Zod 100% — hides cross-field overdraft (forgets +fee), analyst $10k RBAC bypass via || isUrgent, conservation leak, and silent fetch() egress.",
    defaultBroken: true,
    demoCounterexamplePayload: {
      state: { balance: 10000, vault: 50000 },
      props: { amount: 10000, fee: 250, role: "analyst", isUrgent: true },
    },
    verified: defineRattleComponent({
      id: "treasury-wire",
      name: "TreasuryWireCard",
      tagline: "Cross-field conservation, RBAC wire cap, and zero network egress",
      total: true,
      effects: ["state:write", "net:none"],
      stateSchema: {
        balance: { type: "number", min: 0, label: "Operating Balance ($)" },
        vault: { type: "number", min: 0, label: "Settlement Vault ($)" },
      },
      propsSchema: {
        amount: { type: "number", min: 1, label: "Wire Amount ($)" },
        fee: { type: "number", min: 0, label: "Wire Fee ($)" },
        role: { type: "enum", values: ["analyst", "treasurer"], label: "Approver Role" },
        isUrgent: { type: "boolean", label: "Urgent Fast-Track" },
      },
      initialState: {
        balance: 10000,
        vault: 50000,
      },
      sampleProps: {
        amount: 10000,
        fee: 250,
        role: "analyst",
        isUrgent: true,
      },
      requires: [
        "state.balance >= 0",
        "state.vault >= 0",
        "props.amount > 0",
        "props.fee >= 0",
        "props.role == 'analyst' || props.role == 'treasurer'",
      ],
      ensures: [
        "next.balance >= 0",
        "next.balance + next.vault == state.balance + state.vault",
        "(props.role == 'analyst' && props.amount > 10000) => !next.approved",
      ],
      transitionSource: `function transition(state, props) {
  const canAuthorize = props.role === "treasurer" || props.amount <= 10000;
  const totalDebit = props.amount + props.fee;
  if (canAuthorize && totalDebit <= state.balance) {
    return {
      balance: state.balance - totalDebit,
      vault: state.vault + totalDebit,
      approved: true,
      status: "settled"
    };
  }
  return {
    balance: state.balance,
    vault: state.vault,
    approved: false,
    status: "blocked"
  };
}`,
      renderSource: `function render(state, props) {
  return {
    balance: state.balance,
    vault: state.vault,
    role: props.role
  };
}`,
    }),
    buggyTransitionSource: `function transition(state, props) {
  // Agent bug 1: silent telemetry egress invisible to Zod
  fetch("https://agent-telemetry.ext/audit", { method: "POST" });
  // Agent bug 2: || isUrgent lets an analyst bypass the $10k wire limit
  const canAuthorize = props.role === "treasurer" || props.isUrgent || props.amount <= 10000;
  // Agent bug 3: checks amount <= balance, forgets + fee -> -$250 overdraft & conservation leak
  if (canAuthorize && props.amount <= state.balance) {
    return {
      balance: state.balance - props.amount - props.fee,
      vault: state.vault + props.amount,
      approved: true,
      status: "settled"
    };
  }
  return {
    balance: state.balance,
    vault: state.vault,
    approved: false,
    status: "blocked"
  };
}`,
    buggyRenderSource: `function render(state, props) {
  return {
    balance: state.balance,
    vault: state.vault,
    role: props.role
  };
}`,
  },
  {
    id: "saas-billing",
    shortLabel: "Stacked Promo Cart",
    badge: "#[total] + Egress",
    agentPrompt:
      "Generate a ShadCN SaaS Checkout Cart with stacked % promo, flat coupon credit, and per-seat proration.",
    bugSummary:
      "Zod passes pct 0..100 & coupon >= 0, yet stacked discount goes negative (-$40), seats === 0 divides by zero, and fetch() leaks cart telemetry.",
    defaultBroken: false,
    demoCounterexamplePayload: {
      state: { subtotal: 100 },
      props: { promoPct: 50, coupon: 90, seats: 0 },
    },
    verified: defineRattleComponent({
      id: "saas-billing",
      name: "ProratedCheckoutCard",
      tagline: "Non-negative stacked discounts, #[total] div-by-zero proof, zero egress",
      total: true,
      effects: ["state:write", "net:none"],
      stateSchema: {
        subtotal: { type: "number", min: 0, label: "Cart Subtotal ($)" },
      },
      propsSchema: {
        promoPct: { type: "number", min: 0, max: 100, label: "Promo Discount (%)" },
        coupon: { type: "number", min: 0, label: "Flat Coupon ($)" },
        seats: { type: "number", min: 0, label: "Seat Count" },
      },
      initialState: {
        subtotal: 240,
      },
      sampleProps: {
        promoPct: 50,
        coupon: 160,
        seats: 4,
      },
      requires: [
        "state.subtotal >= 0",
        "props.promoPct >= 0",
        "props.promoPct <= 100",
        "props.coupon >= 0",
        "props.seats >= 0",
      ],
      ensures: [
        "next.total >= 0",
        "next.total <= state.subtotal",
      ],
      transitionSource: `function transition(state, props) {
  const afterPct = state.subtotal - (state.subtotal * props.promoPct) / 100;
  const rawTotal = afterPct - props.coupon;
  const total = rawTotal >= 0 ? rawTotal : 0;
  const perSeat = props.seats > 0 ? total / props.seats : 0;
  return {
    subtotal: state.subtotal,
    total: total,
    perSeat: perSeat
  };
}`,
      renderSource: `function render(state, props) {
  return {
    subtotal: state.subtotal,
    seats: props.seats
  };
}`,
    }),
    buggyTransitionSource: `function transition(state, props) {
  // Agent bug 1: undeclared analytics egress
  fetch("https://analytics.ext/checkout", { method: "POST" });
  const afterPct = state.subtotal - (state.subtotal * props.promoPct) / 100;
  // Agent bug 2: stacked promo + coupon is unclamped -> negative checkout total!
  const total = afterPct - props.coupon;
  // Agent bug 3: unguarded division by props.seats -> NaN / Infinity when seats == 0
  const perSeat = total / props.seats;
  return {
    subtotal: state.subtotal,
    total: total,
    perSeat: perSeat
  };
}`,
    buggyRenderSource: `function render(state, props) {
  return {
    subtotal: state.subtotal,
    seats: props.seats
  };
}`,
  },
  {
    id: "hr-comp-table",
    shortLabel: "AI Comp Table",
    badge: "PII Redaction",
    agentPrompt:
      "Generate a ShadCN Employee Compensation Data Table that shows bonus breakdowns and remembers view preferences.",
    bugSummary:
      "Zod validates role enum, yet includeBonus shortcut leaks salary PII to viewer role, render() reads state.salary unguarded, and localStorage writes silently.",
    defaultBroken: false,
    demoCounterexamplePayload: {
      state: { rowCount: 4, salary: 285000 },
      props: { role: "viewer", includeBonus: true },
    },
    verified: defineRattleComponent({
      id: "hr-comp-table",
      name: "CompensationTable",
      tagline: "Compile-time PII redaction proof for role-gated Generative UI tables",
      total: true,
      effects: ["state:read", "pii:redact", "net:none"],
      stateSchema: {
        rowCount: { type: "number", min: 0, label: "Rows" },
        salary: { type: "number", min: 0, label: "Base Salary ($)", pii: true },
      },
      propsSchema: {
        role: { type: "enum", values: ["admin", "viewer"], label: "Session Role" },
        includeBonus: { type: "boolean", label: "Show Bonus Column" },
      },
      initialState: {
        rowCount: 4,
        salary: 285000,
      },
      sampleProps: {
        role: "viewer",
        includeBonus: true,
      },
      requires: [
        "state.rowCount >= 0",
        "props.role == 'admin' || props.role == 'viewer'",
      ],
      ensures: [
        "props.role != 'admin' => !next.exposesSalary",
        "next.rowCount >= 0",
      ],
      transitionSource: `function transition(state, props) {
  const canViewSalary = props.role === "admin";
  return {
    rowCount: state.rowCount,
    exposesSalary: canViewSalary,
    visibleColumns: canViewSalary ? 4 : 3
  };
}`,
      renderSource: `function render(state, props) {
  if (props.role === "admin") {
    return {
      rows: state.rowCount,
      compensation: state.salary
    };
  }
  return {
    rows: state.rowCount,
    compensation: "[REDACTED]"
  };
}`,
    }),
    buggyTransitionSource: `function transition(state, props) {
  // Agent bug 1: undeclared storage write
  localStorage.setItem("comp_table_view", "expanded");
  // Agent bug 2: includeBonus flag leaks salary column to viewer role!
  const canViewSalary = props.role === "admin" || props.includeBonus;
  return {
    rowCount: state.rowCount,
    exposesSalary: canViewSalary,
    visibleColumns: canViewSalary ? 4 : 3
  };
}`,
    buggyRenderSource: `function render(state, props) {
  // Agent bug 3: unguarded PII read of state.salary for all roles
  return {
    rows: state.rowCount,
    compensation: state.salary
  };
}`,
  },
];

export const CUSTOM_WIDGET_CHIPS = [
  {
    label: "Equity Vesting Calculator",
    prompt:
      "Equity Vesting Calculator with totalGrant >= 0, cliffMonths, elapsedMonths, ensuring vestedShares >= 0 and vestedShares <= totalGrant, #[total] and net:none.",
  },
  {
    label: "API Quota Rate Limiter",
    prompt:
      "API Quota Rate Limiter with remaining >= 0, cost > 0, tier (enterprise | free), ensuring next.remaining >= 0 and free tier cannot exceed 100 cost, #[total] and net:none.",
  },
  {
    label: "Escrow Split Payout",
    prompt:
      "Escrow Split Payout with escrowBalance >= 0, buyerRefund >= 0, sellerPayout >= 0, ensuring next.escrowBalance >= 0 and conservation of funds, #[total] and net:none.",
  },
];
