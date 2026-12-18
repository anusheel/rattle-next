namespace RattleNext.Gate

/-- Proof certificate checked by `<RattleGate>` before mounting a component. -/
structure ProofCertificate where
  obligations : List Bool
  certHash : String
  actualHash : String
  deriving Repr, DecidableEq

/-- True iff every proof obligation in the certificate was verified Q.E.D. -/
def allObligationsProved (obligations : List Bool) : Bool :=
  obligations.all id

/-- A certificate is verified iff all obligations passed and the SHA-256 digest matches. -/
def certVerified (cert : ProofCertificate) : Bool :=
  allObligationsProved cert.obligations && (cert.actualHash == cert.certHash)

/-- Runtime `<RattleGate>` mount policy: fail-closed unless `allowUnproved = true`. -/
def rattleGateCanMount (cert : ProofCertificate) (allowUnproved : Bool) : Bool :=
  if allowUnproved then true else certVerified cert

/-- When `allowUnproved = false`, any unverified certificate is unconditionally blocked. -/
theorem rattleGate_fail_closed (cert : ProofCertificate)
    (hUnverified : certVerified cert = false) :
    rattleGateCanMount cert false = false := by
  simp [rattleGateCanMount, hUnverified]

/-- When `allowUnproved = false`, mounting implies every obligation is proved and the SHA-256 hash matches. -/
theorem rattleGate_sound_mount (cert : ProofCertificate)
    (hMount : rattleGateCanMount cert false = true) :
    (∀ ok ∈ cert.obligations, ok = true) ∧ cert.actualHash = cert.certHash := by
  simp [rattleGateCanMount, certVerified, allObligationsProved] at hMount
  refine ⟨fun ok hMem => ?_, hMount.2⟩
  cases ok
  · exact absurd hMem hMount.1
  · rfl

/-- Any source mutation that alters the SHA-256 digest unconditionally blocks `<RattleGate>`. -/
theorem certificate_tamper_rejected (cert : ProofCertificate)
    (hTampered : cert.actualHash ≠ cert.certHash) :
    rattleGateCanMount cert false = false := by
  have hBeq : (cert.actualHash == cert.certHash) = false := beq_false_of_ne hTampered
  simp [rattleGateCanMount, certVerified, hBeq]

/-- Core integer Fourier-Motzkin elimination soundness: if lower bound exceeds upper bound, system is UNSAT. -/
theorem fm_contradiction_unsat (lb ub : Int) (hContradiction : lb > ub) :
    ¬ ∃ x : Int, lb ≤ x ∧ x ≤ ub := by
  intro ⟨x, hLo, hHi⟩
  omega

/-- Exact rational Fourier-Motzkin soundness: if `ln/ld > un/ud` (with positive denominators), no rational `xn/xd` satisfies both bounds. -/
theorem fm_rational_contradiction_unsat (ln ld un ud : Int)
    (hLd : ld > 0) (hUd : ud > 0) (hGt : ln * ud > un * ld) :
    ¬ ∃ xn xd : Int, xd > 0 ∧ ln * xd ≤ xn * ld ∧ xn * ud ≤ un * xd := by
  intro ⟨xn, xd, hXd, hLo, hHi⟩
  have h1 : (ln * xd) * ud ≤ (xn * ld) * ud := Int.mul_le_mul_of_nonneg_right hLo (by omega)
  have h2 : (xn * ud) * ld ≤ (un * xd) * ld := Int.mul_le_mul_of_nonneg_right hHi (by omega)
  have hEq1 : (xn * ld) * ud = (xn * ud) * ld := by
    rw [Int.mul_assoc, Int.mul_comm ld ud, ← Int.mul_assoc]
  have hChain : (ln * xd) * ud ≤ (un * xd) * ld := Int.le_trans h1 (hEq1 ▸ h2)
  have hEqL : (ln * xd) * ud = (ln * ud) * xd := by
    rw [Int.mul_assoc, Int.mul_comm xd ud, ← Int.mul_assoc]
  have hEqR : (un * xd) * ld = (un * ld) * xd := by
    rw [Int.mul_assoc, Int.mul_comm xd ld, ← Int.mul_assoc]
  rw [hEqL, hEqR] at hChain
  have hDiff : 0 ≤ (un * ld - ln * ud) * xd := by
    rw [Int.sub_mul]
    omega
  have hNeg : (un * ld - ln * ud) * xd < 0 := Int.mul_neg_of_neg_of_pos (by omega) hXd
  omega

end RattleNext.Gate
