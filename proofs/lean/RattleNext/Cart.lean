namespace RattleNext.Cart

structure CartState where
  subtotal : Int
  deriving Repr, DecidableEq

structure CartProps where
  promoPct : Int
  coupon : Int
  seats : Int
  deriving Repr, DecidableEq

structure CartNext where
  subtotal : Int
  totalHundredths : Int
  perSeatHundredths : Int
  deriving Repr, DecidableEq

/-- Total division operator mirroring `#[total]` guard `seats > 0 ? total / seats : 0`. -/
def safeDiv (num den : Int) : Option Int :=
  if den > 0 then some (num / den) else none

/-- Verified ProratedCheckoutCard transition in exact integer hundredths (`total * 100`). -/
def cartTransition (s : CartState) (p : CartProps) : CartNext :=
  let rawHundredths := s.subtotal * (100 - p.promoPct) - p.coupon * 100
  let totalHundredths := if rawHundredths ≥ 0 then rawHundredths else 0
  let perSeatHundredths :=
    match safeDiv totalHundredths p.seats with
    | some q => q
    | none => 0
  { subtotal := s.subtotal
    totalHundredths := totalHundredths
    perSeatHundredths := perSeatHundredths }

/-- Zod-valid buggy agent cart: omits clamping at 0, allowing negative totals on stacked discounts. -/
def buggyCartTransition (s : CartState) (p : CartProps) : CartNext :=
  let totalHundredths := s.subtotal * (100 - p.promoPct) - p.coupon * 100
  { subtotal := s.subtotal
    totalHundredths := totalHundredths
    perSeatHundredths := 0 }

/-- Clamped stacked discounts never produce a negative checkout total. -/
theorem cart_total_nonnegative (s : CartState) (p : CartProps)
    (_hSub : s.subtotal ≥ 0) (_hPctLo : 0 ≤ p.promoPct) (_hPctHi : p.promoPct ≤ 100)
    (_hCoup : p.coupon ≥ 0) :
    (cartTransition s p).totalHundredths ≥ 0 := by
  unfold cartTransition
  dsimp only
  split <;> omega

/-- Checkout total can never exceed the original cart subtotal for any valid discount & coupon. -/
theorem cart_total_bounded_by_subtotal (s : CartState) (p : CartProps)
    (hSub : s.subtotal ≥ 0) (hPctLo : 0 ≤ p.promoPct) (_hPctHi : p.promoPct ≤ 100)
    (hCoup : p.coupon ≥ 0) :
    (cartTransition s p).totalHundredths ≤ s.subtotal * 100 := by
  unfold cartTransition
  dsimp only
  have hProd : 0 ≤ s.subtotal * p.promoPct := Int.mul_nonneg hSub hPctLo
  have hDist : s.subtotal * (100 - p.promoPct) = s.subtotal * 100 - s.subtotal * p.promoPct := by
    rw [Int.mul_sub]
  split <;> omega

/-- Under `#[total]` precondition `seats > 0`, per-seat division always succeeds without panicking. -/
theorem cart_per_seat_total_safe (s : CartState) (p : CartProps) (hSeats : p.seats > 0) :
    ∃ q, safeDiv (cartTransition s p).totalHundredths p.seats = some q := by
  refine ⟨(cartTransition s p).totalHundredths / p.seats, ?_⟩
  simp [safeDiv, hSeats]

/-- Concrete existential witness proving the Zod-valid buggy cart outputs -$40 (`-4000` hundredths). -/
theorem cart_buggy_negative_total :
    ∃ s p,
      s.subtotal ≥ 0 ∧ 0 ≤ p.promoPct ∧ p.promoPct ≤ 100 ∧ p.coupon ≥ 0 ∧
      (buggyCartTransition s p).totalHundredths < 0 := by
  refine ⟨{ subtotal := 240 }, { promoPct := 50, coupon := 160, seats := 4 }, ?_⟩
  decide

end RattleNext.Cart
