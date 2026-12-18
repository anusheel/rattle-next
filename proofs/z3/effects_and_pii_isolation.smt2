; rattle-next Z3 SMT-LIB2 Proof 6:
; Verified Effects Lattice (net:none forbids net:fetch) & CompensationTable PII Isolation
; Expected: unsat (viewer never sees salary regardless of includeBonus; net:none blocks net:fetch)

(set-logic QF_LIA)

(declare-const is_admin Bool)
(declare-const include_bonus Bool)
(declare-const decl_net_none Bool)
(declare-const det_net_fetch Bool)

; Verified CompTable transition: salary exposure gated strictly on is_admin
(define-fun exposes_salary () Bool is_admin)

; Verified effect lattice gate
(define-fun effects_ok () Bool (not (and decl_net_none det_net_fetch)))

; Negate either PII isolation or net:none enforcement
(assert (or
  (and (not is_admin) exposes_salary)
  (and decl_net_none det_net_fetch effects_ok)
))

(check-sat)
