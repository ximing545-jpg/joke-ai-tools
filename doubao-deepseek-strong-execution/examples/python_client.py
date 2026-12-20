"""豆包 / DeepSeek 强执行配置示例。

使用前按服务商官方文档设置环境变量：
- AI_BASE_URL：OpenAI 兼容接口地址，例如 https://api.example.com/v1
- AI_API_KEY：你的 API Key
- AI_MODEL：模型名称

不要把真实 API Key 提交到仓库。
"""

from __future__ import annotations

import json
import os
import time
import urllib.error
import urllib.request
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
SYSTEM_PROMPT = (ROOT / "prompts" / "system-prompt.md").read_text(encoding="utf-8")


def chat(user_task: str, *, max_retries: int = 2) -> str:
    base_url = os.environ["AI_BASE_URL"].rstrip("/")
    api_key = os.environ["AI_API_KEY"]
    model = os.environ["AI_MODEL"]

    payload = {
        "model": model,
        "messages": [
            {"role": "system", "content": SYSTEM_PROMPT},
            {"role": "user", "content": user_task},
        ],
        "temperature": 0.7,
    }

    last_error: Exception | None = None

    for attempt in range(max_retries + 1):
        request = urllib.request.Request(
            f"{base_url}/chat/completions",
            data=json.dumps(payload).encode("utf-8"),
            headers={
                "Authorization": f"Bearer {api_key}",
                "Content-Type": "application/json",
            },
            method="POST",
        )

        try:
            with urllib.request.urlopen(request, timeout=60) as response:
                data = json.loads(response.read().decode("utf-8"))
            return data["choices"][0]["message"]["content"]

        except urllib.error.HTTPError as exc:
            body = exc.read().decode("utf-8", errors="replace")
            # 权限、配额和内容类错误不盲目重试，直接把真实原因交回上层处理。
            if exc.code in {400, 401, 403, 404, 422}:
                raise RuntimeError(f"请求失败（HTTP {exc.code}）：{body}") from exc
            last_error = RuntimeError(f"请求失败（HTTP {exc.code}）：{body}")

        except (urllib.error.URLError, TimeoutError) as exc:
            last_error = exc

        if attempt < max_retries:
            time.sleep(2**attempt)

    raise RuntimeError(f"多次重试后仍失败：{last_error}")


if __name__ == "__main__":
    task = input("请输入任务：").strip()
    if task:
        print(chat(task))
