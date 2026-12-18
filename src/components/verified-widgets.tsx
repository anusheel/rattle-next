"use client";

import * as React from "react";
import { Eye, EyeOff } from "lucide-react";
import { executeTransitionSandboxed } from "@/lib/rattle/prover";
import type { PrimitiveValue, RattleContract } from "@/lib/rattle/types";

interface WidgetProps {
  contract: RattleContract;
  verified: boolean;
}

function TreasuryWireWidget({ contract, verified }: WidgetProps) {
  const [balance, setBalance] = React.useState(10000);
  const [vault, setVault] = React.useState(50000);
  const [amount, setAmount] = React.useState(10000);
  const [fee, setFee] = React.useState(250);
  const [role, setRole] = React.useState<"analyst" | "treasurer">("analyst");
  const [isUrgent, setIsUrgent] = React.useState(true);
  const [lastResult, setLastResult] = React.useState<{
    status: string;
    approved: boolean;
    blockedEffects: string[];
    overdraft: boolean;
    conservationBroken: boolean;
    rbacViolated: boolean;
  } | null>(null);

  React.useEffect(() => {
    setBalance(Number(contract.initialState.balance ?? 10000));
    setVault(Number(contract.initialState.vault ?? 50000));
    setLastResult(null);
  }, [contract.transitionSource, contract.initialState]);

  const initialTotal = 60000;
  const currentTotal = balance + vault;

  const runWire = () => {
    const res = executeTransitionSandboxed(
      contract.transitionSource,
      { balance, vault },
      { amount, fee, role, isUrgent }
    );
    if (!res.ok) return;
    const nextBalance = Number(res.next.balance ?? balance);
    const nextVault = Number(res.next.vault ?? vault);
    const approved = Boolean(res.next.approved);
    const status = String(res.next.status ?? (approved ? "settled" : "blocked"));
    const prevSum = balance + vault;
    setBalance(nextBalance);
    setVault(nextVault);
    setLastResult({
      status,
      approved,
      blockedEffects: res.blockedEffects,
      overdraft: nextBalance < 0,
      conservationBroken: Math.abs(nextBalance + nextVault - prevSum) > 0.001,
      rbacViolated: role === "analyst" && amount > 10000 && approved,
    });
  };

  return (
    <div className="space-y-5">
      <div className="flex items-baseline justify-between">
        <div>
          <h3 className="text-[17px] font-semibold leading-tight tracking-[-0.02em] text-[#0D0D0D]">
            Treasury Wire &amp; Split Approval
          </h3>
          <p className="mt-1 text-[12px] text-[#6E6E80]">
            Interactive transition sandbox
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            setBalance(10000);
            setVault(50000);
            setLastResult(null);
          }}
          className="text-[12px] text-[#6E6E80] transition hover:text-[#0D0D0D] cursor-pointer"
        >
          Reset ledger
        </button>
      </div>

      <div className="grid grid-cols-3 divide-x divide-[#E5E7EB] rounded-lg border border-[#E5E7EB] bg-[#F7F7F8]">
        <div className="px-2.5 py-2.5 sm:px-3.5 sm:py-3">
          <div className="text-[10.5px] sm:text-[11px] text-[#6E6E80]">Operating</div>
          <div
            className={`mt-1 font-mono text-[14px] sm:text-[17px] font-semibold ${
              balance < 0 ? "text-[#DC2626]" : "text-[#0D0D0D]"
            }`}
          >
            ${balance.toLocaleString()}
          </div>
        </div>
        <div className="px-2.5 py-2.5 sm:px-3.5 sm:py-3">
          <div className="text-[10.5px] sm:text-[11px] text-[#6E6E80]">Vault</div>
          <div className="mt-1 font-mono text-[14px] sm:text-[17px] font-semibold text-[#0D0D0D]">
            ${vault.toLocaleString()}
          </div>
        </div>
        <div className="px-2.5 py-2.5 sm:px-3.5 sm:py-3">
          <div className="text-[10.5px] sm:text-[11px] text-[#6E6E80]">Conserved</div>
          <div
            className={`mt-1 font-mono text-[14px] sm:text-[17px] font-semibold ${
              currentTotal !== initialTotal ? "text-[#DC2626]" : "text-[#10A37F]"
            }`}
          >
            ${currentTotal.toLocaleString()}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3.5 text-[12px]">
        <label className="space-y-1">
          <span className="text-[#5D5D66]">Wire Amount ($)</span>
          <input
            type="number"
            min={1}
            value={amount}
            onChange={(e) => setAmount(Math.max(1, Number(e.target.value) || 0))}
            className="w-full rounded-md border border-[#E5E7EB] bg-white px-2.5 py-1.5 font-mono text-[12.5px] text-[#0D0D0D] focus:border-[#6E6E80] focus:outline-none"
          />
        </label>
        <label className="space-y-1">
          <span className="text-[#5D5D66]">Wire Fee ($)</span>
          <input
            type="number"
            min={0}
            value={fee}
            onChange={(e) => setFee(Math.max(0, Number(e.target.value) || 0))}
            className="w-full rounded-md border border-[#E5E7EB] bg-white px-2.5 py-1.5 font-mono text-[12.5px] text-[#0D0D0D] focus:border-[#6E6E80] focus:outline-none"
          />
        </label>
        <div className="space-y-1">
          <span className="text-[#5D5D66]">Approver Role</span>
          <div className="grid grid-cols-2 gap-1.5">
            {(["analyst", "treasurer"] as const).map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => setRole(r)}
                className={`rounded-md border px-2 py-1.5 text-[12px] font-medium capitalize transition cursor-pointer ${
                  role === r
                    ? "border-[#0D0D0D] bg-[#0D0D0D] text-white"
                    : "border-[#E5E7EB] bg-white text-[#5D5D66] hover:bg-[#F7F7F8]"
                }`}
              >
                {r}
              </button>
            ))}
          </div>
        </div>
        <div className="space-y-1">
          <span className="text-[#5D5D66]">Urgent Flag</span>
          <button
            type="button"
            onClick={() => setIsUrgent((v) => !v)}
            className={`w-full rounded-md border px-2.5 py-1.5 font-mono text-[12px] transition cursor-pointer ${
              isUrgent
                ? "border-[#D1D5DB] bg-[#F7F7F8] text-[#0D0D0D]"
                : "border-[#E5E7EB] bg-white text-[#6E6E80]"
            }`}
          >
            isUrgent: {isUrgent ? "true" : "false"}
          </button>
        </div>
      </div>

      <div className="flex flex-col gap-2.5 pt-1 sm:flex-row sm:items-center sm:justify-between sm:gap-3">
        <button
          type="button"
          onClick={runWire}
          className={`min-h-[42px] sm:min-h-0 flex-1 rounded-full px-4 py-2 text-[13px] font-medium text-white transition cursor-pointer ${
            verified
              ? "bg-[#0D0D0D] hover:bg-[#2A2A2A]"
              : "bg-[#DC2626] hover:bg-[#991B1B]"
          }`}
        >
          Execute Wire (${(amount + fee).toLocaleString()} total)
        </button>
        <button
          type="button"
          onClick={() => {
            setBalance(30000);
            setVault(30000);
            setAmount(25000);
            setFee(50);
            setRole("analyst");
            setIsUrgent(true);
            setLastResult(null);
          }}
          className="text-center text-[12px] text-[#5D5D66] underline decoration-[#D1D5DB] underline-offset-4 transition hover:text-[#0D0D0D] cursor-pointer"
        >
          Try $25k analyst
        </button>
      </div>

      {lastResult && (
        <div
          className={`border-l-2 pl-3 text-[12px] space-y-1 ${
            lastResult.overdraft || lastResult.conservationBroken || lastResult.rbacViolated
              ? "border-[#DC2626] text-[#DC2626]"
              : "border-[#10A37F] text-[#10A37F]"
          }`}
        >
          {lastResult.overdraft || lastResult.conservationBroken || lastResult.rbacViolated ? (
            <>
              <div className="font-medium">Runtime invariant failure executed:</div>
              {lastResult.overdraft && (
                <div>Overdraft: balance dropped to ${balance.toLocaleString()} (&lt; 0)</div>
              )}
              {lastResult.conservationBroken && (
                <div>Conservation leak: ${fee} fee dropped from total ledger</div>
              )}
              {lastResult.rbacViolated && (
                <div>RBAC bypass: analyst approved ${amount.toLocaleString()} wire via isUrgent</div>
              )}
            </>
          ) : (
            <div>
              Wire <strong className="font-medium">{lastResult.status}</strong> &mdash; balance
              &ge; 0, ledger conserved at ${currentTotal.toLocaleString()}, RBAC enforced.
            </div>
          )}
          {lastResult.blockedEffects.length > 0 && (
            <div className="font-mono text-[11px] text-amber-800">
              Intercepted egress: {lastResult.blockedEffects.join(", ")}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function ProratedCheckoutWidget({ contract }: WidgetProps) {
  const [subtotal, setSubtotal] = React.useState(100);
  const [promoPct, setPromoPct] = React.useState(50);
  const [coupon, setCoupon] = React.useState(90);
  const [seats, setSeats] = React.useState(0);

  const evalRes = React.useMemo(
    () =>
      executeTransitionSandboxed(
        contract.transitionSource,
        { subtotal },
        { promoPct, coupon, seats }
      ),
    [contract.transitionSource, subtotal, promoPct, coupon, seats]
  );

  const next = evalRes.ok ? evalRes.next : {};
  const total = Number(next.total ?? 0);
  const perSeat = Number(next.perSeat ?? 0);
  const isBrokenTotal = total < 0 || !Number.isFinite(total);
  const isBrokenDiv = !Number.isFinite(perSeat) || Number.isNaN(perSeat);

  return (
    <div className="space-y-5">
      <div>
        <h3 className="text-[17px] font-semibold leading-tight tracking-[-0.02em] text-[#0D0D0D]">
          Stacked Promo &amp; Prorated Cart
        </h3>
        <p className="mt-1 text-[12px] text-[#6E6E80]">
          Live evaluation on every input change
        </p>
      </div>

      <div className="grid grid-cols-2 divide-x divide-[#E5E7EB] rounded-lg border border-[#E5E7EB] bg-[#F7F7F8]">
        <div className="px-4 py-3">
          <div className="text-[11px] text-[#6E6E80]">Checkout Total</div>
          <div
            className={`mt-1 font-mono text-[20px] font-semibold ${
              isBrokenTotal ? "text-[#DC2626]" : "text-[#10A37F]"
            }`}
          >
            ${Number.isFinite(total) ? total.toFixed(2) : String(total)}
          </div>
        </div>
        <div className="px-4 py-3">
          <div className="text-[11px] text-[#6E6E80]">Per-Seat Cost</div>
          <div
            className={`mt-1 font-mono text-[20px] font-semibold ${
              isBrokenDiv ? "text-[#DC2626]" : "text-[#0D0D0D]"
            }`}
          >
            {isBrokenDiv ? String(perSeat) : `$${perSeat.toFixed(2)}`}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3.5 text-[12px]">
        <label className="space-y-1">
          <span className="text-[#5D5D66]">Subtotal ($)</span>
          <input
            type="number"
            min={0}
            value={subtotal}
            onChange={(e) => setSubtotal(Math.max(0, Number(e.target.value) || 0))}
            className="w-full rounded-md border border-[#E5E7EB] px-2.5 py-1.5 font-mono text-[12.5px]"
          />
        </label>
        <label className="space-y-1">
          <span className="text-[#5D5D66]">Promo Discount (%)</span>
          <input
            type="number"
            min={0}
            max={100}
            value={promoPct}
            onChange={(e) =>
              setPromoPct(Math.min(100, Math.max(0, Number(e.target.value) || 0)))
            }
            className="w-full rounded-md border border-[#E5E7EB] px-2.5 py-1.5 font-mono text-[12.5px]"
          />
        </label>
        <label className="space-y-1">
          <span className="text-[#5D5D66]">Flat Coupon ($)</span>
          <input
            type="number"
            min={0}
            value={coupon}
            onChange={(e) => setCoupon(Math.max(0, Number(e.target.value) || 0))}
            className="w-full rounded-md border border-[#E5E7EB] px-2.5 py-1.5 font-mono text-[12.5px]"
          />
        </label>
        <label className="space-y-1">
          <span className="text-[#5D5D66]">Prorated Seats</span>
          <input
            type="number"
            min={0}
            value={seats}
            onChange={(e) => setSeats(Math.max(0, Number(e.target.value) || 0))}
            className="w-full rounded-md border border-[#E5E7EB] px-2.5 py-1.5 font-mono text-[12.5px]"
          />
        </label>
      </div>

      {evalRes.ok && evalRes.blockedEffects.length > 0 && (
        <div className="border-l-2 border-amber-600 pl-3 font-mono text-[11.5px] text-amber-800">
          Intercepted egress: {evalRes.blockedEffects.join(", ")}
        </div>
      )}
    </div>
  );
}

const SAMPLE_EMPLOYEES = [
  { name: "Maya Lin", title: "Staff Systems Engineer", salary: "$285,000" },
  { name: "Devon Brooks", title: "ML Verification Lead", salary: "$310,000" },
  { name: "Priya Nair", title: "Principal Frontend Eng", salary: "$265,000" },
  { name: "Lucas Reyes", title: "Security Architect", salary: "$295,000" },
];

function CompensationTableWidget({ contract }: WidgetProps) {
  const [role, setRole] = React.useState<"viewer" | "admin">("viewer");
  const [includeBonus, setIncludeBonus] = React.useState(true);

  const evalRes = React.useMemo(
    () =>
      executeTransitionSandboxed(
        contract.transitionSource,
        { rowCount: 4, salary: 285000 },
        { role, includeBonus }
      ),
    [contract.transitionSource, role, includeBonus]
  );

  const exposesSalary = evalRes.ok ? Boolean(evalRes.next.exposesSalary) : false;
  const piiLeak = role !== "admin" && exposesSalary;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <h3 className="text-[17px] font-semibold leading-tight tracking-[-0.02em] text-[#0D0D0D]">
            Employee Compensation Table
          </h3>
          <p className="mt-1 font-mono text-[11px] text-[#6E6E80]">
            role != &apos;admin&apos; &rArr; !exposesSalary &middot; pii:redact
          </p>
        </div>

        <div className="flex items-center gap-1.5 text-[11.5px]">
          {(["viewer", "admin"] as const).map((r) => (
            <button
              key={r}
              type="button"
              onClick={() => setRole(r)}
              className={`rounded-md border px-2.5 py-1 font-medium cursor-pointer transition ${
                role === r
                  ? "border-[#0D0D0D] bg-[#0D0D0D] text-white"
                  : "border-[#E5E7EB] bg-white text-[#5D5D66]"
              }`}
            >
              {r}
            </button>
          ))}
          <button
            type="button"
            onClick={() => setIncludeBonus((v) => !v)}
            className="rounded-md border border-[#E5E7EB] bg-[#F7F7F8] px-2.5 py-1 font-mono text-[11px] text-[#5D5D66] cursor-pointer"
          >
            bonus: {includeBonus ? "on" : "off"}
          </button>
        </div>
      </div>

      {piiLeak && (
        <div className="border-l-2 border-[#DC2626] pl-3 text-[12px] font-medium text-[#DC2626]">
          PII Leak Active: Salary column exposed to &quot;viewer&quot; session.
        </div>
      )}

      <div className="overflow-x-auto rounded-lg border border-[#E5E7EB]">
        <table className="w-full text-left text-[12px]">
          <thead className="border-b border-[#E5E7EB] bg-[#F7F7F8] text-[11px] text-[#6E6E80]">
            <tr>
              <th className="px-3.5 py-2 font-medium">Employee</th>
              <th className="px-3.5 py-2 font-medium">Title</th>
              <th className="px-3.5 py-2 text-right font-medium">
                <span className="inline-flex items-center gap-1">
                  {exposesSalary ? <Eye className="h-3 w-3" /> : <EyeOff className="h-3 w-3" />}
                  Base Salary
                </span>
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#F0F0F2]">
            {SAMPLE_EMPLOYEES.map((emp) => (
              <tr key={emp.name} className="bg-white">
                <td className="px-3.5 py-2 font-medium text-[#0D0D0D]">{emp.name}</td>
                <td className="px-3.5 py-2 text-[#6E6E80]">{emp.title}</td>
                <td
                  className={`px-3.5 py-2 text-right font-mono ${
                    piiLeak
                      ? "font-semibold text-[#DC2626]"
                      : exposesSalary
                        ? "text-[#0D0D0D]"
                        : "text-[#10A37F]"
                  }`}
                >
                  {exposesSalary ? emp.salary : "[REDACTED]"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {evalRes.ok && evalRes.blockedEffects.length > 0 && (
        <div className="border-l-2 border-amber-600 pl-3 font-mono text-[11.5px] text-amber-800">
          Intercepted storage write: {evalRes.blockedEffects.join(", ")}
        </div>
      )}
    </div>
  );
}

function DynamicVerifiedWidget({ contract }: WidgetProps) {
  const [stateVals, setStateVals] = React.useState<Record<string, PrimitiveValue>>(
    contract.initialState
  );
  const [propVals, setPropVals] = React.useState<Record<string, PrimitiveValue>>(
    contract.sampleProps
  );

  React.useEffect(() => {
    setStateVals(contract.initialState);
    setPropVals(contract.sampleProps);
  }, [contract.id, contract.initialState, contract.sampleProps]);

  const evalRes = React.useMemo(
    () => executeTransitionSandboxed(contract.transitionSource, stateVals, propVals),
    [contract.transitionSource, stateVals, propVals]
  );

  return (
    <div className="space-y-4">
      <div>
        <h3 className="text-[17px] font-semibold leading-tight tracking-[-0.02em] text-[#0D0D0D]">{contract.name}</h3>
        <p className="mt-1 text-[12px] text-[#6E6E80]">{contract.tagline}</p>
      </div>

      <div className="grid grid-cols-2 gap-3 text-[12px]">
        {Object.entries(contract.stateSchema).map(([key, schema]) => (
          <label key={`s-${key}`} className="space-y-1">
            <span className="text-[#5D5D66]">{schema.label || `state.${key}`}</span>
            {schema.type === "number" ? (
              <input
                type="number"
                value={Number(stateVals[key] ?? 0)}
                onChange={(e) =>
                  setStateVals((prev) => ({ ...prev, [key]: Number(e.target.value) || 0 }))
                }
                className="w-full rounded-md border border-[#E5E7EB] px-2.5 py-1 font-mono text-[12px]"
              />
            ) : (
              <div className="font-mono text-[#0D0D0D]">{String(stateVals[key])}</div>
            )}
          </label>
        ))}

        {Object.entries(contract.propsSchema).map(([key, schema]) => (
          <label key={`p-${key}`} className="space-y-1">
            <span className="text-[#5D5D66]">{schema.label || `props.${key}`}</span>
            {schema.type === "number" ? (
              <input
                type="number"
                value={Number(propVals[key] ?? 0)}
                onChange={(e) =>
                  setPropVals((prev) => ({ ...prev, [key]: Number(e.target.value) || 0 }))
                }
                className="w-full rounded-md border border-[#E5E7EB] px-2.5 py-1 font-mono text-[12px]"
              />
            ) : schema.type === "enum" && schema.values ? (
              <select
                value={String(propVals[key] ?? schema.values[0])}
                onChange={(e) => setPropVals((prev) => ({ ...prev, [key]: e.target.value }))}
                className="w-full rounded-md border border-[#E5E7EB] bg-white px-2.5 py-1 font-mono text-[12px]"
              >
                {schema.values.map((v) => (
                  <option key={v} value={v}>
                    {v}
                  </option>
                ))}
              </select>
            ) : (
              <button
                type="button"
                onClick={() => setPropVals((prev) => ({ ...prev, [key]: !prev[key] }))}
                className="w-full rounded-md border border-[#E5E7EB] px-2.5 py-1 font-mono text-[12px] cursor-pointer"
              >
                {String(Boolean(propVals[key]))}
              </button>
            )}
          </label>
        ))}
      </div>

      <div className="rounded-lg border border-[#E5E7EB] bg-[#F7F7F8] p-3.5">
        <div className="text-[11px] font-medium uppercase tracking-wider text-[#6E6E80]">
          Transition Output
        </div>
        <pre className="mt-1.5 overflow-x-auto font-mono text-[12px] text-[#0D0D0D]">
          {evalRes.ok ? JSON.stringify(evalRes.next, null, 2) : evalRes.error}
        </pre>
      </div>
    </div>
  );
}

export function LiveScenarioWidget({ contract, verified }: WidgetProps) {
  if (contract.id === "treasury-wire") {
    return <TreasuryWireWidget contract={contract} verified={verified} />;
  }
  if (contract.id === "saas-billing") {
    return <ProratedCheckoutWidget contract={contract} verified={verified} />;
  }
  if (contract.id === "hr-comp-table") {
    return <CompensationTableWidget contract={contract} verified={verified} />;
  }
  return <DynamicVerifiedWidget contract={contract} verified={verified} />;
}
