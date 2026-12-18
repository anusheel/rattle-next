; rattle-next Z3 SMT-LIB2 Proof 1:
; Verified TreasuryWireCard non-negative balance & double-entry ledger conservation
; Expected: unsat (no counterexample exists across all valid integers)

(set-logic QF_LIA)

(declare-const balance Int)
(declare-const vault Int)
(declare-const amount Int)
(declare-const fee Int)
(declare-const is_treasurer Bool)
(declare-const is_urgent Bool)

; Preconditions (requires)
(assert (>= balance 0))
(assert (>= vault 0))
(assert (> amount 0))
(assert (>= fee 0))

; Verified transition
(define-fun can_authorize () Bool (or is_treasurer (<= amount 10000)))
(define-fun total_debit () Int (+ amount fee))
(define-fun settles () Bool (and can_authorize (<= total_debit balance)))
(define-fun next_balance () Int (ite settles (- balance total_debit) balance))
(define-fun next_vault () Int (ite settles (+ vault total_debit) vault))

; Negate conjunction of safety invariants (ensures)
(assert (or
  (< next_balance 0)
  (not (= (+ next_balance next_vault) (+ balance vault)))
))

(check-sat)
