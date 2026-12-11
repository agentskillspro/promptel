"""The `promptel` command: run the bundled CLI on Node.js."""

import os
import shutil
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
BUNDLE = os.path.join(HERE, "_dist", "lib", "promptel.mjs")


def node_executable():
    """PROMPTEL_NODE, else the Node.js from nodejs-wheel-binaries, else `node` on PATH."""
    explicit = os.environ.get("PROMPTEL_NODE")
    if explicit:
        return explicit
    try:
        import nodejs_wheel  # noqa: F401 (nodejs-wheel-binaries)

        root = os.path.dirname(nodejs_wheel.__file__)
        candidate = os.path.join(root, "node.exe") if os.name == "nt" else os.path.join(root, "bin", "node")
        if os.path.isfile(candidate):
            return candidate
    except ImportError:
        pass
    found = shutil.which("node")
    if found:
        return found
    sys.stderr.write(
        "promptel: no Node.js runtime found. Reinstall with `pip install --force-reinstall promptel` "
        "(it depends on nodejs-wheel-binaries), or install Node.js 22.15+, or set PROMPTEL_NODE.\n"
    )
    sys.exit(2)


def main():
    if not os.path.isfile(BUNDLE):
        sys.stderr.write("promptel: the bundled CLI is missing from this install (%s)\n" % BUNDLE)
        sys.exit(2)
    argv = [node_executable(), BUNDLE, *sys.argv[1:]]
    if os.name == "nt":
        # Windows has no exec(); forward the exit code.
        try:
            sys.exit(subprocess.call(argv))
        except KeyboardInterrupt:
            sys.exit(130)
    # Replace this process, so stdin/stdout (the MCP server), signals and exit
    # codes behave exactly as with the native CLI.
    os.execv(argv[0], argv)


if __name__ == "__main__":
    main()
