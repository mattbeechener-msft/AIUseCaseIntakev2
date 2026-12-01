"""Push the generated intake agent (agent/intake-agent) to Copilot Studio and publish it.

`pac copilot push` needs a synced workspace (.mcs folder), which the repo does not keep. This script clones the live
agent into a temporary folder, overlays the generated skills and instructions (server-owned files such as tool
connection references are left as they are), pushes, publishes and removes the temporary clone.

Usage: python scripts/build_agent.py && python scripts/push_agent.py [--bot <id>] [--environment <url>] [--no-publish]
"""

import argparse
import os
import shutil
import subprocess
import tempfile

import build_agent as A


def run(*args, cwd=None):
    result = subprocess.run(["pac", *args], cwd=cwd, capture_output=True, text=True)
    print(result.stdout.strip().splitlines()[-1] if result.stdout.strip() else result.stderr.strip())
    if result.returncode or "Error:" in result.stdout:
        raise RuntimeError(f"pac {' '.join(args)} failed:\n{result.stdout}\n{result.stderr}")


def overlay(clone):
    source = os.path.join(A.AGENT, "behaviors")
    for stem in sorted(os.listdir(source)):
        with open(os.path.join(source, stem, "SKILL.md"), encoding="utf-8") as f:
            skill = f.read().rstrip("\n")
        with open(os.path.join(source, stem, "skill.mcs.yml"), encoding="utf-8") as f:
            meta = "\n".join(line for line in f.read().splitlines() if not line.startswith("kind:"))
        body = "\n".join(("  " + line) if line.strip() else "" for line in skill.splitlines())
        with open(os.path.join(clone, "behaviors", stem + ".mcs.yml"), "w", encoding="utf-8", newline="\n") as f:
            f.write("kind: InlineAgentSkill\ncontent: |\n" + body + "\n" + meta.rstrip("\n") + "\n")
    original = A.AGENT
    try:
        A.AGENT = clone
        A.settings()
    finally:
        A.AGENT = original


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--bot", required=True, help="Copilot Studio agent (bot) ID in the target environment")
    parser.add_argument("--environment", help="Dataverse URL or environment ID; defaults to the active pac auth profile's environment.")
    parser.add_argument("--no-publish", action="store_true")
    args = parser.parse_args()
    target = ["--environment", args.environment] if args.environment else []
    root = tempfile.mkdtemp(prefix="aucs-agent-")
    try:
        run("copilot", "clone", "--bot", args.bot, "--output-dir", root, *target)
        clone = os.path.join(root, next(name for name in os.listdir(root) if os.path.isdir(os.path.join(root, name))))
        overlay(clone)
        run("copilot", "push", cwd=clone)
        if not args.no_publish:
            run("copilot", "publish", "--bot", args.bot, *target)
    finally:
        shutil.rmtree(root, ignore_errors=True)


if __name__ == "__main__":
    main()
