"""Compare worker counts on the same scenario, with independent verification."""
import argparse
import json
from pathlib import Path
import platform
import subprocess
import tempfile
import time

ROOT = Path(__file__).resolve().parents[1]
parser = argparse.ArgumentParser()
parser.add_argument("cli", type=Path)
parser.add_argument("--output", type=Path, default=ROOT / "tmp/search-benchmark.json")
parser.add_argument("--budget", type=float, default=4)
parser.add_argument("--repetitions", type=int, default=2)
args = parser.parse_args()
cli = str(args.cli.resolve())
source = ROOT / "AI_EXAMPLES/01-create-scenario.json"
scenario = json.loads(source.read_text())
detected = json.loads(subprocess.check_output(
    ["node", "--input-type=module", "-e",
     'import { hostSearchWorkers } from "./playground/search-resources.mjs"; process.stdout.write(JSON.stringify(hostSearchWorkers()));'],
    cwd=ROOT, text=True))
worker_counts = sorted({count for count in (1, 2, 4, detected["workers"]) if count <= detected["workers"]})
rows = []
with tempfile.TemporaryDirectory() as directory:
    result_path = Path(directory) / "result.json"
    for repetition in range(1, args.repetitions + 1):
        for workers in worker_counts:
            scenario["search"].update(workers=workers, deterministic=workers == 1, maxTimeSeconds=args.budget)
            data = json.dumps(scenario)
            started = time.monotonic()
            result = json.loads(subprocess.run([cli, "solve", "-"], input=data, text=True,
                                               capture_output=True, check=True).stdout)
            wall = time.monotonic() - started
            verified = False
            if result["status"] in ("FEASIBLE", "OPTIMAL"):
                result_path.write_text(json.dumps(result))
                verified = json.loads(subprocess.run([cli, "verify", "-", str(result_path)], input=data, text=True,
                                                      capture_output=True, check=True).stdout)["status"] == "VERIFIED"
                if not verified:
                    raise RuntimeError("Solver produced a calendar that failed independent verification.")
            phases = result["phases"]
            rows.append({
                "repetition": repetition, "workers": workers, "status": result["status"],
                "wallSeconds": round(wall, 4), "verified": verified,
                "phasesOptimal": sum(phase["status"] == "OPTIMAL" for phase in phases), "phases": phases,
                "fairnessMetrics": {policy["policyId"]: policy["metrics"] for policy in result.get("fairness", [])},
                "substitutions": result.get("quality", {}).get("fallback", {}).get("totalSubstitutions"),
                "search": result["metadata"]["search"],
            })
            print(f"{workers} workers · {result['status']} · {wall:.3f}s · {rows[-1]['phasesOptimal']}/{len(phases)} phases", flush=True)
report = {"scenario": str(source.relative_to(ROOT)), "platform": platform.platform(),
          "engineVersion": result["metadata"]["engineVersion"], "backendVersion": result["metadata"]["backendVersion"],
          "hostSearch": detected, "budgetSeconds": args.budget, "runs": rows}
args.output.parent.mkdir(parents=True, exist_ok=True)
args.output.write_text(json.dumps(report, indent=2) + "\n")
