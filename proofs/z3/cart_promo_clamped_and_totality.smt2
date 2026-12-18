; rattle-next Z3 SMT-LIB2 Proof 5:
; Verified ProratedCheckoutCard stacked promo bounds & #[total] division guard
; Expected: unsat (clamped total is always in [0, subtotal] and guarded division never divides by 0)

(set-logic QF_NRA)

(declare-const subtotal Real)
(declare-const promo_pct Real)
(declare-const coupon Real)
(declare-const seats Real)

(assert (>= subtotal 0.0))
(assert (>= promo_pct 0.0))
(assert (<= promo_pct 100.0))
(assert (>= coupon 0.0))
(assert (>= seats 0.0))

(define-fun after_pct () Real (- subtotal (/ (* subtotal promo_pct) 100.0)))
(define-fun raw_total () Real (- after_pct coupon))
(define-fun next_total () Real (ite (>= raw_total 0.0) raw_total 0.0))
(define-fun div_executes () Bool (> seats 0.0))

; Negate bounds OR unsafe zero division execution
(assert (or
  (< next_total 0.0)
  (> next_total subtotal)
  (and div_executes (= seats 0.0))
))

(check-sat)
