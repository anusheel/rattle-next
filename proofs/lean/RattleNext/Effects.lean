namespace RattleNext.Effects

inductive EffectCap where
  | stateRead
  | stateWrite
  | uiRender
  | netNone
  | netFetch
  | storageWrite
  | domCookie
  | evalUnsafe
  | piiRedact
  | piiExpose
  deriving Repr, DecidableEq

/-- Static AST capability check: every detected effect must be declared, and `net:none` forbids `net:fetch`. -/
def effectCheckPasses (declared detected : List EffectCap) : Bool :=
  detected.all (fun e => declared.contains e) &&
  (!(declared.contains .netNone && detected.contains .netFetch))

inductive CompRole where
  | admin
  | viewer
  deriving Repr, DecidableEq

structure CompState where
  rowCount : Int
  salary : Int
  deriving Repr, DecidableEq

structure CompProps where
  role : CompRole
  includeBonus : Bool
  deriving Repr, DecidableEq

structure CompNext where
  rowCount : Int
  exposesSalary : Bool
  visibleColumns : Int
  deriving Repr, DecidableEq

/-- Verified CompensationTable transition matching `src/lib/rattle/scenarios.ts`. -/
def compTransition (s : CompState) (p : CompProps) : CompNext :=
  let canViewSalary := p.role == .admin
  { rowCount := s.rowCount
    exposesSalary := canViewSalary
    visibleColumns := if canViewSalary then 4 else 3 }

/-- Zod-valid buggy agent table: `|| includeBonus` exposes salary PII to viewer sessions. -/
def buggyCompTransition (s : CompState) (p : CompProps) : CompNext :=
  let canViewSalary := (p.role == .admin) || p.includeBonus
  { rowCount := s.rowCount
    exposesSalary := canViewSalary
    visibleColumns := if canViewSalary then 4 else 3 }

/-- Soundness of the effect lattice: passing verification implies every detected AST effect is declared. -/
theorem effects_subset_sound (declared detected : List EffectCap)
    (hPass : effectCheckPasses declared detected = true) :
    ∀ e ∈ detected, e ∈ declared := by
  intro e hMem
  simp only [effectCheckPasses, Bool.and_eq_true, List.all_eq_true] at hPass
  exact List.contains_iff_mem.mp (hPass.1 e hMem)

/-- Declaring `net:none` unconditionally rejects any component containing a `net:fetch` AST call. -/
theorem net_none_blocks_fetch (declared detected : List EffectCap)
    (hNetNone : EffectCap.netNone ∈ declared)
    (hNetFetch : EffectCap.netFetch ∈ detected) :
    effectCheckPasses declared detected = false := by
  simp [effectCheckPasses, hNetNone, hNetFetch]

/-- Verified CompensationTable never exposes salary PII to non-admin roles, regardless of `includeBonus`. -/
theorem pii_viewer_never_exposes_salary (s : CompState) (p : CompProps)
    (hNonAdmin : p.role ≠ .admin) :
    (compTransition s p).exposesSalary = false := by
  unfold compTransition
  have hNe : (p.role == .admin) = false := beq_false_of_ne hNonAdmin
  simp [hNe]

/-- Concrete existential witness proving the Zod-valid buggy table leaks salary PII when `role = viewer` and `includeBonus = true`. -/
theorem pii_buggy_leaks_salary :
    ∃ s p, p.role ≠ .admin ∧ (buggyCompTransition s p).exposesSalary = true := by
  refine ⟨{ rowCount := 4, salary := 285000 }, { role := .viewer, includeBonus := true }, ?_⟩
  decide

end RattleNext.Effects
