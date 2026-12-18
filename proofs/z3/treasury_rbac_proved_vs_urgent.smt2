; rattle-next Z3 SMT-LIB2 Proof 3:
; Verified TreasuryWireCard analyst $10k RBAC cap enforcement regardless of isUrgent
; Expected: unsat (no analyst can approve amount > 10000 even when isUrgent = true)

(set-logic QF_LIA)

(declare-const balance Int)
(declare-const vault Int)
(declare-const amount Int)
(declare-const fee Int)
(declare-const is_treasurer Bool)
(declare-const is_urgent Bool)

(assert (>= balance 0))
(assert (>= vault 0))
(assert (> amount 0))
(assert (>= fee 0))

; Verified transition
(define-fun can_authorize () Bool (or is_treasurer (<= amount 10000)))
(define-fun total_debit () Int (+ amount fee))
(define-fun next_approved () Bool (and can_authorize (<= total_debit balance)))

; Negate RBAC invariant: analyst (not is_treasurer) with amount > 10000 gets approved
(assert (not is_treasurer))
(assert (> amount 10000))
(assert next_approved)

(check-sat)
