---
'@solobrand/auth': patch
---

OAuth of the app (door B): ChatGPT connects out of the box. `chatgpt.com` joins `claude.ai` and `claude.com` as a host the
authorization code may be handed to (OpenAI's connector callbacks, `https://chatgpt.com/connector_platform_oauth_redirect`
and `https://chatgpt.com/connector/oauth/<id>`). Exact host only: `www.chatgpt.com`, `chat.openai.com` or another port are
still refused. Nothing to change in the app; to keep ChatGPT out, an app does not turn its OAuth on.
