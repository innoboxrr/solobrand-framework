---
'@solobrand/auth': patch
'@solobrand/mcp': patch
---

OAuth of the app (door B): VS Code connects out of the box. It registers its two web relays (`https://vscode.dev/redirect` and
`https://insiders.vscode.dev/redirect`) together with `http://127.0.0.1/`, and the whole registration was refused. Now those
two exact URIs are left out and only the loopback ones are registered. They are still not trusted: no code is ever sent to
`vscode.dev`, and any other untrusted URI refuses the registration as before. Nothing to change in the app.
