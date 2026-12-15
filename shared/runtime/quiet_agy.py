"""Only run background prompts after an explicit, non-interactive login check."""
import os
import subprocess


def run(args: list[str], *, timeout: int, env: dict[str, str] | None = None,
        cwd: str | None = None) -> subprocess.CompletedProcess[str]:
    quiet = {**(env if env is not None else os.environ), "BROWSER": "false", "NO_BROWSER": "1"}
    try:
        status = subprocess.run(
            [args[0], "login", "--status"], env=quiet, cwd=cwd, timeout=4,
            stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        )
        if status.returncode == 0:
            return subprocess.run(args, env=quiet, cwd=cwd, stdin=subprocess.DEVNULL,
                                  capture_output=True, text=True, timeout=timeout)
    except (OSError, subprocess.TimeoutExpired):
        pass
    return subprocess.CompletedProcess(args, 1, "", "agy CLI 未登录或不可用")
