import { verifyContract } from "../src/lib/rattle/prover";
import { RATTLE_SCENARIOS } from "../src/lib/rattle/scenarios";
import { runNormalUiSdkZodCheck } from "../src/lib/rattle/zod-check";

function main(): void {
  const args = process.argv.slice(2);
  const injectBug = args.includes("--bug") || args.includes("--buggy");
  const filterId = args.find((a) => !a.startsWith("-"));

  const targets = filterId
    ? RATTLE_SCENARIOS.filter((s) => s.id === filterId)
    : RATTLE_SCENARIOS;

  if (targets.length === 0) {
    console.error(`rattle-check: unknown scenario "${filterId}"`);
    process.exit(2);
  }

  let allPassed = true;
  console.log(
    `\nrattle-next CLI verifier (${injectBug ? "MODE: AGENT BUG INJECTED" : "MODE: VERIFIED CONTRACTS"})\n`
  );

  for (const scenario of targets) {
    const contract = injectBug
      ? {
          ...scenario.verified,
          transitionSource: scenario.buggyTransitionSource,
          renderSource: scenario.buggyRenderSource,
        }
      : scenario.verified;

    const zodReport = runNormalUiSdkZodCheck(
      contract,
      scenario.demoCounterexamplePayload.state,
      scenario.demoCounterexamplePayload.props
    );
    const cert = verifyContract(contract);
    const statusLabel = cert.verified ? "Q.E.D. (PROVED)" : "REFUTED (BLOCKED)";

    console.log(`Component: ${contract.name} [${scenario.id}]`);
    console.log(
      `  Normal UI SDK (Zod): ${zodReport.passed ? "PASS" : "FAIL"}`
    );
    console.log(
      `  Rattle-Next Prover : ${statusLabel} in ${cert.solverTimeMs}ms (${cert.totalPathsAnalyzed} paths, sha256:${cert.sha256.slice(0, 12)})`
    );

    for (const ob of cert.obligations) {
      const icon = ob.status === "PROVED" ? "[OK]  " : "[FAIL]";
      console.log(`    ${icon} (${ob.kind}) ${ob.clause} [${ob.durationMs}ms]`);
      if (ob.counterexample) {
        console.log(
          `           Counterexample -> state=${JSON.stringify(ob.counterexample.state)} props=${JSON.stringify(ob.counterexample.props)}`
        );
        if (ob.counterexample.actualNext) {
          console.log(
            `           Actual Output  -> ${JSON.stringify(ob.counterexample.actualNext)}`
          );
        }
        console.log(`           Reason         -> ${ob.counterexample.reason}`);
      }
    }
    console.log("");

    if (!cert.verified) {
      allPassed = false;
    }
  }

  if (!allPassed) {
    console.error("rattle-check: FAILED (one or more proof obligations refuted).");
    process.exit(1);
  }
  console.log("rattle-check: ALL COMPONENTS Q.E.D. VERIFIED.");
  process.exit(0);
}

main();
