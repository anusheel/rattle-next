namespace RattleNext.Treasury

inductive TreasuryRole where
  | analyst
  | treasurer
  deriving Repr, DecidableEq

structure TreasuryState where
  balance : Int
  vault : Int
  deriving Repr, DecidableEq

structure TreasuryProps where
  amount : Int
  fee : Int
  role : TreasuryRole
  isUrgent : Bool
  deriving Repr, DecidableEq

structure TreasuryNext where
  balance : Int
  vault : Int
  approved : Bool
  deriving Repr, DecidableEq

/-- Verified TreasuryWireCard transition matching `src/lib/rattle/scenarios.ts`. -/
def treasuryTransition (s : TreasuryState) (p : TreasuryProps) : TreasuryNext :=
  let canAuthorize := (p.role == .treasurer) || decide (p.amount ≤ 10000)
  let totalDebit := p.amount + p.fee
  if canAuthorize && decide (totalDebit ≤ s.balance) then
    { balance := s.balance - totalDebit
      vault := s.vault + totalDebit
      approved := true }
  else
    { balance := s.balance
      vault := s.vault
      approved := false }

/-- Zod-valid buggy agent transition: `|| isUrgent` RBAC bypass + omits `+ fee` from guard & vault. -/
def buggyTreasuryTransition (s : TreasuryState) (p : TreasuryProps) : TreasuryNext :=
  let canAuthorize := (p.role == .treasurer) || p.isUrgent || decide (p.amount ≤ 10000)
  if canAuthorize && decide (p.amount ≤ s.balance) then
    { balance := s.balance - p.amount - p.fee
      vault := s.vault + p.amount
      approved := true }
  else
    { balance := s.balance
      vault := s.vault
      approved := false }

/-- Verified TreasuryWireCard never overdrafts the operating balance. -/
theorem treasury_nonnegative_balance (s : TreasuryState) (p : TreasuryProps)
    (hBal : s.balance ≥ 0) (_hVault : s.vault ≥ 0) (_hAmt : p.amount > 0) (_hFee : p.fee ≥ 0) :
    (treasuryTransition s p).balance ≥ 0 := by
  unfold treasuryTransition
  dsimp only
  split
  · rename_i hCond
    dsimp only
    simp only [Bool.and_eq_true, decide_eq_true_eq] at hCond
    omega
  · exact hBal

/-- Double-entry ledger conservation holds identically across every branch and input. -/
theorem treasury_ledger_conservation (s : TreasuryState) (p : TreasuryProps) :
    (treasuryTransition s p).balance + (treasuryTransition s p).vault = s.balance + s.vault := by
  unfold treasuryTransition
  dsimp only
  split <;> dsimp only <;> omega

/-- An analyst can never approve a wire exceeding $10,000, even when `isUrgent = true`. -/
theorem treasury_analyst_cap_enforced (s : TreasuryState) (p : TreasuryProps)
    (hRole : p.role = .analyst) (hOverCap : p.amount > 10000) :
    (treasuryTransition s p).approved = false := by
  unfold treasuryTransition
  have hNotLe : decide (p.amount ≤ 10000) = false := decide_eq_false (by omega)
  simp [hRole, hNotLe]

/-- An authorized treasurer with sufficient funds for `amount + fee` settles cleanly. -/
theorem treasury_treasurer_authorized (s : TreasuryState) (p : TreasuryProps)
    (hRole : p.role = .treasurer) (_hAmt : p.amount > 0) (_hFee : p.fee ≥ 0)
    (hFunds : p.amount + p.fee ≤ s.balance) :
    (treasuryTransition s p).approved = true ∧
    (treasuryTransition s p).balance = s.balance - (p.amount + p.fee) := by
  unfold treasuryTransition
  have hLe : decide (p.amount + p.fee ≤ s.balance) = true := decide_eq_true hFunds
  simp [hRole, hLe]

/-- Concrete existential witness proving the Zod-valid buggy agent transition overdrafts to -$250. -/
theorem treasury_buggy_admits_overdraft :
    ∃ s p,
      s.balance ≥ 0 ∧ s.vault ≥ 0 ∧ p.amount > 0 ∧ p.fee ≥ 0 ∧
      (buggyTreasuryTransition s p).balance < 0 := by
  refine ⟨{ balance := 10000, vault := 50000 },
          { amount := 10000, fee := 250, role := .analyst, isUrgent := true }, ?_⟩
  decide

end RattleNext.Treasury
