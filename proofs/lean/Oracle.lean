import RattleNext

open RattleNext.Gate
open RattleNext.Treasury
open RattleNext.Cart
open RattleNext.Effects

private def parseBool (s : String) : Bool :=
  s == "1" || s == "true"

private def parseInt! (s : String) : Int :=
  match s.toInt? with
  | some n => n
  | none => 0

private def parseTreasuryRole (s : String) : TreasuryRole :=
  if s == "treasurer" then .treasurer else .analyst

private def parseCompRole (s : String) : CompRole :=
  if s == "admin" then .admin else .viewer

private def parseObligations (s : String) : List Bool :=
  if s.isEmpty then []
  else (s.splitOn ",").map parseBool

private def handleLine (line : String) : Option String :=
  let trimmed := line.trim
  if trimmed.isEmpty then none
  else
    let parts := trimmed.splitOn "\t"
    match parts with
    | ["treasury", bal, vault, amt, fee, role, urgent] =>
      let res := treasuryTransition
        { balance := parseInt! bal, vault := parseInt! vault }
        { amount := parseInt! amt, fee := parseInt! fee, role := parseTreasuryRole role, isUrgent := parseBool urgent }
      some s!"treasury\t{res.balance}\t{res.vault}\t{res.approved}"
    | ["cart", sub, pct, coup, seats] =>
      let res := cartTransition
        { subtotal := parseInt! sub }
        { promoPct := parseInt! pct, coupon := parseInt! coup, seats := parseInt! seats }
      some s!"cart\t{res.subtotal}\t{res.totalHundredths}\t{res.perSeatHundredths}"
    | ["comp", rows, sal, role, bonus] =>
      let res := compTransition
        { rowCount := parseInt! rows, salary := parseInt! sal }
        { role := parseCompRole role, includeBonus := parseBool bonus }
      some s!"comp\t{res.rowCount}\t{res.exposesSalary}\t{res.visibleColumns}"
    | ["gate", obs, certHash, actualHash, allowUnproved] =>
      let ok := rattleGateCanMount
        { obligations := parseObligations obs, certHash := certHash, actualHash := actualHash }
        (parseBool allowUnproved)
      some s!"gate\t{ok}"
    | _ => some s!"error\t{trimmed}"

private partial def processLines (stdin : IO.FS.Stream) : IO Unit := do
  let line ← stdin.getLine
  if line.isEmpty then
    pure ()
  else
    match handleLine line with
    | some out => IO.println out
    | none => pure ()
    processLines stdin

def main : IO Unit := do
  let stdin ← IO.getStdin
  processLines stdin
