; rattle-next Z3 SMT-LIB2 Proof 2:
; Buggy Zod-valid TreasuryWireCard overdraft & conservation counterexample synthesis
; Expected: sat (Z3 synthesizes concrete violating state/props)

(set-logic QF_LIA)

(declare-const balance Int)
(declare-const vault Int)
(declare-const amount Int)
(declare-const fee Int)
(declare-const is_treasurer Bool)
(declare-const is_urgent Bool)

; Preconditions (pass Zod schema 100%)
(assert (>= balance 0))
(assert (>= vault 0))
(assert (> amount 0))
(assert (>= fee 0))

; Buggy agent transition: omits + fee from guard and vault credit
(define-fun can_authorize () Bool (or is_treasurer is_urgent (<= amount 10000)))
(define-fun settles () Bool (and can_authorize (<= amount balance)))
(define-fun next_balance () Int (ite settles (- (- balance amount) fee) balance))
(define-fun next_vault () Int (ite settles (+ vault amount) vault))

; Seek concrete overdraft AND conservation leak
(assert (< next_balance 0))
(assert (not (= (+ next_balance next_vault) (+ balance vault))))

(check-sat)
(get-model)
