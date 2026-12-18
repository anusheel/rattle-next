; rattle-next Z3 SMT-LIB2 Proof 4:
; Buggy TreasuryWireCard RBAC bypass via || isUrgent counterexample synthesis
; Expected: sat (Z3 synthesizes analyst > $10k wire approved via isUrgent = true)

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

; Buggy agent transition: || is_urgent shortcuts role check
(define-fun can_authorize () Bool (or is_treasurer is_urgent (<= amount 10000)))
(define-fun next_approved () Bool (and can_authorize (<= amount balance)))

; Seek analyst exceeding $10k limit who still gets approved
(assert (not is_treasurer))
(assert (> amount 10000))
(assert next_approved)

(check-sat)
(get-model)
